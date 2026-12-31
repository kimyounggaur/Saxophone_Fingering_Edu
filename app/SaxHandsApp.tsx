"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { SaxophoneStage, type AnswerVisibility, type SaxophoneStageView } from "./components/SaxophoneStage";
import { StaffNote } from "./components/StaffNote";
import { SongBar, SongHint, SongPanel, SongStrip } from "./components/SongPractice";
import { useSongPractice } from "./use-song-practice";
import {
  HIGH_FSHARP_WRITTEN_MIDI,
  SAX_INSTRUMENTS,
  SAX_KEYS,
  SAX_NOTES,
  concertMidi,
  getNoteById,
  getNoteByWrittenMidi,
  getNoteSupport,
  getPrimaryVariant,
  getSupportedNotes,
  writtenMidiToFixedDo,
  writtenMidiToNames,
  type AccidentalPreference,
  type HighFSharpCapability,
  type InstrumentId,
  type SaxCapabilityProfile,
  type SaxNote,
} from "@/lib/sax-data";
import {
  LESSONS,
  LOCAL_PROGRESS_STORAGE_KEY,
  buildPracticeSession,
  completeLessonStep,
  createEmptyLocalProgress,
  diffNotes,
  exportLocalProgressJson,
  getSupportedLessonSteps,
  gradeLeitnerCard,
  isLessonCompleted,
  parseLocalProgress,
  saveLeitnerCard,
  type LocalProgressV2,
  type PracticeQuestion,
  type SelfGrade,
} from "@/lib/learning";
import {
  SAX_SYNTH_CLASSIC_VERSION,
  SAX_SYNTH_VERSION,
  createSaxSynthEngine,
  saxSynthVersionLabel,
  warmUpSaxModel,
  type SaxSynthEngine,
  type SaxSynthMode,
} from "@/lib/sax-synth";
import { DEFAULT_TONE_VOLUME, SETTINGS_REVISION, upgradeSavedSettings } from "@/lib/settings-revision";

type AppMode = "explore" | "learn" | "practice" | "chart" | "song";
type ThemeChoice = "system" | "light" | "dark";
type PracticeKind = "recall" | "recognition";
type ReferenceBasis = "concert" | "written";
type SelectionSource = "keypad" | "previous" | "next" | "lesson" | "practice" | "autoplay" | "chart" | "restore" | "song";

interface AppSettings {
  instrument: InstrumentId;
  accidental: AccidentalPreference;
  view: SaxophoneStageView;
  theme: ThemeChoice;
  highFSharpKey: HighFSharpCapability;
  reducedMotion: boolean;
  haptics: boolean;
  autoTone: boolean;
  /** `model` = SaxTone 3.0 (rendered notes), `classic` = SaxTone 2.0 (real-time oscillators). */
  toneEngine: SaxSynthMode;
  referenceBasis: ReferenceBasis;
  volume: number;
  animationSpeed: "normal" | "slow";
  /**
   * Which generation of defaults these settings were saved with.  A default that changes must also
   * reach browsers that already saved their settings; the loader upgrades older saves once (see
   * `SETTINGS_REVISION`), after which the learner's own choices stay untouched.
   */
  settingsRevision: number;
}

const SETTINGS_KEY = "saxhands.settings.v1";
const LEGACY_PROGRESS_KEY = "saxhands.progress.v1";
const HAPTIC_MS = 10;

const ACCIDENTAL_VALUES = new Set<AccidentalPreference>(["flat", "sharp"]);
const VIEW_VALUES = new Set<SaxophoneStageView>(["player", "mirror"]);
const THEME_VALUES = new Set<ThemeChoice>(["system", "light", "dark"]);
const HIGH_FSHARP_VALUES = new Set<HighFSharpCapability>(["unknown", "yes", "no"]);
const REFERENCE_BASIS_VALUES = new Set<ReferenceBasis>(["concert", "written"]);
const ANIMATION_SPEED_VALUES = new Set<"normal" | "slow">(["normal", "slow"]);

const DEFAULT_SETTINGS: AppSettings = {
  instrument: "alto",
  accidental: "flat",
  view: "player",
  theme: "system",
  highFSharpKey: "unknown",
  reducedMotion: false,
  haptics: false,
  autoTone: true,
  toneEngine: "model",
  referenceBasis: "concert",
  volume: DEFAULT_TONE_VOLUME,
  animationSpeed: "normal",
  settingsRevision: SETTINGS_REVISION,
};

const EMPTY_PROGRESS: LocalProgressV2 = {
  schemaVersion: 2,
  completedStepIds: [],
  lastLessonId: null,
  cards: {},
  updatedAt: "",
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeSavedSettings(raw: unknown): AppSettings {
  if (!isPlainObject(raw)) return DEFAULT_SETTINGS;
  // Saves from older releases get the newer defaults once (the tone that follows the fingering).
  const parsed = upgradeSavedSettings(raw) as Record<string, unknown>;
  const instrument = typeof parsed.instrument === "string" && parsed.instrument in SAX_INSTRUMENTS
    ? (parsed.instrument as InstrumentId)
    : DEFAULT_SETTINGS.instrument;
  const accidental = typeof parsed.accidental === "string" && ACCIDENTAL_VALUES.has(parsed.accidental as AccidentalPreference)
    ? (parsed.accidental as AccidentalPreference)
    : DEFAULT_SETTINGS.accidental;
  const view = typeof parsed.view === "string" && VIEW_VALUES.has(parsed.view as SaxophoneStageView)
    ? (parsed.view as SaxophoneStageView)
    : DEFAULT_SETTINGS.view;
  const theme = typeof parsed.theme === "string" && THEME_VALUES.has(parsed.theme as ThemeChoice)
    ? (parsed.theme as ThemeChoice)
    : DEFAULT_SETTINGS.theme;
  const highFSharpKey = typeof parsed.highFSharpKey === "string" && HIGH_FSHARP_VALUES.has(parsed.highFSharpKey as HighFSharpCapability)
    ? (parsed.highFSharpKey as HighFSharpCapability)
    : DEFAULT_SETTINGS.highFSharpKey;
  const reducedMotion = typeof parsed.reducedMotion === "boolean" ? parsed.reducedMotion : DEFAULT_SETTINGS.reducedMotion;
  const haptics = typeof parsed.haptics === "boolean" ? parsed.haptics : DEFAULT_SETTINGS.haptics;
  const autoTone = typeof parsed.autoTone === "boolean" ? parsed.autoTone : DEFAULT_SETTINGS.autoTone;
  const toneEngine: SaxSynthMode = parsed.toneEngine === "classic" ? "classic" : "model";
  const referenceBasis = typeof parsed.referenceBasis === "string" && REFERENCE_BASIS_VALUES.has(parsed.referenceBasis as ReferenceBasis)
    ? (parsed.referenceBasis as ReferenceBasis)
    : DEFAULT_SETTINGS.referenceBasis;
  const volume = typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
    ? Math.min(1, Math.max(0, parsed.volume))
    : DEFAULT_SETTINGS.volume;
  const animationSpeed = typeof parsed.animationSpeed === "string" && ANIMATION_SPEED_VALUES.has(parsed.animationSpeed as "normal" | "slow")
    ? (parsed.animationSpeed as "normal" | "slow")
    : DEFAULT_SETTINGS.animationSpeed;
  const settingsRevision = typeof parsed.settingsRevision === "number" && Number.isFinite(parsed.settingsRevision)
    ? parsed.settingsRevision
    : SETTINGS_REVISION;

  return {
    instrument,
    accidental,
    view,
    theme,
    highFSharpKey,
    reducedMotion,
    haptics,
    autoTone,
    toneEngine,
    referenceBasis,
    volume,
    animationSpeed,
    settingsRevision,
  };
}

const PAD_DEFINITIONS = [
  { pitchClass: 0, token: "1", sharp: "도 · C", flat: "도 · C", code: "Digit1" },
  { pitchClass: 1, token: "#1", sharp: "도♯ · C♯", flat: "레♭ · D♭", code: "Shift+Digit1" },
  { pitchClass: 2, token: "2", sharp: "레 · D", flat: "레 · D", code: "Digit2" },
  { pitchClass: 3, token: "#2", sharp: "레♯ · D♯", flat: "미♭ · E♭", code: "Shift+Digit2" },
  { pitchClass: 4, token: "3", sharp: "미 · E", flat: "미 · E", code: "Digit3" },
  { pitchClass: 5, token: "4", sharp: "파 · F", flat: "파 · F", code: "Digit4" },
  { pitchClass: 6, token: "#4", sharp: "파♯ · F♯", flat: "솔♭ · G♭", code: "Shift+Digit4" },
  { pitchClass: 7, token: "5", sharp: "솔 · G", flat: "솔 · G", code: "Digit5" },
  { pitchClass: 8, token: "#5", sharp: "솔♯ · G♯", flat: "라♭ · A♭", code: "Shift+Digit5" },
  { pitchClass: 9, token: "6", sharp: "라 · A", flat: "라 · A", code: "Digit6" },
  { pitchClass: 10, token: "#6", sharp: "라♯ · A♯", flat: "시♭ · B♭", code: "Shift+Digit6" },
  { pitchClass: 11, token: "7", sharp: "시 · B", flat: "시 · B", code: "Digit7" },
] as const;

const KEY_KOREAN: Record<string, string> = {
  ok: "왼손 엄지 옥타브 키",
  pD: "왼손 검지 palm D",
  pEb: "왼손 중지 palm E♭",
  pF: "왼손 약지 palm F",
  frontF: "왼손 검지 front F",
  lh1: "왼손 검지 첫 번째 진주키",
  bis: "왼손 검지 bis B♭",
  lh2: "왼손 중지 두 번째 진주키",
  lh3: "왼손 약지 세 번째 진주키",
  gSharp: "왼손 새끼손가락 G♯",
  lowCSharp: "왼손 새끼손가락 low C♯",
  lowB: "왼손 새끼손가락 low B",
  lowBb: "왼손 새끼손가락 low B♭",
  sideE: "오른손 검지 side E",
  sideC: "오른손 검지 side C",
  sideBb: "오른손 검지 side B♭",
  highFSharp: "오른손 중지 high F♯",
  rh1: "오른손 검지 첫 번째 진주키",
  altFSharp: "오른손 검지 trill F♯",
  rh2: "오른손 중지 두 번째 진주키",
  rh3: "오른손 약지 세 번째 진주키",
  lowEb: "오른손 새끼손가락 low E♭",
  lowC: "오른손 새끼손가락 low C",
};

function pressedKeys(note: SaxNote): readonly string[] {
  return getPrimaryVariant(note).pressedKeyIds;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.matches("input, textarea, select, [contenteditable='true']") || Boolean(target.closest("[role='dialog']"));
}

/** Speaker glyph of the sound button: waves when the tone follows the fingering, a cross when it does not. */
function SoundIcon({ on }: { on: boolean }) {
  return (
    <svg className="tb-icon tb-icon-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path d="M4 9.5v5h3.6l4.4 4v-13l-4.4 4H4z" fill="currentColor" />
      <path
        d={on ? "M15.6 8.6a4.6 4.6 0 0 1 0 6.8M18.2 6a8.4 8.4 0 0 1 0 12" : "M16 9.5l5 5m0-5l-5 5"}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SaxHandsApp() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsReady, setSettingsReady] = useState(false);
  const [progress, setProgress] = useState<LocalProgressV2>(EMPTY_PROGRESS);
  const [mode, setMode] = useState<AppMode>("explore");
  const [selectedMidi, setSelectedMidi] = useState(67);
  const [selectedOctave, setSelectedOctave] = useState(4);
  const [previousPressed, setPreviousPressed] = useState<readonly string[]>([]);
  const [replayToken, setReplayToken] = useState(0);
  const [replaySpeedOverride, setReplaySpeedOverride] = useState<"slow" | null>(null);
  const [autoplay, setAutoplay] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("G4 운지를 표시했습니다.");
  const [toast, setToast] = useState("");
  const [online, setOnline] = useState(true);
  const [offlineReady, setOfflineReady] = useState(false);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [lessonIndex, setLessonIndex] = useState(0);
  const [lessonStep, setLessonStep] = useState(0);
  const [practiceKind, setPracticeKind] = useState<PracticeKind>("recall");
  const [practiceQuestions, setPracticeQuestions] = useState<PracticeQuestion[]>([]);
  const [practiceIndex, setPracticeIndex] = useState(0);
  const [practiceRevealed, setPracticeRevealed] = useState(false);
  const [practiceSelected, setPracticeSelected] = useState<number | null>(null);
  const [chartSearch, setChartSearch] = useState("");

  const appContentRef = useRef<HTMLDivElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsPanelRef = useRef<HTMLElement>(null);
  const settingsCloseRef = useRef<HTMLButtonElement>(null);
  const currentPressedRef = useRef<readonly string[]>(pressedKeys(SAX_NOTES.find((note) => note.writtenMidi === 67) ?? SAX_NOTES[0]));
  const synthRef = useRef<SaxSynthEngine | null>(null);
  const toneEngineRef = useRef<SaxSynthMode>(DEFAULT_SETTINGS.toneEngine);
  const volumeRef = useRef(DEFAULT_SETTINGS.volume);
  const autoToneRef = useRef(DEFAULT_SETTINGS.autoTone);
  const practiceAudioProtectedRef = useRef(false);
  const playRequestIdRef = useRef(0);
  const autoToneTimerRef = useRef<number | null>(null);
  const practiceSessionCountRef = useRef(0);
  const requeuedNoteIdsRef = useRef<Set<string>>(new Set());
  const refreshingForUpdateRef = useRef(false);

  const capabilityProfile = useMemo<SaxCapabilityProfile>(
    () => ({ highFSharpKey: settings.highFSharpKey }),
    [settings.highFSharpKey],
  );
  const supportedNotes = useMemo(() => getSupportedNotes(capabilityProfile), [capabilityProfile]);
  const currentNote = getNoteByWrittenMidi(selectedMidi) ?? SAX_NOTES[0];
  const currentPressed = pressedKeys(currentNote);
  const soundingMidi = concertMidi(currentNote.writtenMidi, settings.instrument);
  const soundingNames = writtenMidiToNames(soundingMidi, settings.accidental);
  const instrument = SAX_INSTRUMENTS[settings.instrument];
  const currentLesson = LESSONS[lessonIndex];
  const supportedLessonSteps = useMemo(
    () => getSupportedLessonSteps(currentLesson, capabilityProfile),
    [capabilityProfile, currentLesson],
  );
  const safeLessonStep = Math.min(lessonStep, Math.max(0, supportedLessonSteps.length - 1));
  const currentLessonStep = supportedLessonSteps[safeLessonStep];
  const lessonNote = (currentLessonStep ? getNoteById(currentLessonStep.noteId) : undefined) ?? currentNote;
  const lessonPreviousNote = currentLessonStep?.previousNoteId ? getNoteById(currentLessonStep.previousNoteId) ?? null : null;
  const currentPracticeQuestion = practiceQuestions[practiceIndex] ?? null;
  const practiceAnswerNote = currentPracticeQuestion ? getNoteById(currentPracticeQuestion.answerNoteId) : undefined;
  const practiceAnswerMidi = practiceAnswerNote?.writtenMidi ?? selectedMidi;
  const practiceDone = practiceQuestions.length > 0 && practiceIndex >= practiceQuestions.length;
  const recognitionProtected = mode === "practice" && practiceKind === "recognition" && !practiceRevealed && !practiceDone && Boolean(currentPracticeQuestion);
  const recallProtected = mode === "practice" && practiceKind === "recall" && !practiceRevealed && !practiceDone && Boolean(currentPracticeQuestion);
  const practiceAudioProtected = recognitionProtected || recallProtected;
  const answerVisibility: AnswerVisibility = recallProtected
    ? "recall-hidden"
    : recognitionProtected
      ? "recognition-blind"
      : "full";

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const savedSettings = window.localStorage.getItem(SETTINGS_KEY);
        if (savedSettings) {
          const parsedRaw: unknown = JSON.parse(savedSettings);
          if (isPlainObject(parsedRaw)) {
            setSettings(sanitizeSavedSettings(parsedRaw));
          } else {
            setToast("저장된 설정을 읽지 못해 안전한 기본값으로 시작했습니다.");
          }
        }
        else if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          setSettings((current) => ({ ...current, reducedMotion: true }));
        }
        const savedProgressV2 = window.localStorage.getItem(LOCAL_PROGRESS_STORAGE_KEY);
        const rawProgress = savedProgressV2 ?? window.localStorage.getItem(LEGACY_PROGRESS_KEY);
        if (rawProgress) {
          const migrated = parseLocalProgress(rawProgress);
          setProgress(migrated.progress);
          if (migrated.status === "reset" && migrated.warningsKo[0]) {
            setToast(migrated.warningsKo[0]);
          }
        }
      } catch {
        setToast("저장된 설정을 읽지 못해 안전한 기본값으로 시작했습니다.");
      } finally {
        setSettingsReady(true);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const darkActive = settings.theme === "dark" || (settings.theme === "system" && systemDark);

  useEffect(() => {
    if (!settingsReady) return;
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore quota or storage restrictions in private browsing.
    }
    document.documentElement.dataset.theme = settings.theme;
    const themeColor = darkActive ? "#171b1a" : "#f4efdf";
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.setAttribute("content", themeColor);
    });
  }, [darkActive, settings, settingsReady]);

  useEffect(() => {
    if (!settingsReady) return;
    try {
      window.localStorage.setItem(LOCAL_PROGRESS_STORAGE_KEY, JSON.stringify(progress));
    } catch {
      // Ignore quota or storage restrictions in private browsing.
    }
  }, [progress, settingsReady]);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    let cancelled = false;
    let registration: ServiceWorkerRegistration | undefined;
    let updateFoundHandler: (() => void) | undefined;
    const controllerChangeHandler = () => {
      if (refreshingForUpdateRef.current) return;
      refreshingForUpdateRef.current = true;
      window.location.reload();
    };

    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", controllerChangeHandler);
      navigator.serviceWorker.register("/sw.js").then((registered) => {
        if (cancelled) return;
        registration = registered;
        const watchInstallingWorker = () => {
          const installing = registered.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              setWaitingWorker(installing);
              setAnnouncement("SaxHands 새 버전을 설치할 수 있습니다.");
            }
          });
        };
        updateFoundHandler = watchInstallingWorker;
        registered.addEventListener("updatefound", watchInstallingWorker);
        if (registered.waiting && navigator.serviceWorker.controller) setWaitingWorker(registered.waiting);
        navigator.serviceWorker.ready.then(() => {
          if (!cancelled) setOfflineReady(true);
        });
      }).catch(() => setOfflineReady(false));
    }
    return () => {
      cancelled = true;
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      navigator.serviceWorker?.removeEventListener("controllerchange", controllerChangeHandler);
      if (registration && updateFoundHandler) registration.removeEventListener("updatefound", updateFoundHandler);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const getOrCreateSynth = useCallback(() => {
    if (!synthRef.current) {
      synthRef.current = createSaxSynthEngine({
        mode: toneEngineRef.current,
        initialVolume: volumeRef.current,
        // The longest note of the song tab (four beats at half speed) lasts 4.8 s.
        maxNoteSeconds: 5,
      });
    }
    return synthRef.current;
  }, []);
  const peekSynth = useCallback(() => synthRef.current, []);

  /** Pitch, instrument and length of the tone that belongs to a written (fingered) note. */
  const toneNote = useCallback(
    (writtenMidi: number) => ({
      midi: settings.referenceBasis === "concert" ? concertMidi(writtenMidi, settings.instrument) : writtenMidi,
      instrument: settings.instrument,
      duration: settings.animationSpeed === "slow" ? 1.72 : 1.42,
    }),
    [settings.animationSpeed, settings.instrument, settings.referenceBasis],
  );

  const stopVoices = useCallback(() => {
    playRequestIdRef.current += 1;
    if (autoToneTimerRef.current !== null) {
      window.clearTimeout(autoToneTimerRef.current);
      autoToneTimerRef.current = null;
    }
    synthRef.current?.stopAll();
  }, []);

  const playTone = useCallback(
    async (writtenMidi: number, options?: { fromAutoTone?: boolean }) => {
      const fromAutoTone = options?.fromAutoTone === true;
      const requestId = (playRequestIdRef.current += 1);
      if (volumeRef.current <= 0) {
        synthRef.current?.setVolume(0);
        return;
      }
      const synth = getOrCreateSynth();
      if (!synth) {
        if (!fromAutoTone) setToast("이 브라우저에서는 색소폰 합성음을 재생할 수 없습니다.");
        return;
      }
      synth.setMode(settings.toneEngine);
      synth.setVolume(volumeRef.current);
      const running = await synth.ensureRunning();
      if (requestId !== playRequestIdRef.current || document.hidden) return;
      if (fromAutoTone && (!autoToneRef.current || practiceAudioProtectedRef.current)) return;
      if (!running) {
        if (!fromAutoTone) setToast("브라우저의 오디오 재생 허용 후 다시 눌러 주세요.");
        return;
      }
      if (volumeRef.current <= 0) {
        synth.setVolume(0);
        return;
      }
      try {
        synth.stopAll();
        synth.play(toneNote(writtenMidi));
      } catch {
        synth.stopAll();
        if (!fromAutoTone) setToast("오디오 장치를 준비하지 못했습니다. 잠시 후 다시 눌러 주세요.");
      }
    },
    [getOrCreateSynth, settings.toneEngine, toneNote],
  );

  /**
   * Lets the tone of a note start with the hand movement: the note is prepared while the hand moves and
   * sounds when the hand arrives.  Every change of fingering uses it, and so does the answer of a
   * practice question once it is shown.
   */
  const scheduleAutoTone = useCallback(
    (midi: number) => {
      if (autoToneTimerRef.current !== null) {
        window.clearTimeout(autoToneTimerRef.current);
        autoToneTimerRef.current = null;
      }
      if (volumeRef.current > 0) {
        const synth = getOrCreateSynth();
        if (synth) {
          synth.setMode(settings.toneEngine);
          synth.setVolume(volumeRef.current);
          void synth.ensureRunning();
          // SaxTone 3.0 computes the note in small slices while the hand moves, so the tone starts on time.
          void synth.prepare(toneNote(midi));
        }
      }
      autoToneTimerRef.current = window.setTimeout(() => {
        autoToneTimerRef.current = null;
        void playTone(midi, { fromAutoTone: true });
      }, settings.reducedMotion ? 0 : settings.animationSpeed === "slow" ? 620 : 430);
    },
    [getOrCreateSynth, playTone, settings.animationSpeed, settings.reducedMotion, settings.toneEngine, toneNote],
  );

  const selectNote = useCallback(
    (
      midi: number,
      source: SelectionSource,
      practiceKindOverride?: PracticeKind,
      profileOverride?: SaxCapabilityProfile,
      /** `quiet` (song playback) only moves the hands: no announcement, vibration, tone or preparation. */
      options?: { quiet?: boolean; spelling?: AccidentalPreference },
    ) => {
      const note = getNoteByWrittenMidi(midi);
      if (!note) return false;
      const effectiveProfile = profileOverride ?? capabilityProfile;
      const support = getNoteSupport(note, effectiveProfile);
      if (!support.supported) {
        setToast(effectiveProfile.highFSharpKey === "no" ? "이 악기 설정에서는 High F♯ 키가 필요한 F♯6을 사용할 수 없습니다." : "F♯6을 보려면 악기에 High F♯ 키가 있는지 설정에서 확인해 주세요.");
        return false;
      }
      setPreviousPressed([...currentPressedRef.current]);
      const nextPressed = pressedKeys(note);
      currentPressedRef.current = nextPressed;
      setSelectedMidi(midi);
      setSelectedOctave(Math.floor(midi / 12) - 1);
      setReplaySpeedOverride(null);
      if (source !== "autoplay") setAutoplay(false);
      if (options?.quiet) return true;
      const name = writtenMidiToNames(midi, options?.spelling ?? settings.accidental).display;
      const isPractice = source === "practice";
      if (isPractice) {
        const effectiveKind = practiceKindOverride ?? practiceKind;
        setAnnouncement(
          effectiveKind === "recognition"
            ? "새 손 모양 인식 문제입니다. 손가락과 눌린 키를 보고 음을 고르세요."
            : `${name}, ${writtenMidiToFixedDo(midi)} 운지 회상 문제입니다. 먼저 손 모양을 떠올려 보세요.`,
        );
      } else {
        setAnnouncement(`${name}, ${writtenMidiToFixedDo(midi)} 운지를 표시했습니다.`);
      }
      if (settings.haptics) navigator.vibrate?.(HAPTIC_MS);
      if (autoToneTimerRef.current !== null) {
        window.clearTimeout(autoToneTimerRef.current);
        autoToneTimerRef.current = null;
      }
      // A practice question does not give its answer away: the tone follows once the answer is shown.
      if (settings.autoTone && !isPractice && !practiceAudioProtected) {
        scheduleAutoTone(midi);
      } else if (synthRef.current && settings.volume > 0 && !isPractice && !practiceAudioProtected) {
        // The learner has used sound before: have the note ready for the listen button as well.
        void synthRef.current.prepare(toneNote(midi));
      }
      return true;
    },
    [capabilityProfile, practiceAudioProtected, practiceKind, scheduleAutoTone, settings.accidental, settings.autoTone, settings.haptics, settings.volume, toneNote],
  );

  const selectSongNote = useCallback(
    (midi: number, options: { quiet: boolean; spelling: AccidentalPreference }) => {
      selectNote(midi, "song", undefined, undefined, options);
    },
    [selectNote],
  );
  const song = useSongPractice({
    active: mode === "song" && settingsReady,
    selectNote: selectSongNote,
    getOrCreateSynth,
    peekSynth,
    toneNote,
    playTone,
    stopVoices,
    setToast,
    autoTone: settings.autoTone,
    volume: settings.volume,
    toneEngine: settings.toneEngine,
    reducedMotion: settings.reducedMotion,
    animationSpeed: settings.animationSpeed,
  });
  const { stop: stopSong, onKeyDown: onSongKeyDown } = song;
  // A song is spelled in its own key; everywhere else the setting decides.
  const spelling = mode === "song" ? song.entry.setup.spelling : settings.accidental;
  const writtenNames = writtenMidiToNames(currentNote.writtenMidi, spelling);

  /** Switches the tone that follows the fingering on or off (the sound button in the playback row and the setting). */
  const changeAutoTone = useCallback(
    (enabled: boolean) => {
      setSettings((current) => ({ ...current, autoTone: enabled }));
      if (!enabled) {
        stopVoices();
        setAnnouncement("운지가 바뀔 때 나던 소리를 껐습니다.");
        return;
      }
      setAnnouncement(`운지가 바뀔 때마다 ${instrument.koreanName} 소리가 납니다.`);
      // Switching the sound on is a tap: it wakes the audio, and the current note is heard once.
      if (practiceAudioProtected) {
        const synth = getOrCreateSynth();
        if (synth) {
          synth.setVolume(settings.volume);
          void synth.ensureRunning();
        }
      } else {
        void playTone(selectedMidi);
      }
    },
    [getOrCreateSynth, instrument.koreanName, playTone, practiceAudioProtected, selectedMidi, settings.volume, stopVoices],
  );

  const moveNote = useCallback(
    (delta: -1 | 1, source: "previous" | "next" | "autoplay") => {
      const index = supportedNotes.findIndex((note) => note.writtenMidi === selectedMidi);
      const start = index < 0 ? 0 : index;
      const next = supportedNotes[(start + delta + supportedNotes.length) % supportedNotes.length];
      if (next) selectNote(next.writtenMidi, source);
    },
    [selectNote, selectedMidi, supportedNotes],
  );

  useEffect(() => {
    if (!autoplay) return;
    const delay = settings.animationSpeed === "slow" ? 1250 : 820;
    const timer = window.setTimeout(() => moveNote(1, "autoplay"), delay);
    return () => window.clearTimeout(timer);
  }, [autoplay, moveNote, selectedMidi, settings.animationSpeed]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        setAutoplay(false);
        stopSong();
        stopVoices();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stopVoices);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stopVoices);
    };
  }, [stopSong, stopVoices]);

  useEffect(() => {
    volumeRef.current = settings.volume;
    synthRef.current?.setVolume(settings.volume);
  }, [settings.volume]);

  useEffect(() => {
    autoToneRef.current = settings.autoTone;
  }, [settings.autoTone]);

  useEffect(() => {
    practiceAudioProtectedRef.current = practiceAudioProtected;
  }, [practiceAudioProtected]);

  useEffect(() => {
    toneEngineRef.current = settings.toneEngine;
    synthRef.current?.setMode(settings.toneEngine);
  }, [settings.toneEngine]);

  useEffect(() => {
    if (settings.toneEngine !== "model") return;
    // The first touch is a good moment to compile the SaxTone 3.0 renderer in the background.
    const warmUp = () => void warmUpSaxModel();
    document.addEventListener("pointerdown", warmUp, { once: true, passive: true });
    return () => document.removeEventListener("pointerdown", warmUp);
  }, [settings.toneEngine]);

  useEffect(() => {
    // Browsers start audio only after a tap or key press, and Safari only when `resume()` runs inside that
    // gesture.  The tone follows the fingering, also while the automatic playback moves on by itself, so
    // the first gesture on the page wakes the audio up; later notes then need no further permission.
    if (!settings.autoTone) return;
    if (synthRef.current?.context.state === "running") return;
    const gestures = ["pointerup", "touchend", "click", "keydown"] as const;
    const stopListening = () => gestures.forEach((name) => document.removeEventListener(name, wake, true));
    function wake() {
      if (synthRef.current?.context.state === "running") {
        stopListening();
        return;
      }
      const synth = getOrCreateSynth();
      if (!synth) {
        stopListening();
        return;
      }
      synth.setVolume(volumeRef.current);
      void synth.ensureRunning().then((running) => {
        if (running) stopListening();
      });
    }
    gestures.forEach((name) => document.addEventListener(name, wake, { capture: true, passive: true }));
    return stopListening;
  }, [getOrCreateSynth, settings.autoTone]);

  useEffect(() => () => {
    if (autoToneTimerRef.current !== null) window.clearTimeout(autoToneTimerRef.current);
    const synth = synthRef.current;
    synthRef.current = null;
    void synth?.dispose();
  }, []);

  const moveLesson = useCallback(
    (delta: -1 | 1) => {
      if (!currentLessonStep) return;
      if (delta === -1) {
        if (safeLessonStep === 0) return;
        const previousIndex = safeLessonStep - 1;
        const previousNote = getNoteById(supportedLessonSteps[previousIndex].noteId);
        setLessonStep(previousIndex);
        if (previousNote) selectNote(previousNote.writtenMidi, "lesson");
        return;
      }
      setProgress((current) => completeLessonStep(current, currentLessonStep.id, currentLesson.id));
      if (safeLessonStep < supportedLessonSteps.length - 1) {
        const nextIndex = safeLessonStep + 1;
        const nextNote = getNoteById(supportedLessonSteps[nextIndex].noteId);
        setLessonStep(nextIndex);
        if (nextNote) selectNote(nextNote.writtenMidi, "lesson");
      } else {
        setToast("레슨을 완료했습니다. 천천히 다시 반복해도 좋아요.");
        setAnnouncement(`${currentLesson.title} 레슨을 완료했습니다.`);
      }
    },
    [currentLesson.id, currentLesson.title, currentLessonStep, safeLessonStep, selectNote, supportedLessonSteps],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey || isEditableTarget(event.target) || settingsOpen) return;
      if (mode === "practice") return;
      if (mode === "song") {
        onSongKeyDown(event);
        return;
      }
      if (mode === "learn") {
        if (event.code === "ArrowLeft") {
          event.preventDefault();
          moveLesson(-1);
        } else if (event.code === "ArrowRight") {
          event.preventDefault();
          moveLesson(1);
        }
        return;
      }
      if (event.code === "ArrowLeft") {
        event.preventDefault();
        moveNote(-1, "previous");
        return;
      }
      if (event.code === "ArrowRight") {
        event.preventDefault();
        moveNote(1, "next");
        return;
      }
      if (event.code === "BracketLeft" || event.code === "BracketRight") {
        const nextOctave = Math.min(6, Math.max(3, selectedOctave + (event.code === "BracketLeft" ? -1 : 1)));
        if (nextOctave !== selectedOctave) {
          event.preventDefault();
          setSelectedOctave(nextOctave);
        }
        return;
      }
      const digit = Number(event.code.replace("Digit", ""));
      if (!Number.isInteger(digit) || digit < 1 || digit > 7) return;
      const naturalPitchClasses: Record<number, number> = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11 };
      const accidentalPitchClasses: Record<number, number> = { 1: 1, 2: 3, 4: 6, 5: 8, 6: 10 };
      const pitchClass = event.shiftKey ? accidentalPitchClasses[digit] : naturalPitchClasses[digit];
      if (pitchClass === undefined) return;
      const midi = 12 * (selectedOctave + 1) + pitchClass;
      if (getNoteByWrittenMidi(midi)) {
        event.preventDefault();
        selectNote(midi, "keypad");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, moveLesson, moveNote, onSongKeyDown, selectNote, selectedOctave, settingsOpen]);

  useEffect(() => {
    const content = appContentRef.current;
    if (settingsOpen) {
      content?.setAttribute("inert", "");
      settingsCloseRef.current?.focus();
    } else {
      content?.removeAttribute("inert");
    }
  }, [settingsOpen]);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    window.setTimeout(() => settingsButtonRef.current?.focus(), 0);
  }, []);

  const onSettingsKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeSettings();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = settingsPanelRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), select:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])");
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const openMode = (nextMode: AppMode) => {
    if (mode === "song" && nextMode !== "song") song.close();
    setMode(nextMode);
    setAutoplay(false);
    if (nextMode === "song" && mode !== "song") song.open();
    if (nextMode === "learn") selectNote(lessonNote.writtenMidi, "lesson");
    if (nextMode === "practice") {
      if (practiceQuestions.length === 0) startPractice(practiceKind);
      else if (!practiceDone) selectNote(practiceAnswerMidi, "practice", practiceKind);
    }
  };

  const chooseLesson = (index: number) => {
    const nextSteps = getSupportedLessonSteps(LESSONS[index], capabilityProfile);
    setLessonIndex(index);
    setLessonStep(0);
    const firstNote = nextSteps[0] ? getNoteById(nextSteps[0].noteId) : undefined;
    if (firstNote) selectNote(firstNote.writtenMidi, "lesson");
  };

  const startPractice = useCallback(
    (
      kind: PracticeKind,
      profileOverride?: SaxCapabilityProfile,
      progressOverride?: LocalProgressV2,
    ) => {
      practiceSessionCountRef.current += 1;
      requeuedNoteIdsRef.current = new Set();
      const activeProfile = profileOverride ?? capabilityProfile;
      const activeProgress = progressOverride ?? progress;
      const session = buildPracticeSession(SAX_NOTES, {
        length: 10,
        mode: kind,
        order: "random",
        seed: `${Date.now()}-${practiceSessionCountRef.current}-${kind}`,
        includeUnreviewed: true,
        capabilityProfile: activeProfile,
        dueCards: activeProgress.cards,
      });
      setPracticeKind(kind);
      setPracticeIndex(0);
      setPracticeRevealed(false);
      setPracticeSelected(null);
      if (session.status === "empty") {
        setPracticeQuestions([]);
        return;
      }
      const questions = [...session.questions];
      setPracticeQuestions(questions);
      const firstNote = getNoteById(questions[0].answerNoteId);
      if (firstNote) selectNote(firstNote.writtenMidi, "practice", kind, activeProfile);
    },
    [capabilityProfile, progress, selectNote],
  );

  const changeHighFSharpKey = (nextValue: HighFSharpCapability) => {
    const nextProfile: SaxCapabilityProfile = { highFSharpKey: nextValue };
    setSettings((current) => ({ ...current, highFSharpKey: nextValue }));
    if (nextValue === "yes") return;

    const highFSharpId = `written-${HIGH_FSHARP_WRITTEN_MIDI}`;
    const hasStalePractice = practiceQuestions.slice(practiceIndex).some(
      (question) => question.answerNoteId === highFSharpId || question.choiceNoteIds.includes(highFSharpId),
    );
    if (mode === "practice" && hasStalePractice) {
      startPractice(practiceKind, nextProfile);
      setToast("High F♯ 설정이 바뀌어 F♯6을 제외한 새 연습 세션을 시작했습니다.");
      return;
    }
    if (hasStalePractice) {
      setPracticeQuestions([]);
      setPracticeIndex(0);
      setPracticeRevealed(false);
      setPracticeSelected(null);
    }
    if (mode === "learn") {
      const nextSteps = getSupportedLessonSteps(currentLesson, nextProfile);
      const clampedStep = Math.min(lessonStep, Math.max(0, nextSteps.length - 1));
      if (clampedStep !== lessonStep || selectedMidi === HIGH_FSHARP_WRITTEN_MIDI) {
        setLessonStep(clampedStep);
        const fallbackNote = nextSteps[clampedStep] ? getNoteById(nextSteps[clampedStep].noteId) : undefined;
        if (fallbackNote) selectNote(fallbackNote.writtenMidi, "lesson", undefined, nextProfile);
      }
      return;
    }
    if (selectedMidi === HIGH_FSHARP_WRITTEN_MIDI) {
      selectNote(89, "restore", undefined, nextProfile);
      setToast("High F♯ 설정 변경으로 F6 운지로 이동했습니다.");
    }
  };

  const revealPractice = () => {
    setPracticeRevealed(true);
    setAnnouncement(`${writtenMidiToNames(practiceAnswerMidi, settings.accidental).display} 정답 운지를 공개했습니다.`);
    if (settings.autoTone) scheduleAutoTone(practiceAnswerMidi);
  };

  const chooseRecognition = (midi: number) => {
    setPracticeSelected(midi);
    setPracticeRevealed(true);
    const correct = midi === practiceAnswerMidi;
    setAnnouncement(correct ? "정답입니다. 손가락 변화를 확인하세요." : `다시 확인해 볼 음은 ${writtenMidiToNames(practiceAnswerMidi, settings.accidental).display}입니다.`);
    if (settings.haptics) navigator.vibrate?.(HAPTIC_MS);
    if (settings.autoTone) scheduleAutoTone(practiceAnswerMidi);
  };

  const gradePractice = (grade: SelfGrade) => {
    if (!currentPracticeQuestion) return;
    const noteId = currentPracticeQuestion.answerNoteId;
    const graded = gradeLeitnerCard(noteId, progress.cards[noteId], grade);
    setProgress((current) => saveLeitnerCard(current, graded.card));
    const nextQuestions = [...practiceQuestions];
    if (graded.requeueInCurrentSession && !requeuedNoteIdsRef.current.has(noteId)) {
      requeuedNoteIdsRef.current.add(noteId);
      const insertAt = Math.min(
        nextQuestions.length,
        practiceIndex + 1 + (graded.requeueAfterQuestions ?? 3),
      );
      nextQuestions.splice(insertAt, 0, {
        ...currentPracticeQuestion,
        id: `${currentPracticeQuestion.id}-requeue-${nextQuestions.length}`,
      });
      setPracticeQuestions(nextQuestions);
    }
    const nextIndex = practiceIndex + 1;
    setPracticeIndex(nextIndex);
    setPracticeRevealed(false);
    setPracticeSelected(null);
    if (nextIndex < nextQuestions.length) {
      const nextNote = getNoteById(nextQuestions[nextIndex].answerNoteId);
      if (nextNote) selectNote(nextNote.writtenMidi, "practice", practiceKind);
    } else {
      setAnnouncement("연습 세션을 완료했습니다.");
    }
  };

  const lessonDiff = diffNotes(lessonPreviousNote, lessonNote);
  const addedKeys = lessonDiff.pressedKeyIds;
  const releasedKeys = lessonDiff.releasedKeyIds;
  const practiceChoices = useMemo(
    () => (currentPracticeQuestion?.choiceNoteIds ?? [])
      .map((id) => getNoteById(id)?.writtenMidi)
      .filter((midi): midi is number => midi !== undefined),
    [currentPracticeQuestion],
  );
  const filteredChartNotes = useMemo(() => {
    const query = chartSearch.trim().toLocaleLowerCase("ko");
    if (!query) return SAX_NOTES;
    return SAX_NOTES.filter((note) => {
      const names = writtenMidiToNames(note.writtenMidi, settings.accidental);
      const sharpAscii = names.sharp.replace(/♯/g, "#");
      const flatAscii = names.flat.replace(/♭/g, "b");
      return `${names.display} ${names.ascii} ${names.sharp} ${names.flat} ${sharpAscii} ${flatAscii} ${writtenMidiToFixedDo(note.writtenMidi)} ${note.sourceSeed.short} ${note.sourceSeed.label}`
        .toLocaleLowerCase("ko")
        .includes(query);
    });
  }, [chartSearch, settings.accidental]);

  const stageTitle = recognitionProtected ? "이 손 모양은 어떤 음일까요?" : writtenNames.display;
  const stageFixedDo = recognitionProtected ? "운지 인식 문제" : `${writtenMidiToFixedDo(currentNote.writtenMidi)}${Math.floor(currentNote.writtenMidi / 12) - 1}`;
  const formula = currentPressed.length ? currentPressed.map((key) => KEY_KOREAN[key] ?? key).join(" · ") : "모든 키에서 손가락을 뗀 열린 운지";

  return (
    <>
      <div className="sax-app" data-theme={settings.theme} data-mode={mode}>
        <a className="skip-link" href="#main-content">주요 학습 화면으로 건너뛰기</a>
        <div ref={appContentRef}>
          <header className="app-header">
            <a className="brand" href="#main-content" aria-label="SaxHands 홈">
              <span className="brand-mark" aria-hidden="true">S</span>
              <span className="brand-copy">
                <span className="brand-name">SaxHands</span>
                <span className="brand-tagline">두 손으로 익히는 색소폰 운지</span>
              </span>
            </a>
            <div className="header-actions">
              <label className="sr-only" htmlFor="instrument-quick">색소폰 종류</label>
              <select
                id="instrument-quick"
                className="compact-select"
                value={settings.instrument}
                onChange={(event) => {
                  stopSong();
                  setSettings((current) => ({ ...current, instrument: event.target.value as InstrumentId }));
                }}
              >
                {(Object.keys(SAX_INSTRUMENTS) as InstrumentId[]).map((id) => (
                  <option key={id} value={id}>{SAX_INSTRUMENTS[id].koreanName.replace(" 색소폰", "")}</option>
                ))}
              </select>
              <div className="theme-toggle" role="group" aria-label="화면 모드">
                <button type="button" aria-pressed={!darkActive} aria-label="라이트 모드" title="라이트 모드" onClick={() => setSettings((current) => ({ ...current, theme: "light" }))}>
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4.2" fill="currentColor" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                </button>
                <button type="button" aria-pressed={darkActive} aria-label="다크 모드" title="다크 모드" onClick={() => setSettings((current) => ({ ...current, theme: "dark" }))}>
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M20 14.6A8.2 8.2 0 0 1 9.4 4a8.2 8.2 0 1 0 10.6 10.6z" fill="currentColor" /></svg>
                </button>
              </div>
              <button ref={settingsButtonRef} className="icon-button" type="button" aria-label="설정 열기" onClick={() => {
                stopSong();
                setSettingsOpen(true);
              }}>⚙</button>
            </div>
          </header>

          <main id="main-content" className="app-main">
            <div className="workspace">
              <article className="card stage-card" aria-labelledby="current-note-heading">
                <div className="readout">
                  <div>
                    <p className="eyebrow">{recognitionProtected ? "운지 인식" : "Written pitch · 기보음"}</p>
                    <div className="note-heading">
                      <h1 id="current-note-heading">{stageTitle}</h1>
                      <span className="fixed-do">{stageFixedDo}</span>
                    </div>
                    {!recognitionProtected && (
                      <p className="note-meta">
                        <span>실음 <strong>{soundingNames.display}</strong></span>
                        <span>{instrument.koreanName}</span>
                        <span>누른 키 <strong>{currentPressed.length}</strong>개</span>
                      </p>
                    )}
                  </div>
                  <div className="staff-wrap" aria-hidden={recognitionProtected || recallProtected ? "true" : undefined}>
                    {recognitionProtected || recallProtected ? <span aria-hidden="true">?</span> : <StaffNote writtenMidi={currentNote.writtenMidi} accidentalPreference={spelling} />}
                  </div>
                </div>

                {mode === "song" ? <SongHint song={song} /> : <div className="fingering-summary">
                  <p>{recognitionProtected ? "손가락과 눌린 키를 보고 음을 골라 보세요." : recallProtected ? "먼저 실제 악기로 손 모양을 떠올린 뒤 정답을 확인하세요." : formula}</p>
                  <span className="source-badge">원본 자료 기반</span>
                </div>}

                <div className={answerVisibility === "recall-hidden" ? "stage-hidden" : "stage-shell"}>
                  {answerVisibility === "recall-hidden" ? (
                    <p><strong>운지를 떠올려 보세요</strong>준비가 되면 아래에서 정답을 확인합니다.</p>
                  ) : (
                    <SaxophoneStage
                      note={{ id: currentNote.id, writtenName: writtenNames.display, pressed: currentPressed }}
                      previousPressed={previousPressed}
                      view={settings.view}
                      reducedMotion={settings.reducedMotion}
                      answerVisibility={answerVisibility}
                      replayToken={replayToken}
                      animationSpeed={replaySpeedOverride ?? settings.animationSpeed}
                      nextPressed={mode === "song" ? song.nextPressed : null}
                      fadeMs={mode === "song" ? song.fadeMs : undefined}
                    />
                  )}
                  {answerVisibility !== "recall-hidden" && <span className="stage-caption">{settings.view === "player" ? "연주자 시점" : "거울 시점"} · {settings.reducedMotion ? "정적 전환" : settings.animationSpeed === "slow" ? "느리게" : "보통"}</span>}
                  {mode === "song" && song.beat !== null && <span key={song.beat} className="song-beat" aria-hidden="true">{song.beat}</span>}
                </div>
                {mode === "song" && <SongStrip song={song} />}
              </article>

              <div className="right-column">
                <nav className="bottom-nav" aria-label="학습 모드">
                  {([
                    ["explore", "탐색"],
                    ["learn", "배우기"],
                    ["practice", "연습"],
                    ["chart", "운지표"],
                    ["song", "곡"],
                  ] as const).map(([id, label], index) => (
                    <button key={id} className="nav-button" type="button" data-index={`0${index + 1}`} aria-current={mode === id ? "page" : undefined} onClick={() => openMode(id)}>{label}</button>
                  ))}
                </nav>

                {mode === "song" ? (
                  <SongBar
                    song={song}
                    soundOn={settings.autoTone}
                    soundIcon={<SoundIcon on={settings.autoTone} />}
                    onToggleSound={() => changeAutoTone(!settings.autoTone)}
                  />
                ) : <div className="transport-bar" role="group" aria-label="운지 재생 조작">
                  <button type="button" disabled={practiceAudioProtected} onClick={() => moveNote(-1, "previous")} aria-label="이전 반음">
                    <span className="tb-icon" aria-hidden="true">←</span>
                    <span className="tb-label">이전</span>
                  </button>
                  <button type="button" onClick={() => {
                    setReplaySpeedOverride(null);
                    setReplayToken((token) => token + 1);
                  }}>
                    <span className="tb-icon" aria-hidden="true">↻</span>
                    <span className="tb-label">다시</span>
                  </button>
                  <button
                    type="button"
                    disabled={practiceAudioProtected}
                    onClick={() => void playTone(currentNote.writtenMidi)}
                    aria-label="음색 듣기, 고품질 색소폰 모델링 합성음"
                    title={practiceAudioProtected ? "정답을 확인한 뒤 들을 수 있습니다." : `${instrument.koreanName} 모델링 음색`}
                  >
                    <span className="tb-icon" aria-hidden="true">♪</span>
                    <span className="tb-label">음색 듣기</span>
                  </button>
                  <button type="button" disabled={practiceAudioProtected} aria-pressed={autoplay} onClick={() => setAutoplay((value) => !value)}>
                    <span className="tb-icon" aria-hidden="true">{autoplay ? "■" : "▶"}</span>
                    <span className="tb-label">{autoplay ? "정지" : "재생"}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={settings.autoTone}
                    aria-describedby={settings.autoTone && practiceAudioProtected ? "transport-hint" : undefined}
                    onClick={() => changeAutoTone(!settings.autoTone)}
                    title={settings.autoTone
                      ? practiceAudioProtected
                        ? "문제를 푸는 동안은 정답이 드러나지 않도록 소리를 내지 않습니다. 정답을 확인하면 소리가 납니다."
                        : `운지가 바뀔 때마다 ${instrument.koreanName} 소리가 납니다. 누르면 끕니다.`
                      : "누르면 운지가 바뀔 때마다 색소폰 소리가 납니다."}
                  >
                    <SoundIcon on={settings.autoTone} />
                    <span className="tb-label">{settings.autoTone ? "소리 켜짐" : "소리 꺼짐"}</span>
                  </button>
                  {settings.autoTone && practiceAudioProtected && (
                    <p id="transport-hint" className="transport-hint">정답을 확인하면 소리가 납니다.</p>
                  )}
                </div>}

                <section className="card mode-card" aria-live="off">
                  {mode === "explore" && (
                    <>
                      <header className="panel-header">
                        <div><h2>빠르게 찾기</h2><p>옥타브 한 번, 음 한 번 — 최대 두 번 탭합니다.</p></div>
                        <span className="status-badge">{supportedNotes.length}/33음</span>
                      </header>
                      <div className="octave-control" aria-label="기보 옥타브 선택">
                        {[3, 4, 5, 6].map((octave) => (
                          <button key={octave} type="button" aria-pressed={selectedOctave === octave} onClick={() => setSelectedOctave(octave)}>{octave}</button>
                        ))}
                      </div>
                      <p id="range-help" className="range-help">3옥타브는 B♭·B, 6옥타브는 C~F♯만 있습니다. {settings.highFSharpKey !== "yes" && "F♯6은 High F♯ 키 확인 전 비활성입니다."}</p>
                      <div className="chromatic-pad" aria-describedby="range-help">
                        {PAD_DEFINITIONS.map((pad) => {
                          const midi = 12 * (selectedOctave + 1) + pad.pitchClass;
                          const note = getNoteByWrittenMidi(midi);
                          const support = note ? getNoteSupport(note, capabilityProfile) : null;
                          const disabled = !note || !support?.supported;
                          const label = settings.accidental === "flat" ? pad.flat : pad.sharp;
                          return (
                            <button
                              key={pad.pitchClass}
                              className="pitch-pad"
                              type="button"
                              disabled={disabled}
                              aria-pressed={selectedMidi === midi}
                              aria-label={`${label}, ${selectedOctave}옥타브${disabled ? ", 지원 범위 밖 또는 악기 확인 필요" : ""}`}
                              onClick={() => selectNote(midi, "keypad")}
                            >
                              <span className="pad-token">{pad.token}</span>
                              <span className="pad-name">{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {mode === "learn" && (
                    <div className="lesson-layout">
                      <header className="panel-header">
                        <div><h2>변화를 보며 배우기</h2><p>여섯 레슨을 작은 손가락 변화로 나눴습니다.</p></div>
                        <span className="status-badge">콘텐츠 검수 중</span>
                      </header>
                      <div className="lesson-list" aria-label="레슨 선택">
                        {LESSONS.map((lesson, index) => (
                          <button key={lesson.id} className="lesson-chip" type="button" aria-pressed={lessonIndex === index} onClick={() => chooseLesson(index)}>{index + 1}. {lesson.title}{isLessonCompleted(lesson, progress.completedStepIds, capabilityProfile) ? " ✓" : ""}</button>
                        ))}
                      </div>
                      <article className="lesson-body">
                        <progress className="lesson-progress" max={Math.max(1, supportedLessonSteps.length)} value={safeLessonStep + 1}>{safeLessonStep + 1}/{supportedLessonSteps.length}</progress>
                        <p className="eyebrow">레슨 {lessonIndex + 1} · {safeLessonStep + 1}/{supportedLessonSteps.length}</p>
                        <h3 className="lesson-title">{currentLessonStep?.title ?? currentLesson.title}</h3>
                        <p className="lesson-copy">{currentLessonStep?.explanationKo ?? currentLesson.summaryKo}</p>
                        <ul className="change-list">
                          {addedKeys.map((key) => <li key={`add-${key}`}><span className="change-dot" />누르기 · {KEY_KOREAN[key] ?? key}</li>)}
                          {releasedKeys.map((key) => <li key={`release-${key}`}><span className="change-dot" />떼기 · {KEY_KOREAN[key] ?? key}</li>)}
                          {!addedKeys.length && !releasedKeys.length && <li><span className="change-dot" />기준 자세를 편안하게 확인합니다.</li>}
                        </ul>
                        {currentLesson.id === "lesson-palm-high" && settings.highFSharpKey !== "yes" && safeLessonStep === supportedLessonSteps.length - 1 && (
                          <p className="feedback">High F♯ 키가 있는 악기는 설정에서 해당 옵션을 켜면 F♯6 단계까지 학습할 수 있습니다.</p>
                        )}
                        <div className="inline-actions">
                          <button className="secondary-button" type="button" disabled={safeLessonStep === 0} onClick={() => moveLesson(-1)}>이전 단계</button>
                          <button className="secondary-button" type="button" onClick={() => {
                            setReplaySpeedOverride("slow");
                            setReplayToken((token) => token + 1);
                          }}>느리게 다시</button>
                          <button className="primary-button" type="button" onClick={() => moveLesson(1)}>{safeLessonStep === supportedLessonSteps.length - 1 ? "레슨 완료" : "다음 단계"}</button>
                        </div>
                      </article>
                    </div>
                  )}

                  {mode === "practice" && (
                    <div className="practice-layout">
                      <header className="panel-header">
                        <div><h2>부담 없이 회상하기</h2><p>정답을 보기 전 손 모양을 먼저 떠올립니다.</p></div>
                        <span className="status-badge">seed · {practiceQuestions.length ? Math.min(practiceIndex + 1, practiceQuestions.length) : 0}/{practiceQuestions.length || 10}</span>
                      </header>
                      <div className="segmented" aria-label="문제 유형">
                        <button type="button" aria-pressed={practiceKind === "recall"} onClick={() => startPractice("recall")}>운지 회상</button>
                        <button type="button" aria-pressed={practiceKind === "recognition"} onClick={() => startPractice("recognition")}>손 모양 인식</button>
                      </div>
                      {practiceDone ? (
                        <article className="practice-card">
                          <div className="practice-prompt"><div><span className="practice-note">완료</span><p className="practice-copy">{practiceQuestions.length}문제를 끝냈습니다. 숙련도를 단정하지 않고, 다시 볼 음을 다음 세션에 섞어 드려요.</p></div></div>
                          <button className="primary-button" type="button" onClick={() => startPractice(practiceKind)}>새 10문제 시작</button>
                        </article>
                      ) : practiceQuestions.length === 0 ? (
                        <article className="practice-card"><p className="practice-copy">현재 악기 설정에서 출제할 음이 없습니다. High F♯ 설정 또는 음역을 확인해 주세요.</p></article>
                      ) : (
                        <article className="practice-card">
                          {practiceKind === "recall" ? (
                            <div className="practice-prompt"><div><span className="practice-note">{writtenMidiToNames(practiceAnswerMidi, settings.accidental).display}</span><p className="practice-copy">{writtenMidiToFixedDo(practiceAnswerMidi)} 운지를 악기로 먼저 만들어 보세요.</p></div></div>
                          ) : (
                            <p className="practice-copy">위 손 모양과 눌린 키를 보고 같은 음을 고르세요. 화면 읽기에서도 정답 음명은 제출 전까지 숨겨집니다.</p>
                          )}
                          {!practiceRevealed && practiceKind === "recall" && <button className="primary-button" type="button" onClick={revealPractice}>정답 보기</button>}
                          {!practiceRevealed && practiceKind === "recognition" && (
                            <div className="choice-grid">
                              {practiceChoices.map((midi) => <button key={midi} className="choice-button" type="button" onClick={() => chooseRecognition(midi)}>{writtenMidiToNames(midi, settings.accidental).display}</button>)}
                            </div>
                          )}
                          {practiceRevealed && (
                            <>
                              {practiceKind === "recognition" && (
                                <div className="choice-grid">
                                  {practiceChoices.map((midi) => (
                                    <button key={midi} className={`choice-button ${midi === practiceAnswerMidi ? "is-correct" : practiceSelected === midi ? "is-wrong" : ""}`} type="button" disabled>{writtenMidiToNames(midi, settings.accidental).display}{midi === practiceAnswerMidi ? " ✓" : practiceSelected === midi ? " 다시 보기" : ""}</button>
                                  ))}
                                </div>
                              )}
                              <p className="feedback" role="status">정답은 {writtenMidiToNames(practiceAnswerMidi, settings.accidental).display}입니다. 위 운지와 손가락 변화를 천천히 확인하세요.</p>
                              <div className="inline-actions" aria-label="자기평가">
                                <button className="secondary-button" type="button" onClick={() => gradePractice("again")}>다시</button>
                                <button className="secondary-button" type="button" onClick={() => gradePractice("hard")}>어려움</button>
                                <button className="primary-button" type="button" onClick={() => gradePractice("good")}>알겠어요</button>
                              </div>
                            </>
                          )}
                        </article>
                      )}
                    </div>
                  )}

                  {mode === "chart" && (
                    <>
                      <header className="panel-header">
                        <div><h2>전체 운지표</h2><p>B♭3부터 F♯6까지 같은 원본 데이터로 표시합니다.</p></div>
                        <span className="status-badge">33음</span>
                      </header>
                      <div className="chart-toolbar">
                        <label className="sr-only" htmlFor="chart-search">운지표 검색</label>
                        <input id="chart-search" className="search-input" type="search" value={chartSearch} placeholder="음이름·계이름 검색" onChange={(event) => setChartSearch(event.target.value)} />
                        <button className="secondary-button" type="button" onClick={() => window.print()}>인쇄</button>
                      </div>
                      <div className="chart-grid">
                        {filteredChartNotes.map((note) => {
                          const names = writtenMidiToNames(note.writtenMidi, settings.accidental);
                          const supported = getNoteSupport(note, capabilityProfile).supported;
                          return (
                            <button
                              key={note.id}
                              className="chart-card"
                              type="button"
                              onClick={() => {
                                if (selectNote(note.writtenMidi, "chart")) setMode("explore");
                              }}
                            >
                              <span><span className="chart-note">{names.display}</span><span className="chart-meta">{writtenMidiToFixedDo(note.writtenMidi)} · {pressedKeys(note).length}키{supported ? "" : " · 악기 확인 필요"}</span></span>
                              <StaffNote className="staff-note staff-note--compact" writtenMidi={note.writtenMidi} accidentalPreference={settings.accidental} showPitchLabel={false} />
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {mode === "song" && <SongPanel song={song} writtenTone={settings.referenceBasis === "written"} />}
                </section>
              </div>
            </div>
          </main>
        </div>

        {settingsOpen && (
          <div className="settings-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeSettings(); }}>
            <section ref={settingsPanelRef} className="settings-sheet" role="dialog" aria-modal="true" aria-labelledby="settings-title" onKeyDown={onSettingsKeyDown}>
              <header className="settings-header">
                <div><p className="eyebrow">앱 설정</p><h2 id="settings-title">내 악기와 학습 환경</h2></div>
                <button ref={settingsCloseRef} className="icon-button" type="button" aria-label="설정 닫기" onClick={closeSettings}>×</button>
              </header>
              <div className="settings-grid">
                <div className="setting-row"><label htmlFor="setting-instrument">악기<small>운지는 같고 실음만 달라집니다.</small></label><select id="setting-instrument" value={settings.instrument} onChange={(event) => setSettings((current) => ({ ...current, instrument: event.target.value as InstrumentId }))}>{(Object.keys(SAX_INSTRUMENTS) as InstrumentId[]).map((id) => <option key={id} value={id}>{SAX_INSTRUMENTS[id].koreanName}</option>)}</select></div>
                <div className="setting-row"><label htmlFor="setting-high-fsharp">High F♯ 키<small>없음/모름이면 F♯6을 출제하지 않습니다.</small></label><select id="setting-high-fsharp" value={settings.highFSharpKey} onChange={(event) => changeHighFSharpKey(event.target.value as HighFSharpCapability)}><option value="unknown">모름</option><option value="yes">있음</option><option value="no">없음</option></select></div>
                <div className="setting-row"><label htmlFor="setting-spelling">음이름 표기</label><select id="setting-spelling" value={settings.accidental} onChange={(event) => setSettings((current) => ({ ...current, accidental: event.target.value as AccidentalPreference }))}><option value="flat">플랫 우선</option><option value="sharp">샵 우선</option></select></div>
                <div className="setting-row"><label htmlFor="setting-view">손 시점</label><select id="setting-view" value={settings.view} onChange={(event) => setSettings((current) => ({ ...current, view: event.target.value as SaxophoneStageView }))}><option value="player">연주자 시점</option><option value="mirror">거울 시점</option></select></div>
                <div className="setting-row"><label htmlFor="setting-theme">화면 테마</label><select id="setting-theme" value={settings.theme} onChange={(event) => setSettings((current) => ({ ...current, theme: event.target.value as ThemeChoice }))}><option value="system">기기 설정</option><option value="light">라이트</option><option value="dark">다크</option></select></div>
                <div className="setting-row"><span className="setting-label">동작 줄이기<small>애니메이션 없이 최종 자세를 즉시 표시합니다.</small></span><label className="switch"><input type="checkbox" aria-label="동작 줄이기" checked={settings.reducedMotion} onChange={(event) => setSettings((current) => ({ ...current, reducedMotion: event.target.checked }))} /><span /></label></div>
                <div className="setting-row"><label htmlFor="setting-tone-engine">음색 엔진<small>{SAX_SYNTH_VERSION}은 실제 알토 색소폰 녹음을 분석해 맞춘 모델이며, 마음에 들지 않으면 {SAX_SYNTH_CLASSIC_VERSION}으로 되돌릴 수 있습니다.</small></label><select id="setting-tone-engine" value={settings.toneEngine} onChange={(event) => {
                  const toneEngine: SaxSynthMode = event.target.value === "classic" ? "classic" : "model";
                  setSettings((current) => ({ ...current, toneEngine }));
                }}><option value="model">{saxSynthVersionLabel("model")} · 녹음 분석 모델</option><option value="classic">{saxSynthVersionLabel("classic")} · 이전 방식</option></select></div>
                <div className="setting-row"><span className="setting-label">운지가 바뀔 때 소리<small>{saxSynthVersionLabel(settings.toneEngine)} · 고른 악기({instrument.koreanName})의 소리가 납니다. 실제 연주 녹음이 아닌 모델링 합성음입니다. 연습 문제는 정답을 확인한 뒤에 소리가 납니다.</small></span><label className="switch"><input type="checkbox" aria-label="운지가 바뀔 때 소리 재생" checked={settings.autoTone} onChange={(event) => changeAutoTone(event.target.checked)} /><span /></label></div>
                <div className="setting-row"><label htmlFor="setting-tone-basis">기준음 기준</label><select id="setting-tone-basis" value={settings.referenceBasis} onChange={(event) => setSettings((current) => ({ ...current, referenceBasis: event.target.value as ReferenceBasis }))}><option value="concert">실제로 들리는 실음</option><option value="written">악보의 기보음</option></select></div>
                <div className="setting-row"><label htmlFor="setting-volume">음색 음량<small>{Math.round(settings.volume * 100)}% · 0%에서는 완전히 음소거됩니다.</small></label><input id="setting-volume" type="range" min="0" max="1" step="0.01" value={settings.volume} aria-valuetext={`${Math.round(settings.volume * 100)}퍼센트`} onChange={(event) => setSettings((current) => ({ ...current, volume: Number(event.target.value) }))} /></div>
                <div className="setting-row"><span className="setting-label">짧은 진동<small>지원 기기에서만 10ms 사용합니다.</small></span><label className="switch"><input type="checkbox" aria-label="짧은 진동 피드백" checked={settings.haptics} onChange={(event) => setSettings((current) => ({ ...current, haptics: event.target.checked }))} /><span /></label></div>
                <div className="setting-row"><label htmlFor="setting-speed">손 이동 속도</label><select id="setting-speed" value={settings.animationSpeed} onChange={(event) => setSettings((current) => ({ ...current, animationSpeed: event.target.value as "normal" | "slow" }))}><option value="normal">보통</option><option value="slow">느리게</option></select></div>
              </div>
              <p className="keyboard-help">키보드 · ←/→ 반음 이동 · [ / ] 옥타브 · 숫자 1~7 자연음 · Shift+1/2/4/5/6 변화음</p>
              <div className="inline-actions">
                <button className="secondary-button" type="button" onClick={() => {
                  const exportable = progress.updatedAt ? progress : { ...progress, updatedAt: new Date().toISOString() };
                  const blob = new Blob([exportLocalProgressJson(exportable)], { type: "application/json" });
                  const url = URL.createObjectURL(blob);
                  const anchor = document.createElement("a");
                  anchor.href = url;
                  anchor.download = "saxhands-progress.json";
                  anchor.click();
                  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}>진도 내보내기</button>
                <button className="danger-button" type="button" onClick={() => {
                  if (window.confirm("저장된 레슨과 연습 진도를 초기화할까요?")) {
                    setProgress(createEmptyLocalProgress());
                    setToast("기기에 저장된 진도를 초기화했습니다.");
                  }
                }}>진도 초기화</button>
              </div>
              <p className="range-help">{online ? `온라인 · ${offlineReady ? "오프라인 사용 준비됨" : "오프라인 사용 준비 중"}` : "오프라인 · 저장된 기능을 사용 중"} · 설정과 진도는 이 기기에만 저장되며 서버로 전송하지 않습니다.</p>
            </section>
          </div>
        )}

        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
        {waitingWorker && (
          <div className="update-toast" role="status" aria-label="앱 업데이트">
            <p><strong>새 버전이 준비됐습니다.</strong><span>현재 연습을 마친 뒤 안전하게 갱신할 수 있습니다.</span></p>
            <button type="button" onClick={() => waitingWorker.postMessage({ type: "SKIP_WAITING" })}>업데이트</button>
            <button type="button" onClick={() => setWaitingWorker(null)}>나중에</button>
          </div>
        )}
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>

      <section className="print-sheet" aria-label="인쇄용 전체 운지표">
        <h1 className="print-title">SaxHands · {instrument.koreanName} 기보 운지표</h1>
        <div className="print-grid">
          {SAX_NOTES.map((note) => (
            <article className="print-card" key={`print-${note.id}`}>
              <h2>{writtenMidiToNames(note.writtenMidi, settings.accidental).display} · {writtenMidiToFixedDo(note.writtenMidi)}</h2>
              <StaffNote className="staff-note" writtenMidi={note.writtenMidi} accidentalPreference={settings.accidental} showPitchLabel={false} />
              <p>실음 {writtenMidiToNames(concertMidi(note.writtenMidi, settings.instrument), settings.accidental).display}</p>
              <p>{pressedKeys(note).map((key) => SAX_KEYS.find((candidate) => candidate.id === key)?.label ?? key).join(" · ") || "Open"}</p>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
