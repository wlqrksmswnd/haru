import type { Project } from './projects'
import { readProjectSource, type ProjectSource } from './projectInfo'
import type { JsonStore, Memory } from '../store/jsonStore'

/**
 * Describes the projects that are new or whose README / package.json changed since (by mtime),
 * one after another, saving each. Stops quietly once `keyMissing()` says there is no key; the
 * project being described then is not saved, so the next start tries again. `describe` gives
 * undefined when its AI call failed: that project is not saved either (retried next start).
 * Returns how many were saved.
 */
export async function refreshDescriptions(
  projects: Project[],
  memory: JsonStore<Memory>,
  describe: (src: ProjectSource) => Promise<string | null | undefined>,
  read: (dir: string) => ProjectSource = readProjectSource,
  keyMissing: () => boolean = () => false
): Promise<number> {
  let saved = 0
  for (const p of projects) {
    if (keyMissing()) break
    const src = read(p.path)
    const known = memory.get().projectDescriptions[p.path]
    if (known && known.mtime === src.mtime) continue
    const text = await describe(src)
    if (keyMissing()) break
    if (text === undefined) continue
    memory.update((m) => {
      m.projectDescriptions[p.path] = { text, mtime: src.mtime }
    })
    saved++
  }
  return saved
}

/** Project name → description, for the listed projects that have one. */
export function descriptionsOf(projects: Project[], memory: Memory): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of projects) {
    const text = memory.projectDescriptions[p.path]?.text
    if (text) out[p.name] = text
  }
  return out
}
