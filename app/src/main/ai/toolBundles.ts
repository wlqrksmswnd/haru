import type Anthropic from '@anthropic-ai/sdk'
import type { MediaOp, Place, Placement, ScreenWord, VolumeOp } from '../commands/types'
import type { KnownFolder } from '../commands/fileParse'
import type { FileKind } from '../tools/fileSearch'
import type { AiResult } from './types'

/**
 * Tool bundles (stage 3.5-2): the window, media, web, docker and file tools go to the AI only when the
 * sentence has a word that may need them, so the usual request stays the size it was. Tools are
 * part of the cached prefix: each combination of bundles has its own cache entry.
 */
export type Bundle = 'window' | 'media' | 'web' | 'docker' | 'file'

const WORDS: [Bundle, RegExp][] = [
  ['window', /창|화면|모니터|왼쪽|오른쪽|위쪽|아래쪽|최대|최소|앞으로|꺼|닫아|종료/],
  ['media', /볼륨|소리|음량|노래|음악|곡|재생|멈춰|일시정지|틀어/],
  ['web', /사이트|홈페이지|웹|페이지|검색|주소/],
  ['docker', /도커|docker|컨테이너/i],
  ['file', /파일|문서|폴더|찾아|사진|메모|다운로드|내려받|다운받|바탕화면|최근/]
]

export function bundlesFor(text: string): Bundle[] {
  return WORDS.filter(([, re]) => re.test(text)).map(([b]) => b)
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
  ]
}

const ORDER: Bundle[] = ['window', 'media', 'web', 'docker', 'file']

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

/** A bundle tool's call as an intent (checked again here); null when `name` is no bundle tool. */
export function bundleIntent(name: string, input: Record<string, unknown>): AiResult | null {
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
    default:
      return null
  }
}
