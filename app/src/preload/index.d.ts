import type { ActionId, Presentation } from '../main/commands/types'
import type { Side } from '../main/overlay'

declare global {
  interface Window {
    haru: {
      onPresent(cb: (p: Presentation) => void): void
      onState(cb: (s: 'idle' | 'listening' | 'working') => void): void
      onCharacter(cb: (url: string) => void): void
      /** Which way panels open from the character; changes after the character is dragged. */
      onSide(cb: (s: Side) => void): void
      drag(phase: 'start' | 'end'): void
      action(id: ActionId): void
      setInteractive(on: boolean): void
    }
  }
}
