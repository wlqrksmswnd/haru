import { describe, expect, test, vi } from 'vitest'
import { AgentService } from '../../src/main/agent/agentService'
import type { AgentResult } from '../../src/main/agent/agentRunner'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'

const W = 'C:\\w'
const result = (over: Partial<AgentResult> = {}): AgentResult => ({
  status: 'done',
  summary: '했어요',
  files: [`${W}\\a.md`],
  skipped: [],
  blocked: [],
  workDir: W,
  sessionId: 's1',
  ...over
})

function setup() {
  let session: string | undefined = 's1'
  const runner = {
    start: vi.fn((): 'started' | { busy: string } | 'noClaude' | 'noHook' => 'started'),
    resume: vi.fn((): 'started' | 'busy' | 'tooMany' | 'none' | 'noHook' => 'started'),
    status: vi.fn((): { task: string; startedAt: Date; doing: string } | null => null),
    cancel: vi.fn(() => true),
    sessionId: () => session
  }
  const notified: Presentation[] = []
  const progress = vi.fn()
  const opened: string[] = []
  const revealed: string[] = []
  const resolve = vi.fn(async (names: string[]) => names.map((n) => `C:\\resolved\\${n}`))
  const svc = new AgentService({
    runner,
    resolveFolders: resolve,
    now: () => new Date(2026, 11, 7, 10, 12, 0).getTime(),
    openPath: async (p) => {
      opened.push(p)
      return ''
    },
    reveal: (p) => void revealed.push(p),
    notify: (p) => void notified.push(p),
    progress
  })
  return { svc, progress, runner, notified, opened, revealed, resolve, setSession: (s?: string) => (session = s) }
}
const text = (o: ToolOutcome | null): string =>
  o && 'present' in o && o.present.kind === 'bubble' ? o.present.text : JSON.stringify(o)
const actions = (p: Presentation) => (p.kind === 'card' ? (p.actions ?? []) : [])
const num = (id: string) => Number(id.split(':')[1])

describe('AgentService', () => {
  test('delegate: folders resolved, started bubble; busy; no Claude Code', async () => {
    const t = setup()
    expect(text(await t.svc.delegate('하루시험 폴더 파일 목록을 표로 정리해서 파일로 만들어줘', ['하루시험']))).toBe(
      `맡았어요: ${'하루시험 폴더 파일 목록을 표로 정리해서 파일로 만들어줘'.slice(0, 29)}…. 끝나면 알려 드릴게요`
    )
    expect(t.runner.start).toHaveBeenCalledWith('하루시험 폴더 파일 목록을 표로 정리해서 파일로 만들어줘', ['C:\\resolved\\하루시험'])
    t.runner.start.mockReturnValueOnce({ busy: '사진 묶기' })
    expect(text(await t.svc.delegate('또', []))).toBe("지금 '사진 묶기'를 하고 있어요. 끝나면 맡겨 주세요")
    t.runner.start.mockReturnValueOnce({ busy: '파일 정돈' })
    expect(text(await t.svc.delegate('또', []))).toBe("지금 '파일 정돈'을 하고 있어요. 끝나면 맡겨 주세요")
    t.runner.start.mockReturnValueOnce('noClaude')
    expect(text(await t.svc.delegate('또', []))).toBe('맡기는 일은 Claude Code가 있어야 해요')
    t.runner.start.mockReturnValueOnce('noHook')
    expect(text(await t.svc.delegate('또', []))).toBe('판정 창구가 안 열려서 지금은 맡길 수 없어요. 하루를 다시 켜 주세요')
  })

  test('status and cancel', () => {
    const t = setup()
    expect(text(t.svc.status())).toBe('맡긴 일이 없어요')
    t.runner.status.mockReturnValue({ task: '사진 묶기', startedAt: new Date(2026, 11, 7, 10, 0, 0), doing: '파일 만드는 중' })
    expect(text(t.svc.status())).toBe("'사진 묶기' 12분째, 파일 만드는 중이에요")
    t.runner.status.mockReturnValue({ task: '사진 묶기', startedAt: new Date(2026, 11, 7, 10, 11, 40), doing: '시작하는 중' })
    expect(text(t.svc.status())).toBe("'사진 묶기' 방금 시작했어요, 시작하는 중이에요")
    expect(text(t.svc.cancel())).toBe('그만뒀어요')
    t.runner.cancel.mockReturnValue(false)
    expect(text(t.svc.cancel())).toBe('맡긴 일이 없어요')
  })

  test('done: the result card; open and folder buttons', async () => {
    const t = setup()
    t.svc.onDone(result(), '표 만들기')
    const card = t.notified[0]
    expect(card).toMatchObject({ kind: 'card', title: '끝났어요: 표 만들기' })
    const [open, folder] = actions(card)
    expect(await t.svc.act(num(open.id))).toBeNull()
    expect(t.opened).toEqual([`${W}\\a.md`])
    expect(await t.svc.act(num(folder.id))).toBeNull()
    expect(t.revealed).toEqual([`${W}\\a.md`])
    expect(await t.svc.act(9999)).toBeNull()
  })

  test('a cancelled run with nothing made shows no card', () => {
    const t = setup()
    t.svc.onDone(result({ status: 'cancelled', files: [] }), 'x')
    expect(t.notified).toEqual([])
    t.svc.onDone(result({ status: 'cancelled' }), 'x')
    expect(t.notified[0]).toMatchObject({ title: '그만뒀어요' })
  })

  test('"모두 해줘": a confirm card with the exact commands; yes resumes with the keys', async () => {
    const t = setup()
    const skipped = [{ key: 'k1', label: '파일 바꾸기: Move-Item a b', detail: 'Move-Item a b' }]
    t.svc.onDone(result({ skipped, files: [] }), '정리')
    const approve = actions(t.notified[0]).find((a) => a.label === '모두 해줘')!
    const o = await t.svc.act(num(approve.id))
    if (!o || !('confirm' in o)) throw new Error('expected a confirm card')
    expect(o.confirm.prompt).toMatchObject({ title: '이 일을 하게 할까요?', rows: [{ label: '1', value: 'Move-Item a b' }] })
    expect(t.runner.resume).not.toHaveBeenCalled()
    expect(await o.confirm.run()).toEqual({ kind: 'bubble', text: '허락한 일을 마저 하라고 했어요. 끝나면 알려 드릴게요' })
    expect(t.runner.resume).toHaveBeenCalledWith(['k1'])
    t.runner.resume.mockReturnValueOnce('tooMany')
    expect(await o.confirm.run()).toEqual({ kind: 'bubble', text: '해줘는 한 일에 3번까지예요' })
    t.runner.resume.mockReturnValueOnce('busy')
    expect(await o.confirm.run()).toEqual({ kind: 'bubble', text: '지금 다른 일을 하고 있어요. 끝나면 다시 눌러 주세요' })
    t.runner.resume.mockReturnValueOnce('noHook')
    expect(await o.confirm.run()).toEqual({ kind: 'bubble', text: '판정 창구가 안 열려서 지금은 맡길 수 없어요. 하루를 다시 켜 주세요' })
  })

  test('"모두 해줘" on an old card (another job since) does not resume', async () => {
    const t = setup()
    t.svc.onDone(result({ skipped: [{ key: 'k1', label: 'l', detail: 'd' }] }), '정리')
    const approve = actions(t.notified[0]).find((a) => a.label === '모두 해줘')!
    t.setSession('s2')
    expect(text(await t.svc.act(num(approve.id)))).toBe('지난 일이라 이어서 할 수 없어요')
  })

  test('an open that fails says so', async () => {
    const t = setup()
    const svc = new AgentService({
      runner: t.runner,
      resolveFolders: t.resolve,
      now: () => 0,
      openPath: async () => 'No application is associated',
      reveal: () => {},
      notify: (p) => void t.notified.push(p),
      progress: t.progress
    })
    svc.onDone(result(), 'x')
    const open = actions(t.notified[0])[0]
    expect(text(await svc.act(num(open.id)))).toBe('열지 못했어요: No application is associated')
  })
})

describe('progress card', () => {
  test('the result card waits to be pressed', () => {
    const { svc, notified } = setup()
    svc.onDone(result(), '스크린샷 정리')
    expect(notified[0]).toMatchObject({ kind: 'card', keep: true })
  })

  const card = { kind: 'progress', id: 'agent', title: '맡긴 일: 스크린샷 정리', detail: '뒤에서', cancel: 'agentCancel' }

  test('shows a progress card with cancel while delegated work runs', async () => {
    const { svc, progress } = setup()
    await svc.delegate('스크린샷 정리', [])
    expect(progress).toHaveBeenCalledExactlyOnceWith(card)
  })

  test('work that did not start has no card', async () => {
    const { svc, runner, progress } = setup()
    runner.start.mockReturnValueOnce('noClaude')
    await svc.delegate('스크린샷 정리', [])
    expect(progress).not.toHaveBeenCalled()
  })

  test('says what it does and for how long, only when that changes', async () => {
    const { svc, runner, progress } = setup()
    await svc.delegate('스크린샷 정리', [])
    runner.status.mockReturnValue({ task: '스크린샷 정리', startedAt: new Date(2026, 11, 7, 10, 9, 30), doing: '파일 읽는 중' })
    svc.tick()
    svc.tick()
    expect(progress).toHaveBeenCalledTimes(2)
    expect(progress).toHaveBeenLastCalledWith({ ...card, detail: '파일 읽는 중 · 2분째' })
  })

  test('removes the progress card when the work ends, also when it was cancelled', async () => {
    const { svc, progress } = setup()
    await svc.delegate('스크린샷 정리', [])
    svc.onDone(result({ status: 'cancelled', files: [] }), '스크린샷 정리')
    expect(progress).toHaveBeenLastCalledWith({ kind: 'progress', id: 'agent', title: '', done: true })
    svc.tick()
    expect(progress).toHaveBeenCalledTimes(2)
  })
})
