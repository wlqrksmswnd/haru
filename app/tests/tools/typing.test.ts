import { describe, expect, test, vi } from 'vitest'
import {
  MAX_TYPE_CHARS,
  cleanForTyping,
  typeInto,
  typeResultPresentation,
  type TypingDeps
} from '../../src/main/tools/typing'
import type { FocusInfo, ListenTarget } from '../../src/main/tools/uiTypes'

const target: ListenTarget = { hwnd: 100, pid: 5, exe: 'notepad', title: 'a.txt', className: 'Notepad', elevated: false }
const haruWin: ListenTarget = { hwnd: 900, pid: 1, exe: 'electron.exe', title: 'Haru', className: 'Chrome_WidgetWin_1', elevated: false }
const edit: FocusInfo = { kind: 'edit', name: '', className: 'Edit', topHwnd: 100 }

function setup(over: Partial<TypingDeps> = {}) {
  const d = {
    target: vi.fn((): ListenTarget | null => target),
    front: vi.fn(async (): Promise<ListenTarget | null> => target),
    focus: vi.fn(async (): Promise<FocusInfo> => edit),
    bringFront: vi.fn(async () => {}),
    type: vi.fn(async (): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true })),
    isHaru: vi.fn((t: ListenTarget) => t.hwnd === 900),
    log: vi.fn(),
    ...over
  }
  return d
}

describe('cleanForTyping', () => {
  test('줄바꿈은 빈칸으로', () => expect(cleanForTyping('좋아\r\n7시에  봐\n')).toBe('좋아 7시에 봐'))
  test('탭과 \\r 하나도', () => expect(cleanForTyping('a\tb\rc')).toBe('a b c'))
  test('다른 제어 문자와 줄 구분 문자도 빈칸', () => {
    expect(cleanForTyping('a\u0000b\u001bc\u007fd\u0085e f g')).toBe('a b c d e f g')
  })
  test('앞뒤 공백 제거', () => expect(cleanForTyping('  hi  ')).toBe('hi'))
})

describe('typeInto', () => {
  test('앞 창이 대상이면 넣는다', async () => {
    const d = setup()
    const r = await typeInto(d, '좋아\n7시에 봐')
    expect(r).toEqual({ ok: true, exe: 'notepad' })
    expect(d.type).toHaveBeenCalledTimes(1)
    expect(d.type).toHaveBeenCalledWith(100, '좋아 7시에 봐')
    expect(d.bringFront).not.toHaveBeenCalled()
    expect(d.log).toHaveBeenCalledWith({ op: 'typeText', exe: 'notepad', chars: 8 })
  })

  test('앞 창이 하루면 대상을 앞으로 되돌리고 넣는다', async () => {
    const d = setup({ front: vi.fn(async () => haruWin) })
    const r = await typeInto(d, '좋아')
    expect(r.ok).toBe(true)
    expect(d.bringFront).toHaveBeenCalledTimes(1)
    expect(d.bringFront).toHaveBeenCalledWith(100)
    expect(d.bringFront.mock.invocationCallOrder[0]).toBeLessThan(d.type.mock.invocationCallOrder[0])
  })

  test('다른 창으로 옮겼으면 넣지 않는다', async () => {
    const other = { ...target, hwnd: 200, exe: 'chrome' }
    const d = setup({ front: vi.fn(async () => other) })
    const r = await typeInto(d, '좋아')
    expect(r).toMatchObject({ ok: false, reason: 'moved', text: '창이 바뀌어서 넣지 않았어요', typed: '좋아' })
    expect(d.type).not.toHaveBeenCalled()
    expect(d.bringFront).not.toHaveBeenCalled()
    expect(d.log).not.toHaveBeenCalled()
  })

  test('앞 창을 알 수 없으면 넣지 않는다', async () => {
    const d = setup({ front: vi.fn(async () => null) })
    const r = await typeInto(d, '좋아')
    expect(r).toMatchObject({ ok: false, reason: 'failed' })
    expect(d.type).not.toHaveBeenCalled()
  })

  test('비밀번호 칸이면 넣지 않는다', async () => {
    const d = setup({ focus: vi.fn(async (): Promise<FocusInfo> => ({ ...edit, kind: 'password' })) })
    const r = await typeInto(d, '좋아')
    expect(r).toMatchObject({ ok: false, reason: 'password', text: '비밀번호 칸에는 넣지 않아요' })
    expect(d.type).not.toHaveBeenCalled()
  })

  test('버튼에 포커스면 넣지 않는다, unknown이면 넣는다', async () => {
    const other = setup({ focus: vi.fn(async (): Promise<FocusInfo> => ({ ...edit, kind: 'other' })) })
    expect(await typeInto(other, '좋아')).toMatchObject({ ok: false, reason: 'notEdit', text: '입력칸이 아닌 것 같아요' })
    expect(other.type).not.toHaveBeenCalled()
    const unknown = setup({ focus: vi.fn(async (): Promise<FocusInfo> => ({ ...edit, kind: 'unknown' })) })
    expect((await typeInto(unknown, '좋아')).ok).toBe(true)
    expect(unknown.type).toHaveBeenCalledTimes(1)
  })

  test('관리자 창이면 넣지 않는다', async () => {
    const d = setup({ target: vi.fn(() => ({ ...target, elevated: true })) })
    const r = await typeInto(d, '좋아')
    expect(r).toMatchObject({ ok: false, reason: 'elevated', text: '관리자 권한 창이라 넣을 수 없어요' })
    expect(d.front).not.toHaveBeenCalled()
    expect(d.type).not.toHaveBeenCalled()
  })

  test.each(['Progman', 'WorkerW', 'Shell_TrayWnd'])('대상이 없거나 %s·하루면 noWindow', async (className) => {
    const none = setup({ target: vi.fn(() => null) })
    expect(await typeInto(none, '좋아')).toMatchObject({ ok: false, reason: 'noWindow', text: '입력할 창이 없어요' })
    const shell = setup({ target: vi.fn(() => ({ ...target, className })) })
    expect(await typeInto(shell, '좋아')).toMatchObject({ ok: false, reason: 'noWindow' })
    const haru = setup({ target: vi.fn(() => haruWin) })
    expect(await typeInto(haru, '좋아')).toMatchObject({ ok: false, reason: 'noWindow' })
    for (const d of [none, shell, haru]) expect(d.type).not.toHaveBeenCalled()
  })

  test('도우미가 not front로 거절하면 moved', async () => {
    const d = setup({ type: vi.fn(async () => ({ ok: false as const, error: 'not front' })) })
    expect(await typeInto(d, '좋아')).toMatchObject({ ok: false, reason: 'moved', typed: '좋아' })
    expect(d.log).not.toHaveBeenCalled()
  })

  test('도우미 elevated·ime·그 밖 오류', async () => {
    const run = (error: string) => typeInto(setup({ type: vi.fn(async () => ({ ok: false as const, error })) }), '좋아')
    expect(await run('elevated')).toMatchObject({ reason: 'elevated' })
    expect(await run('ime')).toMatchObject({ reason: 'ime', text: '한글 입력기 상태를 정리하지 못해서 넣지 않았어요' })
    expect(await run('timeout')).toMatchObject({ reason: 'failed' })
    expect(await run('gone')).toMatchObject({ reason: 'failed' })
  })

  test('너무 긴 글은 넣지 않는다', async () => {
    const d = setup()
    const r = await typeInto(d, 'a'.repeat(MAX_TYPE_CHARS + 1))
    expect(r).toMatchObject({ ok: false, reason: 'tooLong', text: '글이 너무 길어요(2,000자까지)' })
    expect(d.type).not.toHaveBeenCalled()
    expect((await typeInto(setup(), 'a'.repeat(MAX_TYPE_CHARS))).ok).toBe(true)
  })

  test('제어 문자만 있는 글은 넣지 않는다', async () => {
    const d = setup()
    expect(await typeInto(d, '\n \t')).toMatchObject({ ok: false, reason: 'failed' })
    expect(d.type).not.toHaveBeenCalled()
  })

  test('log에 글이 없다', async () => {
    const d = setup()
    await typeInto(d, '비밀스러운 약속 7시')
    const logged = JSON.stringify(d.log.mock.calls)
    expect(logged).not.toContain('비밀')
    expect(logged).not.toContain('약속')
  })
})

describe('typeResultPresentation', () => {
  test('성공', () => {
    expect(typeResultPresentation({ ok: true, exe: 'notepad' })).toEqual({ kind: 'bubble', text: '입력했어요. 보내기는 직접 해 주세요' })
    expect(typeResultPresentation({ ok: true, exe: 'KakaoTalk.exe' }, '민수')).toEqual({
      kind: 'bubble',
      text: '민수 방에 넣었어요. 보내기는 Enter를 직접 눌러 주세요'
    })
  })
  test('창이 바뀜: 글과 복사 버튼', () => {
    const p = typeResultPresentation({ ok: false, reason: 'moved', text: '창이 바뀌어서 넣지 않았어요', typed: '좋아' })
    expect(p).toMatchObject({
      kind: 'card',
      title: '창이 바뀌어서 넣지 않았어요',
      rows: [{ label: '글', value: '좋아' }],
      actions: [{ id: 'copy', label: '복사' }]
    })
  })
  test('그 밖의 거절은 말풍선', () => {
    expect(typeResultPresentation({ ok: false, reason: 'noWindow', text: '입력할 창이 없어요' })).toEqual({
      kind: 'bubble',
      text: '입력할 창이 없어요'
    })
  })
})
