import { expect, it } from 'vitest'
import { resultMark } from '../../src/renderer/ui/resultMark'

it('ticks what was done', () => {
  for (const s of ['크롬을 열었어요', '껐어요', '메모했어요!', '볼륨을 40%로 맞췄어요', '취소했어요', '✓ 정리 끝났어요'])
    expect(resultMark(s), s).toBe(s.startsWith('✓') ? null : '✓')
})

it('does not tick a question, a refusal or something still going on', () => {
  for (const s of [
    '잘 못 들었어요',
    '그런 앱이 없어요',
    '어떤 프로젝트요?',
    '서버 켜는 중이에요',
    '찾지 못했어요',
    '음성 인식이 꺼졌어요. 트레이에서 다시 켜 주세요',
    '실패했어요'
  ])
    expect(resultMark(s), s).toBeNull()
})

it('marks a failure', () => {
  expect(resultMark('문제가 생겼어요: boom', 'danger')).toBe('✕')
})
