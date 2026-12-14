import { expect, test, vi } from 'vitest'
import { menuTemplate, trayTemplate, type MenuActions, type MenuState, type TrayItems } from '../src/main/menu'

const state = (over: Partial<MenuState> = {}): MenuState => ({
  gameMode: false,
  hidden: false,
  size: 140,
  opacity: 1,
  ...over
})
const actions = (): MenuActions => ({
  gameMode: vi.fn(),
  hide: vi.fn(),
  size: vi.fn(),
  opacity: vi.fn(),
  restart: vi.fn(),
  quit: vi.fn()
})
const tray = (over: Partial<TrayItems> = {}): TrayItems => ({
  onChangeCharacter: vi.fn(),
  onRetryVoice: vi.fn(),
  voiceGaveUp: () => false,
  wakeEnabled: () => true,
  wakeState: () => 'on',
  onToggleWake: vi.fn(),
  claudeNotifyEnabled: () => false,
  onToggleClaudeNotify: vi.fn(),
  googleState: () => 'disconnected',
  googleEmail: () => null,
  onGoogleConnect: vi.fn(),
  onGoogleDisconnect: vi.fn(),
  spotifyState: () => 'disconnected',
  onSpotifyConnect: vi.fn(),
  onSpotifyDisconnect: vi.fn(),
  onOpenActionLog: vi.fn(),
  onVoiceStats: vi.fn(),
  hasIntegrations: () => false,
  onIntegrationStatus: vi.fn(),
  onIntegrationKeys: vi.fn(),
  onIntegrationRestart: vi.fn(),
  ...over
})
const labels = (t: Electron.MenuItemConstructorOptions[]): (string | undefined)[] =>
  t.map((i) => (i.type === 'separator' ? '---' : i.label))
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const click = (i: Electron.MenuItemConstructorOptions): void => (i.click as any)()

test('right-click menu in order, labels following the state', () => {
  expect(labels(menuTemplate(state(), actions()))).toEqual([
    '게임 모드 켜기',
    '하루 숨기기',
    '캐릭터 크기',
    '불투명도',
    '---',
    '다시 시작',
    '종료'
  ])
  expect(labels(menuTemplate(state({ gameMode: true, hidden: true }), actions())).slice(0, 2)).toEqual([
    '게임 모드 끄기',
    '하루 보이기'
  ])
})

test('items call the actions with the new value', () => {
  const a = actions()
  const t = menuTemplate(state({ gameMode: true, hidden: false }), a)
  click(t[0])
  expect(a.gameMode).toHaveBeenCalledWith(false)
  click(t[1])
  expect(a.hide).toHaveBeenCalledWith(true)
  click(t[5])
  expect(a.restart).toHaveBeenCalled()
  click(t[6])
  expect(a.quit).toHaveBeenCalled()
})

test('size and opacity submenus check the current value', () => {
  const a = actions()
  const t = menuTemplate(state({ size: 180, opacity: 0.6 }), a)
  const sizes = t[2].submenu as Electron.MenuItemConstructorOptions[]
  expect(sizes.map((i) => [i.label, i.checked])).toEqual([
    ['작게', false],
    ['보통', false],
    ['크게', true]
  ])
  click(sizes[0])
  expect(a.size).toHaveBeenCalledWith(100)
  const ops = t[3].submenu as Electron.MenuItemConstructorOptions[]
  expect(ops.map((i) => [i.label, i.checked])).toEqual([
    ['100%', false],
    ['80%', false],
    ['60%', true],
    ['40%', false]
  ])
  click(ops[3])
  expect(a.opacity).toHaveBeenCalledWith(0.4)
})

test('tray: its own items first, then the same menu', () => {
  const t = trayTemplate(tray(), state(), actions())
  expect(labels(t)).toEqual([
    '캐릭터 이미지 바꾸기',
    '호출어 듣기',
    'Claude Code 알림',
    'Google 연결',
    'Spotify 연결',
    '연동 상태',
    '실행 기록 열기',
    '음성 상태 보기',
    '---',
    ...labels(menuTemplate(state(), actions()))
  ])
})

test('tray: "음성 다시 켜기" only after the voice gave up', () => {
  const t = trayTemplate(tray({ voiceGaveUp: () => true }), state(), actions())
  expect(labels(t)[1]).toBe('음성 다시 켜기')
})

test('tray: wake model missing, Google connected', () => {
  const t = trayTemplate(
    tray({ wakeState: () => 'unavailable', googleState: () => 'connected', googleEmail: () => 'a@b.c' }),
    state(),
    actions()
  )
  expect(labels(t).slice(1, 4)).toEqual(['호출어 (모델 없음)', 'Claude Code 알림', 'Google 연결 끊기 (a@b.c)'])
  expect(t[1].enabled).toBe(false)
})

test('tray: with integrations, status, key and restart items follow Google', () => {
  const ti = tray({ hasIntegrations: () => true })
  const t = trayTemplate(ti, state(), actions())
  expect(labels(t).slice(3, 9)).toEqual([
    'Google 연결',
    'Spotify 연결',
    '연동 상태',
    '연동 키 넣기',
    '연동 다시 켜기',
    '실행 기록 열기'
  ])
  click(t[5])
  click(t[6])
  click(t[7])
  expect(ti.onIntegrationStatus).toHaveBeenCalled()
  expect(ti.onIntegrationKeys).toHaveBeenCalled()
  expect(ti.onIntegrationRestart).toHaveBeenCalled()
})

test('tray: Spotify connect, disconnect and reconnect follow its state', () => {
  const off = tray()
  const t1 = trayTemplate(off, state(), actions())
  expect(t1[4].label).toBe('Spotify 연결')
  click(t1[4])
  expect(off.onSpotifyConnect).toHaveBeenCalled()
  const on = tray({ spotifyState: () => 'connected' })
  const t2 = trayTemplate(on, state(), actions())
  expect(t2[4].label).toBe('Spotify 연결 끊기')
  click(t2[4])
  expect(on.onSpotifyDisconnect).toHaveBeenCalled()
  expect(trayTemplate(tray({ spotifyState: () => 'expired' }), state(), actions())[4].label).toBe('Spotify 다시 연결')
})

test('"돌려보내기" comes first in both menus, only while Haru is beside the user', () => {
  const a = actions()
  const dismiss = vi.fn()
  const withDismiss = { ...a, dismiss }
  const t = menuTemplate(state({ beside: true }), withDismiss)
  expect(labels(t).slice(0, 2)).toEqual(['돌려보내기', '게임 모드 켜기'])
  click(t[0])
  expect(dismiss).toHaveBeenCalledTimes(1)
  const inTray = labels(trayTemplate(tray(), state({ beside: true }), withDismiss))
  expect(inTray[inTray.indexOf('---') + 1]).toBe('돌려보내기')
  expect(labels(menuTemplate(state({ beside: false }), withDismiss))).not.toContain('돌려보내기')
  expect(labels(trayTemplate(tray(), state({ beside: false }), withDismiss))).not.toContain('돌려보내기')
})

test('tray: "부르면 계속 듣기" under the wake word follows the setting', () => {
  const toggle = vi.fn()
  const at = (on: boolean) => {
    const t = trayTemplate(tray({ continuous: { enabled: () => on, toggle } }), state(), actions())
    expect(labels(t).slice(1, 4)).toEqual(['호출어 듣기', '부르면 계속 듣기', 'Claude Code 알림'])
    return t[2]
  }
  expect([at(true).type, at(true).checked, at(false).checked]).toEqual(['checkbox', true, false])
  // Electron has already flipped the item when it calls back
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(at(true).click as any)({ checked: false })
  expect(toggle).toHaveBeenCalledWith(false)
})
