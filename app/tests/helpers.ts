import type { Exec, ExecResult } from '../src/main/shell'

export type Call = { file: string; args: string[] }

export function fakeExec(
  result: Partial<ExecResult> | ((file: string, args: string[]) => Partial<ExecResult>) = {}
): Exec & { calls: Call[] } {
  const calls: Call[] = []
  const exec = (async (file: string, args: string[]) => {
    calls.push({ file, args })
    const r = typeof result === 'function' ? result(file, args) : result
    return { stdout: '', stderr: '', code: 0, ...r }
  }) as Exec & { calls: Call[] }
  exec.calls = calls
  return exec
}
