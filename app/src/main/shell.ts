import { execFile } from 'node:child_process'

export type ExecResult = { stdout: string; stderr: string; code: number }
export type Exec = (file: string, args: string[], opts?: { cwd?: string }) => Promise<ExecResult>

export const realExec: Exec = (file, args, opts) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      { cwd: opts?.cwd, windowsHide: true, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (!err) return resolve({ stdout, stderr, code: 0 })
        // A numeric code: the program ran and exited non-zero, its stderr is the whole story (an
        // empty one stays empty). Otherwise it never started (ENOENT…): say why.
        if (typeof err.code === 'number') return resolve({ stdout: stdout ?? '', stderr: stderr ?? '', code: err.code })
        resolve({ stdout: stdout ?? '', stderr: stderr || err.message, code: 1 })
      }
    )
  })

// Korean Windows defaults to CP949 output; force UTF-8 so stdout decodes correctly.
const UTF8_PREFIX = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;'

export function runPowerShell(exec: Exec, script: string): Promise<ExecResult> {
  return exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', UTF8_PREFIX + script])
}
