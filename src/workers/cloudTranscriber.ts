/**
 * Optional cloud transcription: sends speech-first windows to this site's /api/transcribe
 * (Cloudflare Workers AI, Whisper Large v3 Turbo) and assembles the result exactly like the
 * on-device pipeline (cleanup, utterance timing, invented-phrase removal).
 */
import { encodeWavBlob } from '../engine/audioProcessing';
import { collapseRepetitions, dropInventedUtterances, dropSilentChunks } from '../engine/hallucinationGuard';
import { sliceAudioIntoPauseAwareChunks } from '../engine/audioProcessing';
import { buildSpeechSlices, type TranscriptionSlice } from '../engine/speechChunking';
import { buildAsrPrompt, validateSaltTranscript } from '../engine/saltSegmentation';
import { extractWhisperUtterances } from '../engine/transcriptFormat';
import { buildWordConfidenceMap, STORE_CONFIDENCE_BELOW, type WordProbability } from '../engine/wordConfidence';

export interface CloudSegment {
  start: number;
  end: number;
  text: string;
  avg_logprob?: number;
  no_speech_prob?: number;
}

export interface CloudRawResult {
  transcript: string;
  utterances: Array<{ startSec: number; endSec: number; timestampStr?: string; text: string }>;
  wordConfidence?: ReturnType<typeof buildWordConfidenceMap>;
  backendUsed: 'cloud';
  rawTranscript?: string;
  qualityNotes?: string[];
}

export class CloudTranscriptionError extends Error {}

const CONCURRENCY = 3;

async function wavBase64(samples: Float32Array): Promise<string> {
  const bytes = new Uint8Array(await encodeWavBlob(samples, 16000).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function explain(status: number, message: string): string {
  if (status === 401) return 'Cloud transcription: the access key in Settings → Cloud Transcription does not match the server.';
  if (status === 503) return 'Cloud transcription is not set up on the server yet (add the CLOUD_TRANSCRIBE_KEY secret in Cloudflare).';
  if (status === 404) return 'Cloud transcription is not available on this server (it needs the Saltify Worker deployed with Workers AI).';
  return `Cloud transcription failed (${status}): ${message}`;
}

/**
 * Transcribes 16 kHz audio in the cloud. Segments with a low average log-probability are given a
 * matching per-word confidence, so uncertain stretches are still flagged for review.
 */
export async function cloudTranscribeRaw(
  audio16k: Float32Array,
  options: {
    accessKey: string;
    vocabulary?: string;
    signal?: AbortSignal;
    endpoint?: string;
    /** 'classic' (default): fixed ~26 s chunks; 'speech-first': speech-only windows. */
    chunking?: 'speech-first' | 'classic';
    /** Keep filled pauses and disfluencies verbatim (default true). */
    verbatim?: boolean;
  },
  onProgress?: (stage: string, progress: number, detail?: string) => void
): Promise<CloudRawResult> {
  if (!options.accessKey.trim()) {
    throw new CloudTranscriptionError('Cloud transcription needs the access key: Settings → Cloud Transcription.');
  }
  const classic = options.chunking !== 'speech-first';
  const slices: TranscriptionSlice[] = classic
    ? sliceAudioIntoPauseAwareChunks(audio16k, 16000, 26, 18, 29).map((c) => ({
        ...c,
        toSource: (t: number) => c.startSec + t,
        pieces: [],
      }))
    : buildSpeechSlices(audio16k, 16000, 28);
  const regions = classic ? undefined : slices.flatMap((s) => s.pieces.map((p) => ({ start: p.srcStart, end: p.srcEnd })));
  const perSlice: Array<{ chunks: Array<{ timestamp: [number, number | null]; text: string }>; words: WordProbability[] }> =
    slices.map(() => ({ chunks: [], words: [] }));
  let done = 0;
  const started = Date.now();

  const runOne = async (i: number) => {
    const slice = slices[i];
    const res = await fetch(options.endpoint ?? '/api/transcribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-saltify-key': options.accessKey.trim() },
      body: JSON.stringify({
        audio: await wavBase64(slice.samples),
        prompt: buildAsrPrompt(options.verbatim !== false, options.vocabulary),
      }),
      signal: options.signal,
    });
    if (!res.ok) {
      let message = res.statusText;
      try {
        message = ((await res.json()) as { error?: string }).error ?? message;
      } catch {
        // keep statusText
      }
      throw new CloudTranscriptionError(explain(res.status, message));
    }
    const data = (await res.json()) as { text?: string; segments?: CloudSegment[] };
    const segments = data.segments?.length
      ? data.segments
      : data.text?.trim()
        ? [{ start: 0, end: slice.samples.length / 16000, text: data.text }]
        : [];
    for (const seg of segments) {
      if ((seg.no_speech_prob ?? 0) > 0.8 && (seg.avg_logprob ?? 0) < -1) continue; // silence/noise
      perSlice[i].chunks.push({ timestamp: [slice.toSource(seg.start), slice.toSource(seg.end)], text: seg.text });
      const p = Math.min(0.99, Math.exp(seg.avg_logprob ?? 0));
      for (const w of seg.text.trim().split(/\s+/).filter(Boolean)) perSlice[i].words.push({ word: w, p });
    }
    done += 1;
    const elapsed = (Date.now() - started) / 1000;
    onProgress?.(
      `Cloud transcription: part ${done} of ${slices.length}`,
      0.1 + 0.85 * (done / slices.length),
      `Whisper Large v3 Turbo on Cloudflare · ${Math.round(elapsed)} s elapsed`
    );
  };

  onProgress?.('Sending speech to Cloudflare', 0.08, `${slices.length} part(s) · audio is not stored`);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, slices.length) }, async () => {
      while (next < slices.length) await runOne(next++);
    })
  );

  const chunks = perSlice.flatMap((s) => s.chunks).sort((a, b) => a.timestamp[0] - b.timestamp[0]);
  const rawTranscript = chunks.map((c) => c.text.trim()).filter(Boolean).join(' ');
  const cleaned = dropSilentChunks(collapseRepetitions(chunks), audio16k, 16000);
  const kept = dropInventedUtterances(extractWhisperUtterances(cleaned, regions), audio16k, 16000);
  const validation = validateSaltTranscript(
    cleaned.map((c) => c.text).join(' '),
    kept.map((u) => `[${u.timestampStr}] ${u.text}`)
  );
  const utterances = kept.map((u, i) => ({ ...u, text: validation.lines[i].replace(/^\[\d+:\d{2}\]\s*/, '') }));
  const transcript = validation.lines.join('\n');
  let wordConfidence: CloudRawResult['wordConfidence'];
  try {
    wordConfidence = buildWordConfidenceMap(transcript, perSlice.flatMap((s) => s.words), STORE_CONFIDENCE_BELOW);
  } catch {
    wordConfidence = undefined;
  }
  return { transcript, utterances, wordConfidence, backendUsed: 'cloud', rawTranscript, qualityNotes: validation.warnings };
}
