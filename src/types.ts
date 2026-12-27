export interface TrackResult {
  id: string;
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  previewUrl: string;
  releaseYear?: number;
  durationMs?: number;
  trackNumber?: number;
  source: 'itunes' | 'deezer' | 'local' | 'demo' | 'spotify' | 'youtube';
  /** The YouTube video to play. Without it, the song is searched there */
  videoId?: string;
}

export type AlbumRecordType = 'album' | 'ep' | 'single';

export interface ArtistResult {
  id: string;
  name: string;
  imageUrl?: string;
  genre?: string;
  itunesId?: string;
  deezerId?: string;
  strongMatch?: boolean;
}

export interface AlbumResult {
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  releaseYear?: number;
  releaseDate?: string;
  trackCount?: number;
  recordType: AlbumRecordType;
  itunesId?: string;
  deezerId?: string;
  strongMatch?: boolean;
}

export type SearchBrowseView =
  | { kind: 'search' }
  | {
      kind: 'artist';
      artist: ArtistResult;
      loading: boolean;
      error: string | null;
      albums: AlbumResult[];
      singles: AlbumResult[];
    }
  | {
      kind: 'album';
      album: AlbumResult;
      fromArtist?: ArtistResult;
      loading: boolean;
      error: string | null;
      tracks: TrackResult[];
    };

export type VinylPattern =
  | 'photo'
  | 'black'
  | 'solid'
  | 'translucent'
  | 'splatter'
  | 'marble'
  | 'split'
  | 'swirl';

export type DiscPhotoKind = 'disc' | 'label';

export interface LabelCrop {
  cx: number;
  cy: number;
  r: number;
}

export interface VinylVariant {
  label: string;
  pattern: VinylPattern;
  colors: string[];
  translucent: boolean;
  source: 'discogs' | 'musicbrainz' | 'web';
  releaseUrl?: string;
  photoUrl?: string;
  fullPhotoUrl?: string;
  discCrop?: LabelCrop;
  labelCrop?: LabelCrop;
  photoKind?: DiscPhotoKind;
}

export interface VinylSuggestion {
  foundRealVinyl: boolean;
  source: 'discogs' | 'musicbrainz' | 'web' | 'cover';
  pressingNote?: string;
  releaseUrl?: string;
  pattern?: VinylPattern;
  colors?: string[];
  translucent?: boolean;
  fullPhotoUrl?: string;
  discCrop?: LabelCrop;
  labelCrop?: LabelCrop;
  photoKind?: DiscPhotoKind;
  variants?: VinylVariant[];
}

export interface VinylConfig {
  pattern: VinylPattern;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  translucent: boolean;
  seed: number;
  source: 'discogs' | 'musicbrainz' | 'web' | 'cover' | 'manual';
  pressingNote?: string;
  releaseUrl?: string;
  fullPhotoUrl?: string;
  discCrop?: LabelCrop;
  labelCrop?: LabelCrop;
  photoKind?: DiscPhotoKind;
}

export type HandStyle = 'natural' | 'white-gloves' | 'black-gloves';
export type EnvironmentStyle = 'color' | 'desk' | 'studio';
export type CameraMode = 'dynamic' | 'fixed';
export type AspectPreset = 'square' | 'portrait' | 'story';
export type CenterLabelMode = 'real' | 'cover' | 'black' | 'white';

export type VideoQuality = 'light' | 'high' | 'max';

export interface SceneConfig {
  handStyle: HandStyle;
  environment: EnvironmentStyle;
  dustCoverOpen: boolean;
  cameraMode: CameraMode;
  aspect: AspectPreset;
  quality: VideoQuality;
  showCaption: boolean;
  showSleeve: boolean;
  centerLabelMode: CenterLabelMode;
  fastIntro: boolean;
}

export interface TimelineConfig {
  playDuration: number;
  fps: number;
  fastIntro?: boolean;
  /** Where the needle lands and lifts: 0 = outer groove, 1 = inner. Without it, it stays outside */
  groove?: [number, number];
}

export interface TimelineMarkers {
  placeEndTime: number;
  buttonPressTime: number;
  needleDropTime: number;
  needleLiftTime: number;
  totalDuration: number;
}

export interface HandPoseState {
  visible: boolean;
  position: [number, number, number];
  rotation: [number, number, number]; // Euler XYZ
  gripAmount: number; // 0 = open, 1 = gripping vinyl edge
  pointAmount: number; // 0 = neutral, 1 = index pointing at START
  fingerSpread: number;
  opacity: number;
}

export interface RigState {
  time: number;
  phase: 'entering' | 'placing' | 'pressing' | 'starting' | 'playing' | 'returning' | 'stopped';
  vinylPos: [number, number, number];
  vinylTilt: [number, number, number]; // Euler XYZ while held
  vinylSpinAngle: number; // radians around Y
  platterSpinAngle: number;
  platterRpm: number;
  armYaw: number; // radians around Y
  armLift: number; // positive radians lifts arm UP (-rotation.x in Three.js)
  startButtonPress: number; // 0..1
  btLedColor: 'red' | 'blue';
  btLedIntensity: number;
  leftHand: HandPoseState;
  rightHand: HandPoseState;
  /** 0 = lights down, 1 = room fully lit with the record color. */
  lit: number;
  cameraPos: [number, number, number];
  cameraTarget: [number, number, number];
  cameraFov: number;
}

export interface ExportProgress {
  status: 'idle' | 'preparing' | 'rendering' | 'encoding' | 'done' | 'error';
  message: string;
  frame: number;
  totalFrames: number;
  url?: string;
  blob?: Blob;
  filename?: string;
  sizeBytes?: number;
}
