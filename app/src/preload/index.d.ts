import type { Look, Side } from '../main/overlay'
import type { CardAction } from '../main/ui/cardStack'
import type { CardsView, SheetView } from '../main/ui/surfaces'
import type { Heard } from '../main/voice/heard'

declare global {
  interface Window {
    haru: {
      onState(cb: (s: 'idle' | 'listening' | 'working') => void): void
      /** Whether Haru stays beside the user and keeps listening. */
      onBeside(cb: (on: boolean) => void): void
      /** Whether the character is at its own place; false: it is in the sheet. */
      onHome(cb: (on: boolean) => void): void
      onCharacter(cb: (url: string) => void): void
      /** Which way the heard line opens from the character; changes after the character is dragged. */
      onSide(cb: (s: Side) => void): void
      /** Character size (px), opacity (0.2..1) and game-mode grey. */
      onLook(cb: (l: Look) => void): void
      /** What Haru heard: live text while recording (final false), then the sentence; null clears. */
      onHeard(cb: (h: Heard | null) => void): void
      /** A reply is on the sheet or a card, with the sentence that asked for it. */
      onShown(cb: () => void): void
      /** The character was clicked: this conversation again. */
      openSheet(): void
      drag(phase: 'start' | 'end'): void
      /** Right-click on the character: the main process pops up the menu. */
      menu(): void
      /** A button of the sheet's item or the card numbered `n`. */
      act(n: number, id: CardAction): void
      setInteractive(on: boolean): void
      /** sheet.html only. Copying and links go through the main process: the sheet never has the focus. */
      sheet: {
        onView(cb: (v: SheetView) => void): void
        /** The height all of its content needs, with the `round` of the view it was measured in. */
        height(px: number, round: number): void
        pin(on: boolean): void
        close(): void
        stop(): void
        copy(text: string): void
        openUrl(href: string): void
      }
      /** cards.html only. */
      cards: {
        onView(cb: (v: CardsView) => void): void
        hover(on: boolean): void
      }
      keys: {
        list(): Promise<{ name: string; label: string; hasKey: boolean }[]>
        set(name: string, key: string): Promise<{ ok: true } | { ok: false; error: string }>
        remove(name: string): Promise<{ ok: true } | { ok: false; error: string }>
      }
    }
  }
}
