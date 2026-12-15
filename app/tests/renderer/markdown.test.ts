import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseMarkdown, safeHref, type Block } from '../../src/renderer/ui/markdown'

const p = (s: string): Block => ({ t: 'p', inl: [{ t: 'text', s }] })

it('reads paragraphs, lists, bold, inline code and code blocks', () => {
  expect(parseMarkdown('세 개예요.\n\n1. **카멜** 2만\n2. 이케아\n\n```\nnpm i\n```')).toEqual([
    p('세 개예요.'),
    {
      t: 'ol',
      items: [
        [
          { t: 'bold', s: '카멜' },
          { t: 'text', s: ' 2만' }
        ],
        [{ t: 'text', s: '이케아' }]
      ]
    },
    { t: 'code', s: 'npm i' }
  ])
  expect(parseMarkdown('- a\n- `b`')).toEqual([{ t: 'ul', items: [[{ t: 'text', s: 'a' }], [{ t: 'code', s: 'b' }]] }])
})

it('keeps the number a list starts with', () => {
  expect(parseMarkdown('3. 셋\n4. 넷')[0]).toMatchObject({ t: 'ol', start: 3 })
})

it('keeps the line breaks of a paragraph', () => {
  expect(parseMarkdown('첫 줄\r\n둘째 줄')).toEqual([p('첫 줄\n둘째 줄')])
})

it('makes web links', () => {
  expect(parseMarkdown('[문서](https://a.b/c)')[0]).toEqual({
    t: 'p',
    inl: [{ t: 'link', s: '문서', href: 'https://a.b/c' }]
  })
  expect(parseMarkdown('서버가 http://localhost:5173 에서 켜졌어요')[0]).toMatchObject({
    inl: [{ s: '서버가 ' }, { t: 'link', s: 'http://localhost:5173', href: 'http://localhost:5173' }, { s: ' 에서 켜졌어요' }]
  })
})

it('never turns a non-web link into a link', () => {
  expect(parseMarkdown('[x](javascript:alert(1))')[0]).toEqual(p('[x](javascript:alert(1))'))
  for (const bad of ['file:///C:/a', 'javascript:alert(1)', ' JaVaScript:x', 'data:text/html,x', 'a.b', ''])
    expect(safeHref(bad)).toBeNull()
  expect(safeHref('https://a.b')).toBe('https://a.b')
})

it('keeps html as text', () => {
  expect(parseMarkdown('<img src=x onerror=alert(1)>')[0]).toEqual(p('<img src=x onerror=alert(1)>'))
})

it('treats a table as plain lines', () => {
  expect(parseMarkdown('| a | b |\n|---|---|')).toEqual([p('| a | b |\n|---|---|')])
})

it('reads a heading as a bold line', () => {
  expect(parseMarkdown('## 준비\n글')).toEqual([{ t: 'p', inl: [{ t: 'bold', s: '준비' }] }, p('글')])
})

it('keeps an unclosed code fence as a code block to the end (streamed text)', () => {
  expect(parseMarkdown('이렇게:\n```bash\nnpm i\n- x')).toEqual([p('이렇게:'), { t: 'code', s: 'npm i\n- x' }])
})

it('leaves marks that are not closed as they are', () => {
  expect(parseMarkdown('2 ** 3 과 `a')).toEqual([p('2 ** 3 과 `a')])
})

it('draws nothing from html', () => {
  const dir = join(__dirname, '../../src/renderer')
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))
  expect(files).toContain(join('ui', 'render.ts'))
  for (const f of files)
    expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser/
    )
})
