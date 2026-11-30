import { contextBridge, ipcRenderer } from 'electron'
import type { Presentation } from '../main/commands/types'
import type { HaruState } from '../main/orchestrator'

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
  action: (id: 'yes' | 'no'): void => ipcRenderer.send('haru:action', id),
  setInteractive: (on: boolean): void => ipcRenderer.send('haru:interactive', on)
}

contextBridge.exposeInMainWorld('haru', haru)
