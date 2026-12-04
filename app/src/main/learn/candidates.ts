import { parseKoreanNumber } from '../commands/koreanNumber'
import { normalizeName } from '../context/projects'
import type { ExecIntent } from '../ai/types'
import { normalizePhrase } from './phrases'

export type Candidate = { label: string; intent: ExecIntent }
export type CandidateContext = {
  /** Project names (and learned project aliases), most used first. */
  projects: string[]
  /** Shortcut names and app aliases. */
  apps: string[]
  /** How often each command kind was used. */
  kinds: Map<string, number>
}

export const MAX_CANDIDATES = 4
/** Arabic digits, or Hangul numerals with a unit or of two letters and more ("삼천", "팔일"). */
const NUMBER = /^([0-9]+|[영공일이삼사오육칠팔구십백천만]+)/

const PROJECT_COMMANDS: { kind: ExecIntent['kind']; label: (n: string) => string }[] = [
  { kind: 'openProject', label: (n) => `${n} 열기` },
  { kind: 'startServer', label: (n) => `${n} 서버 켜기` },
  { kind: 'runTests', label: (n) => `${n} 테스트` },
  { kind: 'stopServer', label: (n) => `${n} 서버 끄기` }
]
const PLAIN_COMMANDS: Candidate[] = [
  { label: '서버 켜기', intent: { kind: 'startServer' } },
  { label: '서버 로그 보기', intent: { kind: 'showLogs' } },
  { label: '테스트 돌리기', intent: { kind: 'runTests' } }
]

function findPort(text: string): number | null {
  for (const token of text.split(' ')) {
    const m = token.match(NUMBER)?.[1]
    if (!m) continue
    if (!/^[0-9]+$/.test(m) && m.length < 2 && !/[십백천만]/.test(m)) continue
    const n = parseKoreanNumber(m)
    if (n !== null && n >= 1 && n <= 65535) return n
  }
  return null
}

/** The longest known name that appears in the sentence (spaces and case ignored). */
function findName(text: string, names: string[]): string | null {
  const t = normalizeName(text)
  let best: string | null = null
  for (const name of names) {
    const n = normalizeName(name)
    if (n.length < 2 || !t.includes(n)) continue
    if (!best || n.length > normalizeName(best).length) best = name
  }
  return best
}

const byFrequency = <T>(items: T[], kind: (t: T) => string, kinds: Map<string, number>): T[] =>
  items
    .map((item, i) => ({ item, i, n: kinds.get(kind(item)) ?? 0 }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((x) => x.item)

/**
 * Commands the user may have meant by a sentence nobody understood, built from the values
 * that can be recognised in it (a port number, a project or app name). With no value, the
 * plain commands the user runs most. At most MAX_CANDIDATES.
 */
export function buildCandidates(text: string, ctx: CandidateContext): Candidate[] {
  const t = normalizePhrase(text)
  const out: Candidate[] = []

  const port = findPort(t)
  if (port !== null) {
    out.push(
      { label: `${port}번 포트 확인`, intent: { kind: 'checkPort', port } },
      { label: `${port}번 포트 끄기`, intent: { kind: 'killPort', port } }
    )
  }

  const project = findName(t, ctx.projects)
  if (project) {
    for (const c of byFrequency(PROJECT_COMMANDS, (c) => c.kind, ctx.kinds)) {
      out.push({ label: c.label(project), intent: { kind: c.kind, project } as ExecIntent })
    }
  }

  const app = findName(t, ctx.apps)
  if (app && (!project || normalizeName(app) !== normalizeName(project))) {
    out.push({ label: `${app} 켜기`, intent: { kind: 'launchApp', app } })
  }

  if (out.length === 0) {
    const used = PLAIN_COMMANDS.filter((c) => (ctx.kinds.get(c.intent.kind) ?? 0) > 0)
    out.push(...byFrequency(used, (c) => c.intent.kind, ctx.kinds))
  }
  return out.slice(0, MAX_CANDIDATES)
}
