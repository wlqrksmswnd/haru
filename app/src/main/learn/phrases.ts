import { parseKoreanNumber } from '../commands/koreanNumber'
import { matchIntent } from '../commands/matcher'
import { parseOpenFolder } from '../commands/fileParse'
import { spotifyQueryOk, type SpotifyWant } from '../commands/spotifyParse'
import type { ExecIntent } from '../ai/types'
import type { JsonStore, Memory } from '../store/jsonStore'

/** `query`: a Spotify search (stage 3.5-8), never left out. */
export type SlotKind = 'port' | 'app' | 'project' | 'query'
/**
 * A sentence the AI (or a candidate card) understood, remembered as a template: the value
 * the command used (port, app or project name) becomes the slot `{}` ("{} 날려" → killPort).
 * When the value was not in the sentence, the template is the whole sentence and the value
 * is kept in `fixed`.
 */
export type LearnedPhrase = {
  template: string
  kind: ExecIntent['kind']
  slot?: SlotKind
  fixed?: string | number
  /** spotifyPlay: a song, an artist's songs or a playlist (absent: any). */
  want?: SpotifyWant
  learnedAt: number
  lastUsedAt: number
  uses: number
}
/** `spoken`: the app/project name as said in the slot; absent for a fixed value. */
export type LearnedMatch = { key: string; intent: ExecIntent; spoken?: string }
type Template = Omit<LearnedPhrase, 'learnedAt' | 'lastUsedAt' | 'uses'>

export const MAX_PHRASES = 500
/** A phrase not used (or learned) for this long is dropped: a wrong one does not stay forever. */
export const PHRASE_TTL_MS = 30 * 86_400_000
const SLOT = '{}'
/** Fixed text (slot and spaces removed) shorter than this is too common to learn. */
const MIN_FIXED = 2
/** Trailing words that do not change the command; longest first. */
const ENDINGS = ['해 줘', '해줘', '줄래', '해봐', '줘', '봐', '요']
/** A token starting with a number: "8081", "8081번", "팔천팔십일번". */
const NUMBER_TOKEN = /^([0-9]+|[영공일이삼사오육칠팔구십백천만]+)(.*)$/

const PROJECT_KINDS = new Set<ExecIntent['kind']>([
  'openProject',
  'startServer',
  'stopServer',
  'restartServer',
  'showLogs',
  'runTests',
  'runBuild',
  'showTestLogs',
  'stopTests'
])

/** Same command, different wording by Whisper: "8,081 좀 날려줘." and "8081 날려" become one. */
export function normalizePhrase(text: string): string {
  let t = text
    .replace(/[.,?!~]/g, '')
    .replace(/(^|\s)좀(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  for (let changed = true; changed; ) {
    changed = false
    for (const e of ENDINGS) {
      if (t.endsWith(e) && t.length > e.length) {
        const rest = t.slice(0, -e.length).trim()
        if (rest === '') continue
        t = rest
        changed = true
        break
      }
    }
  }
  return t
}

/**
 * Particles at the end of a word ("크롬을", "화면에", "프로젝트로"), longest first. `batchim`:
 * true = only after a final consonant (을, 이, 은, 으로), false = only after none (를, 가, 는, 로;
 * 로 also after ㄹ), absent = any. After a non-Hangul letter or digit ("Discord를") any fits.
 */
const PARTICLES: { p: string; batchim?: boolean }[] = [
  { p: '에서' },
  { p: '으로', batchim: true },
  { p: '을', batchim: true },
  { p: '를', batchim: false },
  { p: '이', batchim: true },
  { p: '가', batchim: false },
  { p: '은', batchim: true },
  { p: '는', batchim: false },
  { p: '로', batchim: false },
  { p: '에' }
]
/** A word must keep at least this many letters once its particle is dropped ("아이" stays). */
const MIN_STEM = 2

/** The final consonant of a Hangul syllable: null for anything else, 0 for none, 8 for ㄹ. */
function jong(ch: string): number | null {
  const c = ch.charCodeAt(0)
  return c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 : null
}

function stripWord(w: string): string {
  if (w.includes(SLOT)) return w
  for (const { p, batchim } of PARTICLES) {
    if (!w.endsWith(p) || w.length - p.length < MIN_STEM) continue
    const stem = w.slice(0, -p.length)
    const j = jong(stem[stem.length - 1])
    if (j !== null && batchim !== undefined) {
      const ok = batchim ? j !== 0 && !(p === '으로' && j === 8) : j === 0 || (p === '로' && j === 8)
      if (!ok) continue
    }
    return stem
  }
  return w
}

/** Drops the particle at the end of each word: "크롬을 화면에 띄워" → "크롬 화면 띄워". */
export function stripParticles(t: string): string {
  return t
    .split(' ')
    .map(stripWord)
    .join(' ')
}

export function phraseKey(p: Pick<LearnedPhrase, 'template' | 'slot'>): string {
  return `${p.slot ?? 'none'}|${p.template}`
}

const fixedLength = (template: string): number =>
  template.replace(SLOT, '').replace(/\s+/g, '').length

/** The command's value and which slot it would fill. */
function valueOf(intent: ExecIntent): { slot: SlotKind; value: string | number } | null {
  switch (intent.kind) {
    case 'checkPort':
    case 'killPort':
      return { slot: 'port', value: intent.port }
    case 'launchApp':
    case 'closeApp':
      return { slot: 'app', value: intent.app }
    case 'showClaude':
    case 'addEvent':
    case 'moveEvent':
    case 'deleteEvent':
    case 'showSchedule':
    case 'showMail':
    case 'addTask':
    case 'showTasks':
    case 'arrangeWindows':
    case 'volume':
    case 'media':
    case 'openSite':
    case 'docker':
    case 'findFiles':
    case 'recentFiles':
    case 'setReminder':
    case 'showTimers':
    case 'cancelTimer':
    case 'laterCommand':
    case 'watch':
    case 'showWatches':
    case 'stopWatch':
    case 'delegate':
    case 'agentStatus':
    case 'agentCancel':
    case 'askScreen':
    case 'typeText':
    case 'dictate':
    case 'pressControl':
    case 'chatMessage':
    case 'integrationCall':
    case 'spotifyNow':
    case 'spotifySet':
      return null
    case 'spotifyPlay':
      return { slot: 'query', value: intent.query }
    case 'openFolder':
      return { slot: 'project', value: intent.name }
    default:
      return intent.project ? { slot: 'project', value: intent.project } : null
  }
}

function replacePort(t: string, port: number): string | null {
  const tokens = t.split(' ')
  for (let i = 0; i < tokens.length; i++) {
    const m = tokens[i].match(NUMBER_TOKEN)
    if (m && parseKoreanNumber(m[1]) === port) {
      tokens[i] = SLOT + m[2]
      return tokens.join(' ')
    }
  }
  return null
}

function replaceName(t: string, names: (string | undefined)[]): string | null {
  for (const name of names) {
    const n = name?.trim()
    if (!n) continue
    const i = t.toLowerCase().indexOf(n.toLowerCase())
    if (i >= 0) return t.slice(0, i) + SLOT + t.slice(i + n.length)
  }
  return null
}

/**
 * The template to learn from a sentence and the command it meant, or null when it must not
 * be learned (too little fixed text, or the rules already read it as another command).
 */
export function makeTemplate(text: string, intent: ExecIntent, spokenName?: string): Template | null {
  const t = stripParticles(normalizePhrase(text))
  if (t === '') return null
  const rule = matchIntent(text)
  // "○○ 꺼줘" reads as closing an app, which falls through when no such window is open: a
  // phrase learned for it ("블로그 꺼줘" = stop the blog server) is what runs then.
  if (rule && rule.kind !== intent.kind && rule.kind !== 'closeApp') return null

  const v = valueOf(intent)
  let out: Template
  if (!v) {
    out = { template: t, kind: intent.kind }
  } else {
    const replaced =
      v.slot === 'port'
        ? replacePort(t, v.value as number)
        : replaceName(t, [spokenName, String(v.value)])
    out = replaced
      ? { template: replaced, kind: intent.kind, slot: v.slot }
      : { template: t, kind: intent.kind, fixed: v.value }
    if (intent.kind === 'spotifyPlay' && intent.want !== 'any') out.want = intent.want
  }
  return fixedLength(out.template) < MIN_FIXED ? null : out
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The template as matched: particles dropped (old templates kept them), "{}번" as "{}". */
function cleanTemplate(p: LearnedPhrase): string {
  const t = stripParticles(p.template)
  return p.slot === 'port' ? t.replace(`${SLOT}번`, SLOT) : t
}

function templateRegex(p: LearnedPhrase): RegExp {
  const template = cleanTemplate(p)
  const i = template.indexOf(SLOT)
  if (!p.slot || i < 0) return new RegExp(`^${escapeRe(template)}$`)
  let before = template.slice(0, i)
  let after = template.slice(i + SLOT.length)
  let group: string
  // ㉡ "3000번" fills a port slot learned from "8081" and the other way round
  if (p.slot === 'port') group = '(\\S+?)번?'
  else if (p.slot === 'app' || p.slot === 'query') group = '(.+?)'
  else {
    // A project slot may be left out ("서버 올려"), together with the space next to it.
    if (after.startsWith(' ')) {
      after = after.slice(1)
      group = '(?:(.+?) )?'
    } else if (before.endsWith(' ')) {
      before = before.slice(0, -1)
      group = '(?: (.+?))?'
    } else group = '(.+?)?'
  }
  return new RegExp(`^${escapeRe(before)}${group}${escapeRe(after)}$`)
}

function intentFor(kind: ExecIntent['kind'], value: string | number | undefined, want?: SpotifyWant): ExecIntent | null {
  switch (kind) {
    case 'checkPort':
    case 'killPort': {
      // ㉠ "이 날려": a one-letter Hangul number is a word ("이" = this), not a port
      if (typeof value === 'string' && /^[영공일이삼사오육칠팔구십백천만]$/.test(value)) return null
      const port = typeof value === 'number' ? value : value ? parseKoreanNumber(value) : null
      if (port === null || !Number.isInteger(port) || port < 1 || port > 65535) return null
      return { kind, port }
    }
    case 'launchApp':
    case 'closeApp':
      return value === undefined || String(value).trim() === ''
        ? null
        : { kind, app: String(value).trim() }
    case 'showClaude':
    case 'spotifyNow':
      return { kind }
    case 'spotifyPlay': {
      // "{} 틀어" learned from a song must not send "에어컨 틀어줘" to Spotify
      const query = value === undefined ? '' : String(value).trim()
      return spotifyQueryOk(query) ? { kind, query, want: want ?? 'any' } : null
    }
    case 'openFolder': {
      // the name decides whether it is a known folder ("다운로드") or a project's
      const name = value === undefined ? '' : String(value).trim()
      if (name === '') return null
      return { kind, folder: parseOpenFolder(`${name} 폴더 열어`)?.folder ?? null, name }
    }
    default: {
      if (!PROJECT_KINDS.has(kind)) return null
      const project = value === undefined ? '' : String(value).trim()
      return (project ? { kind, project } : { kind }) as ExecIntent
    }
  }
}

/** Learned phrases that fit the sentence: longer fixed text first, then most recently used. */
/**
 * Another word order with the same fixed words around one slot ("지금 {} 띄워" for "{} 지금 띄워").
 * The last word (the verb, in Korean) must stay last; the slot's words must sit together.
 * Returns the slot's text ('' for a left-out project), or null when it does not fit.
 */
function reorderedSlot(t: string, p: LearnedPhrase): string | null {
  if (!p.slot) return null
  const words = cleanTemplate(p).split(' ')
  const slotAt = words.findIndex((w) => w.includes(SLOT))
  // only a slot that is a word of its own ("{}" or "{}번"), and something besides it
  if (slotAt < 0 || words.length < 2 || words[slotAt].replace(SLOT, '').replace(/^번$/, '') !== '') {
    return null
  }
  const fixed = words.filter((_, i) => i !== slotAt)
  const said = t.split(' ')
  const verb = fixed[fixed.length - 1]
  if (slotAt === words.length - 1 || said[said.length - 1] !== verb) return null
  // every fixed word once, the rest is the slot
  const left = [...said]
  const used: number[] = []
  for (const w of fixed) {
    const i = left.findIndex((x, j) => x === w && !used.includes(j))
    if (i < 0) return null
    used.push(i)
  }
  const rest = said.map((_, i) => i).filter((i) => !used.includes(i))
  if (rest.length === 0) return p.slot === 'project' ? '' : null
  if (rest[rest.length - 1] - rest[0] !== rest.length - 1) return null // not side by side
  if (p.slot === 'port' && rest.length !== 1) return null
  const value = rest.map((i) => said[i]).join(' ')
  return p.slot === 'port' ? value.replace(/번$/, '') : value
}

export function matchPhrases(text: string, phrases: Record<string, LearnedPhrase>): LearnedMatch[] {
  const t = stripParticles(normalizePhrase(text))
  if (t === '') return []
  const hits: {
    key: string
    intent: ExecIntent
    p: LearnedPhrase
    spoken?: string
    reordered: boolean
  }[] = []
  for (const [key, p] of Object.entries(phrases)) {
    const m = t.match(templateRegex(p))
    let slotText: string | undefined
    let reordered = false
    if (m) slotText = m[1]
    else {
      const r = reorderedSlot(t, p)
      if (r === null) continue
      slotText = r === '' ? undefined : r
      reordered = true
    }
    const value = p.slot ? slotText : p.fixed
    const intent = intentFor(p.kind, value, p.want)
    if (!intent) continue
    const spoken = p.slot && p.slot !== 'port' ? slotText?.trim() : undefined
    hits.push({ key, intent, p, reordered, ...(spoken ? { spoken } : {}) })
  }
  hits.sort(
    (a, b) =>
      Number(a.reordered) - Number(b.reordered) ||
      fixedLength(b.p.template) - fixedLength(a.p.template) ||
      b.p.lastUsedAt - a.p.lastUsedAt
  )
  return hits.map(({ key, intent, spoken }) => ({ key, intent, ...(spoken ? { spoken } : {}) }))
}

/** Learned phrases kept in memory.json (`learnedPhrases`). */
export class PhraseBook {
  constructor(
    private readonly memory: JsonStore<Memory>,
    private readonly now: () => number = Date.now
  ) {}

  /** The phrases still in use; expired ones are removed from memory.json on the way. */
  private all(): Record<string, LearnedPhrase> {
    const book = this.memory.get().learnedPhrases ?? {}
    const since = this.now() - PHRASE_TTL_MS
    const expired = Object.keys(book).filter((k) => book[k].lastUsedAt < since)
    if (expired.length === 0) return book
    this.memory.update((m) => {
      for (const k of expired) delete m.learnedPhrases[k]
    })
    return this.memory.get().learnedPhrases
  }

  /** Saves the template and returns its key; null when the sentence must not be learned. */
  learn(text: string, intent: ExecIntent, spokenName?: string): string | null {
    const t = makeTemplate(text, intent, spokenName)
    if (!t) return null
    const key = phraseKey(t)
    const at = this.now()
    this.all() // drop expired phrases first, so they do not count toward the cap
    this.memory.update((m) => {
      const book = (m.learnedPhrases ??= {})
      book[key] = { ...t, learnedAt: at, lastUsedAt: at, uses: 0 }
      const keys = Object.keys(book)
      if (keys.length > MAX_PHRASES) {
        keys
          .sort((a, b) => book[a].lastUsedAt - book[b].lastUsedAt)
          .slice(0, keys.length - MAX_PHRASES)
          .forEach((k) => delete book[k])
      }
    })
    return key
  }

  match(text: string): LearnedMatch[] {
    return matchPhrases(text, this.all())
  }

  used(key: string): void {
    if (!this.all()[key]) return
    const at = this.now()
    this.memory.update((m) => {
      const p = m.learnedPhrases[key]
      if (!p) return
      p.lastUsedAt = at
      p.uses += 1
    })
  }

  forget(key: string): void {
    if (!this.all()[key]) return
    this.memory.update((m) => {
      delete m.learnedPhrases[key]
    })
  }

  count(): number {
    return Object.keys(this.all()).length
  }
}
