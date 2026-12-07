/**
 * Prints a window's UI Automation tree (ControlType 'Name' (ClassName), nothing else) through
 * the desktop helper, to find the search box, message box and button names for app profiles
 * (stage 3.5-7, tools/appProfiles.ts). Run it on a screen with no conversation showing: names of
 * list items can hold message text.
 *
 *   npm run uia:dump -- --exe KakaoTalk --depth 12   main window of each process with that name
 *   npm run uia:dump -- --hwnd 123456                one window
 *   npm run uia:dump -- --front                      the window in front 5 seconds from now
 *                                                    (for a second window such as a chat room)
 */
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DesktopHost, realHostSpawner } from '../src/main/tools/desktopHost.ts'
import { HOST_SCRIPT } from '../src/main/tools/desktopNative.ts'

type Target = { hwnd: number; label: string }

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? (process.argv[i + 1] ?? '') : undefined
}

function windowsOf(exe: string): Target[] {
  const name = exe.replace(/\.exe$/i, '').replace(/[^\w.-]/g, '')
  const out = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `[Console]::OutputEncoding = [Text.Encoding]::UTF8; @(Get-Process -Name '${name}' -ErrorAction SilentlyContinue | ` +
        `Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { @{ hwnd = [long]$_.MainWindowHandle; pid = $_.Id } }) | ConvertTo-Json -Compress`
    ],
    { encoding: 'utf8' }
  ).trim()
  if (!out) return []
  const list = JSON.parse(out) as { hwnd: number; pid: number } | { hwnd: number; pid: number }[]
  return (Array.isArray(list) ? list : [list]).map((w) => ({ hwnd: w.hwnd, label: `${name} pid ${w.pid}` }))
}

async function main(): Promise<void> {
  const depth = Number(arg('depth') ?? 12)
  const scriptPath = path.join(os.tmpdir(), 'haru-uia-dump-host.ps1')
  writeFileSync(scriptPath, HOST_SCRIPT, 'utf8')
  const host = new DesktopHost(realHostSpawner, { scriptPath, timeoutMs: 30_000 })
  try {
    let targets: Target[]
    const exe = arg('exe')
    const hwnd = arg('hwnd')
    if (exe) targets = windowsOf(exe)
    else if (hwnd) targets = [{ hwnd: Number(hwnd), label: 'window' }]
    else if (process.argv.includes('--front')) {
      console.log('Bring the window to the front: reading it in 5 seconds…')
      await new Promise((r) => setTimeout(r, 5_000))
      const f = await host.request({ op: 'front' })
      if (!f.ok || !f.front) throw new Error(`front: ${f.ok ? 'no window' : f.error}`)
      targets = [{ hwnd: f.front.hwnd, label: `${f.front.exe} (${f.front.className})` }]
    } else {
      console.log('usage: npm run uia:dump -- (--exe Name | --hwnd N | --front) [--depth 12]')
      return
    }
    if (targets.length === 0) console.log('No window found.')
    for (const t of targets) {
      const r = await host.request({ op: 'uiaDump', hwnd: t.hwnd, depth })
      console.log(`=== ${t.label}, hwnd ${t.hwnd}, depth ${depth}`)
      console.log(r.ok ? r.dump : `error: ${r.error}`)
    }
  } finally {
    host.dispose()
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
})
