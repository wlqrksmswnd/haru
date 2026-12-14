import type { HaruState } from './orchestrator'

/**
 * The character's state, told by three sides: set() by the orchestrator, record() by the one-shot
 * recordings, hear() by the session runner while an utterance beside the user is open (stage
 * 3.6 ①-2). At rest the last set() or record() goes out as it is. Beside the user none of them
 * wipes another: working, then listening, then idle.
 */
export class CharacterState {
  /** What set() or record() said last. */
  private last: HaruState = 'idle'
  private working = false
  private recording = false
  private hearing = false
  private beside = false

  constructor(private readonly send: (s: HaruState) => void) {}

  set(s: HaruState): void {
    this.last = s
    this.working = s === 'working'
    this.send(this.shown())
  }

  record(s: 'idle' | 'listening'): void {
    this.last = s
    this.recording = s === 'listening'
    this.send(this.shown())
  }

  hear(s: 'idle' | 'listening'): void {
    this.change(() => (this.hearing = s === 'listening'))
  }

  /** Haru was called to stay, or sent back. */
  stay(on: boolean): void {
    this.change(() => {
      // a recording or a command still under way goes on being shown
      if (!on) this.last = this.shown()
      this.beside = on
    })
  }

  private change(fn: () => void): void {
    const before = this.shown()
    fn()
    if (this.shown() !== before) this.send(this.shown())
  }

  private shown(): HaruState {
    if (!this.beside) return this.hearing && this.last !== 'working' ? 'listening' : this.last
    if (this.working) return 'working'
    return this.recording || this.hearing ? 'listening' : 'idle'
  }
}
