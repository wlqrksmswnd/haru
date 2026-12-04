import { expect, test } from 'vitest'
import { fakeExec } from '../helpers'
import { CLAUDE_PROCESS, isClaudeInFront, showClaudeTool } from '../../src/main/claude/window'

const say = (text: string) => ({ present: { kind: 'bubble', text } })

test('front/flash/none outputs', async () => {
  expect(await showClaudeTool(fakeExec({ stdout: 'front\r\n' }))).toEqual(say('Claude 열었어요'))
  expect(await showClaudeTool(fakeExec({ stdout: 'flash\r\n' }))).toEqual(
    say('작업표시줄에서 Claude를 눌러 주세요')
  )
  expect(await showClaudeTool(fakeExec({ stdout: 'none\r\n' }))).toEqual(
    say('Claude 앱이 켜져 있지 않아요')
  )
})

test('one PowerShell call that looks for the Claude process and brings it forward', async () => {
  const exec = fakeExec({ stdout: 'front' })
  await showClaudeTool(exec)
  expect(exec.calls).toHaveLength(1)
  expect(exec.calls[0].file).toBe('powershell.exe')
  const script = exec.calls[0].args.at(-1) ?? ''
  expect(script).toContain(`Get-Process -Name '${CLAUDE_PROCESS}'`)
  expect(script).toContain('MainWindowHandle')
  expect(script).toContain('SetForegroundWindow')
  expect(script).toContain('FlashWindow')
})

test('PowerShell failure → cannot open', async () => {
  expect(await showClaudeTool(fakeExec({ code: 1, stdout: '' }))).toEqual(
    say('Claude 창을 열지 못했어요')
  )
})

test('isClaudeInFront is case-insensitive', () => {
  expect(isClaudeInFront({ title: 'Claude', processName: 'Claude' })).toBe(true)
  expect(isClaudeInFront({ title: 'x', processName: 'CLAUDE' })).toBe(true)
  expect(isClaudeInFront({ title: 'Claude', processName: 'chrome' })).toBe(false)
  expect(isClaudeInFront(null)).toBe(false)
})
