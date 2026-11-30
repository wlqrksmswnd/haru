export type Intent =
  | { kind: 'launchApp'; app: string }
  | { kind: 'checkPort'; port: number }
  | { kind: 'killPort'; port: number }
  | { kind: 'openProject'; project?: string }
  | { kind: 'startServer'; project?: string }
  | { kind: 'stopServer'; project?: string }
  | { kind: 'restartServer'; project?: string }
  | { kind: 'showLogs'; project?: string }
  | { kind: 'confirm'; yes: boolean }
export type CardRow = { label: string; value: string }
export type Presentation =
  | { kind: 'bubble'; text: string }
  | { kind: 'card'; title: string; rows: CardRow[]; actions?: { id: 'yes' | 'no'; label: string }[] }
/** A confirmation must be answered within this time; the renderer hides the card after the same. */
export const CONFIRM_TTL_MS = 30_000
export type PendingAction = { prompt: Presentation; run: () => Promise<Presentation> }
export type ToolOutcome = { present: Presentation } | { confirm: PendingAction }
