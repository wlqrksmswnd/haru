import { runPowerShell, type Exec } from '../shell'
import type { Presentation, ToolOutcome } from '../commands/types'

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
    if (res.code !== 0) throw new Error(`powershell failed (${res.code}): ${res.stderr}`)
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

export async function checkPortTool(exec: Exec, port: number): Promise<ToolOutcome> {
  if (!isValidPort(port)) return badPort(port)
  const owner = await lookup(exec, port)
  if (owner === null) return free(port)
  if (!('pid' in owner)) return owner
  return bubble(`${port}번 포트는 ${owner.name}가 쓰고 있어요 (PID ${owner.pid})`)
}

export async function killPortTool(exec: Exec, port: number): Promise<ToolOutcome> {
  if (!isValidPort(port)) return badPort(port)
  const owner = await lookup(exec, port)
  if (owner === null) return free(port)
  if (!('pid' in owner)) return owner
  const prompt: Presentation = {
    kind: 'card',
    title: `${port}번 포트 프로세스 종료`,
    rows: [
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
