import { splitWakeWord } from '../commands/wakeWord'
import type { TranscriptSource } from './voiceClient'

export type Route = { kind: 'handle'; text: string } | { kind: 'ignore'; reason: string }

/**
 * Hotkey transcripts always go through. Wake transcripts drop a leading wake word if Whisper
 * wrote one; if it did not (misspelled or cut), the text is still a command, because the
 * voice service only wakes after its own recognizer heard "하루야" through to the final "야".
 */
export function routeTranscript(text: string, source: TranscriptSource): Route {
  if (source === 'hotkey') return { kind: 'handle', text }
  // Separate reason so an empty wake recording is not mistaken for a missed wake word in logs
  if (text.trim() === '') return { kind: 'ignore', reason: 'empty transcript' }
  const { heard, rest } = splitWakeWord(text)
  if (!heard) return { kind: 'handle', text: text.trim() }
  if (rest.trim() === '') return { kind: 'ignore', reason: 'nothing after wake word' }
  return { kind: 'handle', text: rest }
}
