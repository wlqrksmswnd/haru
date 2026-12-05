import path from 'node:path'
import type { Gmail } from './gmail'

/** Gmail's own limit for one mail's attachments; anything past it is skipped. */
export const MAX_ATTACH_BYTES = 25 * 1024 * 1024

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i

/** A file name that stays inside the folder it is written to (Windows rules). */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
  if (cleaned === '') return 'attachment'
  return RESERVED.test(cleaned) ? `_${cleaned}` : cleaned
}

/** `dir/name`, or `name (1)`, `name (2)`… when taken: nothing is overwritten. */
export function uniquePath(dir: string, name: string, exists: (p: string) => boolean): string {
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let p = path.join(dir, name)
  for (let i = 1; exists(p); i++) p = path.join(dir, `${stem} (${i})${ext}`)
  return p
}

/** Saves a mail's attachments into `dir` (never opens or runs them). */
export async function saveAttachments(
  gmail: Pick<Gmail, 'full' | 'attachment'>,
  msgId: string,
  dir: string,
  io: { exists(p: string): boolean; write(p: string, b: Buffer): void }
): Promise<{ saved: string[]; skipped: number }> {
  const { attachments } = await gmail.full(msgId)
  const saved: string[] = []
  let total = 0
  let skipped = 0
  for (const a of attachments) {
    if (total + a.size > MAX_ATTACH_BYTES) {
      skipped++
      continue
    }
    const data = await gmail.attachment(msgId, a.attachmentId)
    total += data.length
    const p = uniquePath(dir, safeFileName(a.filename), io.exists)
    io.write(p, data)
    saved.push(p)
  }
  return { saved, skipped }
}
