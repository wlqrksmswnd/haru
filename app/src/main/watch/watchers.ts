import { HOLD_MS, type Presentation } from '../commands/types'
import type { WatchSpec } from './watchParse'

/**
 * Things watched without the AI while Haru runs (stage 3.5-4): a download in the Downloads
 * folder, a window closing, a text appearing in a window. In memory only; at most 5, each for
 * at most 3 hours. tick() checks them all (the Scheduler calls it every 5 seconds); with nothing
 * watched it does nothing.
 */
export const WATCHES_MAX = 5
export const WATCH_MAX_MS = 3 * 3_600_000
/** Files a browser is still writing. */
const RECEIVING = /\.(crdownload|part|partial|download|opdownload)$/i
/** Checks in a row with nothing being received before a download counts as finished. */
const QUIET_CHECKS = 2
/**
 * A partial file not written for this long is left over (a cancelled download, or a file that
 * is only named so), not being received: it must not hold a watch forever.
 */
export const STALE_PARTIAL_MS = 10 * 60_000
const ACTIONS_MAX = 20

export type Target = { hwnd: number; title: string; pid: number }
export type ReadResult = string | 'minimized' | 'gone' | 'unavailable'
/** A file in the Downloads folder and when it was last written. */
export type DownloadEntry = { name: string; modified: number }

export type WatchDeps = {
  now(): number
  /** The files in the Downloads folder. */
  listDownloads(): Promise<DownloadEntry[]>
  windowExists(hwnd: number): Promise<boolean>
  /** The text read from the window (OCR), or why there is none. */
  readText(hwnd: number): Promise<ReadResult>
  notify(p: Presentation): void
  /** Shows a downloaded file in its folder. */
  reveal(file: string): void
}

type Watch = {
  spec: WatchSpec
  target: Target | null
  label: string
  since: number
  /** download: the names there at the start, and checks in a row with nothing being received. */
  before?: Set<string>
  quiet?: number
  /** text: how many times it was on screen at the least since the start (a new one is more). */
  seen?: number
}

const quote = (s: string): string => `'${s}'`
const squash = (s: string): string => s.replace(/\s+/g, '').toLowerCase()
/** "이" after a final consonant, else "가". */
const iGa = (s: string): string => {
  const c = s.charCodeAt(s.length - 1) - 0xac00
  return c >= 0 && c <= 11171 && c % 28 !== 0 ? '이' : '가'
}

/** How many times `want` is in the screen text, spaces and case ignored (OCR splits words). */
function countIn(screen: string, want: string): number {
  const w = squash(want)
  if (!w) return 0
  return squash(screen).split(w).length - 1
}

export function textMatches(screen: string, want: string): boolean {
  return countIn(screen, want) > 0
}

export class Watchers {
  private watches: Watch[] = []
  private busy = false
  /** watch:<n> buttons: the file a download notice reveals. */
  private actions = new Map<number, string>()
  private nextAction = 0

  constructor(private readonly deps: WatchDeps) {}

  /** Starts watching; what to say. Not added when there is nothing to watch. */
  async add(spec: WatchSpec, target: Target | null): Promise<string> {
    if (this.watches.length >= WATCHES_MAX) return `지켜보는 게 ${WATCHES_MAX}개라 더 못 해요`
    const since = this.deps.now()
    switch (spec.kind) {
      case 'download': {
        const files = await this.deps.listDownloads()
        if (!this.receiving(files)) return '지금 받는 파일이 없어요'
        const before = new Set(files.map((f) => f.name))
        this.watches.push({ spec, target: null, label: '다운로드', since, before, quiet: 0 })
        return '다운로드가 끝나면 알려 드릴게요'
      }
      case 'windowClosed': {
        if (!target) return '어느 창인지 모르겠어요. 그 창을 앞에 두고 다시 말해 주세요'
        this.watches.push({ spec, target, label: `${quote(target.title)} 창`, since })
        return spec.reason === 'task'
          ? `${quote(target.title)} 창이 닫히면 끝난 걸로 볼게요`
          : `${quote(target.title)} 창이 닫히면 알려 드릴게요`
      }
      case 'text': {
        if (!target) return '어느 창인지 모르겠어요. 그 창을 앞에 두고 다시 말해 주세요'
        const first = await this.deps.readText(target.hwnd)
        if (first === 'unavailable') return '글자 인식을 쓸 수 없어요'
        if (first === 'gone') return '그 창이 닫혀 있어요'
        // Already there (a terminal's earlier "완료"): a new one is wanted
        this.watches.push({ spec, target, label: quote(spec.text), since, seen: countIn(first === 'minimized' ? '' : first, spec.text) })
        return `${quote(spec.text)} 뜨면 알려 드릴게요`
      }
      default:
        return '지켜볼 수 없는 거예요'
    }
  }

  list(): { label: string; since: number }[] {
    return this.watches.map((w) => ({ label: w.label, since: w.since }))
  }

  /** null: all. A number: the Nth (1-based). How many stopped. */
  stop(index: number | null): number {
    if (index === null) {
      const n = this.watches.length
      this.watches = []
      return n
    }
    if (!this.watches[index - 1]) return 0
    this.watches.splice(index - 1, 1)
    return 1
  }

  /** A watch:<n> notice was clicked. */
  act(n: number): void {
    const file = this.actions.get(n)
    if (file) this.deps.reveal(file)
  }

  async tick(): Promise<void> {
    if (this.busy || this.watches.length === 0) return
    this.busy = true
    try {
      for (const w of [...this.watches]) {
        const done = await this.check(w).catch((e) => {
          console.error('[haru] watch check failed', e)
          return null
        })
        if (done) this.finish(w, done)
      }
    } finally {
      this.busy = false
    }
  }

  /** The notice when the watch ends now, else null. */
  private async check(w: Watch): Promise<Presentation | null> {
    const held = (text: string): Presentation => ({ kind: 'bubble', text, holdMs: HOLD_MS })
    if (this.deps.now() - w.since >= WATCH_MAX_MS) return held(`${w.label} 그만 볼게요(3시간)`)
    const s = w.spec
    if (s.kind === 'download') {
      const files = await this.deps.listDownloads()
      if (this.receiving(files)) {
        w.quiet = 0
        return null
      }
      w.quiet = (w.quiet ?? 0) + 1
      if (w.quiet < QUIET_CHECKS) return null
      const fresh = files.map((f) => f.name).filter((n) => !w.before?.has(n))
      if (fresh.length === 0) return held('다운로드가 끝났어요')
      const more = fresh.length > 1 ? ` 외 ${fresh.length - 1}개` : ''
      return {
        kind: 'bubble',
        text: `다운로드 끝났어요: ${fresh[0]}${more}`,
        holdMs: HOLD_MS,
        onClick: `watch:${this.remember(fresh[0])}`
      }
    }
    if (s.kind === 'windowClosed' && w.target) {
      if (await this.deps.windowExists(w.target.hwnd)) return null
      const name = quote(w.target.title)
      return held(s.reason === 'task' ? `${name} 끝난 것 같아요(창이 닫혔어요)` : `${name} 창이 닫혔어요`)
    }
    if (s.kind === 'text' && w.target) {
      const read = await this.deps.readText(w.target.hwnd)
      if (read === 'minimized' || read === 'unavailable') return null
      if (read === 'gone') return held(`창이 닫혀서 ${w.label} 그만 볼게요`)
      const n = countIn(read, s.text)
      if (n > (w.seen ?? 0)) return held(`${w.label}${iGa(s.text)} 떴어요 — ${w.target.title}`)
      w.seen = Math.min(w.seen ?? 0, n)
      return null
    }
    return null
  }

  /** A partial file written lately is there. */
  private receiving(files: DownloadEntry[]): boolean {
    const now = this.deps.now()
    return files.some((f) => RECEIVING.test(f.name) && now - f.modified < STALE_PARTIAL_MS)
  }

  private remember(file: string): number {
    const n = this.nextAction++
    this.actions.set(n, file)
    if (this.actions.size > ACTIONS_MAX) this.actions.delete(Math.min(...this.actions.keys()))
    return n
  }

  private finish(w: Watch, p: Presentation): void {
    this.watches = this.watches.filter((x) => x !== w)
    this.deps.notify(p)
  }
}
