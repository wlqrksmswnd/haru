import { contextBridge, ipcRenderer } from 'electron'
import type { ActionId, Presentation } from '../main/commands/types'
import type { HaruState } from '../main/orchestrator'
import type { Look, Side } from '../main/overlay'
import type { Heard } from '../main/voice/heard'

const haru = {
  onPresent: (cb: (p: Presentation) => void): void => {
    ipcRenderer.on('haru:present', (_e, p: Presentation) => cb(p))
  },
  onState: (cb: (s: HaruState) => void): void => {
    ipcRenderer.on('haru:state', (_e, s: HaruState) => cb(s))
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
  drag: (phase: 'start' | 'end'): void => ipcRenderer.send('haru:drag', phase),
  menu: (): void => ipcRenderer.send('haru:menu'),
  panels: (open: boolean): void => ipcRenderer.send('haru:panels', open),
  action: (id: ActionId): void => ipcRenderer.send('haru:action', id),
  setInteractive: (on: boolean): void => ipcRenderer.send('haru:interactive', on)
}

contextBridge.exposeInMainWorld('haru', haru)
