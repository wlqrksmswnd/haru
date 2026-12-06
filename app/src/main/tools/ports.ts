import { runPowerShell, type Exec } from '../shell'
import type { Presentation, ToolOutcome } from '../commands/types'
import type { Project } from '../context/projects'

export type PortOwner = { pid: number; name: string }

const bubble = (text: string): ToolOutcome => ({ present: { kind: 'bubble', text } })
const isValidPort = (port: number): boolean => Number.isInteger(port) && port >= 1 && port <= 65535
const badPort = (port: number): ToolOutcome => bubble(`포트 번호가 이상해요: ${port}`)
const free = (port: number): ToolOutcome => bubble(`${port}번 포트는 비어 있어요`)

export async function findPortOwner(exec: Exec, port: number): Promise<PortOwner | null> {
  if (!isValidPort(port)) throw new RangeError(`invalid port: ${port}`)
  const script =
    `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue ` +
    '| Select-Object -First 1 ' +
    '| ForEach-Object { Get-Process -Id $_.OwningProcess | Select-Object Id,ProcessName } ' +
    '| ConvertTo-Json -Compress'
  const res = await runPowerShell(exec, script)
  const out = res.stdout.trim()
  if (!out) {
    // No listener: SilentlyContinue still leaves $? false, so PowerShell 5.1 exits 1 with an
    // empty stderr. Only an error message means the check itself failed.
    if (res.code !== 0 && res.stderr.trim()) throw new Error(`powershell failed (${res.code}): ${res.stderr}`)
    return null
  }
  let parsed: { Id?: unknown; ProcessName?: unknown }
  try {
    parsed = JSON.parse(out)
  } catch {
    throw new Error(`unparsable powershell output: ${out.slice(0, 200)}`)
  }
  if (!parsed || typeof parsed.Id !== 'number' || typeof parsed.ProcessName !== 'string') {
    throw new Error(`unexpected powershell output shape: ${out.slice(0, 200)}`)
  }
  return { pid: parsed.Id, name: parsed.ProcessName }
}

export async function killProcessTree(exec: Exec, pid: number): Promise<void> {
  const res = await exec('taskkill', ['/PID', String(pid), '/T', '/F'])
  if (res.code !== 0) throw new Error(`taskkill failed (${res.code}): ${res.stderr || res.stdout}`)
}

async function lookup(exec: Exec, port: number): Promise<PortOwner | null | ToolOutcome> {
  try {
    return await findPortOwner(exec, port)
  } catch {
    return bubble(`${port}번 포트를 확인하지 못했어요`)
  }
}

export type ProcInfo = { pid: number; parentPid: number; commandLine: string }

/**
 * The process and its parents (up to `depth`), nearest first, with their command lines.
 * Stops at the System processes (pid 0 and 4) and at a pid seen before. [] on any failure.
 */
export async function processChain(exec: Exec, pid: number, depth = 6): Promise<ProcInfo[]> {
  if (!Number.isInteger(pid) || pid <= 0) return []
  const script =
    `$out = @(); $id = ${pid}; $seen = @{}; ` +
    `for ($i = 0; $i -lt ${depth} -and $id -gt 4 -and -not $seen.ContainsKey($id); $i++) { ` +
    '$seen[$id] = 1; ' +
    "$p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $id) -ErrorAction SilentlyContinue; " +
    'if (-not $p) { break }; ' +
    '$out += [pscustomobject]@{ pid = [int]$p.ProcessId; parentPid = [int]$p.ParentProcessId; commandLine = [string]$p.CommandLine }; ' +
    '$id = [int]$p.ParentProcessId }; ' +
    'ConvertTo-Json -Compress -InputObject $out'
  try {
    const res = await runPowerShell(exec, script)
    const parsed: unknown = JSON.parse(res.stdout.trim())
    const list = Array.isArray(parsed) ? parsed : [parsed]
    const out: ProcInfo[] = []
    for (const p of list as Record<string, unknown>[]) {
      if (!p || typeof p.pid !== 'number' || typeof p.parentPid !== 'number') return []
      out.push({
        pid: p.pid,
        parentPid: p.parentPid,
        commandLine: typeof p.commandLine === 'string' ? p.commandLine : ''
      })
    }
    return out
  } catch {
    return []
  }
}

/** What Haru knows: the root PIDs of its own servers, and the project folders. */
export type PortContext = { owned: Map<number, Project>; projects: Project[] }
export type PortOwnerProject = { project: Project; owned: boolean }

const normPath = (s: string): string => s.toLowerCase().replace(/\//g, '\\')

/**
 * A Haru-started server anywhere in the chain wins. Otherwise the nearest process whose
 * command line contains a project folder (as a whole folder: blog is not blog2); of
 * nested folders the longest (most specific) one.
 */
export function ownerProject(chain: ProcInfo[], ctx: PortContext): PortOwnerProject | null {
  for (const p of chain) {
    const project = ctx.owned.get(p.pid)
    if (project) return { project, owned: true }
  }
  const projects = [...ctx.projects].sort((a, b) => b.path.length - a.path.length)
  for (const p of chain) {
    const line = normPath(p.commandLine)
    for (const project of projects) {
      const dir = normPath(project.path).replace(/\\+$/, '')
      let at = line.indexOf(dir)
      while (at !== -1) {
        const next = line[at + dir.length]
        if (next === undefined || next === '\\' || next === '"' || next === "'" || next === ' ')
          return { project, owned: false }
        at = line.indexOf(dir, at + 1)
      }
    }
  }
  return null
}

async function projectOf(
  exec: Exec,
  owner: PortOwner,
  ctx?: () => PortContext
): Promise<PortOwnerProject | null> {
  if (!ctx) return null
  return ownerProject(await processChain(exec, owner.pid), ctx())
}

/** Says which project uses the port when Haru can tell; never shows the command line. */
export async function checkPortTool(
  exec: Exec,
  port: number,
  ctx?: () => PortContext
): Promise<ToolOutcome> {
  if (!isValidPort(port)) return badPort(port)
  const owner = await lookup(exec, port)
  if (owner === null) return free(port)
  if (!('pid' in owner)) return owner
  const found = await projectOf(exec, owner, ctx)
  const who = found ? `${found.project.name}의 ${owner.name}` : owner.name
  return bubble(`${port}번 포트는 ${who}가 쓰고 있어요 (PID ${owner.pid})`)
}

/**
 * A port held by a server Haru started is turned off through Haru's own "서버 끄기"
 * (`stopServer`), so its log and state stay right; anything else is killed by PID.
 */
export async function killPortTool(
  exec: Exec,
  port: number,
  ctx?: () => PortContext,
  stopServer?: (p: Project) => Promise<ToolOutcome>
): Promise<ToolOutcome> {
  if (!isValidPort(port)) return badPort(port)
  const owner = await lookup(exec, port)
  if (owner === null) return free(port)
  if (!('pid' in owner)) return owner
  const found = await projectOf(exec, owner, ctx)
  const viaServer = found?.owned && stopServer ? found.project : null
  const prompt: Presentation = {
    kind: 'card',
    title: viaServer ? `${viaServer.name} 서버를 끌까요?` : `${port}번 포트 프로세스 종료`,
    rows: [
      ...(found ? [{ label: '프로젝트', value: found.project.name }] : []),
      { label: '프로세스', value: owner.name },
      { label: 'PID', value: String(owner.pid) }
    ],
    actions: [
      { id: 'yes', label: '종료' },
      { id: 'no', label: '취소' }
    ]
  }
  return {
    confirm: {
      prompt,
      run: async () => {
        // The answer may come much later; the PID could have been reused by another process.
        const now = await lookup(exec, port)
        if (now !== null && 'present' in now) return now.present
        if (now === null || !('pid' in now) || now.pid !== owner.pid || now.name !== owner.name)
          return { kind: 'bubble', text: '포트 사용자가 바뀌어서 종료하지 않았어요' }
        if (viaServer && stopServer) {
          const o = await stopServer(viaServer)
          return 'present' in o ? o.present : o.confirm.prompt
        }
        try {
          await killProcessTree(exec, owner.pid)
          return { kind: 'bubble', text: '종료했어요' }
        } catch {
          return { kind: 'bubble', text: `${owner.name} 프로세스를 종료하지 못했어요` }
        }
      }
    }
  }
}
