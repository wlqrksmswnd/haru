import { describe, expect, it, vi } from 'vitest'
import { openChatAndType, type ChatDeps } from '../../src/main/tools/chat'
import { CHAT_PROFILES } from '../../src/main/tools/appProfiles'
import type { ChatIntent, Presentation } from '../../src/main/commands/types'
import type { FocusInfo, ListenTarget } from '../../src/main/tools/uiTypes'

const win = (over: Partial<ListenTarget> = {}): ListenTarget => ({
  hwnd: 10,
  pid: 5,
  exe: 'Discord.exe',
  title: '친구 - Discord',
  className: '',
  elevated: false,
  ...over
})
const focus = (kind: FocusInfo['kind'], name: string, topHwnd = 10): FocusInfo => ({ kind, name, className: '', topHwnd })
const SEARCH = focus('edit', '어디로 가고 싶으세요? 빠른 전환')
const MESSAGE = focus('edit', '메시지 @민수')
/** KakaoTalk's main window before Ctrl+F: the friend list has the focus, no text box */
const FRIENDS = focus('other', '친구')
const discord: ChatIntent = { kind: 'chatMessage', app: 'discord', to: '민수', message: '10분 늦을 것 같아', indirect: false }
const kakao: ChatIntent = { ...discord, app: 'kakao' }
const text = (p: Presentation): string => (p.kind === 'bubble' ? p.text : p.title)

/** Fakes that record every call in order. Defaults are a Discord run that goes right. */
function setup(over: Partial<ChatDeps> & { fronts?: ListenTarget[]; focuses?: FocusInfo[] } = {}) {
  const calls: string[] = []
  const fronts = over.fronts ?? [win(), win({ title: '@민수 - Discord' })]
  const focuses = over.focuses ?? [SEARCH, SEARCH, MESSAGE]
  let f = 0
  let o = 0
  const log = vi.fn()
  const d: ChatDeps = {
    windows: async () => [win()],
    bringFront: async () => {
      calls.push('bring')
    },
    front: async () => {
      calls.push('front')
      return fronts[Math.min(f++, fronts.length - 1)]
    },
    focus: async () => {
      calls.push('focus')
      return focuses[Math.min(o++, focuses.length - 1)]
    },
    chord: async (_h, k) => {
      calls.push(k)
      return true
    },
    type: async (_h, t) => {
      calls.push(`type:${t}`)
      return { ok: true }
    },
    wait: async () => {},
    rewrite: async (m) => m,
    log,
    ...over
  }
  return { d, calls, log }
}

describe('openChatAndType', () => {
  it('정상 흐름: Enter는 이름 뒤 한 번, 메시지 뒤에는 없다', async () => {
    const { d, calls, log } = setup()
    const p = await openChatAndType(d, discord)
    expect(calls).toEqual([
      'bring', 'front', 'ctrl+k', 'focus', 'type:민수', 'focus', 'enter', 'front', 'focus', 'type:10분 늦을 것 같아'
    ])
    expect(calls.filter((c) => c === 'enter')).toHaveLength(1)
    expect(calls.indexOf('enter')).toBeLessThan(calls.indexOf('type:10분 늦을 것 같아'))
    expect(calls.at(-1)).toBe('type:10분 늦을 것 같아')
    expect(text(p)).toBe('민수 방에 넣었어요. 보내기는 Enter를 직접 눌러 주세요')
    expect(log).toHaveBeenCalledWith({ op: 'chat', exe: 'Discord.exe', chars: 11 })
  })

  it('찾기 칸이 안 열렸으면 이름을 치지 않는다', async () => {
    const { d, calls } = setup({ focuses: [MESSAGE] })
    const p = await openChatAndType(d, discord)
    expect(calls).toContain('escape')
    expect(calls.filter((c) => c.startsWith('type:'))).toEqual([])
    expect(calls).not.toContain('enter')
    expect(text(p)).toBe("'민수' 방을 못 열었어요")
  })

  it('찾기 칸 이름이 다른 입력칸이어도(버튼·목록·모름) 치지 않는다', async () => {
    for (const f of [focus('other', ''), focus('unknown', ''), focus('password', ''), focus('edit', '아무 칸')]) {
      const { d, calls } = setup({ focuses: [f] })
      await openChatAndType(d, discord)
      expect(calls.filter((c) => c.startsWith('type:') || c === 'enter')).toEqual([])
    }
  })

  it('이름을 친 뒤 Discord 포커스가 메시지 칸으로 바뀌었으면 Enter를 누르지 않는다', async () => {
    const { d, calls } = setup({ focuses: [SEARCH, MESSAGE] })
    await openChatAndType(d, discord)
    expect(calls).not.toContain('enter')
    expect(calls).toContain('escape')
    expect(calls.filter((c) => c.startsWith('type:'))).toEqual(['type:민수'])
  })

  it('이름 입력이 실패하면 Enter 없이 Esc', async () => {
    const { d, calls } = setup({ type: async () => ({ ok: false, error: 'not front' }) })
    await openChatAndType(d, discord)
    expect(calls).not.toContain('enter')
    expect(calls).toContain('escape')
  })

  it('찾기 열기 키가 거절되면 아무것도 치지 않는다', async () => {
    const { d, calls } = setup()
    d.chord = async (_h, k) => {
      calls.push(k)
      return false
    }
    await openChatAndType(d, discord)
    expect(calls).toEqual(['bring', 'front', 'ctrl+k'])
  })

  it('카카오톡: Enter 직전 앞 창이 채팅 창이면 멈춘다', async () => {
    const main = win({ exe: 'KakaoTalk.exe', title: '카카오톡' })
    const chat = win({ hwnd: 99, exe: 'KakaoTalk.exe', title: '엄마' })
    const { d, calls } = setup({ windows: async () => [main], fronts: [main, chat], focuses: [FRIENDS, focus('edit', '검색')] })
    const p = await openChatAndType(d, kakao)
    expect(calls).not.toContain('enter')
    expect(calls.filter((c) => c.startsWith('type:'))).toEqual(['type:민수'])
    expect(text(p)).toBe("'민수' 방을 못 열었어요")
  })

  it('카카오톡 정상 흐름: Enter 직전에 메인 창을 다시 본다', async () => {
    const main = win({ exe: 'KakaoTalk.exe', title: '카카오톡' })
    const room = win({ hwnd: 99, exe: 'KakaoTalk.exe', title: '민수' })
    const { d, calls } = setup({
      windows: async () => [main],
      fronts: [main, main, room],
      focuses: [FRIENDS, focus('edit', '검색'), focus('edit', '', 99)]
    })
    const p = await openChatAndType(d, kakao)
    expect(calls).toEqual(['bring', 'front', 'focus', 'ctrl+f', 'focus', 'type:민수', 'front', 'enter', 'front', 'focus', 'type:10분 늦을 것 같아'])
    expect(text(p)).toContain('민수 방에 넣었어요')
  })

  it('카카오톡: 찾기 칸이 다른 창의 칸이면(topHwnd가 다름) 치지 않는다', async () => {
    const main = win({ exe: 'KakaoTalk.exe', title: '카카오톡' })
    const { d, calls } = setup({ windows: async () => [main], fronts: [main], focuses: [FRIENDS, focus('edit', '검색', 55)] })
    await openChatAndType(d, kakao)
    expect(calls.filter((c) => c.startsWith('type:') || c === 'enter')).toEqual([])
  })

  it('방 제목이 안 맞으면 메시지를 넣지 않고 복사 카드', async () => {
    const wrong = win({ title: '@영희 - Discord' })
    const { d, calls } = setup({ fronts: [win(), wrong] })
    const p = await openChatAndType(d, discord)
    expect(calls.filter((c) => c.startsWith('type:'))).toEqual(['type:민수'])
    expect(calls.filter((c) => c === 'enter')).toHaveLength(1)
    expect(p).toEqual({
      kind: 'card',
      title: "'민수' 방이 맞는지 몰라서 넣지 않았어요",
      rows: [{ label: '글', value: '10분 늦을 것 같아' }],
      actions: [{ id: 'copy', label: '복사' }]
    })
  })

  it('다른 앱 창이 앞에 있으면 제목이 맞아도 방이 아니다', async () => {
    const { d, calls } = setup({ fronts: [win(), win({ exe: 'chrome.exe', title: '@민수 - Discord' })] })
    const p = await openChatAndType(d, discord)
    expect(p.kind).toBe('card')
    expect(calls.filter((c) => c.startsWith('type:'))).toEqual(['type:민수'])
  })

  it('방은 열렸는데 메시지 칸이 아니면 넣지 않는다', async () => {
    const { d, calls } = setup({ focuses: [SEARCH, SEARCH, focus('other', '')] })
    await openChatAndType(d, discord)
    expect(calls.filter((c) => c.startsWith('type:'))).toEqual(['type:민수'])
  })

  it('rewrite가 두 줄을 줘도 한 줄로 넣는다', async () => {
    const { d, calls } = setup({ rewrite: async () => '10분 늦을 것 같아\r\n미안해\n' })
    await openChatAndType(d, { ...discord, indirect: true })
    expect(calls.at(-1)).toBe('type:10분 늦을 것 같아 미안해')
    expect(calls.filter((c) => c === 'enter')).toHaveLength(1)
  })

  it('indirect가 아니면 rewrite를 부르지 않는다', async () => {
    const rewrite = vi.fn(async (m: string) => m)
    const { d } = setup({ rewrite })
    await openChatAndType(d, discord)
    expect(rewrite).not.toHaveBeenCalled()
  })

  it('메시지의 줄바꿈은 빈칸으로', async () => {
    const { d, calls } = setup()
    await openChatAndType(d, { ...discord, message: '안녕\n잘 지내?' })
    expect(calls.at(-1)).toBe('type:안녕 잘 지내?')
  })

  it('앱이 안 켜져 있으면 안내', async () => {
    const { d, calls } = setup({ windows: async () => [] })
    expect(text(await openChatAndType(d, discord))).toBe('디스코드가 안 켜져 있어요')
    expect(text(await openChatAndType(d, kakao))).toBe('카카오톡이 안 켜져 있어요')
    expect(calls).toEqual([])
  })

  it('카카오톡 창은 있는데 메인 창이 없으면 못 열었다고', async () => {
    const { d, calls } = setup({ windows: async () => [win({ hwnd: 99, exe: 'KakaoTalk.exe', title: '엄마' })] })
    expect(text(await openChatAndType(d, kakao))).toBe("'민수' 방을 못 열었어요")
    expect(calls).toEqual([])
  })

  it('log에 이름·메시지가 없다', async () => {
    const { d, log } = setup()
    await openChatAndType(d, discord)
    const logged = JSON.stringify(log.mock.calls)
    expect(logged).not.toContain('민수')
    expect(logged).not.toContain('늦')
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('넣지 못하면 log하지 않는다', async () => {
    const { d, log } = setup({ type: async (_h, t) => (t === '민수' ? { ok: true } : { ok: false, error: 'not front' }) })
    const p = await openChatAndType(d, discord)
    expect(log).not.toHaveBeenCalled()
    expect(p.kind).toBe('card')
  })

  it('빈 메시지·이름은 아무것도 하지 않는다', async () => {
    const { d, calls } = setup()
    await openChatAndType(d, { ...discord, message: ' \n ' })
    await openChatAndType(d, { ...discord, to: '' })
    expect(calls).toEqual([])
  })
})

describe('CHAT_PROFILES', () => {
  it('카카오톡 메인 창은 제목이 정확히 카카오톡', () => {
    const k = CHAT_PROFILES.kakao
    expect(k.mainWindow({ title: '카카오톡', className: '' })).toBe(true)
    expect(k.mainWindow({ title: 'KakaoTalk', className: '' })).toBe(true)
    expect(k.mainWindow({ title: '민수', className: '' })).toBe(false)
  })
  it('Discord 방 제목은 @·# 뒤에 이름', () => {
    const d = CHAT_PROFILES.discord
    expect(d.roomOpened('@민수 - Discord', '민수')).toBe(true)
    expect(d.roomOpened('#일반 | 민수네 서버 - Discord', '민수')).toBe(false)
    expect(d.roomOpened('친구 - Discord', '민수')).toBe(false)
  })
})

describe('fix round 1', () => {
  const dm = win({ title: '@김민수 - Discord' })
  const other = win({ title: '@영희 - Discord' })
  const typed = (calls: string[]): string[] => calls.filter((c) => c.startsWith('type:'))

  it('Discord: Enter 전 제목이 이미 맞고 바뀌지 않으면 한 번 더 기다린 뒤 넣는다(이미 그 방)', async () => {
    const { d, calls } = setup({ fronts: [dm, dm, dm] })
    const p = await openChatAndType(d, discord)
    expect(typed(calls)).toEqual(['type:민수', 'type:10분 늦을 것 같아'])
    expect(text(p)).toContain('민수 방에 넣었어요')
  })

  it('Discord: Enter 전 제목이 맞는데 전환기가 다른 방을 열면 복사 카드, 메시지는 안 친다', async () => {
    const { d, calls } = setup({ fronts: [dm, dm, other] })
    const p = await openChatAndType(d, discord)
    expect(p.kind).toBe('card')
    expect(typed(calls)).toEqual(['type:민수'])
    expect(calls.filter((c) => c === 'enter')).toHaveLength(1)
  })

  it('Discord: Enter 전 제목이 맞고 제목이 바뀌어 다른 이름이 되면 넣지 않는다', async () => {
    const { d, calls } = setup({ fronts: [dm, other] })
    const p = await openChatAndType(d, discord)
    expect(p.kind).toBe('card')
    expect(typed(calls)).toEqual(['type:민수'])
  })

  it('Discord: 제목이 바뀌어 맞으면 바로 넣는다', async () => {
    const { d, calls } = setup({ fronts: [other, win({ title: '@민수 - Discord' })] })
    await openChatAndType(d, discord)
    expect(typed(calls)).toEqual(['type:민수', 'type:10분 늦을 것 같아'])
  })

  it('이름을 친 뒤 확인에서 던지면 Esc만 누르고 Enter는 없다', async () => {
    const { d, calls } = setup()
    let n = 0
    d.focus = async () => {
      calls.push('focus')
      if (++n === 2) throw new Error('boom')
      return SEARCH
    }
    const p = await openChatAndType(d, discord)
    expect(calls).not.toContain('enter')
    expect(calls.at(-1)).toBe('escape')
    expect(text(p)).toBe("'민수' 방을 못 열었어요")
  })

  it('Enter 뒤 rewrite가 던지면 복사 카드, 메시지는 안 친다', async () => {
    const { d, calls } = setup({
      rewrite: async () => {
        throw new Error('boom')
      }
    })
    const p = await openChatAndType(d, { ...discord, indirect: true })
    expect(p.kind).toBe('card')
    expect(typed(calls)).toEqual(['type:민수'])
    expect(calls.filter((c) => c === 'enter')).toHaveLength(1)
  })

  it('카카오톡: 입력칸이 방 창 안이 아니면(topHwnd 다름) 넣지 않는다', async () => {
    const main = win({ exe: 'KakaoTalk.exe', title: '카카오톡' })
    const room = win({ hwnd: 99, exe: 'KakaoTalk.exe', title: '민수' })
    const { d, calls } = setup({
      windows: async () => [main],
      fronts: [main, main, room],
      focuses: [FRIENDS, focus('edit', '검색'), focus('edit', '', 10)]
    })
    const p = await openChatAndType(d, kakao)
    expect(p.kind).toBe('card')
    expect(typed(calls)).toEqual(['type:민수'])
  })
})

describe('final review', () => {
  const main = win({ exe: 'KakaoTalk.exe', title: '카카오톡' })
  const room = win({ hwnd: 99, exe: 'KakaoTalk.exe', title: '민수' })
  const keys = (calls: string[]): string[] => calls.filter((c) => c.startsWith('type:') || ['enter', 'ctrl+f', 'ctrl+k'].includes(c))

  it('카카오톡: 제목이 카카오톡인 창이 둘이면(이름이 카카오톡인 대화방) 아무 키도 누르지 않는다', async () => {
    const named = win({ hwnd: 77, exe: 'KakaoTalk.exe', title: '카카오톡' })
    const { d, calls } = setup({ windows: async () => [main, named, room], fronts: [main, main, room], focuses: [FRIENDS, focus('edit', '검색'), focus('edit', '', 99)] })
    const p = await openChatAndType(d, kakao)
    expect(calls).toEqual([])
    expect(text(p)).toBe("'민수' 방을 못 열었어요")
  })

  it('카카오톡: 메인 창 하나와 채팅 창들이면 메인 창으로 간다', async () => {
    const { d, calls } = setup({ windows: async () => [room, main], fronts: [main, main, room], focuses: [FRIENDS, focus('edit', '검색'), focus('edit', '', 99)] })
    const p = await openChatAndType(d, kakao)
    expect(keys(calls)).toEqual(['ctrl+f', 'type:민수', 'enter', 'type:10분 늦을 것 같아'])
    expect(text(p)).toContain('민수 방에 넣었어요')
  })

  it('카카오톡: Ctrl+F 전에 그 창의 입력칸에 포커스가 있으면(대화방일 수 있음) 아무것도 치지 않는다', async () => {
    const { d, calls } = setup({ windows: async () => [main], fronts: [main], focuses: [focus('edit', '', 10)] })
    const p = await openChatAndType(d, kakao)
    expect(keys(calls)).toEqual([])
    expect(text(p)).toBe("'민수' 방을 못 열었어요")
  })

  it('앞으로 온 창의 실제 제목·클래스가 메인 창이 아니면 멈춘다', async () => {
    const { d, calls } = setup({ windows: async () => [main], fronts: [win({ exe: 'KakaoTalk.exe', title: '민수', className: 'EVA_Window_Dblclk' })] })
    const p = await openChatAndType(d, kakao)
    expect(keys(calls)).toEqual([])
    expect(text(p)).toBe("'민수' 방을 못 열었어요")
  })

  it('Discord: 첫 확인에서도 메시지 칸이면 이름을 치지 않는다(빠른 전환처럼 보여도)', async () => {
    const both = focus('edit', '메시지 빠른 전환') // a message box whose name also says 빠른 전환
    const { d, calls } = setup({ focuses: [both] })
    const p = await openChatAndType(d, discord)
    expect(calls.filter((c) => c.startsWith('type:') || c === 'enter')).toEqual([])
    expect(calls).toContain('escape')
    expect(text(p)).toBe("'민수' 방을 못 열었어요")
  })
})
