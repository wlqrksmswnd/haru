import type { ToolOutcome } from '../commands/types'
import type { ForegroundInfo } from '../context/projects'
import { runPowerShell, type Exec } from '../shell'

/** Process name of the Claude desktop app, compared case-insensitively. Check on the PC (3-2 PC check 4). */
export const CLAUDE_PROCESS = 'claude'

const say = (text: string): ToolOutcome => ({ present: { kind: 'bubble', text } })

/** Notices are skipped while the user is already looking at the Claude app. */
export function isClaudeInFront(fg: ForegroundInfo): boolean {
  return fg !== null && fg.processName.toLowerCase() === CLAUDE_PROCESS
}

// The C# needs double quotes, which do not survive the command line well: they are built
// from [char]34 instead. A minimized window is restored; a maximized one is left as it is.
const SCRIPT = [
  `$p = Get-Process -Name '${CLAUDE_PROCESS}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1`,
  "if (-not $p) { 'none'; exit 0 }",
  '$q = [char]34',
  "$d = 'public static extern bool '",
  "$i = '[DllImport(' + $q + 'user32.dll' + $q + ')] '",
  "Add-Type -Namespace Haru -Name Win -MemberDefinition ($i + $d + 'ShowWindowAsync(IntPtr h, int n); ' + $i + $d + 'SetForegroundWindow(IntPtr h); ' + $i + $d + 'FlashWindow(IntPtr h, bool b); ' + $i + $d + 'IsIconic(IntPtr h);')",
  '$h = $p.MainWindowHandle',
  'if ([Haru.Win]::IsIconic($h)) { [void][Haru.Win]::ShowWindowAsync($h, 9) }',
  "if ([Haru.Win]::SetForegroundWindow($h)) { 'front' } else { [void][Haru.Win]::FlashWindow($h, $true); 'flash' }"
].join('; ')

/** Brings the Claude app window forward; Windows may refuse, then its taskbar button flashes. */
export async function showClaudeTool(exec: Exec): Promise<ToolOutcome> {
  const res = await runPowerShell(exec, SCRIPT)
  const out = res.stdout.trim().split(/\r?\n/).pop()?.trim()
  if (out === 'front') return say('Claude 열었어요')
  if (out === 'flash') return say('작업표시줄에서 Claude를 눌러 주세요')
  if (out === 'none') return say('Claude 앱이 켜져 있지 않아요')
  console.error('[haru] show claude failed:', res.code, res.stderr)
  return say('Claude 창을 열지 못했어요')
}
