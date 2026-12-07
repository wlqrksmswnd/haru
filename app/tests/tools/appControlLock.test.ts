import { expect, test, vi } from 'vitest'
import { BUSY_TEXT, OneAtATime } from '../../src/main/tools/appControlLock'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const busy = (): ToolOutcome => ({ present: bubble(BUSY_TEXT) })

/** A promise and its resolve, to hold a flow open. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {}
  const wait = new Promise<void>((r) => (open = r))
  return { wait, open }
}

test('a second request while one runs gets the busy answer and calls nothing', async () => {
  const lock = new OneAtATime()
  const g = gate()
  const first = vi.fn(async () => {
    await g.wait
    return 'first'
  })
  const second = vi.fn(async () => 'second')
  const p1 = lock.tryRun(first, () => 'busy')
  expect(lock.busy).toBe(true)
  await expect(lock.tryRun(second, () => 'busy')).resolves.toBe('busy')
  expect(second).not.toHaveBeenCalled()
  g.open()
  await expect(p1).resolves.toBe('first')
  expect(lock.busy).toBe(false)
  // after the first finished a new request runs
  await expect(lock.tryRun(second, () => 'busy')).resolves.toBe('second')
  expect(second).toHaveBeenCalledTimes(1)
})

test('a flow that throws frees the lock', async () => {
  const lock = new OneAtATime()
  await expect(lock.tryRun(async () => Promise.reject(new Error('x')), () => 'busy')).rejects.toThrow('x')
  await expect(lock.tryRun(async () => 'ok', () => 'busy')).resolves.toBe('ok')
})

test("a confirm card's yes and choices take the lock when they run", async () => {
  const lock = new OneAtATime()
  const run = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('눌렀어요') }))
  const choice = vi.fn(async (): Promise<ToolOutcome> => ({ present: bubble('골랐어요') }))
  const o = lock.guardOutcome(
    { confirm: { prompt: bubble('누를까요?'), run, choices: [choice] } },
    busy
  )
  if (!('confirm' in o)) throw new Error('confirm expected')
  const g = gate()
  const other = lock.tryRun(async () => g.wait, () => undefined)
  await expect(o.confirm.run()).resolves.toEqual(busy())
  await expect(o.confirm.choices![0]()).resolves.toEqual(busy())
  expect(run).not.toHaveBeenCalled()
  expect(choice).not.toHaveBeenCalled()
  g.open()
  await other
  await expect(o.confirm.run()).resolves.toEqual({ present: bubble('눌렀어요') })
  expect(run).toHaveBeenCalledTimes(1)
})

test('a plain outcome is passed through untouched', () => {
  const lock = new OneAtATime()
  const o: ToolOutcome = { present: bubble('x'), ok: true }
  expect(lock.guardOutcome(o, busy)).toBe(o)
})
