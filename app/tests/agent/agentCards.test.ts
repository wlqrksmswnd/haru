import { describe, expect, test } from 'vitest'
import { approveCard, resultCard, type CardAct } from '../../src/main/agent/agentCards'
import type { AgentResult } from '../../src/main/agent/agentRunner'
import type { ActionId } from '../../src/main/commands/types'

const W = 'C:\\Users\\u\\AppData\\Roaming\\Haru\\agent\\20261207-100000'
const base = (over: Partial<AgentResult> = {}): AgentResult => ({
  status: 'done',
  summary: '',
  files: [],
  skipped: [],
  blocked: [],
  workDir: W,
  ...over
})
const ids = (): { id: (a: CardAct) => ActionId; acts: CardAct[] } => {
  const acts: CardAct[] = []
  return {
    acts,
    id: (a) => {
      acts.push(a)
      return `agent:${acts.length}` as ActionId
    }
  }
}
const card = (r: AgentResult, task = '하루시험 폴더 목록 표로') => {
  const i = ids()
  const p = resultCard(r, task, i.id)
  if (p.kind !== 'card') throw new Error('not a card')
  return { ...p, acts: i.acts }
}

describe('resultCard', () => {
  test('only plain document and picture kinds get an open button (final review)', () => {
    const safe = ['a.md', 'b.csv', 'c.pdf', 'd.png', 'e.docx', 'f.txt', 'g.jpg', 'h.xlsx', 'i.json']
    const risky = ['r.hta', 'x.website', 'y.theme', 'm.docm', 'n.xlsm', 'p.html', 'q', 's.svg', 't.mht']
    const opens = (files: string[]): number =>
      (card(base({ files: files.map((f) => `${W}\\${f}`) })).actions ?? []).filter((a) => a.label.endsWith('열기')).length
    for (let i = 0; i < safe.length; i += 5) expect(opens(safe.slice(i, i + 5))).toBe(safe.slice(i, i + 5).length)
    for (let i = 0; i < risky.length; i += 5) expect(opens(risky.slice(i, i + 5))).toBe(0)
  })

  test('done: summary without markdown, files with open and folder buttons', () => {
    const c = card(
      base({
        summary: '**표**를 만들었어요.\n- 파일: `목록.md`',
        files: [`${W}\\목록.md`, `${W}\\merge.py`]
      })
    )
    expect(c.title).toBe('끝났어요: 하루시험 폴더 목록 표로')
    expect(c.rows.slice(0, 2).map((r) => r.value)).toEqual(['표를 만들었어요.', '• 파일: 목록.md'])
    expect(c.rows).toContainEqual({ label: '1', value: '목록.md' })
    expect(c.rows).toContainEqual({ label: '2', value: 'merge.py' })
    // a script is never opened, only shown in its folder
    expect(c.actions?.map((a) => a.label)).toEqual(['1번 열기', '1번 폴더', '2번 폴더'])
    expect(c.acts).toEqual([
      { kind: 'open', file: `${W}\\목록.md` },
      { kind: 'reveal', file: `${W}\\목록.md` },
      { kind: 'reveal', file: `${W}\\merge.py` }
    ])
    expect(c.holdMs).toBe(600_000)
  })

  test('the summary is cut at 400 characters; the task in the title at 30', () => {
    const c = card(base({ summary: '가'.repeat(600) }), '나'.repeat(50))
    expect(c.rows.map((r) => r.value).join('').length).toBeLessThanOrEqual(401)
    expect(c.title).toBe(`끝났어요: ${'나'.repeat(29)}…`)
  })

  test('at most 5 files', () => {
    const files = Array.from({ length: 7 }, (_, i) => `${W}\\f${i}.txt`)
    const c = card(base({ files }))
    expect(c.rows.filter((r) => /^\d$/.test(r.label))).toHaveLength(5)
  })

  test('skipped: 5 lines and "외 N개", one "모두 해줘" button; blocked without a button', () => {
    const skipped = Array.from({ length: 7 }, (_, i) => ({ key: `k${i}`, label: `파일 바꾸기: Move-Item ${i}`, detail: `Move-Item ${i}` }))
    const c = card(base({ skipped, blocked: ['휴지통을 거치지 않는 지우기: Remove-Item a'] }))
    const askRows = c.rows.filter((r) => r.value.startsWith('파일 바꾸기'))
    expect(askRows).toHaveLength(5)
    expect(c.rows).toContainEqual({ label: '', value: '외 2개' })
    expect(c.rows.find((r) => r.value.startsWith('파일 바꾸기'))?.label).toBe('확인 필요')
    expect(c.rows).toContainEqual({ label: '막힘', value: '휴지통을 거치지 않는 지우기: Remove-Item a' })
    expect(c.actions?.map((a) => a.label)).toEqual(['모두 해줘'])
    expect(c.acts).toEqual([{ kind: 'approve' }])
  })

  test.each<[AgentResult['error'], string]>([
    ['noClaude', '맡기는 일은 Claude Code가 있어야 해요'],
    ['login', '터미널에서 claude를 한 번 켜서 로그인해 주세요'],
    ['limit', 'Claude 사용 한도에 걸렸어요']
  ])('error %s', (error, text) => {
    const c = card(base({ status: 'failed', error, errorText: 'x' }))
    expect(c.title).toBe('맡긴 일이 실패했어요')
    expect(c.rows[0]).toEqual({ label: '', value: text })
  })

  test('other errors show their first line', () => {
    const c = card(base({ status: 'failed', error: 'other', errorText: 'Error: boom' }))
    expect(c.title).toBe('맡긴 일이 실패했어요: Error: boom')
  })

  test('timeout and cancelled keep the files made so far', () => {
    const t = card(base({ status: 'timeout', files: [`${W}\\a.md`] }))
    expect(t.title).toBe('15분이 넘어서 멈췄어요')
    expect(t.rows).toContainEqual({ label: '1', value: 'a.md' })
    expect(card(base({ status: 'cancelled' })).title).toBe('그만뒀어요')
  })
})

test('approveCard: every exact command, yes and no', () => {
  const p = approveCard([
    { key: 'a', label: '파일 바꾸기: Move-Item a.jpg b\\', detail: 'Move-Item a.jpg b\\' },
    { key: 'b', label: '스크립트 실행: python merge.py', detail: 'python ' + 'x'.repeat(200) }
  ])
  expect(p).toEqual({
    kind: 'card',
    title: '이 일을 하게 할까요?',
    rows: [
      { label: '1', value: 'Move-Item a.jpg b\\' },
      { label: '2', value: 'python ' + 'x'.repeat(200) }
    ],
    actions: [
      { id: 'yes', label: '해줘' },
      { id: 'no', label: '아니요' }
    ]
  })
})
