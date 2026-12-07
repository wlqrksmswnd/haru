import path from 'node:path'
import type { ForegroundInfo } from './projects'

/** The front window's program (full path, process id) and bounds in screen pixels. */
export type FrontProgram = {
  path: string
  pid: number
  /** The window's handle and title (stage 3.5-4: "이 창 닫히면 알려줘"). */
  hwnd: number
  title: string
  bounds: { x: number; y: number; width: number; height: number }
}
export type FrontWindow = { info: ForegroundInfo; program: FrontProgram | null }

/**
 * The window the user is looking at: title and process name (for projects), and its program
 * and bounds (for game mode). Both null when unknown.
 */
export async function frontWindow(): Promise<FrontWindow> {
  try {
    // get-windows is ESM-only; a dynamic import keeps it loadable from the CJS main bundle.
    const { activeWindow } = await import('get-windows')
    const w = await activeWindow()
    if (!w) return { info: null, program: null }
    const full = 'path' in w.owner && w.owner.path ? w.owner.path : ''
    const exe = full ? path.parse(full).name : ''
    return {
      info: { title: w.title, processName: exe || w.owner.name },
      program: full
        ? { path: full, pid: w.owner.processId, hwnd: w.id, title: w.title, bounds: { ...w.bounds } }
        : null
    }
  } catch (e) {
    console.error('[haru] foreground window lookup failed:', e)
    return { info: null, program: null }
  }
}

/** Title and process name of the window the user is looking at, or null if unknown. */
export async function foreground(): Promise<ForegroundInfo> {
  return (await frontWindow()).info
}
