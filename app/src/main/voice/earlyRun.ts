import type { Intent } from '../commands/types'
import { splitWakeWord } from '../commands/wakeWord'
import type { TranscriptSource } from './voiceClient'

/**
 * What may run on sherpa's live text before Whisper is done (stage 3.6 ①): only kinds that do
 * almost no harm when misheard. Nothing done early is undone. Closing an app, a port, typing,
 * anything with a confirm card and anything for the AI waits for Whisper.
 */
export const EARLY_KINDS: ReadonlySet<Intent['kind']> = new Set<Intent['kind']>([
  'launchApp',
  'openSite',
  'volume',
  'arrangeWindows'
])

/**
 * The command to run early on the final live text, or null. A hotkey recording reads the whole
 * text; a wake recording only when sherpa heard "하루야" and something after it. Follow-ups,
 * dictation and empty text never run early.
 */
export function earlyIntent(
  partial: string,
  source: TranscriptSource,
  match: (t: string) => Intent | null
): Intent | null {
  const text = partial.trim()
  if (text === '') return null
  let said: string
  if (source === 'hotkey') said = text
  else if (source === 'wake') {
    const { heard, rest } = splitWakeWord(text)
    if (!heard || rest.trim() === '') return null
    said = rest.trim()
  } else return null
  const intent = match(said)
  return intent && EARLY_KINDS.has(intent.kind) ? intent : null
}

const name = (s: string): string => s.replace(/\s+/g, '').toLowerCase()

/** The same command (names compared without spaces or case; window layouts in full). */
export function sameIntent(a: Intent, b: Intent): boolean {
  if (a.kind === 'launchApp' && b.kind === 'launchApp') return name(a.app) === name(b.app)
  if (a.kind === 'openSite' && b.kind === 'openSite')
    return a.url.toLowerCase() === b.url.toLowerCase() || name(a.label) === name(b.label)
  if (a.kind === 'volume' && b.kind === 'volume') return a.op === b.op && a.level === b.level
  if (a.kind === 'arrangeWindows' && b.kind === 'arrangeWindows')
    return (
      a.placements.length === b.placements.length &&
      a.placements.every((p, i) => {
        const q = b.placements[i]
        return name(p.app) === name(q.app) && p.place === q.place && p.screen === q.screen
      })
    )
  return a.kind === b.kind && JSON.stringify(a) === JSON.stringify(b)
}
