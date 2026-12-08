import { normalizePhrase, stripParticles } from './phrases'
import type { ExecIntent } from '../ai/types'
import type { Place } from '../commands/types'
import type { JsonStore, Memory } from '../store/jsonStore'

/**
 * Macros (Task F): a name that runs several commands in a row ("집중 모드" → 크롬 켜기, bookdam
 * 서버 켜기). Kept in memory.json (`macros`, macroKey → entry). Not learned from, never sent to
 * the AI as a whole.
 */
export type Macro = { name: string; steps: ExecIntent[]; at: number }

export const MAX_MACROS = 30
type IntegrationCall = Extract<ExecIntent, { kind: 'integrationCall' }>

/**
 * Commands that ask first (a card in the middle of a macro would stall it): never in a macro.
 * `readsOnly`: whether an integration call is judged a read (stage 3.5-8); without it every
 * integration call counts as asking.
 */
export function isConfirmStep(i: ExecIntent, readsOnly?: (i: IntegrationCall) => boolean): boolean {
  if (i.kind === 'integrationCall') return !(readsOnly?.(i) ?? false)
  return (
    i.kind === 'killPort' ||
    i.kind === 'addEvent' ||
    i.kind === 'moveEvent' ||
    i.kind === 'deleteEvent' ||
    i.kind === 'addTask' ||
    (i.kind === 'docker' && i.op === 'stop') ||
    // stage 3.5-5: a background agent run is not started unattended by a macro or routine
    i.kind === 'delegate' ||
    // stage 3.5-6: a screenshot goes to the AI only when the user asks then
    i.kind === 'askScreen' ||
    // stage 3.5-7: a routine at 8 a.m. must not type into whatever window is in front
    i.kind === 'typeText' ||
    i.kind === 'dictate' ||
    // a routine at 8 a.m. must not press a button in whatever window is in front
    i.kind === 'pressControl' ||
    // a routine at 8 a.m. must not open a chat room and type
    i.kind === 'chatMessage'
  )
}
/** What a confirm step does, for "확인이 필요한 명령(…)은 묶을 수 없어요". */
export function confirmStepLabel(i: ExecIntent): string {
  if (i.kind === 'killPort') return '포트 끄기'
  if (i.kind === 'docker') return '컨테이너 끄기'
  if (i.kind === 'moveEvent') return '일정 옮기기'
  if (i.kind === 'deleteEvent') return '일정 지우기'
  if (i.kind === 'addTask') return '할 일 넣기'
  if (i.kind === 'delegate') return '맡기는 일'
  if (i.kind === 'askScreen') return '화면 보기'
  if (i.kind === 'typeText') return '입력하기'
  if (i.kind === 'pressControl') return '버튼 누르기'
  if (i.kind === 'chatMessage') return '메시지 입력'
  if (i.kind === 'dictate') return '받아쓰기'
  if (i.kind === 'integrationCall') return stepLabel(i)
  return '일정 저장'
}
/** Words after the name that only say "do it": "집중 모드 켜줘", "집중 모드를 시작해". */
const DO_IT = /(?:\s+(?:켜|켜기|시작|시작해|실행|실행해|해|돌려|on))+$/i

/** The name as said, reduced so "집중 모드 켜줘" finds "집중 모드". */
export function macroKey(text: string): string {
  return stripParticles(normalizePhrase(text).toLowerCase()).replace(DO_IT, '').trim()
}

const PROJECT_LABEL: Partial<Record<ExecIntent['kind'], string>> = {
  openProject: '열기',
  startServer: '서버 켜기',
  stopServer: '서버 끄기',
  restartServer: '서버 다시 켜기',
  showLogs: '서버 로그 보기',
  runTests: '테스트 돌리기',
  runBuild: '빌드하기',
  showTestLogs: '테스트 로그 보기',
  stopTests: '테스트 멈추기'
}

const PLACE_STEP: Record<Place, string> = {
  left: '왼쪽',
  right: '오른쪽',
  top: '위쪽',
  bottom: '아래쪽',
  full: '크게',
  min: '최소화',
  front: '앞으로'
}

/** A step as shown on the cards: "크롬 켜기", "bookdam 서버 켜기". */
export function stepLabel(i: ExecIntent): string {
  switch (i.kind) {
    case 'launchApp':
      return `${i.app} 켜기`
    case 'checkPort':
      return `${i.port}번 포트 확인`
    case 'killPort':
      return `${i.port}번 포트 끄기`
    case 'showClaude':
      return 'Claude 창 보기'
    case 'showMail':
      return '메일 보기'
    case 'addTask':
      return `할 일 넣기: ${i.title}`
    case 'showTasks':
      return '할 일 보기'
    case 'showSchedule':
      return i.day === 'today' ? '오늘 일정 보기' : '내일 일정 보기'
    case 'addEvent':
      return `일정 저장: ${i.event.title}`
    case 'moveEvent':
      return `일정 옮기기: ${i.words.join(' ')}`
    case 'deleteEvent':
      return `일정 지우기: ${i.words.join(' ')}`
    case 'closeApp':
      return `${i.app} 끄기`
    case 'volume':
      return i.op === 'set'
        ? `볼륨 ${i.level ?? 0}%`
        : { up: '볼륨 올리기', down: '볼륨 내리기', mute: '음소거', unmute: '음소거 풀기' }[i.op]
    case 'openSite':
      return `${i.label} 열기`
    case 'findFiles':
      return i.query.words.length > 0 ? `'${i.query.words.join(' ')}' 파일 찾기` : '파일 찾기'
    case 'openFolder':
      return `${i.name} 폴더 열기`
    case 'recentFiles':
      return '최근 파일 보기'
    case 'setReminder':
      return i.label ? `'${i.label}' 알림 맞추기` : '알림 맞추기'
    case 'showTimers':
      return '알림 보기'
    case 'cancelTimer':
      return '알림 취소'
    case 'laterCommand':
      return '나중에 할 명령'
    case 'watch':
      return '지켜보기'
    case 'showWatches':
      return '지켜보는 것 보기'
    case 'stopWatch':
      return '지켜보기 그만'
    case 'delegate':
      return '맡기기'
    case 'agentStatus':
      return '맡긴 일 보기'
    case 'agentCancel':
      return '맡긴 일 그만'
    case 'askScreen':
      return '화면 보기'
    case 'typeText':
      return '입력하기'
    case 'dictate':
      return '받아쓰기'
    case 'chatMessage':
      return '메시지 입력'
    case 'integrationCall':
      return `${i.integration} ${i.tool}`
    case 'pressControl':
      return `${i.control} ${i.action === 'on' ? '켜기' : i.action === 'off' ? '끄기' : '누르기'}`
    case 'spotifyPlay':
      return `'${i.query}' 틀기`
    case 'spotifyNow':
      return '지금 나오는 곡 보기'
    case 'spotifySet':
      return `${i.op === 'shuffle' ? '셔플' : '반복'} ${i.on ? '켜기' : '끄기'}`
    case 'docker':
      return i.op === 'list' ? '컨테이너 보기' : `${i.name} 컨테이너 ${i.op === 'start' ? '켜기' : '끄기'}`
    case 'media':
      return { playPause: '재생/일시정지', next: '다음 곡', previous: '이전 곡' }[i.op]
    case 'arrangeWindows':
      return i.placements.map((p) => `${p.app} ${PLACE_STEP[p.place]}`).join(', ')
    default: {
      const what = PROJECT_LABEL[i.kind] ?? i.kind
      if (i.kind === 'openProject') return i.project ? `${i.project} 열기` : '프로젝트 열기'
      return i.project ? `${i.project} ${what}` : what
    }
  }
}

export class MacroBook {
  constructor(
    private readonly memory: JsonStore<Memory>,
    private readonly now: () => number = Date.now
  ) {}

  /** The macro this sentence names, or null. */
  find(text: string): Macro | null {
    const key = macroKey(text)
    return key === '' ? null : (this.memory.get().macros?.[key] ?? null)
  }

  /** Newest first. */
  list(): Macro[] {
    return Object.values(this.memory.get().macros ?? {}).sort((a, b) => b.at - a.at)
  }

  save(name: string, steps: ExecIntent[]): void {
    const at = this.now()
    this.memory.update((m) => {
      const book = (m.macros ??= {})
      book[macroKey(name)] = { name, steps, at }
      const keys = Object.keys(book)
      if (keys.length > MAX_MACROS) {
        keys
          .sort((a, b) => book[a].at - book[b].at)
          .slice(0, keys.length - MAX_MACROS)
          .forEach((k) => delete book[k])
      }
    })
  }

  /** Removes the macro this names; its name, or null if there is none. */
  remove(name: string): string | null {
    const key = macroKey(name)
    const found = this.memory.get().macros?.[key]
    if (!found) return null
    this.memory.update((m) => {
      delete m.macros[key]
    })
    return found.name
  }
}
