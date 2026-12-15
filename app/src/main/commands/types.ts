import type { WatchSpec } from '../watch/watchParse'
import type { NewEvent } from '../google/calendar'
import type { FileQuery } from '../tools/fileSearch'
import type { KnownFolder } from './fileParse'

/** Where a window goes on its screen (stage 3.5-2). min/front have no place on screen. */
export type Place = 'left' | 'right' | 'top' | 'bottom' | 'full' | 'min' | 'front'
/** Which screen: the window's own, or one named ("큰 화면", "노트북 화면", "다른 화면"). */
export type ScreenWord = 'current' | 'big' | 'laptop' | 'main' | 'other' | 'left' | 'right'
export type Placement = { app: string; place: Place; screen: ScreenWord }
export type VolumeOp = 'up' | 'down' | 'set' | 'mute' | 'unmute'
export type MediaOp = 'playPause' | 'next' | 'previous'

export type Intent =
  | { kind: 'launchApp'; app: string }
  | { kind: 'checkPort'; port: number }
  | { kind: 'killPort'; port: number }
  | { kind: 'openProject'; project?: string }
  | { kind: 'startServer'; project?: string; reselect?: true }
  | { kind: 'stopServer'; project?: string }
  | { kind: 'restartServer'; project?: string }
  | { kind: 'showLogs'; project?: string }
  | { kind: 'runTests'; project?: string }
  | { kind: 'runBuild'; project?: string }
  | { kind: 'showTestLogs'; project?: string }
  | { kind: 'stopTests'; project?: string }
  /** "클로드 보여줘": bring the Claude app window to the front */
  | { kind: 'showClaude' }
  /** Google: save an event (after a confirm card), show a day's events, show unread mail */
  | { kind: 'addEvent'; event: NewEvent }
  | { kind: 'showSchedule'; day: 'today' | 'tomorrow' }
  | { kind: 'showMail' }
  | { kind: 'confirm'; yes: boolean }
  /** "2번", "두 번째": 0-based index into the pending card's choices */
  | { kind: 'choose'; index: number }
  /** "잘못 알아들었어": forget the phrase just learned or used */
  | { kind: 'misheard' }
  /** "얼마나 배웠어": how many phrases are learned, how often no AI was needed */
  | { kind: 'learningStats' }
  /** "얼마나 빨라?": speed and ear stats (stage 3.6 ①). */
  | { kind: 'voiceStats' }
  /** "이것도 게임이야" / "이건 게임 아니야": remember the program in front (stage 4) */
  | { kind: 'markGame'; game: boolean }
  /** "게임 모드 켜줘/꺼줘": same as the menu item */
  | { kind: 'gameMode'; on: boolean }
  /** "AI 얼마나 썼어": median cost and time of recent AI calls, this month's total */
  | { kind: 'aiBudget' }
  /** "기억해: 블로그는 bookdam이야": keep a rule for the AI */
  | { kind: 'remember'; text: string }
  /** "기억한 거 보여줘" */
  | { kind: 'showRules' }
  /** "2번 잊어줘" (0-based index as listed) or "블로그 잊어줘" (words in the rule) */
  | { kind: 'forgetRule'; index: number }
  | { kind: 'forgetRule'; text: string }
  /** "'집중 모드'라고 하면 크롬 켜고 서버 켜줘": the steps as sentences, read one by one later */
  | { kind: 'defineMacro'; name: string; steps: string[] }
  /** "묶음 보여줘" */
  | { kind: 'showMacros' }
  /** "집중 모드 묶음 지워줘" */
  | { kind: 'forgetMacro'; name: string }
  /** "크롬 왼쪽, VS Code 오른쪽": move, maximize, minimize or bring windows forward */
  | { kind: 'arrangeWindows'; placements: Placement[] }
  /** "슬랙 꺼줘": close the app's windows like their X button (the app asks about unsaved work) */
  | { kind: 'closeApp'; app: string }
  /** "볼륨 30으로", "소리 줄여", "음소거": the default speaker; up/down are 10 points */
  | { kind: 'volume'; op: VolumeOp; level?: number }
  /** "다음 곡", "노래 멈춰": the media keys, heard by whatever player is playing */
  | { kind: 'media'; op: MediaOp }
  /** "유튜브 들어가줘", "○○ 검색해줘": a known site or a search page in the browser */
  | { kind: 'openSite'; url: string; label: string }
  /** "16 곱하기 5는?": answered on a card, no AI; value null for a division by zero */
  | { kind: 'calc'; expr: string; value: number | null }
  /** "복사한 거 보여줘" / "복사한 거 영어로": the copied text, shown or reworked by the AI once */
  /** "컨테이너 뭐 떠 있어?", "postgres 컨테이너 켜줘/꺼줘" (stopping asks first in safe mode) */
  | { kind: 'docker'; op: 'list' }
  | { kind: 'docker'; op: 'start' | 'stop'; name: string }
  /** "글자 크게 해줘", "새 대화", "복사해줘", "코드 복사해줘": the sheet itself (stage 3.6 ③) */
  | { kind: 'ui'; op: UiOp }
  | { kind: 'clipboard'; op: 'show' }
  | { kind: 'clipboard'; op: 'transform'; instruction: string }
  /** "도쿄 여행 메모 찾아줘": Windows Search's index, by name and content (stage 3.5-3) */
  | { kind: 'findFiles'; query: FileQuery }
  /** "다운로드 폴더 열어줘" (folder: a known folder) or "Haru 폴더 열어줘" (folder null: a project's) */
  | { kind: 'openFolder'; folder: KnownFolder | null; name: string }
  /** "최근 파일 보여줘": the files Windows lists as recently used */
  | { kind: 'recentFiles' }
  /** "10분 뒤에 라면 알려줘" (stage 3.5-4). tooFar: more than a week away (at is 0). */
  /** inMs: counted from when it runs ("10분 뒤에"), so a macro or routine step stays relative. */
  | { kind: 'setReminder'; at: number; label: string; tooFar?: true; inMs?: number }
  | { kind: 'showTimers' }
  /** null: the newest one made; a number: the Nth by time. */
  | { kind: 'cancelTimer'; index: number | null }
  /** "10분 뒤에 서버 켜줘": a command for later, which Haru does not run (now or later). */
  | { kind: 'laterCommand' }
  /** "다운로드 끝나면 알려줘", "'배송 완료' 뜨면 알려줘" (stage 3.5-4): watched without the AI. */
  | { kind: 'watch'; spec: WatchSpec }
  | { kind: 'showWatches' }
  /** "치과 일정 4시로 옮겨줘": title words; date YYYY-MM-DD and time HH:MM, null = kept. */
  /** on: the day the event is on, when said ("내일 회의 …"), so another day's is not picked. */
  | { kind: 'moveEvent'; words: string[]; date: string | null; time: string | null; shiftMinutes?: number; on?: string }
  /** "치과 일정 지워줘" */
  | { kind: 'deleteEvent'; words: string[]; on?: string }
  /** "할 일에 우유 사기 추가해줘" (Google Tasks) */
  | { kind: 'addTask'; title: string }
  | { kind: 'showTasks' }
  /** null: all; a number: the Nth. */
  | { kind: 'stopWatch'; index: number | null }
  /** "평일 8시마다 일정 요약해줘": days 0 (Sunday)…6, time HH:MM, step sentences. */
  | { kind: 'defineRoutine'; days: number[]; time: string; steps: string[] }
  | { kind: 'showRoutines' }
  | { kind: 'forgetRoutine'; index: number }
  /** "이 사진들 PDF 하나로 묶어줘" (stage 3.5-5): an open task for the background agent (only the AI picks it). */
  | { kind: 'delegate'; task: string; folders: string[] }
  /** "맡긴 일 어떻게 됐어?" */
  | { kind: 'agentStatus' }
  /** "맡긴 일 그만해줘" */
  | { kind: 'agentCancel' }
  /** "이거 뭐야", "나이트 라이트 어디서 켜" (stage 3.5-6): one screenshot to the AI; where: point at a place. */
  | { kind: 'askScreen'; question: string; where: boolean }
  /** "답장 좋아 7시에 봐" (stage 3.5-7): typed into the window listening started in, never sent. */
  | { kind: 'typeText'; text: string }
  /** "스포티파이에서 셔플 켜", "저장 버튼 눌러줘" (stage 3.5-7): a named control pressed with UI Automation. */
  | { kind: 'pressControl'; app: string | null; control: string; action: 'press' | 'on' | 'off' }
  /** "디스코드로 민수한테 10분 늦는다고 보내줘" (stage 3.5-7): the room is opened and the message typed, never sent. `indirect`: "…다고" speech the AI turns into direct speech. */
  | { kind: 'chatMessage'; app: 'kakao' | 'discord'; to: string; message: string; indirect: boolean }
  /** "받아써줘" (stage 3.5-7): one long listen, polished and typed into the window listening started in. */
  | { kind: 'dictate' }
  /** "노션에서 회의록 찾아줘" (stage 3.5-8): an MCP integration's tool, chosen by the AI. `tool`: the server's own name. */
  | { kind: 'integrationCall'; integration: string; tool: string; args: Record<string, unknown> }
  /** "아이유 좋은 날 틀어줘" (stage 3.5-8): a Spotify search played; want: a song, an artist's songs or a playlist. */
  | { kind: 'spotifyPlay'; query: string; want: 'any' | 'playlist' | 'artist' }
  /** "지금 나오는 노래 뭐야": the song Spotify plays; nothing known → the next stage (a screen question). */
  | { kind: 'spotifyNow' }
  /** Spotify's shuffle or repeat through the API (the AI's; the rules say pressControl, switched when connected). */
  | { kind: 'spotifySet'; op: 'shuffle' | 'repeat'; on: boolean }
export type ChatIntent = Extract<Intent, { kind: 'chatMessage' }>
export type CardRow = { label: string; value: string }
/**
 * Card buttons: yes/no, `pick:<i>` for the i-th (0-based) choice, and on an AI answer card
 * `copy` (answer's command to the clipboard) and `open:<i>` (open the i-th source, at most 3).
 */
export type UiOp = 'fontBigger' | 'fontSmaller' | 'newChat' | 'copyAnswer' | 'copyCode'
export type ActionId =
  | 'yes'
  | 'no'
  | 'copy'
  /** A Claude Code notice bubble: bring the Claude app window to the front. */
  | 'showClaude'
  /** On a confirm card that a learned phrase brought up: cancel and forget that phrase. */
  | 'forget'
  /** A progress card's "취소": stop the delegated work, as "맡긴 일 그만해줘" does. */
  | 'agentCancel'
  | `pick:${number}`
  | `open:${number}`
  /** A file card: show the i-th found file in its folder (stage 3.5-3). */
  | `reveal:${number}`
  /** A Google notice or card button: what it does is kept in google/notices.ts under this number. */
  | `google:${number}`
  /** A watch notice (a finished download): what it reveals is kept in watch/watchers.ts. */
  | `watch:${number}`
  /** A delegated task's result card: open, folder or "모두 해줘", kept in agent/agentService.ts. */
  | `agent:${number}`
export const pickId = (i: number): ActionId => `pick:${i}`
export function isActionId(v: unknown): v is ActionId {
  return (
    v === 'yes' ||
    v === 'no' ||
    v === 'copy' ||
    v === 'showClaude' ||
    v === 'forget' ||
    v === 'agentCancel' ||
    (typeof v === 'string' && (/^pick:\d{1,2}$/.test(v) || /^open:\d$/.test(v) || /^reveal:\d$/.test(v) || /^google:\d{1,6}$/.test(v) || /^watch:\d{1,6}$/.test(v) || /^agent:\d{1,6}$/.test(v)))
  )
}
/**
 * What a card or line is about, for its colours (docs/design-colors.md): danger: a deletion to
 * confirm, or a failure. warning: someone waits for a permission. outward: a change outside this PC.
 */
export type Tone = 'danger' | 'warning' | 'outward'
/**
 * Who asked for what is shown. reply: the user did, just now. notice: it came by itself; `priority`
 * (timers, watches, verification codes) is never held back behind a full-screen program.
 */
export type PresentMeta = { from: 'reply' | 'notice'; priority?: boolean }
export type Presentation =
  /**
   * `holdMs`: stay this long instead of the usual few seconds (a click closes it).
   * `onClick`: a click sends this action, then closes the bubble.
   */
  | { kind: 'bubble'; text: string; holdMs?: number; onClick?: ActionId; tone?: Tone }
  | {
      kind: 'card'
      title: string
      rows: CardRow[]
      actions?: { id: ActionId; label: string }[]
      holdMs?: number
      /** A click on the card itself (not a button) closes it, even with buttons (answer cards). */
      dismiss?: boolean
      /** As a notice it stays until it is pressed (what a delegated job ended with). */
      keep?: true
      tone?: Tone
    }
  /** Dev-server output, shown in the sheet. */
  | { kind: 'log'; title: string; lines: string[]; running: boolean }
  /**
   * Work under way: one card per `id`, replaced by a newer one and taken away by `done`.
   * `cancel`: the action of its "취소" button.
   */
  | { kind: 'progress'; id: string; title: string; detail?: string; cancel?: ActionId; done?: boolean }
export type ProgressP = Extract<Presentation, { kind: 'progress' }>
/** Notices and build/test results that arrive while the user may be away stay up to 10 minutes. */
export const HOLD_MS = 600_000
/** A confirmation must be answered within this time; the renderer hides the card after the same. */
export const CONFIRM_TTL_MS = 30_000
/**
 * `run` is what "응"/yes does. With `choices`, the card offers several options:
 * "2번" or the `pick:1` button runs choices[1] (and yes runs `run`, normally choices[0]).
 */
export type PendingAction = {
  prompt: Presentation
  run: () => Promise<Presentation | ToolOutcome>
  /** A choice may lead to another card (a candidate that needs confirming): a ToolOutcome. */
  choices?: (() => Promise<Presentation | ToolOutcome>)[]
  /** `reveal:<i>` buttons: show the i-th file in its folder (a file card). */
  reveal?: (() => void)[]
}
/**
 * `ok`: the tool really did it (app started, project opened). `miss`: the named target was not
 * found. Only launchApp and openProject set them; they decide alias learning and AI fallback.
 */
export type ToolOutcome =
  { present: Presentation; ok?: true; miss?: true } | { confirm: PendingAction }
