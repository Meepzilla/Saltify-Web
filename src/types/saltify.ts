export type ThemeMode = 'system' | 'light' | 'dark';

export type WhisperModelId =
  | 'onnx-community/whisper-tiny.en'
  | 'onnx-community/whisper-base.en'
  | 'onnx-community/whisper-small.en'
  | 'onnx-community/moonshine-base-ONNX'
  | 'cloudflare/whisper-large-v3-turbo';

export type ComputeDevice = 'auto' | 'webgpu' | 'wasm';

export type ModelSource = 'auto' | 'local-only' | 'huggingface';

export interface WhisperModelInfo {
  id: WhisperModelId;
  label: string;
  shortLabel: string;
  sizeLabel: string;
  sizeMb: number;
  recommendedFor: string;
  description: string;
  /**
   * Model family. Whisper (default) pads audio to 30 s windows and supports the expected-words
   * prompt and second opinion; Moonshine transcribes each stretch of speech at its real length.
   */
  family?: 'whisper' | 'moonshine' | 'cloud';
}

export const WHISPER_MODELS: readonly WhisperModelInfo[] = [
  {
    id: 'onnx-community/whisper-tiny.en',
    label: 'Whisper Tiny (English)',
    shortLabel: 'Tiny .en',
    sizeLabel: '~38 MB',
    sizeMb: 38,
    recommendedFor: 'iPad, Android phones & quick offline sessions',
    description: 'Fastest on-device transcription with minimal RAM usage. Safe for iPadOS Safari and mobile devices.',
  },
  {
    id: 'onnx-community/whisper-base.en',
    label: 'Whisper Base (English)',
    shortLabel: 'Base .en',
    sizeLabel: '~73 MB',
    sizeMb: 73,
    recommendedFor: 'iPad Pro, modern Android tablets & laptops',
    description: 'Balanced accuracy and speed for clinical child-examiner conversations.',
  },
  {
    id: 'onnx-community/whisper-small.en',
    label: 'Whisper Small (English)',
    shortLabel: 'Small .en',
    sizeLabel: '~237 MB',
    sizeMb: 237,
    recommendedFor: 'Windows PCs & high-RAM devices (desktop Saltify parity)',
    description: 'Highest accuracy, matching the desktop Saltify small.en model. Best on Windows laptops/desktops.',
  },
  {
    id: 'onnx-community/moonshine-base-ONNX',
    label: 'Moonshine Base (English, fast draft)',
    shortLabel: 'Moonshine',
    sizeLabel: '~65 MB',
    sizeMb: 65,
    recommendedFor: 'Quick drafts of long samples, especially on iPad',
    description:
      'About 3× faster than Whisper Small on 10–13 minute samples, with accuracy close to Whisper Base (about 9 words in 100 wrong vs 6 for Small; more in noise). Each line starts exactly where its stretch of speech begins. Expected words and Second Opinion are not used with this model.',
    family: 'moonshine',
  },
  {
    id: 'cloudflare/whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo (Cloudflare cloud)',
    shortLabel: 'Large v3 (cloud)',
    sizeLabel: 'No download',
    sizeMb: 0,
    recommendedFor: 'Best accuracy and speed when your district approves cloud processing',
    description:
      'Runs on Cloudflare Workers AI instead of this device: a much larger Whisper model, typically done in seconds. Audio leaves the device (sent to Cloudflare, not stored). Requires the server access key; enable it in Settings → Cloud Transcription.',
    family: 'cloud',
  },
] as const;

export function isCloudModel(modelId: string): boolean {
  return WHISPER_MODELS.some((m) => m.id === modelId && m.family === 'cloud');
}

export function isMoonshineModel(modelId: string): boolean {
  return WHISPER_MODELS.some((m) => m.id === modelId && m.family === 'moonshine');
}


export interface ClientInfo {
  name: string;
  age: string;
  gender: string;
  dateOfBirth: string;
  dateOfSample: string;
  examinerName: string;
  samplingContext: string;
}

export const EMPTY_CLIENT_INFO: ClientInfo = {
  name: '',
  age: '',
  gender: '',
  dateOfBirth: '',
  dateOfSample: '',
  examinerName: '',
  samplingContext: '',
};

export interface SpeakerAliases {
  speaker1: string;
  speaker2: string;
}

export const DEFAULT_SPEAKER_ALIASES: SpeakerAliases = {
  speaker1: 'C',
  speaker2: 'E',
};

export interface AudioMetadata {
  fileName: string;
  mimeType: string;
  duration: number;
  sampleRate: number;
  sizeBytes: number;
  waveformPeaks: number[];
}

export interface SessionRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  clientInfo: ClientInfo;
  speakerAliases: SpeakerAliases;
  audioMeta: AudioMetadata | null;
  hasAudioBlob: boolean;
  transcriptionText: string;
  conventionText: string;
  grammarCheckPerformed: boolean;
  morphemesApplied: boolean;
  notes: string;
  /** Words Whisper was unsure about, per transcript line (see engine/wordConfidence). */
  wordConfidence?: Record<string, Array<{ i: number; w: string; p: number; a?: string; ap?: number }>>;
  /** The second-opinion model compared during the last transcription, if any. */
  secondOpinionModelId?: WhisperModelId;
  /** Expected words for this sample (names, story vocabulary), given to Whisper as a hint. */
  vocabulary?: string;
  /** Raw ASR output of the last transcription, before segmentation and maze coding. */
  rawAsrText?: string;
  /** Original spelling of each word "Morphemes" coded (dog/s → dogs), so the coding can be removed exactly. */
  morphemeOriginals?: Record<string, string>;
}

export interface UtteranceLine {
  index: number;
  raw: string;
  timestampStr: string | null;
  timestampSec: number | null;
  speaker: string | null;
  speakerSlot: 'speaker1' | 'speaker2' | null;
  body: string;
}

export type InlineClauseTag = 'MC' | 'SC' | 'RC' | 'AC' | 'NC' | 'CL';

export interface SiDistribution {
  si0: number;
  si1: number;
  si2: number;
  si3Plus: number;
  siX: number;
}

export interface SpeakerMetrics {
  speaker: string;
  totalUtterances: number;
  completeIntelligibleUtterances: number;
  /** Words in complete & intelligible utterances only (MLUw numerator). */
  ciWords: number;
  /** Morphemes in complete & intelligible utterances only (MLUm numerator). */
  ciMorphemes: number;
  /** Words outside mazes in ALL utterances (used for maze % and words/minute). */
  allWords: number;
  /** NTW: words outside mazes in C&I verbal utterances (SALT analysis set). */
  totalWords: number;
  uniqueWords: number;
  typeTokenRatio: number;
  mluWords: number;
  totalMorphemes: number;
  boundMorphemes: number;
  mluMorphemes: number;
  mazeCount: number;
  mazeWords: number;
  mazeWordPercent: number;
  errorCount: number;
  omissionCount: number;
  wordsPerMinute: number | null;
  totalClauses: number;
  clauseScoredUtterances: number;
  clauseExcludedUtterances: number;
  clausalDensity: number | null;
  complexUtterances: number;
  complexUtterancePercent: number;
  siDistribution: SiDistribution;
}

export interface TranscriptMetrics {
  overall: SpeakerMetrics;
  speaker1: SpeakerMetrics;
  speaker2: SpeakerMetrics;
  unlabeledUtterances: number;
  durationSeconds: number | null;
}

export interface GrammarCheckOptions {
  checkAllSentences: boolean;
  codeFillerMazes: boolean;
  useOverregularizationTag: boolean;
}

export interface ProcessingState {
  kind: 'transcription' | 'grammar' | 'model-download';
  stage: string;
  progress: number; // 0..1
  detail?: string;
}

export type AppView = 'workspace' | 'settings';

export type SettingsTab = 'general' | 'models' | 'salt' | 'logs' | 'changelog';

export interface AppSettings {
  theme: ThemeMode;
  modelId: WhisperModelId;
  device: ComputeDevice;
  modelSource: ModelSource;
  customModelBaseUrl: string;
  playbackVolume: number; // Gain multiplier: 0.0 to 4.0 (1.0 = 100%, 4.0 = 400% / +12 dB)
  codeFillerMazes: boolean;
  useOverregularizationTag: boolean;
  includeSaltHeadersOnExport: boolean;
  stripTimestampsOnExport: boolean;
  defaultSpeakerAliases: SpeakerAliases;
  /** Color each word in utterance lines by part of speech (display only). */
  colorCodePartsOfSpeech: boolean;
  /** Display utterances in International Phonetic Alphabet (IPA) broad transcription. */
  showIpaTranscription: boolean;
  /** Underline words Whisper was unsure about in the Transcript box. */
  highlightUncertainWords: boolean;
  /** Second model to compare against during transcription ('off' = single model). */
  secondOpinionModelId: WhisperModelId | 'off';
  /**
   * 'classic' (default): fixed ~26 s chunks with silence included and no re-checks (pre-1.12).
   * 'speech-first': detect speech, skip silence, re-check missed phrases.
   */
  transcriptionMethod: 'speech-first' | 'classic';
  /** True once the user picked a method in Settings (otherwise the current default applies). */
  transcriptionMethodChosen: boolean;
  /** Transcribe in the background while recording (when the model is already downloaded). */
  transcribeWhileRecording: boolean;
  /** Keep filled pauses and disfluencies verbatim at the ASR layer (verbatim initial prompt). */
  verbatimFillers: boolean;
  /** Write the raw ASR output (before segmentation) to the on-device log after transcription. */
  logRawAsr: boolean;
  /** Allow the Cloudflare-hosted model (audio leaves the device). Off by default. */
  cloudTranscriptionEnabled: boolean;
  /** Access key for this server's /api/transcribe (the CLOUD_TRANSCRIBE_KEY secret). */
  cloudAccessKey: string;
  /** Review sensitivity: flag words Whisper was less sure of than this (0–1). */
  uncertainWordThreshold: number;
  /** Review sensitivity: flag model disagreements when the main model was less sure than this (0–1). */
  disagreementThreshold: number;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'system',
  modelId: 'onnx-community/whisper-tiny.en',
  device: 'auto',
  modelSource: 'auto',
  customModelBaseUrl: '',
  playbackVolume: 1.5,
  codeFillerMazes: true,
  useOverregularizationTag: false,
  includeSaltHeadersOnExport: true,
  stripTimestampsOnExport: true,
  defaultSpeakerAliases: { ...DEFAULT_SPEAKER_ALIASES },
  colorCodePartsOfSpeech: false,
  showIpaTranscription: false,
  highlightUncertainWords: true,
  secondOpinionModelId: 'off',
  transcriptionMethod: 'classic',
  transcriptionMethodChosen: false,
  transcribeWhileRecording: true,
  verbatimFillers: true,
  logRawAsr: false,
  cloudTranscriptionEnabled: false,
  cloudAccessKey: '',
  uncertainWordThreshold: 0.6,
  disagreementThreshold: 0.9,
};

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  description?: string;
  retryLabel?: string;
  onRetry?: () => void;
  actionLabel?: string;
  onAction?: () => void;
}
