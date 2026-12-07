import type { FileKind, FileQuery } from '../tools/fileSearch'

/**
 * File sentences (stage 3.5-3): "도쿄 여행 메모 찾아줘" searches the index, "다운로드 폴더 열어줘"
 * opens a folder, "최근 파일 보여줘" lists recently used files. "유튜브에서 ○○ 찾아줘" is the site's
 * search (sites.ts), so it is no file search here.
 */
export type KnownFolder = 'downloads' | 'desktop' | 'documents' | 'pictures' | 'music' | 'videos' | 'home'

const FIND = /^(.*?)\s*(?:을|를)?\s*(?:좀\s*)?찾아(?:\s*(?:줘|주세요|줄래요?|봐|볼래))?\s*[?？.!]*$/
const ON_SITE = /^(?:유튜브|구글|네이버)에서\s/
const QUOTED = /['"‘“]([^'"‘“’”]+)['"’”]/

/** A kind word says what to look for and is no search word ("파일" and "메모" say nothing). */
const KIND_WORDS: Record<string, FileKind> = {
  파일: 'any',
  문서: 'document',
  사진: 'picture',
  그림: 'picture',
  이미지: 'picture',
  음악: 'music',
  노래: 'music',
  동영상: 'video',
  영상: 'video',
  비디오: 'video',
  폴더: 'folder'
}
const FILLER = new Set(['들어간', '들어있는', '있는', '관련', '관련된', '대한', '좀', '내', '그', '이', '저', '그거', '이거', '저거'])

function word(token: string): string {
  // particles: only on longer words, so 도쿄·여행·고양이 keep their last letter
  return token.length >= 3 ? token.replace(/(?:을|를|은|는|의|에)$/, '') : token
}

export function parseFind(t: string): FileQuery | null {
  const s = t.trim()
  if (ON_SITE.test(s)) return null
  const m = s.match(FIND)
  if (!m) return null
  const head = m[1].trim()
  if (head === '') return null
  const quoted = head.match(QUOTED)
  let kind: FileKind = 'any'
  const words: string[] = []
  for (const token of (quoted ? quoted[1] : head).split(/\s+/)) {
    const w = quoted ? token : word(token)
    if (w === '' || FILLER.has(w)) continue
    if (!quoted && w in KIND_WORDS) {
      if (KIND_WORDS[w] !== 'any') kind = KIND_WORDS[w]
      continue
    }
    words.push(w)
  }
  if (words.length === 0 && kind === 'any') return null
  return { words, kind }
}

/** Known folders, compared without spaces. `bare`: also opened without the word "폴더". */
const KNOWN: { names: string[]; folder: KnownFolder; bare: boolean }[] = [
  { names: ['다운로드', '내려받은', '다운받은'], folder: 'downloads', bare: true },
  { names: ['바탕화면', '데스크톱', '데스크탑'], folder: 'desktop', bare: true },
  { names: ['내문서'], folder: 'documents', bare: true },
  { names: ['문서'], folder: 'documents', bare: false },
  { names: ['사진', '그림'], folder: 'pictures', bare: false },
  { names: ['음악'], folder: 'music', bare: false },
  { names: ['동영상', '비디오'], folder: 'videos', bare: false },
  { names: ['내', '홈', '사용자'], folder: 'home', bare: false }
]
const OPEN = /^(.+?)\s*(폴더)?\s*(?:을|를)?\s*(?:좀\s*)?(?:열어|띄워)(?:\s*(?:줘|주세요|줄래|봐))?\s*[?？.!]*$/
const NOT_A_NAME = new Set(['폴더', '이', '그', '저', '이거', '그거', '저거', '이 폴더', '그 폴더'])

export function parseOpenFolder(t: string): { folder: KnownFolder | null; name: string } | null {
  const m = t.trim().match(OPEN)
  if (!m) return null
  const name = m[1].trim().replace(/\s*(?:을|를)$/, '')
  if (name === '' || NOT_A_NAME.has(name)) return null
  const key = name.replace(/\s+/g, '')
  const known = KNOWN.find((k) => k.names.includes(key))
  if (known && (m[2] || known.bare)) return { folder: known.folder, name }
  // "사진 열어줘" is the Photos app; any other name needs the word "폴더"
  return m[2] && !known ? { folder: null, name } : null
}

/** "바탕 화면 폴더" → 'desktop' (stage 3.5-5, the folders a delegated task names). */
export function knownFolderOf(name: string): KnownFolder | null {
  const key = name.replace(/\s+/g, '').replace(/폴더$/, '')
  return KNOWN.find((k) => k.names.includes(key))?.folder ?? null
}

export function isRecentFiles(t: string): boolean {
  return /최근(?:에)?\s*(?:(?:연|열었던|열어본|쓴|본|작업한|받은|저장한)\s*)?(?:파일|문서)/.test(t)
}
