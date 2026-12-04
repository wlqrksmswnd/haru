import { HOOK_MARK } from './hookSettings'

export type ClaudeEvent =
  { kind: 'done'; project: string } | { kind: 'permission'; project: string; tool?: string }

const NO_FOLDER = 'Claude Code'

/** The session's working folder name, which tells several sessions apart. */
function projectOf(body: Record<string, unknown>): string {
  const cwd = typeof body.cwd === 'string' ? body.cwd : ''
  const name = cwd
    .split(/[\\/]+/)
    .filter(Boolean)
    .pop()
  return name ?? NO_FOLDER
}

/**
 * A hook's request → what to tell the user. Only "finished" (Stop) and permission requests;
 * idle-input notifications repeat the finished notice, so they are ignored (null).
 */
export function parseClaudeEvent(path: string, body: unknown): ClaudeEvent | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const b = body as Record<string, unknown>
  const project = projectOf(b)
  if (path === `/${HOOK_MARK}/stop`) return { kind: 'done', project }
  if (path !== `/${HOOK_MARK}/notification`) return null
  const message = typeof b.message === 'string' ? b.message : ''
  if (!/permission/i.test(message)) return null
  const tool = /permission to use (\S+)/i.exec(message)?.[1]
  return tool ? { kind: 'permission', project, tool } : { kind: 'permission', project }
}

export function claudeEventText(e: ClaudeEvent): string {
  // Without a folder name the project is 'Claude Code' itself: no "Claude Code: Claude Code …".
  const prefix = e.project === NO_FOLDER ? '' : `${e.project}: `
  if (e.kind === 'done') return `${prefix}Claude Code 작업 끝났어요`
  return e.tool
    ? `${prefix}Claude Code가 ${e.tool} 실행 확인을 기다려요`
    : `${prefix}Claude Code가 확인을 기다려요`
}
