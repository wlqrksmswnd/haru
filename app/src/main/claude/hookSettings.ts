import fs from 'node:fs'
import path from 'node:path'

/** Haru knows its own hooks by this string in the command; it never touches any other hook. */
export const HOOK_MARK = 'haru-notify'
export type HookEvent = 'Stop' | 'Notification'
const EVENTS: HookEvent[] = ['Stop', 'Notification']

type Settings = Record<string, unknown>
type HookEntry = { type?: unknown; command?: unknown }
type Group = { hooks?: unknown }

/**
 * Posts the hook's stdin (Claude Code's event JSON) to Haru. Short timeouts and `|| exit 0`:
 * a Haru that is off or broken must never slow down or fail Claude Code. No repository path,
 * so moving Haru (installer) does not break it.
 */
export function hookCommand(event: HookEvent, port: number, token: string): string {
  const route = event === 'Stop' ? 'stop' : 'notification'
  return (
    `curl.exe -s -o NUL --connect-timeout 1 -m 2 -X POST -H "X-Haru-Token: ${token}" ` +
    `-H "Content-Type: application/json" --data-binary @- ` +
    `http://127.0.0.1:${port}/${HOOK_MARK}/${route} || exit 0`
  )
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isHaru = (h: unknown): boolean =>
  isObject(h) &&
  typeof (h as HookEntry).command === 'string' &&
  ((h as HookEntry).command as string).includes(HOOK_MARK)

export function hasHaruHooks(settings: unknown): boolean {
  if (!isObject(settings) || !isObject(settings.hooks)) return false
  return Object.values(settings.hooks).some(
    (groups) =>
      Array.isArray(groups) &&
      groups.some(
        (g) =>
          isObject(g) &&
          Array.isArray((g as Group).hooks) &&
          ((g as Group).hooks as unknown[]).some(isHaru)
      )
  )
}

/**
 * A copy without Haru's hooks. A group, event or `hooks` left empty by taking Haru's out goes
 * too; anything that was already empty (the user's own) stays as it was.
 */
export function withoutHaruHooks(settings: Settings): Settings {
  const out = structuredClone(settings)
  if (!isObject(out.hooks)) return out
  const hooks = out.hooks
  let removedAny = false
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue
    let removed = false
    const kept: unknown[] = []
    for (const g of groups) {
      if (!isObject(g) || !Array.isArray((g as Group).hooks)) {
        kept.push(g)
        continue
      }
      const inner = (g as Group).hooks as unknown[]
      const rest = inner.filter((h) => !isHaru(h))
      if (rest.length === inner.length) {
        kept.push(g)
        continue
      }
      removed = true
      if (rest.length > 0) kept.push({ ...g, hooks: rest })
    }
    if (!removed) continue
    removedAny = true
    if (kept.length > 0) hooks[event] = kept
    else delete hooks[event]
  }
  if (removedAny && Object.keys(hooks).length === 0) delete out.hooks
  return out
}

/** A copy with exactly one Haru hook at the end of Stop and of Notification. */
export function withHaruHooks(settings: Settings, port: number, token: string): Settings {
  const out = withoutHaruHooks(settings)
  const hooks = isObject(out.hooks) ? out.hooks : {}
  for (const event of EVENTS) {
    const groups = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : []
    hooks[event] = [
      ...groups,
      { hooks: [{ type: 'command', command: hookCommand(event, port, token) }] }
    ]
  }
  out.hooks = hooks
  return out
}

/**
 * Missing file → empty settings. Anything Haru could only "fix" by overwriting the user's
 * value (not JSON, not an object, `hooks` or its Stop/Notification of the wrong type) is
 * `invalid`, and the file is left alone.
 */
export function readClaudeSettings(
  file: string
): { ok: true; settings: Settings } | { ok: false; reason: 'invalid' } {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, settings: {} }
    return { ok: false, reason: 'invalid' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (!isObject(parsed)) return { ok: false, reason: 'invalid' }
  if (parsed.hooks !== undefined) {
    if (!isObject(parsed.hooks)) return { ok: false, reason: 'invalid' }
    for (const event of EVENTS) {
      const v = parsed.hooks[event]
      if (v !== undefined && !Array.isArray(v)) return { ok: false, reason: 'invalid' }
    }
  }
  return { ok: true, settings: parsed }
}

/**
 * Writes through a temp file and rename. The first time Haru changes the file, the original
 * is kept as `<file>.haru-bak`; later writes leave that backup alone.
 */
export function writeClaudeSettings(file: string, settings: Settings): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const backup = `${file}.haru-bak`
  if (fs.existsSync(file) && !fs.existsSync(backup)) fs.copyFileSync(file, backup)
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
}

export function defaultClaudeSettingsPath(home: string): string {
  return path.win32.join(home, '.claude', 'settings.json')
}
