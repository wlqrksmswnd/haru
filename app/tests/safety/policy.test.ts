import { describe, expect, test } from 'vitest'
import { askOrRun, classifyCommand, isRunnableFile } from '../../src/main/safety/policy'
import type { Presentation } from '../../src/main/commands/types'

const ps = (script: string) =>
  classifyCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])

describe('classifyCommand', () => {
  test.each([
    ['Format-Volume -DriveLetter D', 'block'],
    ['format D: /q', 'block'],
    ['Stop-Computer', 'block'],
    ['Restart-Computer -Force', 'block'],
    ['shutdown /s /t 0', 'block'],
    ['Clear-Disk -Number 1', 'block'],
    ['Remove-Item C:\\x -Recurse', 'block'],
    ['REMOVE-ITEM x', 'block'],
    ['ri x', 'block'],
    ['Get-Process; Remove-Item x', 'block'],
    ['cmd /c del x', 'block'],
    ['Stop-Process -Id 12', 'ask'],
    ['Move-Item a b', 'ask'],
    ['Set-Content a.txt hi', 'ask'],
    ['Set-ItemProperty HKCU:\\x -Name y -Value 1', 'ask'],
    ['Start-Process notepad -Verb RunAs', 'ask'],
    ['Start-Process notepad', 'read'],
    ['Get-Date -Format yyyy', 'read'],
    ['Write-Output "format"', 'read'],
    ['Get-NetTCPConnection -LocalPort 3000', 'read'],
    ['[Console]::OutputEncoding=[Text.Encoding]::UTF8;Get-Process', 'read']
  ])('powershell %s → %s', (script, want) => {
    expect(ps(script).class).toBe(want)
  })

  test.each([
    ['taskkill', ['/PID', '123', '/T', '/F'], 'ask'],
    ['shutdown', ['/r'], 'block'],
    ['C:\\Windows\\System32\\shutdown.exe', ['/r'], 'block'],
    ['cmd.exe', ['/c', 'rd', '/s', '/q', 'C:\\x'], 'block'],
    ['git', ['log', '--format=%H'], 'read'],
    ['npm', ['run', 'format'], 'read'],
    ['code', ['C:\\proj'], 'read']
  ] as const)('%s %j → %s', (file, args, want) => {
    expect(classifyCommand(file, [...args]).class).toBe(want)
  })

  // Final review: commands hidden from a first-word-only check
  test.each([
    ['$null = Remove-Item x', 'block'],
    ['(Remove-Item x)', 'block'],
    ['& { Remove-Item x }', 'block'],
    ['gci | % { ri $_ }', 'block'],
    ["iex 'Remove-Item x'", 'block'],
    ['Invoke-Expression $s', 'block'],
    ["[IO.File]::Delete('x')", 'block'],
    ["[System.IO.Directory]::Delete('x', $true)", 'block'],
    ["Start-Process shutdown -ArgumentList '/s'", 'block'],
    ['Clear-RecycleBin -Force', 'block'],
    ['mv a b', 'ask'],
    ["Write-Output 'x;del y'", 'read'],
    ["Get-ChildItem | Where-Object { $_.Name -match 'a|rd' }", 'read'],
    ["Start-Process -FilePath 'C:\Apps\Ap(p) = rd.lnk'", 'read']
  ])('powershell %s → %s', (script, want) => {
    expect(ps(script).class).toBe(want)
  })

  test.each([
    ['powershell', ['Remove-Item', 'x'], 'block'],
    ['powershell.exe', ['-NoProfile', '-Com', 'Remove-Item x'], 'block'],
    ['powershell', ['-EncodedCommand', 'AAA'], 'block'],
    ['pwsh', ['-enc', 'AAA'], 'block'],
    ['cmd', ['/c', 'echo hi&del x'], 'block'],
    ['format', ['/q', 'D:'], 'block'],
    ['git', ['clean', '-fdx'], 'block']
  ] as const)('%s %j → %s', (file, args, want) => {
    expect(classifyCommand(file, [...args]).class).toBe(want)
  })

  test('a blocked command says why', () => {
    expect(ps('Stop-Computer').reason).toBe('종료·재시작')
    expect(ps('Remove-Item x').reason).toBe('휴지통을 거치지 않는 지우기')
    expect(classifyCommand('taskkill', ['/PID', '1']).reason).toBe('프로세스 종료')
  })
})

describe('askOrRun', () => {
  const prompt: Presentation = { kind: 'card', title: '지울까요?', rows: [] }

  test('safe mode: a confirm card, nothing run yet', async () => {
    let ran = false
    const o = await askOrRun('delete', true, prompt, async () => {
      ran = true
      return { kind: 'bubble', text: '지웠어요' }
    })
    expect(ran).toBe(false)
    expect('confirm' in o && o.confirm.prompt).toEqual({ ...prompt, tone: 'danger' })
  })

  test('safe mode off: runs at once', async () => {
    const o = await askOrRun('delete', false, prompt, async () => ({ kind: 'bubble', text: '지웠어요' }))
    expect(o).toEqual({ present: { kind: 'bubble', text: '지웠어요' } })
  })

  test('safe mode off: a ToolOutcome from run passes through', async () => {
    const out = { present: { kind: 'bubble' as const, text: 'x' }, ok: true as const }
    expect(await askOrRun('send', false, prompt, async () => out)).toBe(out)
  })
})

test('docker: stopping or removing asks, listing and starting are reads', () => {
  for (const a of [['stop', 'x'], ['kill', 'x'], ['rm', 'x'], ['restart', 'x'], ['rmi', 'x']])
    expect(classifyCommand('docker', a).class).toBe('ask')
  expect(classifyCommand('docker', ['ps']).class).toBe('read')
  expect(classifyCommand('docker', ['start', 'x']).class).toBe('read')
})

test('isRunnableFile: programs and scripts, not documents (stage 3.5-3)', () => {
  for (const p of ['a.EXE', 'b.ps1', 'c.lnk', 'd.url', 'e.bat', 'C:\\x\\f.cmd', 'g.msi', 'h.vbs', 'i.js'])
    expect(isRunnableFile(p), p).toBe(true)
  for (const p of ['f.txt', 'g.pdf', 'h.docx', '폴더', 'C:\\a.b\\c']) expect(isRunnableFile(p), p).toBe(false)
})

test('isRunnableFile: Python, installers and shell files too (review)', () => {
  for (const p of ['a.py', 'a.pyw', 'b.chm', 'c.msix', 'd.appx', 'e.appinstaller', 'f.settingcontent-ms', 'g.library-ms', 'h.search-ms', 'i.wsc', 'j.sct', 'k.diagcab', 'l.xll'])
    expect(isRunnableFile(p), p).toBe(true)
})

test('askOrRun marks a deletion as dangerous and leaves other cards as they are', async () => {
  const prompt: Presentation = { kind: 'card', title: '지울까요?', rows: [] }
  const run = async (): Promise<Presentation> => prompt
  expect(await askOrRun('delete', true, prompt, run)).toMatchObject({ confirm: { prompt: { tone: 'danger' } } })
  const other = await askOrRun('system', true, prompt, run)
  expect('confirm' in other && other.confirm.prompt).toBe(prompt)
})
