import { existsSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import {
  downloadYoutubeAudio,
  isValidYoutubeUrl,
  parseTimecode,
  YoutubeError,
} from '../server/youtube.js';

const USAGE = `Uso:
  npm run yt-audio -- <url-o-búsqueda> [opciones]
  npm run yt-audio -- --url <url> [opciones]
  npm run yt-audio -- --query "<texto>" [opciones]

Opciones:
  --url <url>        URL de YouTube (youtube.com, youtu.be, music.youtube.com...)
  --query <texto>    Busca en YouTube y descarga el primer resultado
  --start <tiempo>   Inicio del fragmento en segundos (90) o mm:ss (1:30)
  --end <tiempo>     Final del fragmento en segundos o mm:ss
  --out <ruta>       Archivo de salida (.m4a) o carpeta (por defecto .cache-audio/)
  --json             Imprime el resultado en JSON limpio por stdout
  -h, --help         Muestra esta ayuda

Ejemplos:
  npm run yt-audio -- "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  npm run yt-audio -- --query "Daft Punk Something About Us" --start 1:10 --end 1:45
  npm run yt-audio -- "https://youtu.be/xxxx" --start 0:30 --out ./cortes/tema.m4a
  npm run yt-audio -- --query "The Cure Just Like Heaven" --json
`;

interface CliOptions {
  url?: string;
  query?: string;
  start?: string;
  end?: string;
  out?: string;
  json: boolean;
  help: boolean;
  positionals: string[];
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { json: false, help: false, positionals: [] };
  const valueFlags = new Set(['url', 'query', 'start', 'end', 'out']);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--json') {
      opts.json = true;
      continue;
    }
    if (arg === '--') {
      opts.positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const rawName = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
      if (!valueFlags.has(rawName)) {
        throw new Error(`Opción desconocida: --${rawName}`);
      }
      let value: string | undefined;
      if (eq >= 0) {
        value = arg.slice(eq + 1);
      } else {
        value = argv[i + 1];
        if (value === undefined) {
          throw new Error(`Falta el valor para --${rawName}`);
        }
        i++;
      }
      opts[rawName as 'url' | 'query' | 'start' | 'end' | 'out'] = value;
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`Opción desconocida: ${arg}`);
    }
    opts.positionals.push(arg);
  }

  return opts;
}

function formatDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec < 0) return '0:00';
  const rounded = Math.round(totalSec * 10) / 10;
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded - minutes * 60;
  const secStr = seconds.toFixed(1).padStart(4, '0');
  return `${minutes}:${secStr}`;
}

async function main(): Promise<void> {
  let opts: CliOptions;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    console.error('Ejecuta "npm run yt-audio -- --help" para ver la ayuda.');
    process.exitCode = 1;
    return;
  }

  if (opts.help) {
    process.stdout.write(USAGE);
    return;
  }

  if (opts.positionals.length > 0) {
    if (opts.url || opts.query) {
      throw new Error('Indica la URL o búsqueda una sola vez (posicional o --url/--query).');
    }
    const positional = opts.positionals.join(' ').trim();
    if (positional) {
      if (isValidYoutubeUrl(positional)) {
        opts.url = positional;
      } else {
        opts.query = positional;
      }
    }
  }

  const url = opts.url?.trim() || undefined;
  const query = opts.query?.trim() || undefined;
  if (!url && !query) {
    throw new Error('Debes indicar una URL de YouTube o un texto de búsqueda (--query).');
  }
  if (url && !isValidYoutubeUrl(url)) {
    throw new Error('URL de YouTube inválida.');
  }

  let startSec: number | undefined;
  if (opts.start !== undefined && opts.start.trim() !== '') {
    startSec = parseTimecode(opts.start);
    if (startSec === undefined) {
      throw new Error('Tiempo de inicio inválido. Usa segundos (90) o mm:ss (1:30).');
    }
  }

  let endSec: number | undefined;
  if (opts.end !== undefined && opts.end.trim() !== '') {
    endSec = parseTimecode(opts.end);
    if (endSec === undefined) {
      throw new Error('Tiempo de final inválido. Usa segundos (90) o mm:ss (1:30).');
    }
  }

  if (startSec !== undefined && endSec !== undefined && endSec <= startSec) {
    throw new Error('El final del fragmento debe ser mayor que el inicio.');
  }

  const outArg = opts.out ?? '.cache-audio/';
  const resolvedOut = resolve(outArg);
  const outIsDir =
    /[\\/]$/.test(outArg) ||
    (existsSync(resolvedOut) && statSync(resolvedOut).isDirectory()) ||
    extname(resolvedOut) === '';
  const cacheDir = outIsDir ? resolvedOut : resolve('.cache-audio');
  const outPath = outIsDir ? undefined : resolvedOut;

  const result = await downloadYoutubeAudio({
    url,
    query,
    startSec,
    endSec,
    cacheDir,
    outPath,
  });

  if (opts.json) {
    process.stdout.write(JSON.stringify(result) + '\n');
    return;
  }

  const lines: string[] = [];
  if (result.youtubeTitle) lines.push(`Título: ${result.youtubeTitle}`);
  if (result.youtubeUrl) lines.push(`URL: ${result.youtubeUrl}`);
  lines.push(`Archivo: ${result.filePath}`);
  lines.push(`Duración: ${formatDuration(result.durationSec)}`);
  process.stdout.write(lines.join('\n') + '\n');
}

main().catch((err) => {
  const message =
    err instanceof YoutubeError
      ? err.message
      : err instanceof Error
        ? err.message
        : 'Error desconocido extrayendo el audio de YouTube.';
  console.error(`Error: ${message}`);
  process.exitCode = 1;
});
