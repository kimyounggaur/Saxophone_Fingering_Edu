/**
 * 곡 연습에 쓰는 가락.
 *
 * 가락은 "다장조 계이름"으로 한 번만 적는다. `도`가 으뜸음이고 `낮은`은 한 옥타브 아래, `높은`은 한 옥타브 위다.
 * 음 하나는 `계이름:박`이고 박을 안 적으면 한 박이다. `|`는 마디를 나눈다. lines의 한 칸이 화면의 한 줄(두 마디)이다.
 * bpm은 빠르기 100%일 때 1분에 세는 박의 수다.
 * 저작권이 끝난 가락만 쓰고 가사는 싣지 않는다. 고친 뒤에는 node --test tests/songs.test.mjs 를 실행한다.
 *
 * 이 파일은 Node 검사가 바로 불러오므로 enum 같은 TypeScript 전용 실행 문법을 쓰지 않는다.
 */

export interface Song {
  readonly id: string;
  readonly title: string;
  /** 원곡. 화면의 `원곡:` 줄에 나오고 저작권을 확인한 근거가 된다. */
  readonly origin: string;
  /** 한 마디의 박 수. 예비 박의 수이기도 하다. */
  readonly beats: number;
  readonly bpm: number;
  readonly lines: readonly string[];
}

/** 악기마다 다른 값: 으뜸음(도)을 어느 기보음에 둘지와 화면 표기. */
export interface SongSetup {
  /** 으뜸음의 기보 미디 번호. */
  readonly tonic: number;
  /** 화면에 보이는 조 이름. */
  readonly keyName: string;
  /** 오선과 음이름에서 올림표로 적을지 내림표로 적을지. */
  readonly spelling: "sharp" | "flat";
}

export const SONGS: readonly Song[] = [
  {
    id: "airplane", title: "비행기", origin: "미국 동요 Mary Had a Little Lamb", beats: 4, bpm: 100,
    lines: [
      "미 레 도 레 | 미 미 미:2",
      "레 레 레:2 | 미 솔 솔:2",
      "미 레 도 레 | 미 미 미:2",
      "레 레 미 레 | 도:4",
    ],
  },
  {
    id: "butterfly", title: "나비야", origin: "독일 민요 Hänschen klein", beats: 4, bpm: 96,
    lines: [
      "솔 미 미:2 | 파 레 레:2",
      "도 레 미 파 | 솔 솔 솔:2",
      "솔 미 미 미 | 파 레 레:2",
      "도 미 솔 솔 | 미 미 미:2",
      "레 레 레 레 | 레 미 파:2",
      "미 미 미 미 | 미 파 솔:2",
      "솔 미 미:2 | 파 레 레:2",
      "도 미 솔 솔 | 미 미 미:2",
    ],
  },
  {
    id: "twinkle", title: "작은별", origin: "프랑스 민요 Ah! vous dirai-je, maman", beats: 4, bpm: 92,
    lines: [
      "도 도 솔 솔 | 라 라 솔:2",
      "파 파 미 미 | 레 레 도:2",
      "솔 솔 파 파 | 미 미 레:2",
      "솔 솔 파 파 | 미 미 레:2",
      "도 도 솔 솔 | 라 라 솔:2",
      "파 파 미 미 | 레 레 도:2",
    ],
  },
  {
    id: "ode", title: "환희의 송가", origin: "베토벤 교향곡 9번(1824)의 앞 여덟 마디", beats: 4, bpm: 100,
    lines: [
      "미 미 파 솔 | 솔 파 미 레",
      "도 도 레 미 | 미:1.5 레:0.5 레:2",
      "미 미 파 솔 | 솔 파 미 레",
      "도 도 레 미 | 레:1.5 도:0.5 도:2",
    ],
  },
  {
    id: "arirang", title: "아리랑", origin: "우리 민요(꾸밈음은 한 음으로 줄임)", beats: 3, bpm: 80,
    lines: [
      "낮은솔:1.5 낮은라:0.5 낮은솔:0.5 낮은라:0.5 | 도:1.5 레:0.5 도:0.5 레:0.5",
      "미 레 도:0.5 낮은라:0.5 | 낮은솔:1.5 낮은라:0.5 낮은솔:0.5 낮은라:0.5",
      "도:1.5 레:0.5 도:0.5 레:0.5 | 미:0.5 레:0.5 도:0.5 낮은라:0.5 낮은솔:0.5 낮은라:0.5",
      "도:1.5 레:0.5 도 | 도:3",
      "솔:2 솔 | 솔 미 레",
      "미 레 도:0.5 낮은라:0.5 | 낮은솔:1.5 낮은라:0.5 낮은솔:0.5 낮은라:0.5",
      "도:1.5 레:0.5 도:0.5 레:0.5 | 미:0.5 레:0.5 도:0.5 낮은라:0.5 낮은솔:0.5 낮은라:0.5",
      "도:1.5 레:0.5 도 | 도:3",
    ],
  },
];

/**
 * 색소폰(기보음)에서의 조. 알토, 테너, 소프라노가 같은 값을 쓴다(운지가 같고 실제 소리만 다르다).
 * 앞의 네 곡은 라장조(으뜸음 레4 = 62), 아리랑은 사장조(으뜸음 솔4 = 67).
 */
export const SAX_SONG_SETUP: Readonly<Record<string, SongSetup>> = {
  airplane: { tonic: 62, keyName: "라장조", spelling: "sharp" },
  butterfly: { tonic: 62, keyName: "라장조", spelling: "sharp" },
  twinkle: { tonic: 62, keyName: "라장조", spelling: "sharp" },
  ode: { tonic: 62, keyName: "라장조", spelling: "sharp" },
  arirang: { tonic: 67, keyName: "사장조", spelling: "sharp" },
};
