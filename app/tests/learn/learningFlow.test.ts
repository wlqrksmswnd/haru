import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Orchestrator, type Deps } from '../../src/main/orchestrator'
import { matchIntent } from '../../src/main/commands/matcher'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'
import type { AiResult } from '../../src/main/ai/types'
import { PhraseBook } from '../../src/main/learn/phrases'
import { HistoryLog } from '../../src/main/learn/history'
import { buildCandidates } from '../../src/main/learn/candidates'
import { DEFAULT_MEMORY, JsonStore } from '../../src/main/store/jsonStore'

/** The real matcher, PhraseBook, HistoryLog and candidates; only tools and the AI are fake. */
const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-flow-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

function realSetup(results: AiResult[]) {
  const memory = new JsonStore(path.join(dir, 'memory.json'), DEFAULT_MEMORY)
  const phrases = new PhraseBook(memory)
  const history = new HistoryLog(path.join(dir, 'history.jsonl'))
  const presented: Presentation[] = []
  const interpret = vi.fn(async (): Promise<AiResult> => results.shift() ?? { kind: 'unknown' })
  const ran = vi.fn(async () => bubble('껐어요'))
  const killPort = vi.fn(async (port: number): Promise<ToolOutcome> => ({
    confirm: {
      prompt: {
        kind: 'card',
        title: `${port} 끌까요?`,
        rows: [],
        actions: [
          { id: 'yes', label: '네' },
          { id: 'no', label: '아니요' }
        ]
      },
      run: ran
    }
  }))
  const checkPort = vi.fn(async (port: number): Promise<ToolOutcome> => ({
    present: bubble(`${port} 확인했어요`)
  }))
  const ok = async (): Promise<ToolOutcome> => ({ present: bubble('ok') })
  const deps: Deps = {
    match: matchIntent,
    launchApp: ok,
    checkPort,
    killPort,
    resolveProject: async () => ({ error: '없음' }),
    openProject: ok,
    servers: { start: ok, stop: ok, restart: ok, logs: () => ({ present: bubble('logs') }) },
    tasks: { run: () => ({ present: bubble('run') }), stop: ok, logs: () => ({ present: bubble('l') }) },
    rememberProject: () => {},
    ai: { interpreter: { interpret }, context: async () => ({ apps: [], projects: [] }) },
    learning: {
      match: (t) => phrases.match(t),
      learn: (t, i, s) => phrases.learn(t, i, s),
      used: (k) => phrases.used(k),
      forget: (k) => phrases.forget(k),
      candidates: async (t) =>
        buildCandidates(t, { projects: [], apps: [], kinds: history.frequency().kinds }),
      record: (e) => history.record(e),
      stats: () => ({ phrases: phrases.count(), noAiRate: history.noAiRate(7) })
    },
    learnAlias: () => {},
    copy: () => {},
    openUrl: () => {},
    showClaude: ok,
    present: (p) => presented.push(p),
    setState: () => {}
  }
  return { orch: new Orchestrator(deps), presented, interpret, killPort, checkPort, ran, phrases, history }
}

test('taught once by the AI, the same and a re-numbered sentence need no AI', async () => {
  const s = realSetup([{ kind: 'intent', intent: { kind: 'killPort', port: 8081 } }])
  await s.orch.handleTranscript('8081 날려')
  expect(s.presented[0]).toMatchObject({ kind: 'card', title: '8081 끌까요?' })
  await s.orch.handleAction('yes')
  expect(s.presented[1]).toEqual(bubble("껐어요 · '8081 날려'를 기억했어요"))
  expect(s.interpret).toHaveBeenCalledTimes(1)

  await s.orch.handleTranscript('8081 날려')
  await s.orch.handleTranscript('3,000 좀 날려줘.')
  expect(s.interpret).toHaveBeenCalledTimes(1) // 0 AI calls for both
  expect(s.killPort).toHaveBeenLastCalledWith(3000)
  const card = s.presented.at(-1)
  expect(card).toMatchObject({ kind: 'card', title: '3000 끌까요?' })
  expect(card?.kind === 'card' && card.actions?.map((a) => a.id)).toEqual(['yes', 'no', 'forget'])

  // the forget button removes it: the next time goes to the AI again
  await s.orch.handleAction('forget')
  expect(s.presented.at(-1)).toEqual(bubble('그 말은 잊을게요'))
  expect(s.phrases.count()).toBe(0)
  await s.orch.handleTranscript('3000 날려')
  expect(s.interpret).toHaveBeenCalledTimes(2)

  expect(s.history.noAiRate(7)).not.toBeNull()
})

test('no key: candidate card teaches the phrase, then it runs directly', async () => {
  const noKey: AiResult = { kind: 'error', reason: 'noKey' }
  const s = realSetup([noKey, noKey])
  await s.orch.handleTranscript('8081 뭐하고 있어') // first time: the no-key notice
  await s.orch.handleTranscript('8081 뭐하고 있어')
  expect(s.presented[1]).toMatchObject({
    kind: 'card',
    title: "'8081 뭐하고 있어'를 못 알아들었어요"
  })
  await s.orch.handleAction('pick:0')
  expect(s.checkPort).toHaveBeenCalledWith(8081)
  expect(s.presented[2]).toEqual(bubble("8081 확인했어요 · '8081 뭐하고 있어'를 기억했어요"))

  await s.orch.handleTranscript('5173 뭐하고 있어?')
  expect(s.interpret).toHaveBeenCalledTimes(2)
  expect(s.checkPort).toHaveBeenLastCalledWith(5173)
  expect(s.presented.at(-1)).toEqual(bubble('5173 확인했어요'))
})
