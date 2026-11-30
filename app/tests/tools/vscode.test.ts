import { expect, test } from 'vitest'
import { fakeExec } from '../helpers'
import { openProjectTool } from '../../src/main/tools/vscode'

const proj = { name: 'Path Mix', path: 'C:/d/Path Mix' }

test('opens project via code and confirms', async () => {
  const exec = fakeExec()
  const out = await openProjectTool(exec, proj)
  expect(exec.calls).toEqual([{ file: 'cmd.exe', args: ['/c', 'code', 'C:/d/Path Mix'] }])
  expect(out).toEqual({ present: { kind: 'bubble', text: 'Path Mix 열었어요' } })
})

test('non-zero exit gives failure bubble', async () => {
  const out = await openProjectTool(fakeExec({ code: 1 }), proj)
  expect(out).toEqual({ present: { kind: 'bubble', text: 'VS Code를 열지 못했어요' } })
})
