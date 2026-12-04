import { expect, test } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { wrapChild } from '../../src/main/tools/devServer'

function fakeProcess() {
  const proc = new EventEmitter() as EventEmitter & {
    pid: number
    stdout: PassThrough
    stderr: PassThrough
  }
  proc.pid = 42
  proc.stdout = new PassThrough()
  proc.stderr = new PassThrough()
  return proc
}
const tick = () => new Promise((r) => setTimeout(r, 10))

test('exit is reported only after the last output lines (exit fires before stdio drains)', async () => {
  const proc = fakeProcess()
  const child = wrapChild(proc as unknown as ChildProcess)
  const seen: string[] = []
  child.onLine((l) => seen.push(`line:${l}`))
  child.onExit((c) => seen.push(`exit:${c}`))
  proc.emit('exit', 1, null) // Node may fire 'exit' while stdout still holds data
  proc.stdout.write('      Tests  1 failed | 318 passed (319)\n')
  proc.stdout.end()
  proc.stderr.end()
  await tick()
  proc.emit('close', 1, null)
  await tick()
  expect(seen).toEqual(['line:      Tests  1 failed | 318 passed (319)', 'exit:1'])
  expect(child.pid).toBe(42)
})

test('a spawn error reports exit once with null', async () => {
  const proc = fakeProcess()
  const child = wrapChild(proc as unknown as ChildProcess)
  const codes: (number | null)[] = []
  child.onExit((c) => codes.push(c))
  proc.emit('error', new Error('ENOENT'))
  proc.emit('close', -4058, null)
  await tick()
  expect(codes).toEqual([null])
})
