import assert from "node:assert/strict";
import test from "node:test";

import { SAX_SONG_SETUP, SONGS } from "../lib/songs.ts";
import {
  countInText,
  fadeSeconds,
  hardSpots,
  keyChange,
  pairKey,
  playPlan,
  previewText,
  readSong,
  songNoteName,
  stripLabel,
  toneLength,
  tonesFor,
} from "../lib/song-score.ts";
import { SOURCE_DATA } from "../lib/generated/source-data.ts";

const PRESSED = new Map(SOURCE_DATA.notes.map((note) => [note.midi, note.pressed]));
const pressedOf = (midi) => PRESSED.get(midi) ?? [];
/** 그림과 운지 자료가 달라 화면에 경고가 붙는 음(docs/data-review.md). 곡은 이 음을 쓰지 않는다. */
const REVIEW_WARNING_MIDIS = [60, 61, 63, 70, 82, 88, 90];

/** 앱이 넘겨줄 손가락 이름의 축소판. 다섯 곡이 쓰는 키만 담는다. */
const LABELS = {
  ok: { hand: "왼손", finger: "엄지", key: "옥타브 키" },
  lh1: { hand: "왼손", finger: "검지" },
  lh2: { hand: "왼손", finger: "중지" },
  lh3: { hand: "왼손", finger: "약지" },
  rh1: { hand: "오른손", finger: "검지" },
  rh2: { hand: "오른손", finger: "중지" },
  rh3: { hand: "오른손", finger: "약지" },
  lowEb: { hand: "오른손", finger: "새끼손가락", key: "E♭ 키" },
};
const labelOf = (keyId) => LABELS[keyId];
const read = (id) => readSong(SONGS.find((song) => song.id === id), SAX_SONG_SETUP[id].tonic);
const name = songNoteName;

test("곡의 id가 겹치지 않고 곡마다 색소폰용 조가 있다", () => {
  assert.equal(new Set(SONGS.map((song) => song.id)).size, SONGS.length);
  assert.equal(SONGS.length, 5);
  for (const song of SONGS) {
    assert.ok(SAX_SONG_SETUP[song.id], `${song.title}: 조가 없습니다`);
    assert.ok(song.origin.trim().length > 0, `${song.title}: 원곡이 비었습니다`);
    assert.ok(song.bpm > 0 && song.beats > 0);
  }
  assert.deepEqual(Object.keys(SAX_SONG_SETUP).sort(), SONGS.map((song) => song.id).sort());
});

test("모든 음이 색소폰 음 표에 있고 경고가 붙은 음을 쓰지 않으며 마디마다 박이 맞다", () => {
  for (const song of SONGS) {
    const score = read(song.id);
    for (const note of score.notes) {
      assert.ok(PRESSED.has(note.midi), `${song.title}: 음 표에 없는 높이 ${note.midi}`);
      assert.ok(!REVIEW_WARNING_MIDIS.includes(note.midi), `${song.title}: 경고가 붙은 음 ${note.midi}`);
    }
    score.bars.forEach((sum, bar) => assert.ok(Math.abs(sum - song.beats) < 1e-9, `${song.title}: ${bar + 1}째 마디의 박이 ${sum}`));
    assert.equal(score.lines.length, song.lines.length);
    assert.ok(hardSpots(score, pressedOf).length <= 3);
  }
});

test("읽을 수 없는 음은 곡 이름과 그 글을 알려 준다", () => {
  const broken = { ...SONGS[0], lines: ["미 레 도♭ 레 | 미 미 미:2"] };
  assert.throws(() => readSong(broken, 62), /비행기: 읽을 수 없는 음입니다 \(도♭\)/);
  assert.throws(() => readSong({ ...SONGS[0], lines: ["미:0 레"] }, 62), /읽을 수 없는 음입니다 \(미:0\)/);
});

test("다섯 곡의 크기와 쓰는 음", () => {
  const facts = Object.fromEntries(SONGS.map((song) => {
    const score = read(song.id);
    return [song.id, [score.notes.length, score.bars.length, score.beats, [...new Set(score.notes.map((note) => note.midi))].sort((a, b) => a - b).join(" ")]];
  }));
  assert.deepEqual(facts, {
    airplane: [25, 8, 32, "62 64 66 69"],
    butterfly: [54, 16, 64, "62 64 66 67 69"],
    twinkle: [42, 12, 48, "62 64 66 67 69 71"],
    ode: [30, 8, 32, "62 64 66 67 69"],
    arirang: [57, 16, 48, "62 64 67 69 71 74"],
  });
});

test("어려운 곳: 키가 둘 이상 바뀌는 짝을 많아야 셋", () => {
  const spots = (id) => hardSpots(read(id), pressedOf).map((spot) => `${name(spot.a)}·${name(spot.b)} ${spot.count}${spot.octave ? " 옥타브" : ""} x${spot.times}`);
  assert.deepEqual(spots("airplane"), ["파♯·라 2 x2"]);
  assert.deepEqual(spots("butterfly"), ["라·파♯ 2 x7", "솔·미 2 x3", "레·파♯ 2 x2"]);
  assert.deepEqual(spots("twinkle"), ["레·라 4 x3", "미·라 3 x1"]);
  assert.deepEqual(spots("ode"), []);
  assert.deepEqual(spots("arirang"), ["높은 레·시 6 옥타브 x1", "솔·높은 레 4 옥타브 x1", "미·솔 2 x9"]);
  assert.equal(pairKey(69, 62), "62-69");
});

test("두 운지 견주기", () => {
  assert.deepEqual(keyChange(pressedOf(66), pressedOf(69)), { press: [], release: ["lh3", "rh2"], count: 2, octave: false });
  assert.deepEqual(keyChange(pressedOf(71), pressedOf(74)), { press: ["ok", "lh2", "lh3", "rh1", "rh2", "rh3"], release: [], count: 6, octave: true });
});

test("다음 음 안내 문장", () => {
  const say = (a, b) => { const { head, body } = previewText(a, b, pressedOf, labelOf); return `${head} ${body}`; };
  assert.equal(say(66, 64), "다음은 미예요. 오른손 검지를 눌러요.");
  assert.equal(say(66, 69), "다음은 라예요. 왼손 약지, 오른손 중지를 떼요.");
  assert.equal(say(62, 69), "다음은 라예요. 왼손 약지, 오른손 검지·중지·약지를 떼요.");
  assert.equal(say(66, 67), "다음은 솔이에요. 오른손 중지를 떼요.");
  assert.equal(say(64, 66), "다음은 파♯예요. 오른손 검지를 떼요.");
  assert.equal(say(64, 64), "다음도 미예요. 손은 그대로예요.");
  assert.equal(say(67, 74), "다음은 높은 레예요. 왼손 엄지(옥타브 키), 오른손 검지·중지·약지를 눌러요.");
  assert.equal(say(71, 74), "다음은 높은 레예요. 옥타브 키까지 키 6개를 눌러요.");
  assert.equal(say(74, 71), "다음은 시예요. 옥타브 키까지 키 6개를 떼요.");
  assert.equal(say(65, 66), "다음은 파♯예요. 오른손 중지를 누르고, 오른손 검지를 떼요.");
  assert.equal(say(62, 63), "다음은 레♯예요. 오른손 새끼손가락(E♭ 키)를 눌러요.");
  assert.equal(say(62, null), "마지막 음이에요. 끝까지 왔어요.");
  assert.deepEqual(countInText(66), { head: "곧 시작해요.", body: "첫 음은 파♯예요." });
  assert.deepEqual(countInText(67), { head: "곧 시작해요.", body: "첫 음은 솔이에요." });
  assert.deepEqual(stripLabel(74), { text: "레", dots: 1 });
  assert.deepEqual(stripLabel(66), { text: "파♯", dots: 0 });
});

test("재생 계획: 지금 음부터, 줄 반복, 어려운 곳", () => {
  const score = read("airplane");
  const whole = playPlan(score, { index: 0 });
  assert.equal(whole.list.length, 25);
  assert.equal(whole.beats, 32);
  assert.equal(whole.cycle, false);
  const fromThird = playPlan(score, { index: 2 });
  assert.equal(fromThird.list[0].index, 2);
  assert.equal(fromThird.list[0].at, 0);
  assert.equal(fromThird.beats, 30);
  assert.equal(playPlan(score, { index: 24 }).first, 0, "마지막 음에서 시작하면 처음부터");
  const line = playPlan(score, { index: 9, loopLine: true });
  assert.deepEqual([line.first, line.list.length, line.beats, line.cycle], [7, 6, 8, true]);
  const [spot] = hardSpots(score, pressedOf);
  const loop = playPlan(score, { index: 3, spot });
  assert.deepEqual(loop.list, [{ midi: 66, at: 0, dur: 2 }, { midi: 69, at: 2, dur: 2 }]);
  assert.deepEqual([loop.beats, loop.cycle], [4, true]);
});

test("미리 계산할 음의 길이와 손 그림이 바뀌는 시간", () => {
  assert.deepEqual([0.2, 0.72, 0.73, 1.42, 2.39, 3.3, 9].map(toneLength), [0.72, 0.72, 1.42, 1.42, 2.4, 5, 5]);
  const tones = (id, speed) => {
    const song = SONGS.find((entry) => entry.id === id);
    return Object.fromEntries(tonesFor(playPlan(read(id), { index: 0 }), 60 / (song.bpm * speed)));
  };
  assert.deepEqual(tones("airplane", 0.5), { 62: 5, 64: 2.4, 66: 2.4, 69: 2.4 });
  assert.deepEqual(tones("ode", 1), { 62: 1.42, 64: 1.42, 66: 1.42, 67: 0.72, 69: 0.72 });
  assert.deepEqual(tones("arirang", 0.5), { 62: 2.4, 64: 0.72, 67: 5, 69: 1.42, 71: 1.42, 74: 3.2 });
  const fade = (id, speed, most) => {
    const song = SONGS.find((entry) => entry.id === id);
    return Number(fadeSeconds(playPlan(read(id), { index: 0 }), 60 / (song.bpm * speed), most).toFixed(3));
  };
  assert.equal(fade("ode", 1), 0.18);
  assert.equal(fade("ode", 0.5), 0.36);
  assert.equal(fade("arirang", 1), 0.225);
  assert.equal(fade("airplane", 0.5), 0.43);
  assert.equal(fade("airplane", 0.5, 0.86), 0.72);
});

test("같은 가락을 한 옥타브 올리면 틴휘슬 시험판의 음과 같다", () => {
  // 틴휘슬 앱의 으뜸음은 앞의 네 곡 74, 아리랑 79이다(틴휘슬 기준 설계서 9.4).
  const TIN_WHISTLE_TONIC = { airplane: 74, butterfly: 74, twinkle: 74, ode: 74, arirang: 79 };
  for (const song of SONGS) {
    const sax = read(song.id).notes.map((note) => note.midi + 12);
    const whistle = readSong(song, TIN_WHISTLE_TONIC[song.id]).notes.map((note) => note.midi);
    assert.deepEqual(sax, whistle, song.title);
  }
});
