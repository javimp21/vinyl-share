export interface BasicId3Tags {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  coverBlobUrl?: string;
}

function readSynchsafeInt(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function decodeTextFrame(bytes: Uint8Array): string {
  if (bytes.length < 2) return '';
  const encoding = bytes[0];
  const payload = bytes.subarray(1);
  let text = '';
  try {
    if (encoding === 0) {
      text = new TextDecoder('iso-8859-1').decode(payload);
    } else if (encoding === 1) {
      if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
        text = new TextDecoder('utf-16le').decode(payload.subarray(2));
      } else if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
        text = new TextDecoder('utf-16be').decode(payload.subarray(2));
      } else {
        text = new TextDecoder('utf-16le').decode(payload);
      }
    } else if (encoding === 2) {
      text = new TextDecoder('utf-16be').decode(payload);
    } else if (encoding === 3) {
      text = new TextDecoder('utf-8').decode(payload);
    } else {
      text = new TextDecoder('utf-8').decode(payload);
    }
  } catch {
    return '';
  }
  return text.replace(/\0+/g, '').trim();
}

function findNullTerminator(bytes: Uint8Array, start: number, twoBytes: boolean): number {
  if (twoBytes) {
    for (let i = start; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
    }
    return -1;
  }
  for (let i = start; i < bytes.length; i++) {
    if (bytes[i] === 0) return i;
  }
  return -1;
}

function decodeApicFrame(payload: Uint8Array): string | undefined {
  if (payload.length < 16) return undefined;
  const encoding = payload[0];
  const mimeEnd = findNullTerminator(payload, 1, false);
  if (mimeEnd < 0 || mimeEnd + 2 >= payload.length) return undefined;
  const rawMime = new TextDecoder('iso-8859-1').decode(payload.subarray(1, mimeEnd)).trim().toLowerCase();
  const mime =
    rawMime === 'image/jpg' ? 'image/jpeg' : rawMime === 'image/jpeg' || rawMime === 'image/png' ? rawMime : '';
  if (!mime) return undefined;
  // payload[mimeEnd + 1] is picture type (e.g. 3 = front cover)
  const descStart = mimeEnd + 2;
  const isUtf16 = encoding === 1 || encoding === 2;
  const descEnd = findNullTerminator(payload, descStart, isUtf16);
  if (descEnd < 0) return undefined;
  const imgStart = descEnd + (isUtf16 ? 2 : 1);
  if (imgStart >= payload.length || payload.length - imgStart <= 256) return undefined;
  const imgBytes = payload.slice(imgStart);
  return URL.createObjectURL(new Blob([imgBytes], { type: mime }));
}

export async function readBasicId3Tags(file: File): Promise<BasicId3Tags> {
  try {
    const slice = file.slice(0, Math.min(file.size, 512 * 1024));
    const bytes = new Uint8Array(await slice.arrayBuffer());
    if (bytes.length < 10) return {};
    // "ID3" magic header
    if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) {
      return {};
    }

    const majorVersion = bytes[3];
    if (majorVersion !== 3 && majorVersion !== 4) {
      return {};
    }

    const flags = bytes[5];
    const tagSize = readSynchsafeInt(bytes, 6);
    const limit = Math.min(bytes.length, 10 + tagSize);
    let offset = 10;

    // Skip optional extended header
    if ((flags & 0x40) !== 0 && offset + 4 <= limit) {
      const extSize =
        majorVersion === 4 ? readSynchsafeInt(bytes, offset) : readUint32BE(bytes, offset);
      offset += majorVersion === 4 ? extSize : extSize + 4;
    }

    const tags: BasicId3Tags = {};
    while (offset + 10 <= limit) {
      const frameId = String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3],
      );
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

      const frameSize =
        majorVersion === 4
          ? readSynchsafeInt(bytes, offset + 4)
          : readUint32BE(bytes, offset + 4);
      if (frameSize <= 0) break;

      const dataStart = offset + 10;
      const dataEnd = dataStart + frameSize;
      if (dataEnd > bytes.length) break;

      if (
        frameId === 'TIT2' ||
        frameId === 'TPE1' ||
        frameId === 'TPE2' ||
        frameId === 'TALB' ||
        frameId === 'TDRC' ||
        frameId === 'TYER'
      ) {
        const val = decodeTextFrame(bytes.subarray(dataStart, dataEnd));
        if (val) {
          if (frameId === 'TIT2' && !tags.title) tags.title = val;
          else if (frameId === 'TPE1' && !tags.artist) tags.artist = val;
          else if (frameId === 'TPE2' && !tags.artist) tags.artist = val;
          else if (frameId === 'TALB' && !tags.album) tags.album = val;
          else if ((frameId === 'TDRC' || frameId === 'TYER') && !tags.year) {
            const m = val.match(/\b(19|20)\d{2}\b/);
            if (m) tags.year = Number(m[0]);
          }
        }
      } else if (frameId === 'APIC' && !tags.coverBlobUrl) {
        const coverUrl = decodeApicFrame(bytes.subarray(dataStart, dataEnd));
        if (coverUrl) tags.coverBlobUrl = coverUrl;
      }

      offset = dataEnd;
    }

    return tags;
  } catch {
    return {};
  }
}

export function probeBrowserAudioDuration(blobUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    let settled = false;
    const finish = (val: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.src = '';
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(180), 4000);
    audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0.5) {
        finish(audio.duration);
      } else {
        finish(180);
      }
    });
    audio.addEventListener('error', () => finish(180));
    audio.src = blobUrl;
  });
}
