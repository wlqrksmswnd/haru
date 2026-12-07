/**
 * What the desktop helper says about windows, focus and UI Automation controls (stage 3.5-7).
 */

/** The window in front when listening started: typing goes there and nowhere else. */
export type ListenTarget = {
  hwnd: number
  pid: number
  /** File name of the process, e.g. "KakaoTalk.exe" */
  exe: string
  title: string
  className: string
  /** Runs as administrator (or its token could not be read): Windows drops our input there. */
  elevated: boolean
}

/**
 * The focused element. `unknown`: UI Automation could not tell (games, self-drawn apps), so
 * typing is tried; `other`: surely not a text box (button, list…).
 */
export type FocusInfo = {
  kind: 'edit' | 'password' | 'other' | 'unknown'
  name: string
  className: string
  /** The top-level window that holds the focus (0 when unknown) */
  topHwnd: number
}

/** A pressable control. `id` is its UI Automation RuntimeId joined with '.'. */
export type UiControl = { id: string; name: string; type: string; toggle?: 'on' | 'off' }
