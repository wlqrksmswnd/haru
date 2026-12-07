import { expect, test } from 'vitest'
import { parseWatch } from '../../src/main/watch/watchParse'

test('what to watch', () => {
  expect(parseWatch('다운로드 끝나면 알려줘')).toEqual({ kind: 'download' })
  expect(parseWatch('다 받아지면 알려줘')).toEqual({ kind: 'download' })
  expect(parseWatch('이 창 닫히면 알려줘')).toEqual({ kind: 'windowClosed', reason: 'window' })
  expect(parseWatch('설치 끝나면 알려줘')).toEqual({ kind: 'windowClosed', reason: 'task' })
  expect(parseWatch('압축 다 되면 알려줘')).toEqual({ kind: 'windowClosed', reason: 'task' })
  expect(parseWatch("이 페이지에 '배송 완료' 뜨면 알려줘")).toEqual({ kind: 'text', text: '배송 완료' })
  expect(parseWatch('배송 완료 뜨면 알려줘')).toEqual({ kind: 'text', text: '배송 완료' })
  expect(parseWatch('화면에 완료라고 나오면 알려줘')).toEqual({ kind: 'text', text: '완료' })
  expect(parseWatch('빌드 끝나면 알려줘')).toEqual({ kind: 'build' })
  expect(parseWatch('테스트 다 돌면 알려줘')).toEqual({ kind: 'build' })
  expect(parseWatch('클로드 끝나면 알려줘')).toEqual({ kind: 'claude' })
  expect(parseWatch('코덱스 끝나면 알려줘')).toEqual({ kind: 'codex' })
})

test('not a watch', () => {
  for (const t of ['끝나면 알려줘', '10분 뒤에 알려줘', '오늘 일정 알려줘', '뜨면 알려줘', '다운로드 폴더 열어줘', '빌드해줘'])
    expect(parseWatch(t), t).toBeNull()
})
