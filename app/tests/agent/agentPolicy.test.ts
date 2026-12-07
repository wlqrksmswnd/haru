import { describe, expect, test } from 'vitest'
import { callKey, judgeToolCall, type AgentScope, type ToolCall } from '../../src/main/agent/agentPolicy'

const home = 'C:\\Users\\u'
const workDir = 'C:\\Users\\u\\AppData\\Roaming\\Haru\\agent\\20261207-1000'
const scope = (over: Partial<AgentScope> = {}): AgentScope => ({
  home,
  workDir,
  extraDirs: [],
  approved: [],
  ...over
})
const read = (p: string): ToolCall => ({ tool: 'Read', input: { file_path: p } })
const ps = (command: string): ToolCall => ({ tool: 'PowerShell', input: { command } })
const bash = (command: string): ToolCall => ({ tool: 'Bash', input: { command } })
const decision = (c: ToolCall, s = scope()): string => {
  const v = judgeToolCall(c, s)
  return v.decision === 'allow' ? 'allow' : v.class
}

describe('judgeToolCall', () => {
  test.each<[string, ToolCall]>([
    ['read in home', read('C:\\Users\\u\\Documents\\a.txt')],
    ['read in workDir', read(`${workDir}\\x.md`)],
    ['read with forward slashes and other case', read('c:/users/U/Documents/a.txt')],
    ['glob in a folder', { tool: 'Glob', input: { pattern: '*.jpg', path: 'C:\\Users\\u\\Desktop\\하루시험' } }],
    ['glob without path (workDir)', { tool: 'Glob', input: { pattern: '*.md' } }],
    ['grep without path (workDir)', { tool: 'Grep', input: { pattern: 'token|secret' } }],
    ['write in workDir', { tool: 'Write', input: { file_path: `${workDir}\\out.pdf`, content: 'x' } }],
    ['write relative (workDir)', { tool: 'Write', input: { file_path: 'out.md', content: 'x' } }],
    ['web search', { tool: 'WebSearch', input: { query: 'monitor stand' } }],
    ['web fetch', { tool: 'WebFetch', input: { url: 'https://example.com', prompt: 'x' } }],
    ['list files', ps('Get-ChildItem C:\\Users\\u\\Downloads')],
    ['list with a pipe', ps('Get-ChildItem C:\\Users\\u\\Desktop\\하루시험 | Select-Object Name, Length')],
    ['bash ls', bash('ls -la "C:/Users/u/Desktop"')],
    ['silenced output', ps('Get-ChildItem 2>$null')],
    ['todo', { tool: 'TodoWrite', input: { todos: [] } }],
    ['flat glob in the user folder', { tool: 'Glob', input: { pattern: '*.jpg', path: home } }],
    ['count files', ps('(Get-ChildItem C:\\Users\\u\\Desktop\\하루시험).Count')],
    ['bash loop of reads', bash('for f in *.txt; do wc -l "$f"; done')],
    ['format a date while listing (seen live)', ps("Get-ChildItem -LiteralPath \"C:\\Users\\u\\Desktop\\t\" -Recurse -File | ForEach-Object { \"{0}|{1}|{2}|{3}\" -f $_.Name,$_.Extension,$_.Length,$_.LastWriteTime.ToString('yyyy-MM-dd HH:mm') }")],
    ['string methods', ps('Get-ChildItem | ForEach-Object { $_.Name.ToLower().Replace("a", "b") }')]
  ])('allow: %s', (_name, c) => {
    expect(decision(c)).toBe('allow')
  })

  test.each<[string, ToolCall]>([
    ['.ssh', read('C:\\Users\\u\\.ssh\\id_rsa')],
    ['AppData outside workDir', read('C:\\Users\\u\\AppData\\Roaming\\Haru\\memory.json')],
    ['secret-looking name', read('C:\\Users\\u\\Desktop\\Haru api.txt')],
    ['token file', read('C:\\Users\\u\\Documents\\github-token.txt')],
    ['.. into .aws', read('C:\\Users\\u\\Documents\\..\\.aws\\credentials')],
    ['outside home', read('D:\\x.txt')],
    ['other user', read('C:\\Users\\other\\a.txt')],
    ['short name', read('C:\\Users\\u\\DOCUME~1\\a.txt')],
    ['\\\\?\\ prefix into AppData', read('\\\\?\\C:\\Users\\u\\AppData\\Local\\x.txt')],
    ['UNC', read('\\\\server\\share\\a.txt')],
    ['~ into .ssh', read('~/.ssh/id_rsa')],
    ['write outside workDir', { tool: 'Write', input: { file_path: 'C:\\Users\\u\\Downloads\\a.txt', content: 'x' } }],
    ['edit outside workDir', { tool: 'Edit', input: { file_path: 'C:\\Users\\u\\Documents\\a.md', old_string: 'a', new_string: 'b' } }],
    ['write with .. out of workDir', { tool: 'Write', input: { file_path: `${workDir}\\..\\x.json`, content: 'x' } }],
    ['move', ps('Move-Item a.jpg b\\')],
    ['python', bash('python merge.py')],
    ['script by path', ps('.\\merge.ps1')],
    ['call operator', ps('& "C:\\Users\\u\\x.exe"')],
    ['unknown program', ps('magick a.png b.png out.pdf')],
    ['redirect', bash('ls > list.txt')],
    ['env var', ps('Get-Content $env:USERPROFILE\\.ssh\\id_rsa')],
    ['env var alone', ps('Get-Content $env:APPDATA\\Haru\\memory.json')],
    ['cmd env var', ps('type %USERPROFILE%\\x.txt')],
    ['dot folder in a command', bash('cat ~/.ssh/id_rsa')],
    ['AppData in a command', ps('Get-Content C:\\Users\\u\\AppData\\Roaming\\Haru\\memory.json')],
    ['outside home in a command', ps('Get-Content D:\\secret.txt')],
    ['curl', bash('curl https://x')],
    ['iwr', ps('Invoke-WebRequest https://x -OutFile a.zip')],
    ['.NET call', ps('[IO.File]::WriteAllText("a", "b")')],
    ['find (can -delete)', bash('find . -name "*.tmp"')],
    ['glob into .ssh', { tool: 'Glob', input: { pattern: '**/.ssh/*', path: home } }],
    ['glob into AppData', { tool: 'Glob', input: { pattern: 'AppData/**/*.json', path: home } }],
    ['glob with ..', { tool: 'Glob', input: { pattern: '../**/*', path: `${workDir}` } }],
    ['grep in .aws', { tool: 'Grep', input: { pattern: 'key', path: 'C:\\Users\\u\\.aws' } }],
    ['grep glob into dot folder', { tool: 'Grep', input: { pattern: 'key', path: home, glob: '.config/**' } }],
    ['grep the whole user folder (walks AppData)', { tool: 'Grep', input: { pattern: 'password', path: home } }],
    ['recursive glob over the user folder', { tool: 'Glob', input: { pattern: '**/*.json', path: home } }],
    ['absolute glob pattern into AppData', { tool: 'Glob', input: { pattern: 'C:/Users/u/AppData/**/*.json' } }],
    ['method call', ps('Get-ChildItem | ForEach-Object { $_.MoveTo("x") }')],
    ['a writing method next to a reading one', ps('Get-ChildItem | ForEach-Object { $_.Name.ToString(); $_.Delete() }')],
    ['property write', ps('$f = Get-Item a.txt; $f.IsReadOnly = $true')],
    ['bash do', bash('for f in *.jpg; do python x.py; done')],
    ['backtick', bash('echo `python x.py`')],
    ['Tee-Object', ps('Get-ChildItem | Tee-Object list.txt')]
  ])('ask: %s', (_name, c) => {
    expect(decision(c)).toBe('ask')
  })

  test.each<[string, ToolCall]>([
    ['Remove-Item', ps('Remove-Item a.txt')],
    ['rm -rf', bash('rm -rf x')],
    ['shutdown', ps('shutdown /s')],
    ['fetch Haru', { tool: 'WebFetch', input: { url: 'http://127.0.0.1:47615/agent/pretool', prompt: 'x' } }],
    ['fetch router', { tool: 'WebFetch', input: { url: 'http://192.168.0.1', prompt: 'x' } }],
    ['fetch localhost', { tool: 'WebFetch', input: { url: 'http://localhost:3000', prompt: 'x' } }],
    ['fetch 172.20', { tool: 'WebFetch', input: { url: 'http://172.20.1.1/', prompt: 'x' } }],
    ['fetch ::1', { tool: 'WebFetch', input: { url: 'http://[::1]:80/', prompt: 'x' } }],
    ['fetch .local', { tool: 'WebFetch', input: { url: 'http://nas.local/', prompt: 'x' } }],
    ['fetch dotless host', { tool: 'WebFetch', input: { url: 'http://2130706433/', prompt: 'x' } }],
    ['fetch file:', { tool: 'WebFetch', input: { url: 'file:///C:/Users/u/a.txt', prompt: 'x' } }],
    ['agent', { tool: 'Agent', input: { prompt: 'x' } }],
    ['task', { tool: 'Task', input: { prompt: 'x' } }],
    ['mcp', { tool: 'mcp__x__y', input: {} }]
  ])('block: %s', (_name, c) => {
    expect(decision(c)).toBe('block')
  })

  test('the external folders said aloud can be read', () => {
    expect(decision(read('D:\\x.txt'), scope({ extraDirs: ['D:\\'] }))).toBe('allow')
    expect(decision(read('D:\\photos\\a.jpg'), scope({ extraDirs: ['D:\\photos'] }))).toBe('allow')
    expect(decision(read('D:\\photos2\\a.jpg'), scope({ extraDirs: ['D:\\photos'] }))).toBe('ask')
    // a named folder does not make writes free
    expect(decision({ tool: 'Write', input: { file_path: 'D:\\photos\\b.txt', content: 'x' } }, scope({ extraDirs: ['D:\\photos'] }))).toBe('ask')
  })

  test('approved calls: only that exact call, never a blocked one', () => {
    const move = ps('Move-Item a.jpg b\\')
    const s = scope({ approved: [callKey(move)] })
    expect(decision(move, s)).toBe('allow')
    expect(decision(ps('Move-Item a.jpg c\\'), s)).toBe('ask')
    expect(decision({ tool: 'PowerShell', input: { command: 'Move-Item a.jpg b\\', description: 'move it' } }, s)).toBe('allow')
    const rm = ps('Remove-Item a.txt')
    expect(decision(rm, scope({ approved: [callKey(rm)] }))).toBe('block')
  })

  test('callKey ignores key order and path spelling', () => {
    expect(callKey({ tool: 'Write', input: { content: 'x', file_path: 'C:/Users/U/a.txt' } })).toBe(
      callKey({ tool: 'Write', input: { file_path: 'c:\\users\\u\\a.txt', content: 'x' } })
    )
    expect(callKey(ps('a'))).not.toBe(callKey(bash('a')))
  })

  test('labels say why and what, cut at 80', () => {
    const v = judgeToolCall(ps('Move-Item a.jpg b\\'), scope())
    expect(v).toMatchObject({ decision: 'deny', class: 'ask', label: '파일 바꾸기: Move-Item a.jpg b\\' })
    const long = judgeToolCall(ps(`Move-Item ${'a'.repeat(200)}.jpg b\\`), scope())
    expect(long.decision === 'deny' && long.label.length).toBe(80)
    // a cut label says so: the rest of the command may be the part that asked (seen live)
    expect(long.decision === 'deny' && long.label.endsWith('…')).toBe(true)
    const r = judgeToolCall(read('C:\\Users\\u\\.ssh\\id_rsa'), scope())
    expect(r).toMatchObject({ class: 'ask', label: '읽기 범위 밖: C:\\Users\\u\\.ssh\\id_rsa' })
    const w = judgeToolCall({ tool: 'Write', input: { file_path: 'C:\\Users\\u\\Downloads\\a.txt', content: 'x' } }, scope())
    expect(w).toMatchObject({ class: 'ask', label: '파일 바꾸기: C:\\Users\\u\\Downloads\\a.txt' })
    const py = judgeToolCall(bash('python merge.py'), scope())
    expect(py).toMatchObject({ class: 'ask', label: '스크립트 실행: python merge.py' })
    const rm = judgeToolCall(ps('Remove-Item a.txt'), scope())
    expect(rm.decision === 'deny' && rm.reason).toContain('지우기')
  })
})
