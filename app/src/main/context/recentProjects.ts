import { projectFromVSCodeTitle, type ForegroundInfo } from './projects'

/** How often the front window is looked at. */
export const SAMPLE_MS = 5_000
/** "Recently viewed" covers this much time. */
export const RECENT_WINDOW_MS = 600_000

/**
 * Which project the user has been looking at: each sample of the front window that is a
 * VS Code window counts SAMPLE_MS for its project. Only the project name and the time are
 * kept, in memory; window titles are never stored.
 */
export class RecentProjects {
  private samples: { name: string; at: number }[] = []

  sample(fg: ForegroundInfo, now: number): void {
    this.drop(now)
    const name = fg ? projectFromVSCodeTitle(fg.title) : null
    if (name) this.samples.push({ name, at: now })
  }

  /** The project with the most viewing time in the last RECENT_WINDOW_MS; null if none. */
  mostViewed(now: number): string | null {
    this.drop(now)
    const total = new Map<string, number>()
    let best: string | null = null
    let bestMs = 0
    for (const s of this.samples) {
      const ms = (total.get(s.name) ?? 0) + SAMPLE_MS
      total.set(s.name, ms)
      // ties go to the one seen last
      if (ms >= bestMs) {
        best = s.name
        bestMs = ms
      }
    }
    return best
  }

  private drop(now: number): void {
    const since = now - RECENT_WINDOW_MS
    while (this.samples.length > 0 && this.samples[0].at <= since) this.samples.shift()
  }
}
