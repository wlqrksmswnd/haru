import type { Recorder } from './guard'

/**
 * Deleting means the recycle bin (raw delete commands are blocked). `trash` is Electron's
 * shell.trashItem in index.ts. Used by the file and agent parts of stage 3.5.
 */
export async function recycle(
  trash: (p: string) => Promise<void>,
  paths: string[],
  log: Recorder,
  by: 'haru' | 'agent'
): Promise<{ done: string[]; failed: { path: string; error: string }[] }> {
  const done: string[] = []
  const failed: { path: string; error: string }[] = []
  for (const p of paths) {
    let result: 'ok' | 'fail' = 'ok'
    try {
      await trash(p)
      done.push(p)
    } catch (e) {
      result = 'fail'
      failed.push({ path: p, error: e instanceof Error ? e.message : String(e) })
    }
    try {
      log.record({ by, command: `recycle ${p}`, class: 'ask', result })
    } catch (err) {
      console.warn('[haru] action log', err)
    }
  }
  return { done, failed }
}
