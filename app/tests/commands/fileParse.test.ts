import { expect, test } from 'vitest'
import { isRecentFiles, parseFind, parseOpenFolder } from '../../src/main/commands/fileParse'

test('parseFind: words and kinds', () => {
  expect(parseFind('도쿄 여행 메모 찾아줘')).toEqual({ words: ['도쿄', '여행', '메모'], kind: 'any' })
  expect(parseFind('보고서 파일 좀 찾아 줘')).toEqual({ words: ['보고서'], kind: 'any' })
  expect(parseFind('계약서 들어간 문서 찾아줘')).toEqual({ words: ['계약서'], kind: 'document' })
  expect(parseFind('제주도 사진 찾아줘')).toEqual({ words: ['제주도'], kind: 'picture' })
  expect(parseFind('사진 찾아줘')).toEqual({ words: [], kind: 'picture' })
  expect(parseFind('회의록 폴더 찾아줘')).toEqual({ words: ['회의록'], kind: 'folder' })
  expect(parseFind("'budget 2026' 찾아줘")).toEqual({ words: ['budget', '2026'], kind: 'any' })
  expect(parseFind('발표 자료를 찾아줘')).toEqual({ words: ['발표', '자료'], kind: 'any' })
  expect(parseFind('여행 관련 동영상 찾아 줄래?')).toEqual({ words: ['여행'], kind: 'video' })
})

test('parseFind: not a file search', () => {
  for (const t of ['유튜브에서 고양이 찾아줘', '찾아줘', '파일 찾아줘', '그거 찾아줘', '좀 찾아줘', '크롬 켜줘'])
    expect(parseFind(t), t).toBeNull()
})

test('parseOpenFolder: known folders and named folders', () => {
  expect(parseOpenFolder('다운로드 폴더 열어줘')).toEqual({ folder: 'downloads', name: '다운로드' })
  expect(parseOpenFolder('바탕화면 폴더 열어')).toEqual({ folder: 'desktop', name: '바탕화면' })
  expect(parseOpenFolder('내 문서 폴더 열어줘')).toEqual({ folder: 'documents', name: '내 문서' })
  expect(parseOpenFolder('사진 폴더 열어줘')).toEqual({ folder: 'pictures', name: '사진' })
  expect(parseOpenFolder('Haru 폴더 열어줘')).toEqual({ folder: null, name: 'Haru' })
  expect(parseOpenFolder('다운로드 열어줘')).toEqual({ folder: 'downloads', name: '다운로드' })
  for (const t of ['Haru 열어줘', '크롬 열어줘', '폴더 열어줘', '사진 열어줘', '음악 열어줘'])
    expect(parseOpenFolder(t), t).toBeNull()
})

test('isRecentFiles', () => {
  for (const t of ['최근 파일 보여줘', '최근에 연 파일', '최근 문서 뭐 있어?']) expect(isRecentFiles(t), t).toBe(true)
  expect(isRecentFiles('최근 일정 보여줘')).toBe(false)
})
