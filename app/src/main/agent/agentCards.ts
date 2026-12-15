import path from 'node:path'
import { HOLD_MS, type ActionId, type CardRow, type Presentation } from '../commands/types'
import { plainText } from '../ai/plainText'
import type { AgentResult, Skipped } from './agentRunner'

/** Stage 3.5-5: what a delegated task's result card and its "모두 해줘" confirm card show. */
export type CardAct = { kind: 'open'; file: string } | { kind: 'reveal'; file: string } | { kind: 'approve' }

/**
 * An agent that read the web wrote these files: only plain documents and pictures open with a click
 * (an .hta, .website or macro document could run something); everything else shows its folder.
 */
const OPENABLE = new Set([
  'md', 'txt', 'csv', 'tsv', 'pdf', 'json', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'docx', 'xlsx', 'pptx'
])
export const opensSafely = (file: string): boolean => OPENABLE.has(path.extname(file).slice(1).toLowerCase())

const SUMMARY_MAX = 400
const MAX_FILES = 5
const MAX_LINES = 5

export const short = (s: string, n = 30): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

const ERROR_TEXT: Record<'noClaude' | 'login' | 'limit', string> = {
  noClaude: '맡기는 일은 Claude Code가 있어야 해요',
  login: '터미널에서 claude를 한 번 켜서 로그인해 주세요',
  limit: 'Claude 사용 한도에 걸렸어요'
}

function title(r: AgentResult, task: string): string {
  switch (r.status) {
    case 'done':
      return `끝났어요: ${short(task)}`
    case 'timeout':
      return '15분이 넘어서 멈췄어요'
    case 'cancelled':
      return '그만뒀어요'
    case 'failed':
      return r.error === 'other' || r.error === undefined
        ? `맡긴 일이 실패했어요${r.errorText ? `: ${short(r.errorText, 60)}` : ''}`
        : '맡긴 일이 실패했어요'
  }
}

/** Lines of the agent's summary, markdown removed, at most 400 characters in all. */
function summaryRows(text: string): CardRow[] {
  let left = SUMMARY_MAX
  const rows: CardRow[] = []
  for (const line of plainText(text).split('\n')) {
    const l = line.trim()
    if (l === '' || left <= 0) continue
    const cut = l.length > left ? `${l.slice(0, left)}…` : l
    left -= l.length
    rows.push({ label: '', value: cut })
  }
  return rows
}

/** More than five: the first five and "외 N개". */
function listed(label: string, items: string[]): CardRow[] {
  const rows = items.slice(0, MAX_LINES).map((value, i) => ({ label: i === 0 ? label : '', value }))
  if (items.length > MAX_LINES) rows.push({ label: '', value: `외 ${items.length - MAX_LINES}개` })
  return rows
}

export function resultCard(r: AgentResult, task: string, id: (a: CardAct) => ActionId): Presentation {
  const rows: CardRow[] = []
  const actions: { id: ActionId; label: string }[] = []
  if (r.status === 'failed' && r.error && r.error !== 'other') {
    rows.push({ label: '', value: ERROR_TEXT[r.error] })
  }
  rows.push(...summaryRows(r.summary))
  r.files.slice(0, MAX_FILES).forEach((file, i) => {
    rows.push({ label: String(i + 1), value: path.win32.basename(file) })
    if (opensSafely(file)) actions.push({ id: id({ kind: 'open', file }), label: `${i + 1}번 열기` })
    actions.push({ id: id({ kind: 'reveal', file }), label: `${i + 1}번 폴더` })
  })
  rows.push(...listed('확인 필요', r.skipped.map((s) => s.label)))
  rows.push(...listed('막힘', r.blocked))
  if (r.skipped.length > 0) actions.push({ id: id({ kind: 'approve' }), label: '모두 해줘' })
  return {
    kind: 'card',
    title: title(r, task),
    rows,
    ...(actions.length > 0 ? { actions } : {}),
    holdMs: HOLD_MS,
    dismiss: true,
    keep: true
  }
}

/** "모두 해줘": every exact command and path, before anything runs. */
export function approveCard(skipped: Skipped[]): Presentation {
  return {
    kind: 'card',
    title: '이 일을 하게 할까요?',
    rows: skipped.map((s, i) => ({ label: String(i + 1), value: s.detail })),
    actions: [
      { id: 'yes', label: '해줘' },
      { id: 'no', label: '아니요' }
    ]
  }
}
