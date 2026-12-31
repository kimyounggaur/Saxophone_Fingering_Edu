"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FINGER_KOREAN } from "./components/saxophone-stage-shared";
import { KEY_CHIP_LABELS } from "@/lib/illustration";
import { getNoteByWrittenMidi, getNoteSupport, getPrimaryVariant, type InstrumentId } from "@/lib/sax-data";
import { FINGER_MAP, type FingerId } from "@/lib/sax-rig";
import type { SaxSynthEngine, SaxSynthMode } from "@/lib/sax-synth";
import {
  countInText,
  fadeSeconds,
  hardSpots,
  playPlan,
  previewText,
  readSong,
  songNoteName,
  soundingSeconds,
  tonesFor,
  type HardSpot,
  type KeyLabel,
  type PlanNote,
  type PlayPlan,
  type Preview,
  type SongRead,
} from "@/lib/song-score";
import { SAX_SONG_SETUP, SONGS, type Song, type SongSetup } from "@/lib/songs";

/** 0 듣기, 1 한 음씩, 2 어려운 곳, 3 따라 연주. */
export type SongStep = 0 | 1 | 2 | 3;
export const SONG_STEP_LABELS = ["듣기", "한 음씩", "어려운 곳", "따라 연주"] as const;
export const SONG_SPEEDS = [0.5, 0.7, 1] as const;

const SONG_STORAGE_KEY = "saxhands.song.v1";
const FIRST_SPEEDS: readonly number[] = [0.7, 1, 0.5, 0.5];

/** Time from "ready" to the first beat. */
const START_MARGIN = 0.2;
/** Notes and clicks are booked this far ahead on the audio clock. */
const BOOK_AHEAD = 0.25;
const TICK_MS = 20;
/** The melody stays behind the learner's own instrument while playing along. */
const GUIDE_LEVEL = 0.45;
/** "준비 중" is shown only when the preparation takes noticeable time. */
const SHOW_PREPARING_AFTER_MS = 80;
/** Browsers may leave `resume()` pending; the hands then move without sound. */
const WAKE_TIMEOUT_MS = 1_000;

const PEARL_KEYS = new Set(["lh1", "lh2", "lh3", "rh1", "rh2", "rh3"]);

const pressedOf = (midi: number): readonly string[] => {
  const note = getNoteByWrittenMidi(midi);
  return note ? getPrimaryVariant(note).pressedKeyIds : [];
};

const labelOf = (keyId: string): KeyLabel => {
  const finger = (FINGER_MAP as Record<string, { finger: FingerId } | undefined>)[keyId]?.finger;
  const [hand, name] = (finger ? FINGER_KOREAN[finger] : "오른손 검지").split(" ");
  return { hand, finger: name, key: PEARL_KEYS.has(keyId) ? undefined : `${KEY_CHIP_LABELS[keyId] ?? keyId} 키` };
};

export interface SongEntry {
  readonly song: Song;
  readonly setup: SongSetup;
  readonly read: SongRead;
  readonly spots: readonly HardSpot[];
  readonly spotKeys: ReadonlySet<string>;
  /** Written pitches the song uses, from low to high. */
  readonly midis: readonly number[];
}

/** Songs that can be read and fingered on every supported saxophone; the others are left out of the list. */
export const SONG_ENTRIES: readonly SongEntry[] = SONGS.flatMap((song) => {
  try {
    const setup = SAX_SONG_SETUP[song.id];
    if (!setup) throw new Error(`${song.title}: 색소폰용 조가 없습니다`);
    const read = readSong(song, setup.tonic);
    const midis = [...new Set(read.notes.map((note) => note.midi))].sort((a, b) => a - b);
    for (const midi of midis) {
      const note = getNoteByWrittenMidi(midi);
      if (!note || !getNoteSupport(note, { highFSharpKey: "unknown" }).supported) throw new Error(`${song.title}: 음 표에 없는 높이입니다 (${midi})`);
    }
    const spots = hardSpots(read, pressedOf);
    return [{ song, setup, read, spots, spotKeys: new Set(spots.map((spot) => spot.key)), midis }];
  } catch (error) {
    console.warn("[SaxHands] 곡을 목록에서 뺐습니다.", error);
    return [];
  }
});

export interface SongPracticeHost {
  readonly active: boolean;
  /** Shows a note; `quiet` leaves out the tone, the announcement and the vibration. */
  readonly selectNote: (midi: number, options: { readonly quiet: boolean; readonly spelling: "sharp" | "flat" }) => void;
  readonly getOrCreateSynth: () => SaxSynthEngine | null;
  /** The engine when it exists already; asking does not create one. */
  readonly peekSynth: () => SaxSynthEngine | null;
  readonly toneNote: (writtenMidi: number) => { readonly midi: number; readonly instrument: InstrumentId; readonly duration: number };
  readonly playTone: (writtenMidi: number) => Promise<void>;
  readonly stopVoices: () => void;
  readonly setToast: (text: string) => void;
  readonly autoTone: boolean;
  readonly volume: number;
  readonly toneEngine: SaxSynthMode;
  readonly reducedMotion: boolean;
  readonly animationSpeed: "normal" | "slow";
}

type Phase = "idle" | "preparing" | "counting" | "playing";

interface RunRequest {
  readonly speed: number;
  readonly loopLine: boolean;
  /** Beats of count-in, 0 for none. */
  readonly count: number;
  /** Goes on from the current note after a change of speed. */
  readonly resume?: boolean;
}

function runsOnAudioClock(synth: SaxSynthEngine | null): Promise<boolean> {
  if (!synth) return Promise.resolve(false);
  return Promise.race([
    synth.ensureRunning(),
    new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), WAKE_TIMEOUT_MS)),
  ]);
}

/**
 * State and timing of the song tab.
 *
 * The beat follows the audio clock: notes are booked a quarter of a second ahead and the screen reads the
 * same clock, so a busy page never delays the beat.  Without sound the page clock takes over.
 */
export function useSongPractice(host: SongPracticeHost) {
  const { active, animationSpeed, autoTone, peekSynth, reducedMotion, setToast, toneEngine, toneNote, volume } = host;
  const [songIndex, setSongIndex] = useState(0);
  const [step, setStep] = useState<SongStep>(0);
  const [index, setIndex] = useState(0);
  const [spotIndex, setSpotIndex] = useState(0);
  const [spotSide, setSpotSide] = useState<0 | 1>(0);
  const [loopLine, setLoopLine] = useState(false);
  const [countIn, setCountIn] = useState(true);
  const [speeds, setSpeeds] = useState<readonly number[]>(FIRST_SPEEDS);
  const [phase, setPhase] = useState<Phase>("idle");
  const [beat, setBeat] = useState<number | null>(null);
  const [fade, setFade] = useState<number | null>(null);

  const entry = SONG_ENTRIES[songIndex] ?? SONG_ENTRIES[0];
  const { read, spots } = entry;
  const spot = step === 2 ? spots[spotIndex] ?? null : null;
  const speed = speeds[step];
  const line = read.notes[index].line;
  const running = phase === "counting" || phase === "playing";

  const hostRef = useRef(host);
  useEffect(() => {
    hostRef.current = host;
  });
  /** Bumps whenever a playback starts or ends; whatever belongs to an older number stops by itself. */
  const runRef = useRef(0);
  const runActiveRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const stageMidiRef = useRef<number | null>(null);
  const requestRef = useRef<RunRequest | null>(null);

  const cancelRun = useCallback(() => {
    runRef.current += 1;
    runActiveRef.current = false;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    hostRef.current.stopVoices();
    setBeat(null);
    return runRef.current;
  }, []);

  const halt = useCallback(() => {
    cancelRun();
    setPhase("idle");
  }, [cancelRun]);

  /** Stops a playback that is on; leaves everything else alone. */
  const stop = useCallback(() => {
    if (runActiveRef.current) halt();
  }, [halt]);

  useEffect(() => () => {
    runRef.current += 1;
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
  }, []);

  useEffect(() => {
    // Read at the same moment as the app's own settings: after the first paint.
    const timer = window.setTimeout(() => {
      try {
        const saved: unknown = JSON.parse(window.localStorage.getItem(SONG_STORAGE_KEY) ?? "null");
        if (typeof saved !== "object" || saved === null) return;
        const { songId, step: savedStep } = saved as { songId?: unknown; step?: unknown };
        const found = SONG_ENTRIES.findIndex((candidate) => candidate.song.id === songId);
        if (found >= 0) setSongIndex(found);
        if (savedStep === 0 || savedStep === 1 || savedStep === 2 || savedStep === 3) setStep(savedStep);
      } catch {
        // Nothing usable was saved: start with the first song.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const remember = (songId: string, nextStep: SongStep) => {
    try {
      window.localStorage.setItem(SONG_STORAGE_KEY, JSON.stringify({ songId, step: nextStep }));
    } catch {
      // Ignore quota or storage restrictions in private browsing.
    }
  };

  /** Puts a note on the stage without a sound.  The same note is not selected twice: the hands would jump. */
  const showNote = (midi: number, spelling: "sharp" | "flat") => {
    if (stageMidiRef.current === midi) return;
    stageMidiRef.current = midi;
    hostRef.current.selectNote(midi, { quiet: true, spelling });
  };

  /** Moves the hands by a tap or a key: the note sounds as everywhere in the app. */
  const soundNote = (midi: number) => {
    if (stageMidiRef.current === midi) {
      if (autoTone) void host.playTone(midi);
      return;
    }
    stageMidiRef.current = midi;
    host.selectNote(midi, { quiet: false, spelling: entry.setup.spelling });
  };

  // ---- what is played

  /**
   * One length per pitch.  It covers the whole song, also when the playback starts in the middle or repeats
   * one line, so that a prepared note is still the right one after a pause.
   */
  const tones = useMemo(
    () => tonesFor(playPlan(read, { index: 0, spot }), 60 / (entry.song.bpm * speed)),
    [entry.song.bpm, read, speed, spot],
  );

  const makePlan = (request: RunRequest): PlayPlan => {
    const last = read.notes[read.notes.length - 1];
    if (request.resume && !request.loopLine && !spot && index === read.notes.length - 1) {
      return { list: [{ midi: last.midi, at: 0, dur: last.dur, index }], beats: last.dur, cycle: false, first: index };
    }
    return playPlan(read, { index, loopLine: request.loopLine, spot });
  };

  const present = (note: PlanNote, side: number) => {
    if (note.index === undefined) setSpotSide(side === 0 ? 0 : 1);
    else setIndex(note.index);
    showNote(note.midi, entry.setup.spelling);
  };

  const begin = async (request: RunRequest) => {
    const run = cancelRun();
    runActiveRef.current = true;
    requestRef.current = request;

    // The first thing inside the tap: phones allow sound only from here.
    const synth = autoTone && volume > 0 ? host.getOrCreateSynth() : null;
    if (synth) {
      synth.setMode(toneEngine);
      synth.setVolume(volume);
    }
    const waking = runsOnAudioClock(synth);

    const plan = makePlan(request);
    const secondsPerBeat = 60 / (entry.song.bpm * request.speed);
    const fadeTime = fadeSeconds(plan, secondsPerBeat, animationSpeed === "slow" ? 0.86 : 0.43);
    const lead = reducedMotion ? 0 : fadeTime;
    setFade(fadeTime);
    present(plan.list[0], 0);
    const preparing = window.setTimeout(() => {
      if (runRef.current === run) setPhase("preparing");
    }, SHOW_PREPARING_AFTER_MS);

    const audible = await waking;
    if (audible && synth) {
      const lengths = tonesFor(playPlan(read, { index: 0, spot }), secondsPerBeat);
      for (const [midi, duration] of lengths) {
        if (runRef.current !== run) break;
        await synth.prepare({ ...toneNote(midi), duration, variant: 0 });
      }
      window.clearTimeout(preparing);
      if (runRef.current === run) play(run, request, plan, secondsPerBeat, lead, { synth, lengths });
      return;
    }
    window.clearTimeout(preparing);
    if (runRef.current !== run) return;
    if (!request.resume) setToast("소리가 꺼져 있어 손 그림만 움직여요.");
    play(run, request, plan, secondsPerBeat, lead, null);
  };

  const play = (
    run: number,
    request: RunRequest,
    plan: PlayPlan,
    secondsPerBeat: number,
    lead: number,
    sound: { readonly synth: SaxSynthEngine; readonly lengths: ReadonlyMap<number, number> } | null,
  ) => {
    const { list } = plan;
    const total = plan.cycle ? Number.POSITIVE_INFINITY : list.length;
    const clock = () => (sound ? sound.synth.context.currentTime : performance.now() / 1000);
    const first = clock() + START_MARGIN + request.count * secondsPerBeat;
    const timeOf = (position: number) =>
      first + (Math.floor(position / list.length) * plan.beats + list[position % list.length].at) * secondsPerBeat;
    const finishAt = first + plan.beats * secondsPerBeat;
    const level = step === 3 ? GUIDE_LEVEL : 1;
    let clicked = 0;
    let booked = 0;
    let shown = 0;
    let shownBeat: number | null = null;
    setPhase(request.count > 0 ? "counting" : "playing");

    const book = (synth: SaxSynthEngine, lengths: ReadonlyMap<number, number>, now: number) => {
      while (clicked < request.count && first - (request.count - clicked) * secondsPerBeat < now + BOOK_AHEAD) {
        synth.click(first - (request.count - clicked) * secondsPerBeat, clicked === 0);
        clicked += 1;
      }
      while (booked < total && timeOf(booked) < now + BOOK_AHEAD) {
        const note = list[booked % list.length];
        const startAt = timeOf(booked);
        const endAt = startAt + soundingSeconds(note.dur * secondsPerBeat);
        // After a long hang of the page a note may be over already: it is left out instead of piling up.
        if (endAt > now + 0.03) {
          synth.play({ ...toneNote(note.midi), duration: lengths.get(note.midi), variant: 0, scheduled: true, startAt, endAt, level });
        }
        booked += 1;
      }
    };

    const tick = () => {
      if (runRef.current !== run) return;
      const now = clock();
      if (sound) {
        if (sound.synth.context.state !== "running") {
          halt();
          return;
        }
        try {
          book(sound.synth, sound.lengths, now);
        } catch {
          halt();
          setToast("오디오 장치를 준비하지 못했습니다. 잠시 후 다시 눌러 주세요.");
          return;
        }
      }
      // What the learner hears now was booked for this time.
      const heard = now - (sound ? sound.synth.outputDelay : 0);
      if (request.count > 0) {
        const counted = heard < first ? Math.floor((heard - first) / secondsPerBeat) + request.count + 1 : 0;
        const nextBeat = counted >= 1 ? counted : null;
        if (nextBeat !== shownBeat) {
          shownBeat = nextBeat;
          setBeat(nextBeat);
        }
      }
      let due = -1;
      while (shown < total && timeOf(shown) - lead <= heard) {
        due = shown;
        shown += 1;
      }
      if (due >= 0) {
        setPhase("playing");
        present(list[due % list.length], due % list.length);
      }
      if (!plan.cycle && heard >= finishAt) {
        halt();
        if (step === 3) {
          const faster = SONG_SPEEDS.find((value) => value > request.speed);
          setToast(faster ? `끝까지 했어요. 다음에는 ${Math.round(faster * 100)}%로 해 봐요.` : "제 빠르기로 끝까지 했어요.");
        }
      }
    };
    timerRef.current = window.setInterval(tick, TICK_MS);
    tick();
  };

  const countBeats = step === 3 && countIn ? entry.song.beats : 0;

  /** Goes on with a new speed or loop setting; the count-in is repeated only while it is still counting. */
  const restart = (change: Partial<RunRequest>) => {
    if (!runActiveRef.current) return;
    const count = phase === "playing" ? 0 : requestRef.current?.count ?? 0;
    void begin({ speed, loopLine: loopLine && step !== 2, count, ...change, resume: true });
  };

  // ---- a quiet preparation in advance, so that the start does not have to wait

  const canPrepare = active && step !== 1 && (step !== 2 || spot !== null) && autoTone && volume > 0 && toneEngine === "model";
  useEffect(() => {
    if (!canPrepare) return;
    const synth = peekSynth();
    if (!synth) return;
    let cancelled = false;
    void (async () => {
      for (const [midi, duration] of tones) {
        if (cancelled) return;
        await synth.prepare({ ...toneNote(midi), duration, variant: 0, mode: "model" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canPrepare, peekSynth, toneNote, tones]);

  // ---- where the learner is

  const currentMidi = spot ? (spotSide === 0 ? spot.a : spot.b) : read.notes[index].midi;
  const [lineFrom, lineTo] = read.lines[line];
  let nextMidi: number | null;
  if (spot) nextMidi = spotSide === 0 ? spot.b : spot.a;
  else if (running && loopLine && step !== 2 && index === lineTo - 1) nextMidi = read.notes[lineFrom].midi;
  else nextMidi = read.notes[index + 1]?.midi ?? null;

  const hint: Preview = useMemo(
    () => (phase === "counting" ? countInText(currentMidi) : previewText(currentMidi, nextMidi, pressedOf, labelOf)),
    [currentMidi, nextMidi, phase],
  );
  const nextPressed = useMemo(
    () => (phase === "counting" || nextMidi === null ? null : pressedOf(nextMidi)),
    [nextMidi, phase],
  );

  const moveTo = (nextIndex: number) => {
    stop();
    setFade(null);
    setIndex(nextIndex);
    soundNote(read.notes[nextIndex].midi);
  };

  const moveNote = (delta: -1 | 1) => {
    if (spot) {
      stop();
      setFade(null);
      const side = spotSide === 0 ? 1 : 0;
      setSpotSide(side);
      soundNote(side === 0 ? spot.a : spot.b);
      return;
    }
    moveTo((index + delta + read.notes.length) % read.notes.length);
  };

  const mainAction = () => {
    if (phase === "preparing") return;
    if (running) halt();
    else if (step === 1) moveNote(1);
    else if (step !== 2 || spot) void begin({ speed, loopLine: loopLine && step !== 2, count: countBeats });
  };

  const settle = (midi: number, spelling: "sharp" | "flat") => {
    halt();
    setFade(null);
    setSpotIndex(0);
    setSpotSide(0);
    showNote(midi, spelling);
  };

  const chooseSong = (nextSong: number) => {
    const next = SONG_ENTRIES[nextSong];
    if (!next || nextSong === songIndex) return;
    setSongIndex(nextSong);
    setIndex(0);
    settle(step === 2 && next.spots[0] ? next.spots[0].a : next.read.notes[0].midi, next.setup.spelling);
    remember(next.song.id, step);
  };

  const chooseStep = (nextStep: SongStep) => {
    if (nextStep === step) return;
    setStep(nextStep);
    settle(nextStep === 2 && spots[0] ? spots[0].a : read.notes[index].midi, entry.setup.spelling);
    remember(entry.song.id, nextStep);
  };

  const chooseSpot = (nextSpot: number) => {
    stop();
    setFade(null);
    setSpotIndex(nextSpot);
    setSpotSide(0);
    soundNote(spots[nextSpot].a);
  };

  const cycleSpeed = () => {
    const nextSpeed = SONG_SPEEDS[(SONG_SPEEDS.findIndex((value) => value === speed) + 1) % SONG_SPEEDS.length];
    setSpeeds((current) => current.map((value, at) => (at === step ? nextSpeed : value)));
    restart({ speed: nextSpeed });
  };

  const toggleLoopLine = () => {
    setLoopLine(!loopLine);
    restart({ loopLine: !loopLine });
  };

  /** Enters the tab: whatever sounded before stops and the current note appears without a sound. */
  const open = () => {
    halt();
    setFade(null);
    stageMidiRef.current = null;
    showNote(currentMidi, entry.setup.spelling);
  };

  const close = () => {
    halt();
    setFade(null);
  };

  const handleKey = (event: KeyboardEvent) => {
    if (event.code === "ArrowLeft" || event.code === "ArrowRight") {
      event.preventDefault();
      moveNote(event.code === "ArrowLeft" ? -1 : 1);
    } else if (event.code === "Escape") {
      if (!runActiveRef.current) return;
      event.preventDefault();
      halt();
    } else if (event.code === "Space") {
      // A focused button or link handles the space bar itself.
      if (event.target instanceof Element && event.target.closest("button, a, summary, [role='button']")) return;
      event.preventDefault();
      if (!event.repeat) mainAction();
    }
  };
  const handleKeyRef = useRef(handleKey);
  useEffect(() => {
    handleKeyRef.current = handleKey;
  });
  const onKeyDown = useCallback((event: KeyboardEvent) => handleKeyRef.current(event), []);

  return {
    entry, songIndex, step, index, line, spot, spotIndex, spotSide, loopLine, countIn, speed,
    phase, running, beat, hint, nextPressed, currentMidi,
    /** Crossfade time of the hands; undefined keeps the stage's own. */
    fadeMs: fade === null ? undefined : Math.round(fade * 1000),
    badge: step === 2 ? "어려운 곳" : `${line + 1}/${read.lines.length}줄`,
    keyNames: entry.midis.map(songNoteName).join(" "),
    open, close, stop, onKeyDown,
    chooseSong, chooseStep, chooseSpot, mainAction, cycleSpeed, toggleLoopLine,
    toggleCountIn: () => setCountIn(!countIn),
    previousNote: () => moveNote(-1),
    moveLine: (delta: -1 | 1) => {
      const target = read.lines[line + delta];
      if (target) moveTo(target[0]);
    },
    listenAgain: () => void host.playTone(currentMidi),
  };
}

export type SongPractice = ReturnType<typeof useSongPractice>;
