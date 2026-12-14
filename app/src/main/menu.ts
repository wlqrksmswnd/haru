import type { WakeState } from './voice/voiceClient'

type Item = Electron.MenuItemConstructorOptions

/** What the menu shows (stage 4, settings design 5.3). */
export type MenuState = {
  gameMode: boolean
  hidden: boolean
  size: number
  opacity: number
  /** Haru stays beside the user and listens (stage 3.6 ①-2). */
  beside: boolean
}
export type MenuActions = {
  /** Sends Haru back to resting. */
  dismiss: () => void
  gameMode: (on: boolean) => void
  hide: (hidden: boolean) => void
  size: (px: number) => void
  opacity: (o: number) => void
  restart: () => void
  quit: () => void
}

export const SIZES = [
  { label: '작게', px: 100 },
  { label: '보통', px: 140 },
  { label: '크게', px: 180 }
]
export const OPACITIES = [1, 0.8, 0.6, 0.4]

/** The character's right-click menu; the tray shows the same after its own items. */
export function menuTemplate(s: MenuState, a: MenuActions): Item[] {
  return [
    ...(s.beside ? [{ label: '돌려보내기', click: a.dismiss }] : []),
    { label: s.gameMode ? '게임 모드 끄기' : '게임 모드 켜기', click: () => a.gameMode(!s.gameMode) },
    { label: s.hidden ? '하루 보이기' : '하루 숨기기', click: () => a.hide(!s.hidden) },
    {
      label: '캐릭터 크기',
      submenu: SIZES.map((z) => ({
        type: 'radio' as const,
        label: z.label,
        checked: s.size === z.px,
        click: () => a.size(z.px)
      }))
    },
    {
      label: '불투명도',
      submenu: OPACITIES.map((o) => ({
        type: 'radio' as const,
        label: `${Math.round(o * 100)}%`,
        checked: Math.abs(s.opacity - o) < 0.01,
        click: () => a.opacity(o)
      }))
    },
    { type: 'separator' },
    { label: '다시 시작', click: a.restart },
    { label: '종료', click: a.quit }
  ]
}

export type TrayItems = {
  /** Stays in the tray until the stage-5 settings window takes it over. */
  onChangeCharacter: () => void
  onRetryVoice: () => void
  /** "음성 다시 켜기" shows only then. */
  voiceGaveUp: () => boolean
  wakeEnabled: () => boolean
  wakeState: () => WakeState
  onToggleWake: (on: boolean) => void
  /** "부르면 계속 듣기" (config continuousListening); without it the item is left out. */
  continuous?: { enabled: () => boolean; toggle: (on: boolean) => void }
  /** Whether Haru's hooks are in ~/.claude/settings.json (read from the file each time). */
  claudeNotifyEnabled: () => boolean
  onToggleClaudeNotify: (on: boolean) => void
  googleState: () => 'disconnected' | 'connected' | 'expired'
  googleEmail: () => string | null
  onGoogleConnect: () => void
  onGoogleDisconnect: () => void
  spotifyState: () => 'disconnected' | 'connected' | 'expired'
  onSpotifyConnect: () => void
  onSpotifyDisconnect: () => void
  /** Opens actions.jsonl, the log of commands that change something (stage 3.5 safety). */
  onOpenActionLog: () => void
  /** "음성 상태 보기": the same card as "얼마나 빨라?" (stage 3.6 ①). */
  onVoiceStats: () => void
  /** Whether any MCP integration is set up (stage 3.5-8); without one only "연동 상태" shows. */
  hasIntegrations: () => boolean
  onIntegrationStatus: () => void
  onIntegrationKeys: () => void
  onIntegrationRestart: () => void
}

function googleItem(t: TrayItems): Item {
  const state = t.googleState()
  if (state === 'connected') {
    const email = t.googleEmail()
    return { label: `Google 연결 끊기${email ? ` (${email})` : ''}`, click: t.onGoogleDisconnect }
  }
  return {
    label: state === 'expired' ? 'Google 다시 연결' : 'Google 연결',
    click: t.onGoogleConnect
  }
}

function spotifyItem(t: TrayItems): Item {
  const state = t.spotifyState()
  if (state === 'connected') return { label: 'Spotify 연결 끊기', click: t.onSpotifyDisconnect }
  return {
    label: state === 'expired' ? 'Spotify 다시 연결' : 'Spotify 연결',
    click: t.onSpotifyConnect
  }
}

/** Rebuilt on every change (wake status, game mode, …) so the checkboxes follow. */
export function trayTemplate(t: TrayItems, s: MenuState, a: MenuActions): Item[] {
  const unavailable = t.wakeState() === 'unavailable'
  const continuous = t.continuous
  return [
    { label: '캐릭터 이미지 바꾸기', click: t.onChangeCharacter },
    ...(t.voiceGaveUp() ? [{ label: '음성 다시 켜기', click: t.onRetryVoice }] : []),
    {
      type: 'checkbox',
      label: unavailable ? '호출어 (모델 없음)' : '호출어 듣기',
      enabled: !unavailable,
      checked: t.wakeEnabled(),
      click: (item: Electron.MenuItem) => t.onToggleWake(item.checked)
    },
    ...(continuous
      ? [
          {
            type: 'checkbox' as const,
            label: '부르면 계속 듣기',
            checked: continuous.enabled(),
            click: (item: Electron.MenuItem) => continuous.toggle(item.checked)
          }
        ]
      : []),
    {
      type: 'checkbox',
      label: 'Claude Code 알림',
      checked: t.claudeNotifyEnabled(),
      click: (item: Electron.MenuItem) => t.onToggleClaudeNotify(item.checked)
    },
    googleItem(t),
    spotifyItem(t),
    { label: '연동 상태', click: t.onIntegrationStatus },
    ...(t.hasIntegrations()
      ? [
          { label: '연동 키 넣기', click: t.onIntegrationKeys },
          { label: '연동 다시 켜기', click: t.onIntegrationRestart }
        ]
      : []),
    { label: '실행 기록 열기', click: t.onOpenActionLog },
    { label: '음성 상태 보기', click: t.onVoiceStats },
    { type: 'separator' },
    ...menuTemplate(s, a)
  ]
}
