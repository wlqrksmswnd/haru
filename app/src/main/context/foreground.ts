import path from 'node:path'
import type { ForegroundInfo } from './projects'

/** Title and process name of the window the user is looking at, or null if unknown. */
export async function foreground(): Promise<ForegroundInfo> {
  try {
    // get-windows is ESM-only; a dynamic import keeps it loadable from the CJS main bundle.
    const { activeWindow } = await import('get-windows')
    const w = await activeWindow()
    if (!w) return null
    const exe = 'path' in w.owner && w.owner.path ? path.parse(w.owner.path).name : ''
    return { title: w.title, processName: exe || w.owner.name }
  } catch (e) {
    console.error('[haru] foreground window lookup failed:', e)
    return null
  }
}
