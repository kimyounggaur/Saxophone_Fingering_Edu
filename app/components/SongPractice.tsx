"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { pairKey, songNoteName, stripLabel } from "@/lib/song-score";
import { SONG_ENTRIES, SONG_STEP_LABELS, type SongPractice, type SongStep } from "../use-song-practice";

/** "파♯" is read as "파 샤프". */
const spoken = (name: string) => name.replace("♯", " 샤프");

/** The two lines above the stage: which note comes next and which fingers move. */
export function SongHint({ song }: { song: SongPractice }) {
  return (
    <div className="fingering-summary song-hint">
      <p aria-live={song.running ? "off" : "polite"} aria-atomic="true">
        <strong>{song.hint.head}</strong>
        <span>{song.hint.body}</span>
      </p>
      <span className="source-badge">{song.badge}</span>
    </div>
  );
}

/** One line of the song under the stage, or the pairs to practise first. */
export function SongStrip({ song }: { song: SongPractice }) {
  const { entry, index, line } = song;
  const scrollerRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return;
    const cell = scroller.querySelector<HTMLElement>("[aria-current='true']");
    if (cell) scroller.scrollLeft = cell.offsetLeft - (scroller.clientWidth - cell.offsetWidth) / 2;
  }, [entry, index, line]);

  if (song.step === 2) {
    return (
      <div className="song-strip song-strip--spots" role="group" aria-label="먼저 연습할 곳">
        {entry.spots.length === 0 && <p>이 곡은 크게 바뀌는 곳이 없어요.</p>}
        {entry.spots.map((spot, at) => (
          <button key={spot.key} type="button" className="song-spot" aria-pressed={song.spotIndex === at} onClick={() => song.chooseSpot(at)}>
            <strong>
              <span data-now={song.spotIndex === at && song.spotSide === 0 ? "" : undefined}>{songNoteName(spot.a)}</span>
              {" · "}
              <span data-now={song.spotIndex === at && song.spotSide === 1 ? "" : undefined}>{songNoteName(spot.b)}</span>
            </strong>
            <small>키 {spot.count}개{spot.octave ? ", 옥타브" : ""}</small>
          </button>
        ))}
      </div>
    );
  }

  const [from, to] = entry.read.lines[line];
  return (
    <div className="song-strip">
      <button type="button" className="song-line-button" aria-label="앞 줄" disabled={line === 0} onClick={() => song.moveLine(-1)}>‹</button>
      <ol ref={scrollerRef} className="song-cells" aria-label="지금 줄의 계이름">
        {entry.read.notes.slice(from, to).map((note, offset) => {
          const at = from + offset;
          const before = entry.read.notes[at - 1];
          const hard = before !== undefined && before.midi !== note.midi && entry.spotKeys.has(pairKey(before.midi, note.midi));
          const label = stripLabel(note.midi);
          return (
            <li
              key={at}
              className="song-cell"
              style={{ "--beats": note.dur } as CSSProperties}
              data-bar={offset > 0 && before.bar !== note.bar ? "" : undefined}
              data-hard={hard ? "" : undefined}
              data-past={at < index ? "" : undefined}
              aria-current={at === index ? "true" : undefined}
            >
              <span className="sr-only">{`${spoken(songNoteName(note.midi))}, ${note.dur}박${hard ? ", 키가 많이 바뀌는 곳" : ""}`}</span>
              <span className="song-cell__name" aria-hidden="true">
                {label.dots > 0 && <i>{"•".repeat(label.dots)}</i>}
                {label.text}
              </span>
            </li>
          );
        })}
      </ol>
      <button type="button" className="song-line-button" aria-label="다음 줄" disabled={line === entry.read.lines.length - 1} onClick={() => song.moveLine(1)}>›</button>
    </div>
  );
}

const MAIN_LABELS = ["듣기", "다음 음", "되풀이", "시작"] as const;

function ControlButton({ icon, label, ...rest }: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  className?: string;
  disabled?: boolean;
  "aria-pressed"?: boolean;
  "aria-label"?: string;
}) {
  return (
    <button type="button" {...rest}>
      {typeof icon === "string" ? <span className="tb-icon" aria-hidden="true">{icon}</span> : icon}
      <span className="tb-label">{label}</span>
    </button>
  );
}

/** The four steps and the controls that belong to the chosen one. */
export function SongBar({ song, soundOn, soundIcon, onToggleSound }: {
  song: SongPractice;
  soundOn: boolean;
  soundIcon: ReactNode;
  onToggleSound: () => void;
}) {
  const { step, phase, running } = song;
  const mainLabel = phase === "preparing" ? "준비 중" : running ? "멈추기" : MAIN_LABELS[step];
  const main = (
    <ControlButton
      key="main"
      className="song-main"
      icon={phase === "preparing" ? "…" : running ? "■" : step === 1 ? "→" : "▶"}
      label={mainLabel}
      disabled={phase === "preparing" || (step === 2 && !song.spot)}
      onClick={song.mainAction}
    />
  );
  return (
    <div className="song-bar">
      <div className="segmented song-steps" role="group" aria-label="연습 걸음">
        {SONG_STEP_LABELS.map((label, at) => (
          <button key={label} type="button" aria-pressed={step === at} onClick={() => song.chooseStep(at as SongStep)}>{label}</button>
        ))}
      </div>
      <div className="transport-bar song-controls" role="group" aria-label="곡 연습 조작">
        {step === 1 ? (
          <>
            <ControlButton icon="←" label="이전 음" onClick={song.previousNote} />
            <ControlButton icon="♪" label="다시 듣기" onClick={song.listenAgain} />
            {main}
          </>
        ) : (
          <>
            {main}
            <ControlButton icon="♩" label={`${Math.round(song.speed * 100)}%`} aria-label={`빠르기 ${Math.round(song.speed * 100)}%`} onClick={song.cycleSpeed} />
            {step !== 2 && <ControlButton icon="↻" label="줄 반복" aria-pressed={song.loopLine} onClick={song.toggleLoopLine} />}
            {step === 3 && <ControlButton icon="123" label="예비 박" aria-pressed={song.countIn} onClick={song.toggleCountIn} />}
          </>
        )}
        <ControlButton
          icon={soundIcon}
          label={soundOn ? "소리 켜짐" : "소리 꺼짐"}
          aria-pressed={soundOn}
          onClick={() => {
            song.stop();
            onToggleSound();
          }}
        />
      </div>
    </div>
  );
}

/** F♯4 is in none of the lessons, so the song tab explains it where it is met first. */
const F_SHARP_4 = 66;

/** Song choice and facts about the song. */
export function SongPanel({ song, writtenTone }: { song: SongPractice; writtenTone: boolean }) {
  const { entry } = song;
  return (
    <div className="lesson-layout song-panel">
      <header className="panel-header">
        <div><h2>곡으로 익히기</h2><p>짧은 곡을 네 걸음으로 익힙니다.</p></div>
        <span className="status-badge">가락 검수 중</span>
      </header>
      <div className="lesson-list" role="group" aria-label="곡 고르기">
        {SONG_ENTRIES.map(({ song: { id, title } }, at) => (
          <button key={id} className="lesson-chip" type="button" aria-pressed={song.songIndex === at} onClick={() => song.chooseSong(at)}>{at + 1}. {title}</button>
        ))}
      </div>
      <div className="lesson-body song-facts">
        <p><strong>기보 {entry.setup.keyName} · {entry.song.beats}박자 · 쓰는 음 {song.keyNames}</strong></p>
        {entry.midis.includes(F_SHARP_4) && <p>파♯에서는 오른손 중지만 눌러요. 왼손은 솔과 같아요.</p>}
        <p>굵은 테두리는 다음에 누를 키, 점선 테두리는 다음에 뗄 키예요.</p>
        <p>연주가 맞았는지는 확인하지 않아요. 마이크를 쓰지 않습니다.</p>
        <p>원곡: {entry.song.origin}</p>
        {writtenTone && (
          <p className="feedback">지금은 길잡이 소리가 악보의 높이로 나요. 실제 악기와 함께 불 때는 설정에서 &lsquo;실제로 들리는 실음&rsquo;으로 바꿔 주세요.</p>
        )}
      </div>
    </div>
  );
}
