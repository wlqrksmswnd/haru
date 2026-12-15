import { contextBridge, ipcRenderer } from 'electron'
import type { HaruState } from '../main/orchestrator'
import type { Look, Side } from '../main/overlay'
import type { CardAction } from '../main/ui/cardStack'
import type { CardsView, SheetView } from '../main/ui/surfaces'
import type { Heard } from '../main/voice/heard'

const haru = {
  onState: (cb: (s: HaruState) => void): void => {
    ipcRenderer.on('haru:state', (_e, s: HaruState) => cb(s))
  },
  /** Whether Haru stays beside the user and keeps listening. */
  onBeside: (cb: (on: boolean) => void): void => {
    ipcRenderer.on('haru:beside', (_e, on: boolean) => cb(on))
  },
  /** Whether the character is at its own place; false: it is in the sheet. */
  onHome: (cb: (on: boolean) => void): void => {
    ipcRenderer.on('haru:home', (_e, on: boolean) => cb(on))
  },
  onCharacter: (cb: (url: string) => void): void => {
    ipcRenderer.on('haru:character', (_e, url: string) => cb(url))
  },
  onSide: (cb: (s: Side) => void): void => {
    ipcRenderer.on('haru:side', (_e, s: Side) => cb(s))
  },
  onLook: (cb: (l: Look) => void): void => {
    ipcRenderer.on('haru:look', (_e, l: Look) => cb(l))
  },
  onHeard: (cb: (h: Heard | null) => void): void => {
    ipcRenderer.on('haru:heard', (_e, h: Heard | null) => cb(h))
  },
  /** A reply is on the sheet or a card, with the sentence that asked for it. */
  onShown: (cb: () => void): void => {
    ipcRenderer.on('haru:shown', () => cb())
  },
  openSheet: (): void => ipcRenderer.send('haru:open-sheet'),
  drag: (phase: 'start' | 'end'): void => ipcRenderer.send('haru:drag', phase),
  menu: (): void => ipcRenderer.send('haru:menu'),
  /** A button of the sheet's item or the card numbered `n`. */
  act: (n: number, id: CardAction): void => ipcRenderer.send('haru:act', n, id),
  setInteractive: (on: boolean): void => ipcRenderer.send('haru:interactive', on),
  sheet: {
    onView: (cb: (v: SheetView) => void): void => {
      ipcRenderer.on('haru:sheet', (_e, v: SheetView) => cb(v))
    },
    height: (px: number, round: number): void => ipcRenderer.send('haru:sheet:height', px, round),
    pin: (on: boolean): void => ipcRenderer.send('haru:sheet:pin', on),
    close: (): void => ipcRenderer.send('haru:sheet:close'),
    stop: (): void => ipcRenderer.send('haru:sheet:stop'),
    copy: (text: string): void => ipcRenderer.send('haru:copy', text),
    openUrl: (href: string): void => ipcRenderer.send('haru:open-url', href)
  },
  cards: {
    onView: (cb: (v: CardsView) => void): void => {
      ipcRenderer.on('haru:cards', (_e, v: CardsView) => cb(v))
    },
    hover: (on: boolean): void => ipcRenderer.send('haru:cards:hover', on)
  },
  /** The integration key window (keys.html). Key values only go in, never come back. */
  keys: {
    list: (): Promise<{ name: string; label: string; hasKey: boolean }[]> => ipcRenderer.invoke('haru:keys:list'),
    set: (name: string, key: string): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('haru:keys:set', { name, key }),
    remove: (name: string): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('haru:keys:remove', { name })
  }
}

contextBridge.exposeInMainWorld('haru', haru)
