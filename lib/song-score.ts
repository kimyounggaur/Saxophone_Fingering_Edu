/**
 * 곡 연습의 계산: 곡 읽기, 두 운지 견주기, 어려운 곳, 재생 계획, 다음 음 안내 문장.
 * 화면과 소리를 모르는 순수한 함수만 둔다. 운지와 손가락 이름은 부르는 쪽이 넘겨준다.
 *
 * 이 파일은 Node 검사가 바로 불러오므로 enum 같은 TypeScript 전용 실행 문법을 쓰지 않고,
 * 다른 파일은 확장자(.ts)를 붙여 불러온다.
 */
import type { Song } from "./songs.ts";

const SOLFEGE = ["도", "도♯", "레", "레♯", "미", "파", "파♯", "솔", "솔♯", "라", "라♯", "시"] as const;
const DEGREE: ReadonlyMap<string, number> = new Map(SOLFEGE.map((name, index) => [name, index]));

export interface ScoreNote {
  /** 기보 미디 번호. */
  readonly midi: number;
  /** 곡 처음부터의 박. */
  readonly beat: number;
  /** 길이(박). */
  readonly dur: number;
  readonly line: number;
  readonly bar: number;
}

export interface SongRead {
  readonly notes: readonly ScoreNote[];
  /** 줄마다 [처음 번호, 끝 다음 번호]. */
  readonly lines: readonly (readonly [number, number])[];
  /** 마디마다 박의 합. */
  readonly bars: readonly number[];
  readonly beats: number;
}

/** 곡을 읽어 음마다의 높이와 때를 돌려준다. 읽을 수 없는 글이 있으면 곡 이름과 그 글을 담아 오류를 낸다. */
export function readSong(song: Song, tonic: number): SongRead {
  const notes: ScoreNote[] = [];
  const lines: [number, number][] = [];
  const bars: number[] = [];
  let beat = 0;
  song.lines.forEach((text, line) => {
    const from = notes.length;
    for (const barText of text.split("|")) {
      let sum = 0;
      for (const token of barText.trim().split(/\s+/)) {
        const [rawName, rawDur] = token.split(":");
        let name = rawName.replace(/\s/g, "");
        let octave = 0;
        while (name.startsWith("낮은")) { octave -= 12; name = name.slice(2); }
        while (name.startsWith("높은")) { octave += 12; name = name.slice(2); }
        const degree = DEGREE.get(name);
        const dur = rawDur === undefined ? 1 : Number(rawDur);
        if (degree === undefined || !(dur > 0)) throw new Error(`${song.title}: 읽을 수 없는 음입니다 (${token})`);
        notes.push({ midi: tonic + degree + octave, beat, dur, line, bar: bars.length });
        beat += dur;
        sum += dur;
      }
      bars.push(sum);
    }
    lines.push([from, notes.length]);
  });
  return { notes, lines, bars, beats: beat };
}

export interface KeyChange {
  readonly press: readonly string[];
  readonly release: readonly string[];
  /** 바뀌는 키의 수. */
  readonly count: number;
  /** 옥타브 키가 바뀌는지. */
  readonly octave: boolean;
}

/** 두 운지(눌린 키 목록) 사이에서 새로 누를 키와 뗄 키. */
export function keyChange(from: readonly string[], to: readonly string[], octaveKey = "ok"): KeyChange {
  const before = new Set(from);
  const after = new Set(to);
  const press = to.filter((key) => !before.has(key));
  const release = from.filter((key) => !after.has(key));
  return { press, release, count: press.length + release.length, octave: before.has(octaveKey) !== after.has(octaveKey) };
}

export interface HardSpot {
  /** 곡에서 먼저 나오는 순서대로의 두 음. */
  readonly a: number;
  readonly b: number;
  /** 방향을 가리지 않는 짝의 이름. 계이름 줄의 표시와 맞춰 볼 때 쓴다. */
  readonly key: string;
  readonly count: number;
  readonly octave: boolean;
  /** 곡에 나오는 횟수(방향 무시). */
  readonly times: number;
}

export const pairKey = (a: number, b: number): string => `${Math.min(a, b)}-${Math.max(a, b)}`;

/** 키가 둘 이상 바뀌는 짝을 많이 바뀌는 순, 자주 나오는 순, 먼저 나오는 순으로 많아야 most개 고른다. */
export function hardSpots(read: SongRead, pressedOf: (midi: number) => readonly string[], most = 3): HardSpot[] {
  const found = new Map<string, HardSpot & { at: number }>();
  for (let index = 1; index < read.notes.length; index += 1) {
    const a = read.notes[index - 1].midi;
    const b = read.notes[index].midi;
    if (a === b) continue;
    const key = pairKey(a, b);
    const seen = found.get(key);
    if (seen) { found.set(key, { ...seen, times: seen.times + 1 }); continue; }
    const change = keyChange(pressedOf(a), pressedOf(b));
    if (change.count >= 2) found.set(key, { a, b, key, count: change.count, octave: change.octave, times: 1, at: index });
  }
  return [...found.values()]
    .sort((x, y) => y.count - x.count || y.times - x.times || x.at - y.at)
    .slice(0, most)
    .map(({ a, b, key, count, octave, times }) => ({ a, b, key, count, octave, times }));
}

export interface PlanNote {
  readonly midi: number;
  /** 이 재생의 처음부터의 박. */
  readonly at: number;
  readonly dur: number;
  /** 곡 안에서의 번호. 어려운 곳 되풀이에는 없다. */
  readonly index?: number;
}

export interface PlayPlan {
  readonly list: readonly PlanNote[];
  /** 한 바퀴의 박 수. */
  readonly beats: number;
  /** 멈출 때까지 되풀이하는지. */
  readonly cycle: boolean;
  /** 시작할 때 화면이 가 있을 음의 번호. */
  readonly first: number;
}

/** 이번에 연주할 음들. 어려운 곳이면 두 음을 2박씩, 줄 반복이면 지금 줄, 아니면 지금 음부터 끝까지. */
export function playPlan(read: SongRead, options: { readonly index: number; readonly loopLine?: boolean; readonly spot?: HardSpot | null }): PlayPlan {
  const { notes, lines } = read;
  if (options.spot) {
    return { list: [options.spot.a, options.spot.b].map((midi, k) => ({ midi, at: k * 2, dur: 2 })), beats: 4, cycle: true, first: options.index };
  }
  let from = options.index;
  let to = notes.length;
  if (options.loopLine) [from, to] = lines[notes[options.index].line];
  else if (from >= notes.length - 1) from = 0;
  const start = notes[from].beat;
  const last = notes[to - 1];
  return {
    list: notes.slice(from, to).map((note, k) => ({ midi: note.midi, at: note.beat - start, dur: note.dur, index: from + k })),
    beats: last.beat + last.dur - start,
    cycle: Boolean(options.loopLine),
    first: from,
  };
}

/** 음 사이의 틈을 뺀, 실제로 소리가 나는 길이(초). */
export function soundingSeconds(noteSeconds: number): number {
  return noteSeconds - Math.min(0.08, noteSeconds * 0.18);
}

/** 미리 계산해 둘 음의 길이(초). 이 가운데 실제 길이보다 짧지 않은 첫 값을 쓴다. */
export const TONE_LENGTHS = [0.72, 1.42, 2.4, 3.2, 5] as const;

export function toneLength(seconds: number): number {
  return TONE_LENGTHS.find((length) => length >= seconds) ?? TONE_LENGTHS[TONE_LENGTHS.length - 1];
}

/** 이 재생에서 음높이마다 준비할 길이: 그 음이 가장 길게 나는 때에 맞춘다. */
export function tonesFor(plan: PlayPlan, secondsPerBeat: number): Map<number, number> {
  const longest = new Map<number, number>();
  for (const note of plan.list) {
    const seconds = soundingSeconds(note.dur * secondsPerBeat);
    longest.set(note.midi, Math.max(longest.get(note.midi) ?? 0, seconds));
  }
  return new Map([...longest].map(([midi, seconds]) => [midi, toneLength(seconds)]));
}

/** 손 그림이 바뀌는 시간(초): 이 재생에서 가장 짧은 음의 60%, 0.12초와 most 사이. */
export function fadeSeconds(plan: PlayPlan, secondsPerBeat: number, most = 0.43): number {
  const shortest = Math.min(...plan.list.map((note) => note.dur)) * secondsPerBeat;
  return Math.min(most, Math.max(0.12, shortest * 0.6));
}

/** 곡 연습에서 부르는 음 이름: 4옥타브는 계이름만, 5옥타브는 '높은', 6옥타브는 '더 높은', 3옥타브는 '낮은'. */
export function songNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  const prefix = octave >= 6 ? "더 높은 " : octave === 5 ? "높은 " : octave <= 3 ? "낮은 " : "";
  return `${prefix}${SOLFEGE[((midi % 12) + 12) % 12]}`;
}

/** 계이름 줄의 칸에 적는 글과 위에 찍는 점의 수(5옥타브 1, 6옥타브 2, 3옥타브는 -1로 아래 점). */
export function stripLabel(midi: number): { readonly text: string; readonly dots: number } {
  return { text: SOLFEGE[((midi % 12) + 12) % 12], dots: Math.floor(midi / 12) - 1 - 4 };
}

const hasFinalConsonant = (word: string): boolean => {
  const code = word.charCodeAt(word.length - 1);
  return code >= 0xac00 && code <= 0xd7a3 && (code - 0xac00) % 28 !== 0;
};
/** '예요'와 '이에요'. '♯'은 '샤프'로 읽으므로 받침이 없다. */
const copula = (word: string): string => (hasFinalConsonant(word) ? "이에요" : "예요");
const objectParticle = (word: string): string => (hasFinalConsonant(word) ? "을" : "를");

export interface KeyLabel {
  /** "왼손" 또는 "오른손". */
  readonly hand: string;
  /** "엄지", "검지", "중지", "약지", "새끼손가락". */
  readonly finger: string;
  /** 진주키가 아닌 키의 이름("옥타브 키"). 진주키는 비운다. */
  readonly key?: string;
}

const HAND_ORDER = ["왼손", "오른손"];
const FINGER_ORDER = ["엄지", "검지", "중지", "약지", "새끼손가락"];

function fingerList(keys: readonly string[], labelOf: (keyId: string) => KeyLabel): { text: string; particle: string } {
  const labels = keys
    .map(labelOf)
    .sort((x, y) => HAND_ORDER.indexOf(x.hand) - HAND_ORDER.indexOf(y.hand) || FINGER_ORDER.indexOf(x.finger) - FINGER_ORDER.indexOf(y.finger));
  const hands = new Map<string, string[]>();
  for (const label of labels) {
    const words = hands.get(label.hand) ?? [];
    words.push(label.key ? `${label.finger}(${label.key})` : label.finger);
    hands.set(label.hand, words);
  }
  const last = labels[labels.length - 1];
  return {
    text: [...hands].map(([hand, words]) => `${hand} ${words.join("·")}`).join(", "),
    particle: objectParticle(last.key ?? last.finger),
  };
}

export interface Preview {
  /** 안내 칸의 굵은 첫 줄. */
  readonly head: string;
  /** 둘째 줄. */
  readonly body: string;
}

/** 다음 음을 미리 알려 주는 글. next가 null이면 마지막 음이다. */
export function previewText(
  current: number,
  next: number | null,
  pressedOf: (midi: number) => readonly string[],
  labelOf: (keyId: string) => KeyLabel,
): Preview {
  if (next === null) return { head: "마지막 음이에요.", body: "끝까지 왔어요." };
  const name = songNoteName(next);
  const head = `${current === next ? "다음도" : "다음은"} ${name}${copula(name)}.`;
  const change = keyChange(pressedOf(current), pressedOf(next));
  if (change.count === 0) return { head, body: "손은 그대로예요." };
  if (change.count >= 5) {
    const lead = change.octave ? "옥타브 키까지 " : "";
    if (!change.release.length) return { head, body: `${lead}키 ${change.count}개를 눌러요.` };
    if (!change.press.length) return { head, body: `${lead}키 ${change.count}개를 떼요.` };
    return { head, body: `키 ${change.count}개를 바꿔요.${change.octave ? " 옥타브 키도 바뀌어요." : ""}` };
  }
  const press = change.press.length ? fingerList(change.press, labelOf) : null;
  const release = change.release.length ? fingerList(change.release, labelOf) : null;
  if (press && release) return { head, body: `${press.text}${press.particle} 누르고, ${release.text}${release.particle} 떼요.` };
  if (press) return { head, body: `${press.text}${press.particle} 눌러요.` };
  return { head, body: `${release!.text}${release!.particle} 떼요.` };
}

/** 예비 박을 세는 동안의 글. */
export function countInText(first: number): Preview {
  const name = songNoteName(first);
  return { head: "곧 시작해요.", body: `첫 음은 ${name}${copula(name)}.` };
}
