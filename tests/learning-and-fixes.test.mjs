import assert from "node:assert/strict";
import test from "node:test";

import {
  HIGH_FSHARP_WRITTEN_MIDI,
  SAX_NOTES,
  concertMidi,
  getNoteSupport,
  getPrimaryVariant,
  validateSaxData,
  writtenMidiToNames,
  writtenMidiToSpelledPitch,
} from "../lib/sax-data.ts";
import {
  LESSONS,
  addUtcDays,
  buildPracticeSession,
  completeLessonStep,
  getSupportedLessonSteps,
  gradeLeitnerCard,
  isLessonCompleted,
  migrateLocalProgress,
  parseLocalProgress,
  toUtcDateKey,
  validateLessonDefinitions,
} from "../lib/learning.ts";
import {
  changedFingers,
  interpolateFrame,
  resolveTargetFrame,
} from "../lib/sax-rig.ts";
import { SaxSynthEngine } from "../lib/sax-synth.ts";

// ------------------------------------------------------------------ sax-data
test("sax-data invariants, transpositions, and High F# gating hold", () => {
  assert.deepEqual(validateSaxData(), []);
  assert.equal(concertMidi(67, "alto"), 58);
  assert.equal(concertMidi(67, "tenor"), 53);
  assert.equal(concertMidi(67, "soprano"), 65);

  assert.equal(getNoteSupport(HIGH_FSHARP_WRITTEN_MIDI, { highFSharpKey: "unknown" }).supported, false);
  assert.equal(getNoteSupport(HIGH_FSHARP_WRITTEN_MIDI, { highFSharpKey: "no" }).supported, false);
  assert.equal(getNoteSupport(HIGH_FSHARP_WRITTEN_MIDI, { highFSharpKey: "yes" }).supported, true);

  const eb4 = writtenMidiToNames(63, "flat");
  assert.equal(eb4.display, "E♭4");
  assert.equal(eb4.ascii, "Eb4");
  assert.equal(eb4.sharp, "D♯4");
  assert.equal(eb4.flat, "E♭4");
});

// ------------------------------------------------------------------ learning
test("lesson definitions are valid and completion reflects supported steps", () => {
  assert.deepEqual(validateLessonDefinitions(), []);
  assert.equal(LESSONS.length, 6);

  const unknownProfile = { highFSharpKey: "unknown" };
  const noProfile = { highFSharpKey: "no" };
  const yesProfile = { highFSharpKey: "yes" };

  for (const lesson of LESSONS.slice(0, 5)) {
    const steps = getSupportedLessonSteps(lesson, unknownProfile);
    assert.equal(steps.length, lesson.steps.length);
    let completed = [];
    for (let i = 0; i < steps.length - 1; i += 1) {
      completed = [...completed, steps[i].id];
      assert.equal(isLessonCompleted(lesson, completed, unknownProfile), false);
    }
    completed = [...completed, steps.at(-1).id];
    assert.equal(isLessonCompleted(lesson, completed, unknownProfile), true);
  }

  const palmHigh = LESSONS[5];
  assert.equal(getSupportedLessonSteps(palmHigh, unknownProfile).length, 4);
  assert.equal(getSupportedLessonSteps(palmHigh, noProfile).length, 4);
  assert.equal(getSupportedLessonSteps(palmHigh, yesProfile).length, 5);

  const fourSteps = getSupportedLessonSteps(palmHigh, unknownProfile).map((step) => step.id);
  assert.equal(isLessonCompleted(palmHigh, fourSteps, unknownProfile), true);
  assert.equal(isLessonCompleted(palmHigh, fourSteps, noProfile), true);
  assert.equal(isLessonCompleted(palmHigh, fourSteps, yesProfile), false);

  const allFiveSteps = palmHigh.steps.map((step) => step.id);
  assert.equal(isLessonCompleted(palmHigh, allFiveSteps, yesProfile), true);
});

test("buildPracticeSession prioritizes due cards and varies across seeds", () => {
  const dueNoteIds = ["written-58", "written-61", "written-70"];
  const now = "2026-12-30T03:00:00.000Z";
  const dueCards = Object.fromEntries(
    dueNoteIds.map((noteId) => [
      noteId,
      { noteId, box: 1, seen: 2, correct: 0, again: 2, lastSeen: "2026-12-29", nextDue: "2026-12-30" },
    ]),
  );

  const sessionA = buildPracticeSession(SAX_NOTES, {
    length: 10,
    mode: "recognition",
    order: "random",
    seed: "session-a",
    includeUnreviewed: true,
    capabilityProfile: { highFSharpKey: "unknown" },
    dueCards,
    now,
  });
  const sessionB = buildPracticeSession(SAX_NOTES, {
    length: 10,
    mode: "recognition",
    order: "random",
    seed: "session-b",
    includeUnreviewed: true,
    capabilityProfile: { highFSharpKey: "unknown" },
    dueCards,
    now,
  });

  assert.equal(sessionA.status, "ready");
  assert.equal(sessionB.status, "ready");
  const firstThreeA = sessionA.questions.slice(0, 3).map((q) => q.answerNoteId).sort();
  assert.deepEqual(firstThreeA, [...dueNoteIds].sort());
  assert.notDeepEqual(
    sessionA.questions.map((q) => q.answerNoteId),
    sessionB.questions.map((q) => q.answerNoteId),
  );
  assert.ok(sessionA.questions.every((q) => q.answerNoteId !== "written-90"));
  assert.ok(sessionA.questions.every((q) => !q.choiceNoteIds.includes("written-90")));
});

test("Leitner grading uses UTC date keys and requests in-session requeue on again", () => {
  const now = "2026-12-30T00:30:00+09:00"; // 2026-12-29 UTC
  assert.equal(toUtcDateKey(now), "2026-12-29");
  assert.equal(addUtcDays("2026-12-29", 3), "2027-01-01");

  const againResult = gradeLeitnerCard("written-67", undefined, "again", now);
  assert.equal(againResult.card.box, 1);
  assert.equal(againResult.card.lastSeen, "2026-12-29");
  assert.equal(againResult.card.nextDue, "2026-12-29");
  assert.equal(againResult.requeueInCurrentSession, true);
  assert.equal(againResult.requeueAfterQuestions, 3);

  const goodResult = gradeLeitnerCard("written-67", againResult.card, "good", now);
  assert.equal(goodResult.card.box, 2);
  assert.equal(goodResult.card.nextDue, "2027-01-01");
  assert.equal(goodResult.requeueInCurrentSession, false);
});

test("migrateLocalProgress upgrades legacy v1 saves with notes, completedLessonIds, and ISO dates", () => {
  const legacy = {
    schemaVersion: 1,
    completedLessonIds: ["open-left", "palm-high"],
    notes: {
      "written-67": {
        box: 3,
        seen: 4,
        correct: 3,
        again: 1,
        lastSeen: "2026-12-28T15:00:00.000Z",
        nextDue: "2027-01-04",
      },
    },
    updatedAt: "2026-12-28T15:00:00.000Z",
  };

  const result = migrateLocalProgress(legacy, "2026-12-30T00:00:00.000Z");
  assert.equal(result.status, "migrated");
  assert.equal(result.progress.schemaVersion, 2);
  assert.equal(isLessonCompleted(LESSONS[0], result.progress.completedStepIds, { highFSharpKey: "unknown" }), true);
  assert.equal(isLessonCompleted(LESSONS[5], result.progress.completedStepIds, { highFSharpKey: "unknown" }), true);
  assert.equal(isLessonCompleted(LESSONS[5], result.progress.completedStepIds, { highFSharpKey: "yes" }), false);
  assert.equal(result.progress.cards["written-67"].box, 3);
  assert.equal(result.progress.cards["written-67"].lastSeen, "2026-12-28");
  assert.equal(result.progress.cards["written-67"].nextDue, "2027-01-04");

  const progressed = completeLessonStep(result.progress, "side-bb4", "lesson-side-key", "2026-12-30T01:00:00.000Z");
  assert.ok(progressed.completedStepIds.includes("side-bb4"));
  assert.equal(parseLocalProgress("{broken").status, "reset");
});

// ------------------------------------------------------------------ sax-rig
test("sax-rig resolves all 33 seed notes cleanly and interpolates frames", () => {
  for (const note of SAX_NOTES) {
    const pressed = getPrimaryVariant(note).pressedKeyIds;
    const frame = resolveTargetFrame({ pressed });
    assert.deepEqual(frame.errors, [], `note ${note.id} rig errors`);
  }
  const g4 = resolveTargetFrame(getPrimaryVariant(SAX_NOTES.find((n) => n.writtenMidi === 67)).pressedKeyIds);
  const f4 = resolveTargetFrame(getPrimaryVariant(SAX_NOTES.find((n) => n.writtenMidi === 65)).pressedKeyIds);
  const mid = interpolateFrame(g4, f4, 0.5);
  assert.equal(mid.keys.rh1, 0.5);
  assert.deepEqual([...changedFingers(["lh1", "lh2", "lh3"], ["lh1", "lh2", "lh3", "rh1"])], ["RH-index"]);
});

// ------------------------------------------------------------------ sax-synth initial volume
class MiniAudioParam {
  value = 0;
  events = [];
  setValueAtTime(value, time) {
    this.value = value;
    this.events.push({ type: "set", value, time });
  }
  linearRampToValueAtTime(value, time) {
    this.value = value;
    this.events.push({ type: "linear", value, time });
  }
  exponentialRampToValueAtTime(value, time) {
    this.value = value;
    this.events.push({ type: "exponential", value, time });
  }
  setTargetAtTime(value, time) {
    this.value = value;
    this.events.push({ type: "target", value, time });
  }
  cancelScheduledValues(time) {
    this.events.push({ type: "cancel", time });
  }
}

class MiniNode {
  connect(dest) {
    return dest;
  }
  disconnect() {}
}

class MiniContext {
  sampleRate = 48_000;
  currentTime = 1;
  state = "running";
  destination = new MiniNode();
  gains = [];
  createGain() {
    const node = Object.assign(new MiniNode(), { gain: new MiniAudioParam() });
    this.gains.push(node);
    return node;
  }
  createBiquadFilter() {
    return Object.assign(new MiniNode(), {
      type: "lowpass",
      frequency: new MiniAudioParam(),
      Q: new MiniAudioParam(),
      gain: new MiniAudioParam(),
    });
  }
  createDynamicsCompressor() {
    return Object.assign(new MiniNode(), {
      threshold: new MiniAudioParam(),
      knee: new MiniAudioParam(),
      ratio: new MiniAudioParam(),
      attack: new MiniAudioParam(),
      release: new MiniAudioParam(),
    });
  }
  createConvolver() {
    return Object.assign(new MiniNode(), { buffer: null, normalize: false });
  }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      getChannelData: (c) => data[c],
    };
  }
  createBufferSource() {
    return Object.assign(new MiniNode(), {
      buffer: null,
      loop: false,
      playbackRate: new MiniAudioParam(),
      onended: null,
      start() {},
      stop() {},
    });
  }
  createWaveShaper() {
    return Object.assign(new MiniNode(), { curve: null, oversample: "none" });
  }
  async resume() {
    this.state = "running";
  }
  async close() {
    this.state = "closed";
  }
}

test("SaxSynthEngine honors initialVolume and snaps setVolume(0) when idle", async () => {
  const context = new MiniContext();
  const engine = new SaxSynthEngine(context, { mode: "model", initialVolume: 0, prefetch: false });
  const masterGain = context.gains[3];
  assert.equal(masterGain.gain.value, 0);

  engine.setVolume(0.5);
  assert.equal(masterGain.gain.events.at(-1).type, "set");
  assert.ok(masterGain.gain.value > 0.3);

  engine.setVolume(0);
  assert.equal(masterGain.gain.events.at(-1).type, "set");
  assert.equal(masterGain.gain.value, 0);

  // While a voice is active on a running context, volume changes smooth via setTargetAtTime.
  engine.play({ midi: 62, instrument: "alto" });
  engine.setVolume(0.4);
  assert.equal(masterGain.gain.events.at(-1).type, "target");

  await engine.dispose();
});

// ------------------------------------------------------------------ StaffNote bounds
test("StaffNote vertical bounds keep all 33 notes and accidentals inside viewBox 0..156", () => {
  const STAFF_BOTTOM_Y = 114;
  const HALF_STEP_Y = 6;
  const E4_STAFF_STEP = 4 * 7 + 2;
  const staffY = (step) => STAFF_BOTTOM_Y - (step - E4_STAFF_STEP) * HALF_STEP_Y;

  for (const preference of ["flat", "sharp"]) {
    for (let midi = 58; midi <= 90; midi += 1) {
      const pitch = writtenMidiToSpelledPitch(midi, preference);
      const y = staffY(pitch.staffStep);
      const top = pitch.accidental === "flat" ? y - 17 : pitch.accidental === "sharp" ? y - 13 : y - 8;
      const bottom = pitch.accidental === "sharp" ? y + 13 : pitch.accidental === "flat" ? y + 10 : y + 8;
      assert.ok(top >= 0, `${preference} midi ${midi} top ${top}`);
      assert.ok(bottom <= 156, `${preference} midi ${midi} bottom ${bottom}`);
    }
  }
});
