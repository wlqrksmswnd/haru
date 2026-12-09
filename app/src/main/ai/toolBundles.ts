import type Anthropic from '@anthropic-ai/sdk'
import type { MediaOp, Place, Placement, ScreenWord, VolumeOp } from '../commands/types'
import type { KnownFolder } from '../commands/fileParse'
import type { FileKind } from '../tools/fileSearch'
import { isReportedSpeech } from '../commands/appInputParse'
import { spotifyQueryOk } from '../commands/spotifyParse'
import type { AiResult } from './types'

/**
 * Tool bundles (stage 3.5-2): the window, media, web, docker and file tools go to the AI only when the
 * sentence has a word that may need them, so the usual request stays the size it was. Tools are
 * part of the cached prefix: each combination of bundles has its own cache entry.
 */
export type Bundle = 'window' | 'media' | 'web' | 'docker' | 'file' | 'watch' | 'gcal' | 'screen' | 'ui' | 'spotify'

const WORDS: [Bundle, RegExp][] = [
  ['window', /창|화면|모니터|왼쪽|오른쪽|위쪽|아래쪽|최대|최소|앞으로|꺼|닫아|종료/],
  ['media', /볼륨|소리|음량|노래|음악|곡|재생|멈춰|일시정지|틀어/],
  ['web', /사이트|홈페이지|웹|페이지|검색|주소/],
  ['docker', /도커|docker|컨테이너/i],
  ['file', /파일|문서|폴더|찾아|사진|메모|다운로드|내려받|다운받|바탕화면|최근/],
  // stage 3.5-4: reminders, watching, routines; moving or deleting events and to-dos
  ['watch', /분\s*(뒤|후)|시간\s*(뒤|후)|타이머|알람|깨워|알려|마다|매일|평일|주말|끝나면|뜨면|나오면|닫히면/],
  ['gcal', /일정|약속|회의|미팅|캘린더|스케줄|할\s*일|투두/],
  // stage 3.5-6: a question about what is on the screen
  // "저 빨간 아이콘": a thing on screen named with a word between (eval 2026-12-07)
  ['screen', /이거|이게|이건|저거|저게|저기|여기|보이는|이\s*(?:코드|에러|오류|화면|창|버튼|아이콘|글|메시지)|아이콘|버튼|어디서|어디\s*눌러|뭐라고\s*써/],
  // stage 3.5-7: typing into the window in front, pressing a named control, a chat message
  ['ui', /입력|써|쳐|적어|답장|눌러|클릭|버튼|셔플|반복|카톡|카카오톡|디스코드|디코|보내|받아써|받아\s*적/],
  // stage 3.5-8: playing a song, the song now playing, shuffle and repeat through Spotify's API
  ['spotify', /스포티파이|spotify|틀어|노래|곡|플레이\s*리스트|앨범/i]
]

/** gcal only when Google is connected, spotify only when Spotify is (their tools would only say "not connected"). */
export function bundlesFor(text: string, google = false, spotify = false): Bundle[] {
  return WORDS.filter(([b, re]) => re.test(text) && (b !== 'gcal' || google) && (b !== 'spotify' || spotify)).map(([b]) => b)
}

const PLACES: Place[] = ['left', 'right', 'top', 'bottom', 'full', 'min', 'front']
const SCREENS: ScreenWord[] = ['current', 'big', 'laptop', 'main', 'other', 'left', 'right']
const VOLUME_OPS: VolumeOp[] = ['up', 'down', 'set', 'mute', 'unmute']
const MEDIA_OPS: MediaOp[] = ['playPause', 'next', 'previous']
const MAX_PLACEMENTS = 6
const FILE_KINDS: FileKind[] = ['any', 'document', 'picture', 'music', 'video', 'folder']
const FOLDERS: KnownFolder[] = ['downloads', 'desktop', 'documents', 'pictures', 'music', 'videos', 'home']
const MAX_FILE_WORDS = 10
const MAX_FILE_WORD = 40
const WATCH_KINDS = ['download', 'windowClosed', 'text', 'build', 'claude'] as const
const REMINDER_MAX_MS = 7 * 86_400_000
const MAX_EVENT_WORDS = 5
const MAX_TEXT = 60
/** A move by at most 30 days. */
const MAX_SHIFT_MINUTES = 30 * 24 * 60

const CHAT_APPS = ['kakao', 'discord'] as const
const SPOTIFY_WANTS = ['any', 'playlist', 'artist'] as const
const SPOTIFY_OPS = ['shuffle', 'repeat'] as const
const PRESS_ACTIONS = ['press', 'on', 'off'] as const
const MAX_TYPE = 2000

const NAME_TEXT = '사용자가 말한 이름 그대로(예: "크롬", "슬랙").'

/**
 * Not strict: the API takes at most 20 strict tools and the base set has 16 (PC eval 2026-12-07,
 * window + docker made 21 and the whole request failed). bundleIntent checks every value instead.
 * Every property is still required, so the model fills them all.
 */
function tool(name: string, description: string, properties: Record<string, unknown>): Anthropic.Messages.Tool {
  return {
    name,
    description,
    input_schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }
  }
}

const BUNDLE_TOOLS: Record<Bundle, () => Anthropic.Messages.Tool[]> = {
  window: () => [
    tool('arrangeWindows', '열린 앱 창을 화면의 자리에 놓는다(반쪽·위아래·최대화·최소화·앞으로).', {
      placements: {
        type: 'array',
        description: '창마다 하나. 최대 6개.',
        items: {
          type: 'object',
          properties: {
            app: { type: 'string', description: NAME_TEXT },
            place: {
              type: 'string',
              enum: PLACES,
              description: 'left/right: 왼쪽·오른쪽 반, top/bottom: 위·아래 반, full: 화면 전체(최대화), min: 최소화, front: 앞으로'
            },
            screen: {
              type: 'string',
              enum: SCREENS,
              description: 'current: 지금 그 창이 있는 화면, big: 큰 화면, laptop: 노트북 화면, main: 메인, other: 다른 화면, left/right: 왼쪽·오른쪽 모니터'
            }
          },
          required: ['app', 'place', 'screen'],
          additionalProperties: false
        }
      }
    }),
    tool('closeApp', '앱의 창을 모두 닫는다(창의 X 버튼과 같다).', { app: { type: 'string', description: NAME_TEXT } })
  ],
  media: () => [
    tool('setVolume', '스피커 볼륨을 바꾼다. up/down은 10씩.', {
      op: { type: 'string', enum: VOLUME_OPS },
      level: { type: 'integer', description: 'op가 set일 때 0~100, 아니면 -1' }
    }),
    tool('mediaKey', '재생 중인 음악·영상에 미디어 키를 보낸다.', {
      op: { type: 'string', enum: MEDIA_OPS, description: 'playPause: 재생/일시정지, next: 다음 곡, previous: 이전 곡' }
    })
  ],
  web: () => [
    tool('openWebsite', '웹사이트나 검색 결과 페이지를 브라우저로 연다.', {
      url: { type: 'string', description: 'https:// 로 시작하는 주소' },
      label: { type: 'string', description: '사이트 이름(예: "애플")' }
    })
  ],
  docker: () => [
    tool('dockerList', 'Docker 컨테이너 목록을 보여 준다.', {}),
    tool('dockerStart', 'Docker 컨테이너를 켠다.', { name: { type: 'string', description: '사용자가 말한 컨테이너 이름 그대로' } }),
    tool('dockerStop', 'Docker 컨테이너를 끈다(사용자에게 확인을 받는다).', {
      name: { type: 'string', description: '사용자가 말한 컨테이너 이름 그대로' }
    })
  ],
  file: () => [
    tool('findFiles', '사용자 PC에서 이름·내용으로 파일을 찾아 카드로 보여 준다(열지 않음).', {
      words: {
        type: 'array',
        items: { type: 'string' },
        description: '찾을 낱말만(파일·찾아줘 같은 말은 뺌). 종류만 찾을 때는 빈 배열.'
      },
      kind: { type: 'string', enum: FILE_KINDS, description: 'any: 모든 파일, document: 문서, picture: 사진, music: 음악, video: 동영상, folder: 폴더' }
    }),
    tool('openFolder', '폴더를 탐색기로 연다.', {
      folder: {
        type: 'string',
        enum: [...FOLDERS, 'other'],
        description: 'downloads: 다운로드, desktop: 바탕 화면, documents: 문서, pictures: 사진, music: 음악, videos: 동영상, home: 사용자 폴더, other: 그 밖(프로젝트 등)'
      },
      name: { type: 'string', description: '사용자가 말한 폴더 이름 그대로' }
    }),
    tool('recentFiles', '최근에 연 파일 목록을 보여 준다.', {})
  ],
  watch: () => [
    tool('setReminder', '정한 때에 알림을 띄운다(일주일 안). 하루가 명령을 나중에 실행하지는 않는다.', {
      minutesFromNow: { type: 'integer', description: '지금부터 몇 분 뒤. 시각으로 말했으면 -1' },
      at: { type: 'string', description: "시각으로 말했을 때 'YYYY-MM-DD HH:MM', 아니면 ''" },
      label: { type: 'string', description: "무엇을 알릴지 짧게(예: '빨래'), 없으면 ''" }
    }),
    tool('watch', 'AI 없이 지켜보다 일이 생기면 알린다.', {
      kind: {
        type: 'string',
        enum: [...WATCH_KINDS],
        description:
          'download: 다운로드 폴더의 받는 파일, windowClosed: 앞에 있는 창이 닫힘(설치·내보내기 등), text: 앞에 있는 창에 글이 뜸, build: 하루가 돌린 빌드·테스트, claude: Claude Code 작업'
      },
      text: { type: 'string', description: "kind가 text일 때 화면에 뜰 글(예: '배송 완료'), 아니면 ''" }
    }),
    tool('defineRoutine', '정한 요일·시각마다 명령을 하는 루틴을 만든다(사용자에게 확인을 받는다).', {
      days: { type: 'array', items: { type: 'integer' }, description: '요일 0(일)~6(토)' },
      time: { type: 'string', description: "'HH:MM'" },
      command: { type: 'string', description: "할 명령을 사용자가 말한 대로(예: '일정 요약해줘')" }
    })
  ],
  gcal: () => [
    tool('moveEvent', 'Google 캘린더 일정을 옮긴다(사용자에게 확인을 받는다).', {
      words: { type: 'array', items: { type: 'string' }, description: "일정 제목에 들어 있을 낱말(예: ['치과'])" },
      date: { type: 'string', description: "새 날짜 'YYYY-MM-DD', 그대로면 ''" },
      time: { type: 'string', description: "새 시각 'HH:MM', 그대로면 ''" },
      shiftMinutes: {
        type: 'integer',
        description: "date·time 대신 얼마나 미루거나(+) 당길지(-) 분으로(예: '하루 미뤄' 1440, '한 시간 당겨' -60). date·time을 쓰면 0"
      }
    }),
    tool('deleteEvent', 'Google 캘린더 일정을 지운다(사용자에게 확인을 받는다).', {
      words: { type: 'array', items: { type: 'string' }, description: '일정 제목에 들어 있을 낱말' }
    }),
    tool('addTask', 'Google 할 일(Tasks)에 넣는다(사용자에게 확인을 받는다).', {
      title: { type: 'string', description: '할 일 제목' }
    }),
    tool('showTasks', 'Google 할 일 목록을 보여 준다.', {})
  ],
  screen: () => [
    tool('askScreen', '지금 화면에 보이는 것을 묻는 말. 화면을 찍어 답한다. 화면을 묻지 않는 명령에는 쓰지 않는다.', {
      question: { type: 'string', description: '사용자가 한 질문 그대로' },
      where: { type: 'boolean', description: '어디서 켜·어디 눌러처럼 화면 위 자리를 묻는가' }
    })
  ],
  ui: () => [
    tool('typeText', '지금 앞에 있는 창의 입력칸에 글을 넣는다(보내지는 않는다). "○○ 쳐 줘·써 줘"처럼 글을 넣으라는 말에만 쓴다.', {
      text: { type: 'string', description: '넣을 글만(쳐 줘·써 줘 같은 말은 뺌)' }
    }),
    tool('dictate', '받아쓰기를 시작한다. 이어서 말하는 글을 입력칸에 넣는다.', {}),
    tool('pressControl', '앱의 버튼·토글을 이름으로 누르거나 켜고 끈다.', {
      app: { type: 'string', description: "앱 이름 그대로, 말하지 않았으면 ''" },
      control: { type: 'string', description: '버튼·토글 이름(예: 셔플, 반복, 저장)' },
      action: { type: 'string', enum: [...PRESS_ACTIONS], description: 'press: 누름, on: 켬, off: 끔' }
    }),
    tool('chatMessage', '카카오톡·디스코드 대화방을 열어 메시지를 쓴다(보내지는 않는다). 보내는 법을 묻는 말에는 쓰지 않는다.', {
      app: { type: 'string', enum: [...CHAT_APPS], description: 'kakao: 카카오톡·카톡, discord: 디스코드·디코' },
      to: { type: 'string', description: '받는 사람이나 방 이름 그대로' },
      message: { type: 'string', description: '보낼 말(사용자가 한 말 그대로)' }
    })
  ],
  spotify: () => [
    tool('spotifyPlay', 'Spotify에서 곡·가수·플레이리스트를 찾아 튼다. 이름 없는 "노래 틀어줘"·"다음 곡"은 mediaKey.', {
      query: { type: 'string', description: '찾을 말(가수·곡 이름 그대로, 틀어줘·노래·플레이리스트 같은 말은 뺌)' },
      want: { type: 'string', enum: [...SPOTIFY_WANTS], description: 'any: 곡, artist: 가수 노래 모음, playlist: 플레이리스트' }
    }),
    tool('spotifyNow', 'Spotify에서 지금 나오는 곡을 보여 준다.', {}),
    tool('spotifySet', 'Spotify의 셔플·반복을 켜거나 끈다.', {
      op: { type: 'string', enum: [...SPOTIFY_OPS] },
      on: { type: 'boolean', description: 'true: 켬, false: 끔' }
    })
  ]
}

const ORDER: Bundle[] = ['window', 'media', 'web', 'docker', 'file', 'watch', 'gcal', 'screen', 'ui', 'spotify']

/** The tools of the given bundles, always in the same order (a stable cached prefix). */
export function bundleTools(bundles: Bundle[]): Anthropic.Messages.Tool[] {
  return ORDER.filter((b) => bundles.includes(b)).flatMap((b) => BUNDLE_TOOLS[b]())
}

const isWebUrl = (u: unknown): u is string => {
  if (typeof u !== 'string') return false
  try {
    const p = new URL(u).protocol
    return p === 'https:' || p === 'http:'
  } catch {
    return false
  }
}
const nameOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, 60) : null)
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v)

const pad = (n: number): string => String(n).padStart(2, '0')
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const textOf = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, MAX_TEXT) : null
const wordsOf = (v: unknown): string[] | null => {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_EVENT_WORDS) return null
  const words = v.map(textOf)
  return words.every((w): w is string => w !== null) ? words : null
}
/** 'YYYY-MM-DD' that is a real day. */
function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const [y, m, d] = v.split('-').map(Number)
  const t = new Date(y, m - 1, d)
  return t.getMonth() === m - 1 && t.getDate() === d
}
/** 'YYYY-MM-DD HH:MM' as local time, or null. */
function localTime(v: unknown): number | null {
  if (typeof v !== 'string') return null
  const m = v.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/)
  if (!m || !isDay(m[1]) || !HHMM.test(m[2])) return null
  const [y, mo, d] = m[1].split('-').map(Number)
  const [h, mi] = m[2].split(':').map(Number)
  return new Date(y, mo - 1, d, h, mi).getTime()
}

/**
 * A bundle tool's call as an intent (checked again here); null when `name` is no bundle tool.
 * `now`: for reminders (the time the sentence was said).
 */
export function bundleIntent(name: string, input: Record<string, unknown>, now: Date = new Date()): AiResult | null {
  const unknown: AiResult = { kind: 'unknown' }
  switch (name) {
    case 'arrangeWindows': {
      const list = input.placements
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_PLACEMENTS) return unknown
      const placements: Placement[] = []
      for (const p of list as Record<string, unknown>[]) {
        const app = nameOf(p?.app)
        if (!app || !oneOf(PLACES, p.place) || !oneOf(SCREENS, p.screen)) return unknown
        placements.push({ app, place: p.place, screen: p.screen })
      }
      return { kind: 'intent', intent: { kind: 'arrangeWindows', placements } }
    }
    case 'closeApp': {
      const app = nameOf(input.app)
      return app ? { kind: 'intent', intent: { kind: 'closeApp', app } } : unknown
    }
    case 'setVolume': {
      if (!oneOf(VOLUME_OPS, input.op)) return unknown
      if (input.op !== 'set') return { kind: 'intent', intent: { kind: 'volume', op: input.op } }
      const level = input.level
      if (typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level > 100) return unknown
      return { kind: 'intent', intent: { kind: 'volume', op: 'set', level } }
    }
    case 'mediaKey':
      return oneOf(MEDIA_OPS, input.op) ? { kind: 'intent', intent: { kind: 'media', op: input.op } } : unknown
    case 'openWebsite': {
      if (!isWebUrl(input.url)) return unknown
      const label = nameOf(input.label) ?? new URL(input.url).hostname
      return { kind: 'intent', intent: { kind: 'openSite', url: input.url, label } }
    }
    case 'findFiles': {
      const words = input.words
      if (!Array.isArray(words) || words.length > MAX_FILE_WORDS || !oneOf(FILE_KINDS, input.kind)) return unknown
      if (!words.every((w) => typeof w === 'string' && w.trim() !== '' && w.length <= MAX_FILE_WORD)) return unknown
      if (words.length === 0 && input.kind === 'any') return unknown
      return { kind: 'intent', intent: { kind: 'findFiles', query: { words: words.map((w: string) => w.trim()), kind: input.kind } } }
    }
    case 'openFolder': {
      const name = nameOf(input.name)
      if (!name || !(input.folder === 'other' || oneOf(FOLDERS, input.folder))) return unknown
      return { kind: 'intent', intent: { kind: 'openFolder', folder: input.folder === 'other' ? null : input.folder, name } }
    }
    case 'recentFiles':
      return { kind: 'intent', intent: { kind: 'recentFiles' } }
    case 'dockerList':
      return { kind: 'intent', intent: { kind: 'docker', op: 'list' } }
    case 'dockerStart':
    case 'dockerStop': {
      const n = nameOf(input.name)
      if (!n) return unknown
      return { kind: 'intent', intent: { kind: 'docker', op: name === 'dockerStart' ? 'start' : 'stop', name: n } }
    }
    case 'setReminder': {
      const mins = input.minutesFromNow
      const at =
        typeof mins === 'number' && Number.isInteger(mins) && mins > 0
          ? now.getTime() + mins * 60_000
          : mins === -1
            ? localTime(input.at)
            : null
      if (at === null || at <= now.getTime() || at - now.getTime() > REMINDER_MAX_MS) return unknown
      const label = typeof input.label === 'string' ? input.label.trim().slice(0, MAX_TEXT) : ''
      const inMs = typeof mins === 'number' && mins > 0 ? mins * 60_000 : undefined
      return { kind: 'intent', intent: { kind: 'setReminder', at, label, ...(inMs !== undefined ? { inMs } : {}) } }
    }
    case 'watch': {
      if (!oneOf(WATCH_KINDS, input.kind)) return unknown
      if (input.kind === 'text') {
        const text = textOf(input.text)
        return text ? { kind: 'intent', intent: { kind: 'watch', spec: { kind: 'text', text } } } : unknown
      }
      const spec = input.kind === 'windowClosed' ? { kind: 'windowClosed' as const, reason: 'task' as const } : { kind: input.kind }
      return { kind: 'intent', intent: { kind: 'watch', spec } }
    }
    case 'defineRoutine': {
      const days = input.days
      const command = textOf(input.command)
      if (!Array.isArray(days) || days.length === 0 || !command || typeof input.time !== 'string') return unknown
      if (!days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) || new Set(days).size !== days.length) return unknown
      if (!HHMM.test(input.time)) return unknown
      return { kind: 'routine', days: [...(days as number[])].sort((a, b) => a - b), time: input.time, steps: [command] }
    }
    case 'moveEvent': {
      const words = wordsOf(input.words)
      const date = input.date === '' ? null : isDay(input.date) ? input.date : undefined
      const time = input.time === '' ? null : typeof input.time === 'string' && HHMM.test(input.time) ? input.time : undefined
      const shift = input.shiftMinutes
      if (!words || date === undefined || time === undefined || typeof shift !== 'number' || !Number.isInteger(shift)) return unknown
      if (shift !== 0) {
        if (date !== null || time !== null || Math.abs(shift) > MAX_SHIFT_MINUTES) return unknown
        return { kind: 'intent', intent: { kind: 'moveEvent', words, date, time, shiftMinutes: shift } }
      }
      if (date === null && time === null) return unknown
      return { kind: 'intent', intent: { kind: 'moveEvent', words, date, time } }
    }
    case 'deleteEvent': {
      const words = wordsOf(input.words)
      return words ? { kind: 'intent', intent: { kind: 'deleteEvent', words } } : unknown
    }
    case 'addTask': {
      const title = textOf(input.title)
      return title ? { kind: 'intent', intent: { kind: 'addTask', title } } : unknown
    }
    case 'showTasks':
      return { kind: 'intent', intent: { kind: 'showTasks' } }
    case 'askScreen': {
      const q = typeof input.question === 'string' ? input.question.trim() : ''
      return q ? { kind: 'intent', intent: { kind: 'askScreen', question: q.slice(0, 200), where: input.where === true } } : null
    }
    case 'typeText': {
      const text = typeof input.text === 'string' ? input.text.trim() : ''
      return text && text.length <= MAX_TYPE ? { kind: 'intent', intent: { kind: 'typeText', text } } : unknown
    }
    case 'dictate':
      return { kind: 'intent', intent: { kind: 'dictate' } }
    case 'pressControl': {
      const control = nameOf(input.control)
      if (!control || !oneOf(PRESS_ACTIONS, input.action)) return unknown
      return { kind: 'intent', intent: { kind: 'pressControl', app: nameOf(input.app), control, action: input.action } }
    }
    case 'chatMessage': {
      const to = nameOf(input.to)
      const message = typeof input.message === 'string' ? input.message.trim() : ''
      if (!to || !message || message.length > MAX_TYPE || !oneOf(CHAT_APPS, input.app)) return unknown
      return { kind: 'intent', intent: { kind: 'chatMessage', app: input.app, to, message, indirect: isReportedSpeech(message) } }
    }
    case 'spotifyPlay': {
      const query = nameOf(input.query)
      if (!query || !spotifyQueryOk(query) || !oneOf(SPOTIFY_WANTS, input.want)) return unknown
      return { kind: 'intent', intent: { kind: 'spotifyPlay', query, want: input.want } }
    }
    case 'spotifyNow':
      return { kind: 'intent', intent: { kind: 'spotifyNow' } }
    case 'spotifySet':
      if (!oneOf(SPOTIFY_OPS, input.op) || typeof input.on !== 'boolean') return unknown
      return { kind: 'intent', intent: { kind: 'spotifySet', op: input.op, on: input.on } }
    default:
      return null
  }
}

/** "2026-12-07 10:00 월요일": the time a reminder or routine is counted from. */
export function nowText(t: Date): string {
  const day = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`
  return `${day} ${pad(t.getHours())}:${pad(t.getMinutes())} ${'일월화수목금토'[t.getDay()]}요일`
}
