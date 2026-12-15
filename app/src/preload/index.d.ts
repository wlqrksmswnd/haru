import type { ActionId, Presentation } from '../main/commands/types'
import type { Look, Side } from '../main/overlay'
import type { Heard } from '../main/voice/heard'

declare global {
  interface Window {
    haru: {
      onPresent(cb: (p: Presentation) => void): void
      onState(cb: (s: 'idle' | 'listening' | 'working') => void): void
      /** Whether Haru stays beside the user and keeps listening. */
      onBeside(cb: (on: boolean) => void): void
      onCharacter(cb: (url: string) => void): void
      /** Which way panels open from the character; changes after the character is dragged. */
      onSide(cb: (s: Side) => void): void
      /** Character size (px), opacity (0.2..1) and game-mode grey. */
      onLook(cb: (l: Look) => void): void
      /** What Haru heard: live text while recording (final false), then the sentence; null clears. */
      onHeard(cb: (h: Heard | null) => void): void
      /** The main process closes whatever is shown (Orchestrator.closePanel). */
      onClose(cb: () => void): void
      drag(phase: 'start' | 'end'): void
      /** Right-click on the character: the main process pops up the menu. */
      menu(): void
      /** Whether a bubble, card or log is on screen (a hidden Haru hides again once none is). */
      panels(open: boolean): void
      action(id: ActionId): void
      setInteractive(on: boolean): void
      keys: {
        list(): Promise<{ name: string; label: string; hasKey: boolean }[]>
        set(name: string, key: string): Promise<{ ok: true } | { ok: false; error: string }>
        remove(name: string): Promise<{ ok: true } | { ok: false; error: string }>
      }
    }
  }
}
