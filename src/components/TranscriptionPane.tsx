import {
  AlignLeft,
  AudioLines,
  Check,
  Copy,
  Scissors,
  Replace,
  List,
  Lock,
  Sparkles,
  Tag,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import {
  applySpeakerLabelsToLines,
  canSplitBefore,
  parseUtteranceLines,
} from '../engine/transcriptFormat';
import {
  countFlaggedWords,
  DEFAULT_FLAG_THRESHOLDS,
  flaggedWordsForLine,
  VERY_LOW_CONFIDENCE_THRESHOLD,
  type FlagThresholds,
  type WordConfidenceMap,
} from '../engine/wordConfidence';
import type { SpeakerAliases } from '../types/saltify';
import { OverflowMenu, type OverflowMenuItem } from './OverflowMenu';
import { FlagSensitivityControls, ReplaceWordField } from './WordReviewControls';
import { IpaUtteranceText } from './IpaText';
import { PosColoredText, PosLegend } from './PartsOfSpeech';

interface TranscriptionPaneProps {
  text: string;
  aliases: SpeakerAliases;
  hasAudio: boolean;
  currentTime: number;
  disabled?: boolean;
  /** Color each word by part of speech (Settings → SALT & Export). */
  colorPartsOfSpeech?: boolean;
  /** Replaces the title area (e.g. with Transcript / SALT tabs). */
  headerLeft?: ReactNode;
  /** Display utterances in International Phonetic Alphabet (IPA) broad transcription. */
  showIpaTranscription?: boolean;
  onToggleIpaTranscription?: () => void;
  onChangeText: (nextText: string) => void;
  onSeekToTime: (seconds: number) => void;
  onOpenLabelSpeakers: () => void;
  onOpenAliases: () => void;
  onLoadDemoSample: () => void;
  /** Uncertain words from Whisper, per line (see engine/wordConfidence). */
  wordConfidence?: WordConfidenceMap | null;
  highlightUncertainWords?: boolean;
  onToggleHighlightUncertainWords?: () => void;
  /** Opens the spectrogram for a line (by line index). */
  onInspectLine?: (lineIndex: number) => void;
  /** Short name of the second-opinion model ("Base .en"), for disagreement menus. */
  secondOpinionLabel?: string;
  /**
   * Resolves a flagged word: replacement string swaps it in, '' removes the word,
   * null keeps the word and dismisses the flag.
   */
  onResolveWord?: (lineIndex: number, wordIndex: number, replacement: string | null) => void;
  /** Live review sensitivity for flags. */
  flagThresholds?: FlagThresholds;
  onChangeFlagThresholds?: (next: FlagThresholds) => void;
  /** Splits one utterance into two, starting the new utterance at word `wordIndex`. */
  onSplitUtterance?: (lineIndex: number, wordIndex: number) => void;
  /** Copies the raw ASR output (before segmentation / maze coding) of the last transcription. */
  onCopyRawAsr?: () => void;
  rawAsrWordCount?: number;
}

export function TranscriptionPane({
  text,
  aliases,
  hasAudio,
  currentTime,
  disabled = false,
  colorPartsOfSpeech = false,
  headerLeft,
  showIpaTranscription = false,
  onToggleIpaTranscription,
  onChangeText,
  onSeekToTime,
  onOpenLabelSpeakers,
  onOpenAliases,
  onLoadDemoSample,
  wordConfidence = null,
  highlightUncertainWords = true,
  onToggleHighlightUncertainWords,
  onInspectLine,
  secondOpinionLabel = 'Second model',
  onResolveWord,
  flagThresholds,
  onChangeFlagThresholds,
  onCopyRawAsr,
  rawAsrWordCount = 0,
  onSplitUtterance,
}: TranscriptionPaneProps) {
  const [locked, setLocked] = useState(true);
  const [viewMode, setViewMode] = useState<'interactive' | 'raw'>('interactive');

  const lines = useMemo(
    () => parseUtteranceLines(text, aliases),
    [text, aliases]
  );
  const nonEmptyLines = useMemo(
    () => lines.filter((l) => l.raw.trim().length > 0),
    [lines]
  );

  // Determine active line index matching current audio playhead
  const activeLineIndex = useMemo(() => {
    if (!hasAudio || currentTime <= 0) return -1;
    let active = -1;
    for (const line of lines) {
      if (line.timestampSec !== null && line.timestampSec <= currentTime + 0.4) {
        active = line.index;
      }
    }
    return active;
  }, [lines, hasAudio, currentTime]);

  const thresholds = flagThresholds ?? DEFAULT_FLAG_THRESHOLDS;
  const uncertainCount = useMemo(
    () => countFlaggedWords(nonEmptyLines.map((l) => l.body), wordConfidence, thresholds),
    [nonEmptyLines, wordConfidence, thresholds]
  );
  const showUncertain = highlightUncertainWords && uncertainCount > 0;

  /**
   * Every flagged word opens the same fix menu: use the other model's word (when the models
   * disagreed), type your own replacement, remove the word, keep it, or listen.
   */
  const wordsEditable = Boolean(onResolveWord) && !disabled;

  /** Edit menu for any (unflagged) word: replace it, insert a word after it, remove it, listen. */
  /** "Start new utterance here": splits the line before this word (not inside a maze or code). */
  const splitItems = (lineIndex: number, wordIndex: number, body: string): OverflowMenuItem[] => {
    if (!onSplitUtterance) return [];
    const allowed = canSplitBefore(body, wordIndex);
    return [
      {
        key: 'split',
        label: 'Start new utterance here',
        hint: allowed ? undefined : wordIndex === 0 ? 'first word' : 'inside a maze/code',
        icon: <Scissors size={15} />,
        dividerBefore: true,
        disabled: !allowed,
        onSelect: () => onSplitUtterance(lineIndex, wordIndex),
      },
    ];
  };

  const editMenuFor = (lineIndex: number, wordIndex: number, token: string, body: string, node: ReactNode) => {
    if (!onResolveWord) return node;
    const core = token.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '');
    const items: OverflowMenuItem[] = [
      {
        key: 'replace',
        label: 'Replace with…',
        render: (close) => (
          <ReplaceWordField
            initial={core}
            onSubmit={(text) => {
              close();
              onResolveWord(lineIndex, wordIndex, text);
            }}
          />
        ),
      },
      {
        key: 'insert',
        label: 'Insert after…',
        render: (close) => (
          <ReplaceWordField
            initial={core}
            label="Insert after"
            submitLabel="Insert"
            placeholder={`Word(s) to add after “${core}”`}
            onSubmit={(text) => {
              close();
              // Re-use replacement: "home." + "now" becomes "home now." (punctuation moves to the end)
              onResolveWord(lineIndex, wordIndex, `${core} ${text.trim()}`);
            }}
          />
        ),
      },
      {
        key: 'remove',
        label: 'Remove word',
        icon: <Trash2 size={15} />,
        onSelect: () => onResolveWord(lineIndex, wordIndex, ''),
      },
      ...splitItems(lineIndex, wordIndex, body),
    ];
    if (onInspectLine) {
      items.push({
        key: 'spectrogram',
        label: 'Listen & spectrogram',
        icon: <AudioLines size={15} />,
        dividerBefore: true,
        onSelect: () => onInspectLine(lineIndex),
      });
    }
    return (
      <OverflowMenu
        label={`“${core}”: edit word`}
        trigger={node}
        triggerClassName="editable-word"
        items={items}
      />
    );
  };

  /**
   * Every word opens a menu. Flagged words get the review menu (use the other model's word,
   * replace, remove, keep, listen); all other words get the edit menu (replace, insert, remove).
   */
  const decorateFor = (lineIndex: number, body: string) => {
    const flagged = showUncertain ? flaggedWordsForLine(body, wordConfidence, thresholds) : new Map();
    if (flagged.size === 0 && !wordsEditable) return undefined;
    const tokens = body.split(/\s+/).filter(Boolean);
    return (wordIndex: number, node: ReactNode) => {
      const f = flagged.get(wordIndex);
      if (!f) return wordsEditable ? editMenuFor(lineIndex, wordIndex, tokens[wordIndex] ?? '', body, node) : node;
      const pct = Math.round(f.p * 100);
      const isDisagreement = f.a !== undefined;
      const heardNothing = f.a === '';
      const veryLow = f.p < VERY_LOW_CONFIDENCE_THRESHOLD;
      const className = `uncertain-word ${isDisagreement ? 'disagree' : ''} ${veryLow ? 'very' : ''}`;
      const describe = isDisagreement
        ? heardNothing
          ? `“${f.w}”: ${secondOpinionLabel} heard no word here (main model ${pct}% sure).`
          : `“${f.w}”: ${secondOpinionLabel} heard “${f.a}” (main model ${pct}% sure).`
        : `“${f.w}”: Whisper was ${pct}% sure.`;

      if (!onResolveWord) {
        return (
          <button
            type="button"
            className={className}
            title={`${describe} Tap to listen and see the spectrogram.`}
            aria-label={`${describe} Open spectrogram.`}
            onClick={() => onInspectLine?.(lineIndex)}
          >
            {node}
          </button>
        );
      }

      const items: OverflowMenuItem[] = [];
      if (isDisagreement && !heardNothing) {
        items.push({
          key: 'swap',
          label: `Use “${(f.a ?? '').replace(/[.,!?;:]+$/, '')}”`,
          hint: `${secondOpinionLabel} ${Math.round((f.ap ?? 0) * 100)}%`,
          icon: <Replace size={15} />,
          onSelect: () => onResolveWord(lineIndex, wordIndex, f.a ?? ''),
        });
      }
      items.push(
        {
          key: 'custom',
          label: 'Replace with…',
          render: (close) => (
            <ReplaceWordField
              initial={(body.split(/\s+/).filter(Boolean)[wordIndex] ?? '').replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '')}
              onSubmit={(text) => {
                close();
                onResolveWord(lineIndex, wordIndex, text);
              }}
            />
          ),
        },
        {
          key: 'remove',
          label: heardNothing ? `Remove word (${secondOpinionLabel} heard nothing)` : 'Remove word',
          icon: <Trash2 size={15} />,
          onSelect: () => onResolveWord(lineIndex, wordIndex, ''),
        },
        {
          key: 'keep',
          label: 'Keep this word',
          hint: `${pct}%`,
          icon: <Check size={15} />,
          onSelect: () => onResolveWord(lineIndex, wordIndex, null),
        },
        ...splitItems(lineIndex, wordIndex, body)
      );
      if (onInspectLine) {
        items.push({
          key: 'spectrogram',
          label: 'Listen & spectrogram',
          icon: <AudioLines size={15} />,
          dividerBefore: true,
          onSelect: () => onInspectLine(lineIndex),
        });
      }
      return (
        <OverflowMenu
          label={`${describe} Fix options`}
          trigger={node}
          triggerClassName={className}
          items={items}
        />
      );
    };
  };

  const renderPlainWithDecor = (lineIndex: number, body: string) => {
    const decorate = decorateFor(lineIndex, body);
    if (!decorate) return body;
    let wi = -1;
    return body.split(/(\s+)/).map((piece, idx) => {
      if (!piece) return null;
      if (/^\s+$/.test(piece)) return <span key={idx}>{piece}</span>;
      wi += 1;
      return <span key={idx}>{decorate(wi, piece)}</span>;
    });
  };

  const cycleLineSpeaker = (lineIndex: number, currentSlot: 'speaker1' | 'speaker2' | null) => {
    const nextSpeaker =
      currentSlot === null
        ? aliases.speaker1
        : currentSlot === 'speaker1'
        ? aliases.speaker2
        : null;
    const updated = applySpeakerLabelsToLines(
      text,
      new Set([lineIndex]),
      nextSpeaker,
      aliases
    );
    onChangeText(updated);
  };

  const handleClear = () => {
    if (!text.trim()) return;
    if (window.confirm('Clear all text in the Transcription Box?')) {
      onChangeText('');
    }
  };

  return (
    <section className="pane-card" aria-label="Transcription Box">
      <div className="pane-header">
        <div className="pane-title-group">
          {headerLeft ?? (
            <>
              <h2 className="pane-title">Transcript</h2>
              <span className="pane-count-badge">{nonEmptyLines.length}</span>
            </>
          )}
        </div>

        <div className="pane-toolbar">
          <button
            id="label-speakers-btn"
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!text.trim() || disabled}
            onClick={onOpenLabelSpeakers}
            title="Assign Child / Examiner labels to lines (or tap a line's speaker badge)"
          >
            <Users size={14} />
            <span>Speakers</span>
          </button>

          {onToggleIpaTranscription && (
            <button
              id="transcript-ipa-toggle-btn"
              type="button"
              role="switch"
              aria-checked={showIpaTranscription}
              className={`btn btn-sm ${showIpaTranscription ? 'btn-primary' : 'btn-secondary'}`}
              disabled={disabled}
              onClick={onToggleIpaTranscription}
              title={
                showIpaTranscription
                  ? 'Switch back to standard English spelling'
                  : 'Show the transcript in broad IPA (hover a word for its spelling)'
              }
            >
              <span className="ipa-badge-glyph" aria-hidden="true">
                /ə/
              </span>
              <span>IPA</span>
            </button>
          )}

          <OverflowMenu
            id="transcript-menu-btn"
            label="Transcript options"
            items={[
              {
                key: 'view',
                label: viewMode === 'interactive' ? 'Edit as plain text' : 'Show utterance lines',
                icon: viewMode === 'interactive' ? <AlignLeft size={15} /> : <List size={15} />,
                onSelect: () => {
                  // Editing as plain text means typing: unlock, or the field is read-only and
                  // iPad/iPhone flash the keyboard and close it again.
                  if (viewMode === 'interactive') setLocked(false);
                  setViewMode((m) => (m === 'interactive' ? 'raw' : 'interactive'));
                },
              },
              {
                key: 'lock',
                label: locked ? 'Unlock for typing' : 'Lock editing',
                icon: locked ? <Unlock size={15} /> : <Lock size={15} />,
                onSelect: () => {
                  const nextLocked = !locked;
                  setLocked(nextLocked);
                  if (!nextLocked) setViewMode('raw');
                },
              },
              ...(onInspectLine
                ? [
                    {
                      key: 'spectrogram',
                      label: 'Spectrogram',
                      icon: <AudioLines size={15} />,
                      disabled: !hasAudio || nonEmptyLines.length === 0,
                      onSelect: () => {
                        const target =
                          activeLineIndex >= 0 ? activeLineIndex : nonEmptyLines[0]?.index ?? 0;
                        onInspectLine(target);
                      },
                    },
                  ]
                : []),
              ...(onToggleHighlightUncertainWords
                ? [
                    {
                      key: 'uncertain',
                      label: 'Highlight uncertain words',
                      hint: uncertainCount > 0 ? String(uncertainCount) : undefined,
                      checked: highlightUncertainWords,
                      onSelect: onToggleHighlightUncertainWords,
                    },
                  ]
                : []),
              ...(onChangeFlagThresholds && wordConfidence
                ? [
                    {
                      key: 'sensitivity',
                      label: 'Review sensitivity',
                      render: () => (
                        <FlagSensitivityControls
                          value={thresholds}
                          flaggedCount={uncertainCount}
                          onChange={onChangeFlagThresholds}
                        />
                      ),
                    },
                  ]
                : []),
              ...(onCopyRawAsr
                ? [
                    {
                      key: 'raw-asr',
                      label: 'Copy raw ASR output',
                      hint: rawAsrWordCount > 0 ? `${rawAsrWordCount} words` : 'none yet',
                      icon: <Copy size={15} />,
                      disabled: rawAsrWordCount === 0,
                      onSelect: onCopyRawAsr,
                    },
                  ]
                : []),
              {
                key: 'aliases',
                label: 'Speaker names',
                icon: <Tag size={15} />,
                hint: `${aliases.speaker1} / ${aliases.speaker2}`,
                disabled,
                onSelect: onOpenAliases,
              },
              {
                key: 'clear',
                label: 'Clear transcript',
                icon: <Trash2 size={15} />,
                danger: true,
                dividerBefore: true,
                disabled: !text.trim() || disabled,
                onSelect: handleClear,
              },
            ]}
          />
        </div>
      </div>

      <div className="pane-body">
        {!text.trim() && viewMode === 'interactive' ? (
          <div className="pane-empty">
            <h3>No transcript yet</h3>
            <p>
              Record or upload a child language sample and click{' '}
              <strong>Transcribe</strong> to run Whisper 100% on this device, or unlock
              this box to type/paste directly.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setLocked(false);
                  setViewMode('raw');
                }}
              >
                <Unlock size={14} />
                <span>Type or Paste Transcript</span>
              </button>
              <button
                type="button"
                className="btn btn-subtle btn-sm"
                onClick={onLoadDemoSample}
              >
                <Sparkles size={14} />
                <span>Load Demo Sample</span>
              </button>
            </div>
          </div>
        ) : viewMode === 'raw' ? (
          <textarea
            id="transcription-textarea"
            className="pane-textarea"
            value={text}
            readOnly={locked || disabled}
            placeholder="Transcribed speech will appear here... Click the lock icon to type or edit manually."
            aria-label="Transcription text editor"
            onChange={(e) => onChangeText(e.target.value)}
          />
        ) : (
          <div className="utterance-list">
            {colorPartsOfSpeech && <PosLegend compact />}
            {nonEmptyLines.map((line) => (
              <div
                key={line.index}
                className={`utterance-row ${line.speakerSlot ?? ''} ${
                  line.index === activeLineIndex ? 'active-time' : ''
                }`}
              >
                {line.timestampStr && (
                  <button
                    type="button"
                    className="utterance-ts-btn"
                    title={
                      hasAudio
                        ? `Jump audio to ${line.timestampStr}`
                        : `Timestamp ${line.timestampStr}`
                    }
                    onClick={() => {
                      if (line.timestampSec !== null) {
                        onSeekToTime(line.timestampSec);
                      }
                    }}
                  >
                    {line.timestampStr}
                  </button>
                )}

                <button
                  type="button"
                  className={`speaker-pill-btn ${line.speakerSlot ?? ''}`}
                  title="Tap to cycle speaker label"
                  disabled={disabled}
                  onClick={() => cycleLineSpeaker(line.index, line.speakerSlot)}
                >
                  {line.speaker ?? '—'}
                </button>

                <span
                  className="utterance-text"
                  style={{
                    color:
                      line.speakerSlot === 'speaker1'
                        ? 'var(--speaker1)'
                        : line.speakerSlot === 'speaker2'
                        ? 'var(--speaker2)'
                        : 'var(--text-primary)',
                  }}
                >
                  {showIpaTranscription ? (
                    <IpaUtteranceText
                      body={line.body}
                      colorPartsOfSpeech={colorPartsOfSpeech}
                    />
                  ) : colorPartsOfSpeech ? (
                    <PosColoredText
                      body={line.body}
                      decorateWord={decorateFor(line.index, line.body)}
                    />
                  ) : showUncertain || wordsEditable ? (
                    renderPlainWithDecor(line.index, line.body)
                  ) : (
                    line.body
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
