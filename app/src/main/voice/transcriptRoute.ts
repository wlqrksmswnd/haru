import { splitWakeWord } from '../commands/wakeWord'
import type { TranscriptSource } from './voiceClient'

export type Route = { kind: 'handle'; text: string } | { kind: 'ignore'; reason: string }

/** Hotkey transcripts always go through; wake transcripts must start with the wake word. */
export function routeTranscript(text: string, source: TranscriptSource): Route {
  if (source === 'hotkey') return { kind: 'handle', text }
  // Separate reason so an empty wake recording is not mistaken for a missed wake word in logs
  if (text.trim() === '') return { kind: 'ignore', reason: 'empty transcript' }
  const { heard, rest } = splitWakeWord(text)
  if (!heard) return { kind: 'ignore', reason: 'no wake word' }
  if (rest.trim() === '') return { kind: 'ignore', reason: 'nothing after wake word' }
  return { kind: 'handle', text: rest }
}
