import { describe, expect, test } from 'vitest'
import { plainText } from '../../src/main/ai/plainText'

describe('plainText: answers are shown without markdown', () => {
  test.each([
    ['Vite의 기본 포트는 **5173**입니다.', 'Vite의 기본 포트는 5173입니다.'],
    ['__굵게__ 와 *기울임* 과 _밑줄_', '굵게 와 기울임 과 밑줄'],
    ['`npm run dev -- --port 3000`처럼', 'npm run dev -- --port 3000처럼'],
    ['## 제목\n본문', '제목\n본문'],
    ['- 하나\n* 둘\n1. 셋', '• 하나\n• 둘\n1. 셋'],
    ['> 인용', '인용'],
    ['[Vite 문서](https://vitejs.dev)를 보세요', 'Vite 문서를 보세요'],
    ['```bash\nnpm cache clean --force\n```', 'npm cache clean --force'],
    ['위\n---\n아래', '위\n아래'],
    ['~~취소~~ 됨', '취소 됨']
  ])('%j → %j', (md, plain) => {
    expect(plainText(md)).toBe(plain)
  })

  test('leaves names with underscores and lone stars alone', () => {
    expect(plainText('snake_case_name 와 2 * 3 = 6')).toBe('snake_case_name 와 2 * 3 = 6')
  })
})
