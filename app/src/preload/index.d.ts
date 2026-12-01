import type { ActionId, LogMessage, Presentation } from '../main/commands/types'

declare global {
  interface Window {
    haru: {
      onPresent(cb: (p: Presentation) => void): void
      onState(cb: (s: 'idle' | 'listening' | 'working') => void): void
      onCharacter(cb: (url: string) => void): void
      onLogs(cb: (m: LogMessage) => void): void
      action(id: ActionId): void
      setInteractive(on: boolean): void
    }
  }
}
