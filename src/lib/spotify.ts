// Spotify as a speaker: login with PKCE (no secret, no server) plus the Web Playback SDK, which
// makes this tab show up as a device in every Spotify app of the user.

export const SPOTIFY_CLIENT_ID: string = import.meta.env.VITE_SPOTIFY_CLIENT_ID ?? '';

const DEVICE_NAME = 'Vinyl Share';
const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state';
const TOKENS_KEY = 'vinyl-share:spotify';
const LOGIN_KEY = 'vinyl-share:spotify-login';

// --- Login ---------------------------------------------------------------------------------------

interface Tokens {
  access: string;
  refresh: string;
  expiresAt: number;
}

export function readTokens(): Tokens | null {
  try {
    return JSON.parse(localStorage.getItem(TOKENS_KEY) ?? 'null') as Tokens | null;
  } catch {
    return null;
  }
}

export function forgetLogin(): void {
  localStorage.removeItem(TOKENS_KEY);
}

/**
 * Spotify only lets in the owner of the app and five more accounts, so on the public site the
 * button is only offered to those who already came in through /?tv
 */
export const isTvOffered = () =>
  Boolean(SPOTIFY_CLIENT_ID) && (['localhost', '127.0.0.1'].includes(location.hostname) || Boolean(readTokens()));

const redirectUri = () => `${location.origin}/`;

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const randomString = () => base64Url(crypto.getRandomValues(new Uint8Array(48)));

let leaving = false;

export async function beginLogin(): Promise<void> {
  if (leaving) return;
  leaving = true;
  if (location.hostname === 'localhost') {
    // Spotify does not accept localhost as a return address, only the loopback IP
    location.href = `http://127.0.0.1:${location.port}/?tv`;
    return;
  }
  const verifier = randomString();
  const state = randomString();
  // Phones may come back in a new tab, which does not share sessionStorage with this one
  localStorage.setItem(LOGIN_KEY, JSON.stringify({ verifier, state }));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const params = new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirectUri(),
    scope: SCOPES,
    state,
    code_challenge_method: 'S256',
    code_challenge: base64Url(new Uint8Array(hash)),
  });
  location.href = `https://accounts.spotify.com/authorize?${params}`;
}

let returning: Promise<boolean> | null = null;

/** Finishes the login when Spotify sends the user back. Resolves to false if this is a normal visit. */
export const completeLogin = (): Promise<boolean> => (returning ??= readReturn());

async function readReturn(): Promise<boolean> {
  const query = new URLSearchParams(location.search);
  const code = query.get('code');
  const state = query.get('state');
  if (!state || (!code && !query.get('error'))) return false;
  const saved = JSON.parse(localStorage.getItem(LOGIN_KEY) ?? 'null') as {
    verifier: string;
    state: string;
  } | null;
  localStorage.removeItem(LOGIN_KEY);
  history.replaceState(null, '', location.pathname);
  if (!saved || saved.state !== state || !code) throw new Error('login');
  await requestTokens({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(),
    code_verifier: saved.verifier,
  });
  return true;
}

async function requestTokens(params: Record<string, string>): Promise<Tokens> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: SPOTIFY_CLIENT_ID, ...params }),
  });
  if (!res.ok) {
    // 4xx: the permission was revoked or expired. Anything else may be a hiccup, so keep the login
    if (res.status < 500 && res.status !== 429) forgetLogin();
    throw new Error('login');
  }
  const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
  const tokens: Tokens = {
    access: data.access_token,
    refresh: data.refresh_token ?? params.refresh_token ?? '',
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
  return tokens;
}

let refreshing: Promise<Tokens> | null = null;

async function getAccessToken(): Promise<string> {
  const tokens = readTokens();
  if (!tokens) throw new Error('login');
  if (tokens.expiresAt - Date.now() > 60_000) return tokens.access;
  refreshing ??= requestTokens({ grant_type: 'refresh_token', refresh_token: tokens.refresh }).finally(() => {
    refreshing = null;
  });
  return (await refreshing).access;
}

// --- Speaker -------------------------------------------------------------------------------------

export interface SpotifyTrack {
  uri: string;
  title: string;
  artist: string;
  album: string;
  albumUri: string;
  coverUrl: string;
}

export interface Playback {
  track: SpotifyTrack;
  playing: boolean;
  positionSec: number;
  durationSec: number;
}

export type SpeakerProblem = 'login' | 'premium' | 'not-allowed' | 'browser' | 'network' | 'track';

interface SpeakerEvents {
  onReady: () => void;
  /** null: the music stopped or moved to another device */
  onPlayback: (playback: Playback | null) => void;
  /** The browser wants a tap before it lets the page make sound */
  onNeedsTap: () => void;
  onProblem: (problem: SpeakerProblem) => void;
}

export interface Speaker {
  /** Must run inside a tap or a key press */
  unlock: () => void;
  play: () => void;
  /** Brings here what is playing on the user's other devices, and starts it. Needs a tap too */
  bringMusic: () => void;
  /** Asks for the current state again: events are lost while a phone keeps the page asleep */
  refresh: () => void;
  togglePlay: () => void;
  next: () => void;
  previous: () => void;
  disconnect: () => void;
}

interface SdkState {
  paused: boolean;
  position: number;
  duration: number;
  track_window: {
    current_track: {
      uri: string;
      name: string;
      artists?: Array<{ name: string }>;
      album?: { uri: string; name: string; images?: Array<{ url: string; width?: number | null }> };
    } | null;
  };
}

interface SdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  addListener(event: string, cb: (payload: never) => void): boolean;
  activateElement(): Promise<void>;
  getCurrentState(): Promise<SdkState | null>;
  resume(): Promise<void>;
  togglePlay(): Promise<void>;
  nextTrack(): Promise<void>;
  previousTrack(): Promise<void>;
}

declare global {
  interface Window {
    Spotify?: {
      Player: new (options: {
        name: string;
        getOAuthToken: (cb: (token: string) => void) => void;
        volume?: number;
        enableMediaSession?: boolean;
      }) => SdkPlayer;
    };
    onSpotifyWebPlaybackSDKReady?: () => void;
  }
}

let sdk: Promise<NonNullable<Window['Spotify']>> | null = null;

function loadSdk(): Promise<NonNullable<Window['Spotify']>> {
  sdk ??= new Promise<NonNullable<Window['Spotify']>>((resolve, reject) => {
    if (window.Spotify) return resolve(window.Spotify);
    window.onSpotifyWebPlaybackSDKReady = () => resolve(window.Spotify!);
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.onerror = () => {
      script.remove();
      sdk = null;
      reject(new Error('network'));
    };
    document.head.append(script);
  });
  return sdk;
}

function toPlayback(state: SdkState | null): Playback | null {
  const track = state?.track_window.current_track;
  if (!state || !track) return null;
  const covers = [...(track.album?.images ?? [])].sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  return {
    track: {
      uri: track.uri,
      title: track.name,
      artist: (track.artists ?? []).map((a) => a.name).join(', '),
      album: track.album?.name ?? '',
      albumUri: track.album?.uri || track.uri,
      coverUrl: covers[0]?.url ?? '',
    },
    playing: !state.paused,
    positionSec: state.position / 1000,
    durationSec: state.duration / 1000,
  };
}

/** Moves whatever is playing on the user's other devices to this one. */
async function takeOver(deviceId: string, play = false): Promise<SpeakerProblem | null> {
  const res = await fetch('https://api.spotify.com/v1/me/player', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${await getAccessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(play ? { device_ids: [deviceId], play } : { device_ids: [deviceId] }),
  });
  // Apps in development mode only work for the accounts added in the Spotify dashboard
  if (res.status === 403 && /regist/i.test(await res.text())) return 'not-allowed';
  return null;
}

export async function connectSpeaker(events: SpeakerEvents): Promise<Speaker> {
  const { Player } = await loadSdk();
  const player = new Player({
    name: DEVICE_NAME,
    enableMediaSession: true,
    getOAuthToken: (cb) => {
      getAccessToken().then(cb, () => events.onProblem(readTokens() ? 'network' : 'login'));
    },
  });

  let deviceId = '';
  const bring = (play: boolean) =>
    takeOver(deviceId, play).then(
      (problem) => problem && events.onProblem(problem),
      // Not fatal: the user can still pick the device from the Spotify app
      () => {},
    );
  player.addListener('ready', ({ device_id }: { device_id: string }) => {
    deviceId = device_id;
    events.onReady();
    void bring(false);
  });
  player.addListener('not_ready', () => events.onProblem('network'));
  player.addListener('player_state_changed', (state: SdkState | null) => events.onPlayback(toPlayback(state)));
  player.addListener('autoplay_failed', () => events.onNeedsTap());
  player.addListener('initialization_error', () => events.onProblem('browser'));
  player.addListener('authentication_error', () => {
    forgetLogin();
    events.onProblem('login');
  });
  player.addListener('account_error', () => events.onProblem('premium'));
  player.addListener('playback_error', () => events.onProblem('track'));

  const quietly = (action: Promise<void>) => void action.catch(() => {});
  const speaker: Speaker = {
    unlock: () => quietly(player.activateElement()),
    play: () => quietly(player.resume()),
    bringMusic: () => {
      quietly(player.activateElement());
      if (deviceId) void bring(true);
    },
    refresh: () => void player.getCurrentState().then((state) => events.onPlayback(toPlayback(state)), () => {}),
    togglePlay: () => quietly(player.togglePlay()),
    next: () => quietly(player.nextTrack()),
    previous: () => quietly(player.previousTrack()),
    disconnect: () => player.disconnect(),
  };
  if (!(await player.connect())) events.onProblem('network');
  return speaker;
}
