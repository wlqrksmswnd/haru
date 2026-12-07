import { describe, expect, it, vi } from 'vitest'
import { buttonSafety, matchControls, pressFor, type PressDeps } from '../../src/main/tools/uiControl'
import type { ListenTarget, UiControl } from '../../src/main/tools/uiTypes'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'

const c = (name: string, toggle?: 'on' | 'off'): UiControl => ({ id: name, name, type: 'Button', toggle })
const win = (over: Partial<ListenTarget> = {}): ListenTarget => ({
  hwnd: 10,
  pid: 5,
  exe: 'Spotify.exe',
  title: 'Spotify',
  className: '',
  elevated: false,
  ...over
})
const other = win({ hwnd: 77, exe: 'notepad.exe' })

function setup(controls: UiControl[], over: Partial<PressDeps> = {}) {
  const d = {
    windowFor: vi.fn(async (): Promise<ListenTarget | null> => win()),
    list: vi.fn(async (): Promise<UiControl[]> => controls),
    press: vi.fn(async (): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true })),
    pick: vi.fn(async (): Promise<number | null> => null),
    safeMode: vi.fn(() => true),
    log: vi.fn(),
    front: vi.fn(async (): Promise<ListenTarget | null> => win()),
    bringFront: vi.fn(async () => {}),
    ...over
  }
  return d
}
const say = (o: ToolOutcome): string => {
  if (!('present' in o)) throw new Error('confirm')
  const p: Presentation = o.present
  return p.kind === 'bubble' ? p.text : JSON.stringify(p)
}

describe('matchControls', () => {
  it('뜻 표로 찾는다', () =>
    expect(matchControls('셔플', [c('Enable shuffle', 'off'), c('Play')]).map((x) => x.name)).toEqual(['Enable shuffle']))
  it('같은 이름이 포함보다 먼저', () =>
    expect(matchControls('저장', [c('다른 이름으로 저장'), c('저장')]).map((x) => x.name)).toEqual(['저장']))
  it('포함', () => expect(matchControls('저장', [c('다른 이름으로 저장'), c('열기')]).map((x) => x.name)).toEqual(['다른 이름으로 저장']))
  it('공백·대소문자 무시', () => expect(matchControls('새로 고침', [c('새로고침')]).length).toBe(1))
  it('영어 낱말은 낱말 단위로(Dislike는 like가 아니다)', () =>
    expect(matchControls('좋아요', [c('Dislike'), c('Like')]).map((x) => x.name)).toEqual(['Like']))
  it('없으면 빈 목록', () => expect(matchControls('셔플', [c('Play')])).toEqual([]))
  it('로마자', () => expect(matchControls('플레이', [c('Peulrei'), c('Play')]).map((x) => x.name)).toEqual(['Peulrei']))
})

describe('buttonSafety', () => {
  it.each(['보내기', 'Send', '전송', '결제하기', 'Buy now', '주문하기', 'Submit order', 'Checkout', 'Pay', '게시'])(
    '%s는 막는다',
    (n) => expect(buttonSafety(n, 'chrome')).toBe('block')
  )
  it('카톡·디스코드 창의 버튼은 막는다', () => {
    expect(buttonSafety('셔플', 'KakaoTalk.exe')).toBe('block')
    expect(buttonSafety('셔플', 'Discord')).toBe('block')
  })
  it.each(['삭제', 'Delete', '휴지통으로 이동', '제거'])('%s는 지우기 묻기', (n) =>
    expect(buttonSafety(n, 'chrome')).toBe('delete')
  )
  it('제출은 묻기', () => expect(buttonSafety('제출', 'chrome')).toBe('ask'))
  it('보통 버튼', () => expect(buttonSafety('셔플', 'Spotify.exe')).toBe('ok'))
})

describe('pressFor', () => {
  it('한 개면 누른다', async () => {
    const d = setup([c('Enable shuffle', 'off'), c('Play')])
    const r = await pressFor(d, { kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' })
    expect(d.windowFor).toHaveBeenCalledWith('스포티파이')
    expect(d.press).toHaveBeenCalledWith(10, 'Enable shuffle', 'on')
    expect(d.log).toHaveBeenCalledWith({ op: 'press', exe: 'Spotify.exe', control: 'Enable shuffle', result: 'ok' })
    expect('present' in r && r.ok).toBe(true)
  })

  it('켜기인데 이미 켜져 있으면 누르지 않는다', async () => {
    const d = setup([c('Enable shuffle', 'on')])
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'on' })
    expect(d.press).not.toHaveBeenCalled()
    expect(say(r)).toBe('이미 켜져 있어요')
  })

  it('끄기인데 이미 꺼져 있으면 누르지 않는다', async () => {
    const d = setup([c('Enable shuffle', 'off')])
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'off' })
    expect(d.press).not.toHaveBeenCalled()
    expect(say(r)).toBe('이미 꺼져 있어요')
  })

  it('창이 없으면 못 찾았다고', async () => {
    const d = setup([], { windowFor: vi.fn(async () => null) })
    const r = await pressFor(d, { kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' })
    expect(say(r)).toBe("'스포티파이' 창을 못 찾았어요")
    expect(d.list).not.toHaveBeenCalled()
  })

  it('카톡 창에서는 목록도 보지 않는다', async () => {
    const d = setup([c('저장')], { windowFor: vi.fn(async () => win({ exe: 'KakaoTalk.exe' })) })
    const r = await pressFor(d, { kind: 'pressControl', app: '카톡', control: '저장', action: 'press' })
    expect(say(r)).toBe('카톡·디스코드 버튼은 직접 눌러 주세요')
    expect(d.list).not.toHaveBeenCalled()
    expect(d.press).not.toHaveBeenCalled()
  })

  it('관리자 권한 창이면 누르지 않는다', async () => {
    const d = setup([c('저장')], { windowFor: vi.fn(async () => win({ elevated: true })) })
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '저장', action: 'press' })
    expect(say(r)).toBe('관리자 권한 창이라 누를 수 없어요')
    expect(d.press).not.toHaveBeenCalled()
  })

  it('막힌 버튼은 안전 모드를 꺼도 누르지 않는다', async () => {
    const d = setup([c('보내기'), c('Send')], { safeMode: vi.fn(() => false) })
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '보내기', action: 'press' })
    expect(say(r)).toBe('보내기·결제 버튼은 직접 눌러 주세요')
    expect(d.press).not.toHaveBeenCalled()
    expect(d.pick).not.toHaveBeenCalled()
  })

  it('말한 이름이 막힌 낱말이면 목록도 보지 않는다', async () => {
    const d = setup([c('Send')], { safeMode: vi.fn(() => false) })
    await pressFor(d, { kind: 'pressControl', app: null, control: '결제', action: 'press' })
    expect(d.list).not.toHaveBeenCalled()
  })

  it('AI가 막힌 버튼을 골라도 누르지 않는다', async () => {
    const d = setup([c('Share A'), c('Share B'), c('Pay now')], { pick: vi.fn(async () => 2), safeMode: vi.fn(() => false) })
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '공유', action: 'press' })
    expect(say(r)).toBe('보내기·결제 버튼은 직접 눌러 주세요')
    expect(d.press).not.toHaveBeenCalled()
  })

  it('지우기 버튼은 확인 카드, yes에서 누른다', async () => {
    const d = setup([c('삭제')])
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '삭제', action: 'press' })
    expect('confirm' in r).toBe(true)
    expect(d.press).not.toHaveBeenCalled()
    if ('confirm' in r) await r.confirm.run()
    expect(d.press).toHaveBeenCalledWith(10, '삭제', 'press')
  })

  it('안전 모드가 꺼져 있으면 지우기 버튼도 바로 누른다', async () => {
    const d = setup([c('삭제')], { safeMode: vi.fn(() => false) })
    await pressFor(d, { kind: 'pressControl', app: null, control: '삭제', action: 'press' })
    expect(d.press).toHaveBeenCalledTimes(1)
  })

  it('제출 버튼도 묻는다', async () => {
    const d = setup([c('제출')])
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '제출', action: 'press' })
    expect('confirm' in r).toBe(true)
  })

  it('no pattern이면 누를 수 없는 버튼이에요', async () => {
    const d = setup([c('Enable shuffle', 'off')], { press: vi.fn(async () => ({ ok: false as const, error: 'no pattern' })) })
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'on' })
    expect(say(r)).toBe('누를 수 없는 버튼이에요')
  })

  it('여럿이면 AI가 고른다', async () => {
    const d = setup([c('저장 A'), c('저장 B'), c('열기')], { pick: vi.fn(async () => 1) })
    await pressFor(d, { kind: 'pressControl', app: null, control: '저장', action: 'press' })
    expect(d.pick).toHaveBeenCalledWith('저장', ['저장 A', '저장 B'])
    expect(d.press).toHaveBeenCalledWith(10, '저장 B', 'press')
  })

  it('AI가 null이면 후보 카드(최대 5개)', async () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x) => c(`저장 ${x}`))
    const d = setup(many)
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '저장', action: 'press' })
    expect(d.press).not.toHaveBeenCalled()
    expect('confirm' in r).toBe(true)
    if (!('confirm' in r)) return
    expect(r.confirm.choices).toHaveLength(5)
    await r.confirm.choices![2]()
    expect(d.press).toHaveBeenCalledWith(10, '저장 c', 'press')
  })

  it('하나도 없으면 AI에게 모든 이름을 보이고, 못 고르면 못 찾았다고', async () => {
    const d = setup([c('Play'), c('Pause')])
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'on' })
    expect(d.pick).toHaveBeenCalledWith('셔플', ['Play', 'Pause'])
    expect(say(r)).toBe("'셔플' 버튼을 못 찾았어요")
    expect('present' in r && r.miss).toBe(true)
  })

  // final review f (deferred ⑮): a pick the rules did not match at all is asked first
  it('규칙이 하나도 못 맞춘 버튼을 AI가 고르면 바로 누르지 않고 그 이름으로 묻는다', async () => {
    const d = setup([c('Play'), c('Mix it up')], { pick: vi.fn(async () => 1) })
    const r = await pressFor(d, { kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'press' })
    expect(d.press).not.toHaveBeenCalled()
    if (!('confirm' in r)) throw new Error('confirm expected')
    expect(r.confirm.prompt).toMatchObject({ kind: 'card', title: "'Mix it up' 버튼을 누를까요?" })
    const done = await r.confirm.run()
    expect(d.press).toHaveBeenCalledWith(10, 'Mix it up', 'press')
    expect('present' in done && done.ok).toBe(true)
  })

  it('AI가 고른 버튼이 이미 그 상태면 묻지 않고 알려 준다', async () => {
    const d = setup([c('Play'), c('Mix it up', 'on')], { pick: vi.fn(async () => 1) })
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'on' })
    expect(say(r)).toBe('이미 켜져 있어요')
    expect(d.press).not.toHaveBeenCalled()
  })

  // final review a: the toggle the helper reports after the press
  it('켜기를 눌렀는데 토글이 아직 꺼져 있으면 그렇게 말한다', async () => {
    const d = setup([c('Enable shuffle', 'off')], { press: vi.fn(async () => ({ ok: true as const, toggle: 'off' as const })) })
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'on' })
    expect(say(r)).toBe("'Enable shuffle'을(를) 눌렀는데 아직 꺼져 있어요")
    expect('present' in r && r.ok).toBeFalsy()
  })

  it('끄기를 눌렀는데 아직 켜져 있으면 그렇게 말한다(한글 이름은 조사를 맞춘다)', async () => {
    const d = setup([c('셔플', 'on')], { press: vi.fn(async () => ({ ok: true as const, toggle: 'on' as const })) })
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'off' })
    expect(say(r)).toBe("'셔플'을 눌렀는데 아직 켜져 있어요")
  })

  it('토글이 바라던 상태가 되면 켰어요', async () => {
    const d = setup([c('반복', 'off')], { press: vi.fn(async () => ({ ok: true as const, toggle: 'on' as const })) })
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '반복', action: 'on' })
    expect(say(r)).toBe("'반복' 켰어요")
  })

  // final review g (deferred ⑭): the log says what really happened
  it('누르기가 실패하면 실행 기록에 fail', async () => {
    const d = setup([c('Enable shuffle', 'off')], { press: vi.fn(async () => ({ ok: false as const, error: 'gone' })) })
    await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'on' })
    expect(d.log).toHaveBeenCalledWith({ op: 'press', exe: 'Spotify.exe', control: 'Enable shuffle', result: 'fail' })
  })

  // final review e
  it('Discord PTB·Canary 창에서도 버튼을 누르지 않는다', async () => {
    for (const exe of ['DiscordPTB.exe', 'DiscordCanary.exe']) {
      const d = setup([c('셔플')], { windowFor: vi.fn(async () => win({ exe })) })
      const r = await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'press' })
      expect(say(r)).toBe('카톡·디스코드 버튼은 직접 눌러 주세요')
      expect(d.list).not.toHaveBeenCalled()
    }
  })

  it('AI 키가 없어 보낼 곳이 없으면(0개 창)도 못 찾았다고', async () => {
    const d = setup([])
    const r = await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'on' })
    expect(say(r)).toBe("'셔플' 버튼을 못 찾았어요")
    expect(d.pick).not.toHaveBeenCalled()
  })

  it('누른 뒤 앞 창이 바뀌었으면 이전 창을 되돌린다', async () => {
    const fronts = [other, win()]
    const d = setup([c('저장')], { front: vi.fn(async () => fronts.shift() ?? null) })
    await pressFor(d, { kind: 'pressControl', app: '스포티파이', control: '저장', action: 'press' })
    expect(d.bringFront).toHaveBeenCalledTimes(1)
    expect(d.bringFront).toHaveBeenCalledWith(77)
    expect(d.bringFront.mock.invocationCallOrder[0]).toBeGreaterThan(d.press.mock.invocationCallOrder[0])
  })

  it('앞 창이 그대로면 건드리지 않는다', async () => {
    const d = setup([c('저장')], { front: vi.fn(async () => other) })
    await pressFor(d, { kind: 'pressControl', app: null, control: '저장', action: 'press' })
    expect(d.bringFront).not.toHaveBeenCalled()
  })

  it('첫 목록에 창 테두리 버튼만 있으면 한 번 더 본다(Chromium은 첫 질문에 페이지를 안 보인다)', async () => {
    // seen in the dev app: a fresh Edge window answered with 최소화·최대화·닫기, the next list held the page
    const lists = [[c('최소화'), c('최대화'), c('닫기')], [c('최소화'), c('최대화'), c('닫기'), c('셔플', 'off')]]
    const d = setup([], { list: vi.fn(async () => lists.shift() ?? []), front: vi.fn(async () => other) })
    const r = await pressFor(d, { kind: 'pressControl', app: '시험 페이지', control: '셔플', action: 'on' })
    expect(d.list).toHaveBeenCalledTimes(2)
    expect(d.pick).not.toHaveBeenCalled() // no AI guess among the frame buttons
    expect(d.bringFront).not.toHaveBeenCalled() // found without bringing the window forward
    expect(d.press).toHaveBeenCalledWith(10, '셔플', 'on')
    expect('present' in r && r.ok).toBe(true)
  })

  it('두 번 봐도 없으면 앞으로 가져와 한 번 더 보고 되돌린다', async () => {
    const lists = [[c('닫기')], [c('닫기')], [c('닫기'), c('Enable shuffle', 'off')]]
    const fronts = [other, other, win()]
    const d = setup([], {
      list: vi.fn(async () => lists.shift() ?? []),
      front: vi.fn(async () => fronts.shift() ?? null)
    })
    const r = await pressFor(d, { kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' })
    expect(d.list).toHaveBeenCalledTimes(3)
    expect(d.bringFront).toHaveBeenNthCalledWith(1, 10)
    expect(d.bringFront).toHaveBeenNthCalledWith(2, 77) // right after the third listing
    expect(d.press).toHaveBeenCalledWith(10, 'Enable shuffle', 'on')
    expect(d.bringFront).toHaveBeenCalledTimes(3) // and once more after the press moved the focus
    expect('present' in r && r.ok).toBe(true)
  })

  it('첫 목록에 있으면 다시 보지 않는다', async () => {
    const d = setup([c('셔플', 'off')])
    await pressFor(d, { kind: 'pressControl', app: '스포티파이', control: '셔플', action: 'on' })
    expect(d.list).toHaveBeenCalledTimes(1)
  })

  it('앱 이름이 없으면 못 찾아도 창을 앞으로 가져오지 않는다(다시 보기만)', async () => {
    const d = setup([])
    await pressFor(d, { kind: 'pressControl', app: null, control: '셔플', action: 'on' })
    expect(d.list).toHaveBeenCalledTimes(2)
    expect(d.bringFront).not.toHaveBeenCalled()
  })
})
