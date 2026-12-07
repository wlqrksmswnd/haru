/**
 * The one clock while Haru runs: every second each task runs (timers, routines, watches; a task
 * that needs a slower pace keeps its own). A throwing task does not stop the others.
 */
export const TICK_MS = 1_000

export class Scheduler {
  private cancel: (() => void) | null = null

  constructor(
    private readonly deps: {
      now(): number
      every(ms: number, fn: () => void): () => void
      tasks: (() => void)[]
    }
  ) {}

  start(): void {
    if (this.cancel) return
    this.cancel = this.deps.every(TICK_MS, () => {
      for (const task of this.deps.tasks) {
        try {
          task()
        } catch (e) {
          console.error('[haru] scheduler task failed', e)
        }
      }
    })
  }

  stop(): void {
    this.cancel?.()
    this.cancel = null
  }
}
