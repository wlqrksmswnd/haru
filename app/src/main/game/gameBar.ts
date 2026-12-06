import { runPowerShell, type Exec } from '../shell'

/**
 * Programs Windows Game Bar recognised as games, as lowercase full paths. Windows keeps them
 * under HKCU\System\GameConfigStore\Children (one key per game). The value name was taken from
 * how Windows 10/11 store it; checked on the PC in stage 4 Task 9.
 */
const SCRIPT =
  "Get-ChildItem 'HKCU:\\System\\GameConfigStore\\Children' -ErrorAction SilentlyContinue | " +
  'ForEach-Object { (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).MatchedExeFullPath } | ' +
  'Where-Object { $_ }'

export async function readGameBarList(exec: Exec): Promise<Set<string>> {
  try {
    const r = await runPowerShell(exec, SCRIPT)
    if (r.code !== 0) {
      console.error('[haru] game bar list failed:', r.stderr.trim())
      return new Set()
    }
    return new Set(
      r.stdout
        .split(/\r?\n/)
        .map((l) => l.trim().replace(/^"|"$/g, '').toLowerCase())
        .filter((l) => l !== '')
    )
  } catch (e) {
    console.error('[haru] game bar list failed:', e)
    return new Set()
  }
}
