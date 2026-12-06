import type { Exec } from '../shell'
import type { Presentation, ToolOutcome } from '../commands/types'
import { guessName, romanize } from '../commands/fuzzyName'
import { askOrRun } from '../safety/policy'

/**
 * Docker containers (stage 3.5-2): "컨테이너 뭐 떠 있어?", "postgres 컨테이너 켜줘/꺼줘". Listing and
 * starting run at once; stopping asks first in safe mode. Only the Docker CLI, never its API.
 */
export type DockerTools = {
  list(): Promise<ToolOutcome>
  start(name: string): Promise<ToolOutcome>
  stop(name: string): Promise<ToolOutcome>
}

type Container = { name: string; status: string; ports: string }

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
const say = (text: string): ToolOutcome => ({ present: bubble(text) })
const UNAVAILABLE = 'Docker가 없거나 꺼져 있어요'
/** The CLI is not installed, or Docker Desktop's engine is not running. */
const NOT_RUNNING = /ENOENT|not recognized|not found|daemon|cannot connect|error during connect|pipe/i

function parseList(stdout: string): Container[] {
  const out: Container[] = []
  for (const line of stdout.split(/\r?\n/)) {
    if (line.trim() === '') continue
    try {
      const o = JSON.parse(line) as { Names?: unknown; Status?: unknown; Ports?: unknown }
      if (typeof o.Names !== 'string') continue
      out.push({
        name: o.Names,
        status: typeof o.Status === 'string' ? o.Status : '',
        ports: typeof o.Ports === 'string' ? o.Ports : ''
      })
    } catch {
      // not a JSON line: skip
    }
  }
  return out
}

/**
 * English names said in Hangul: the "으" Korean adds after a lone consonant is dropped, so
 * 포스트그레스 (poseuteugeureseu) reads as postgres and 레디스 as redis. Only an exact, single fit.
 */
function loanword(spoken: string, names: string[]): string | null {
  if (!/[가-힣]/.test(spoken)) return null
  const k = romanize(spoken).replace(/([bcdfghjklmnpqrstvwxz])eu/g, '$1')
  const fits = names.filter((n) => romanize(n).replace(/[^a-z0-9]/g, '') === k)
  return fits.length === 1 ? fits[0] : null
}

export function createDockerTools(exec: Exec, opts: { safeMode: () => boolean }): DockerTools {
  /** The containers, or what to say when Docker is not there. */
  const containers = async (): Promise<Container[] | ToolOutcome> => {
    const r = await exec('docker', ['ps', '-a', '--format', '{{json .}}'])
    if (r.code !== 0) {
      console.error('[haru] docker ps:', r.stderr.trim())
      return say(NOT_RUNNING.test(r.stderr) ? UNAVAILABLE : 'Docker 목록을 읽지 못했어요')
    }
    return parseList(r.stdout)
  }

  /** The container a spoken name means: exactly, ignoring case, else the one close name. */
  const resolve = async (name: string): Promise<string | ToolOutcome> => {
    const list = await containers()
    if (!Array.isArray(list)) return list
    const names = list.map((c) => c.name)
    const found =
      names.find((n) => n === name) ??
      names.find((n) => n.toLowerCase() === name.toLowerCase()) ??
      loanword(name, names) ??
      guessName(name, names)
    return found ?? { present: bubble(`'${name}' 컨테이너가 없어요`), miss: true }
  }

  const list = async (): Promise<ToolOutcome> => {
    const l = await containers()
    if (!Array.isArray(l)) return l
    if (l.length === 0) return say('컨테이너가 없어요')
    return {
      present: {
        kind: 'card',
        title: `컨테이너 ${l.length}개`,
        rows: l.map((c) => ({ label: c.name, value: [c.status, c.ports].filter((s) => s).join(' · ') }))
      }
    }
  }

  const start = async (name: string): Promise<ToolOutcome> => {
    const n = await resolve(name)
    if (typeof n !== 'string') return n
    const r = await exec('docker', ['start', n])
    if (r.code !== 0) return say(`${n} 컨테이너를 켜지 못했어요`)
    return { present: bubble(`${n} 컨테이너를 켰어요`), ok: true }
  }

  const stop = async (name: string): Promise<ToolOutcome> => {
    const n = await resolve(name)
    if (typeof n !== 'string') return n
    const prompt: Presentation = {
      kind: 'card',
      title: `${n} 컨테이너를 끌까요?`,
      rows: [],
      actions: [
        { id: 'yes', label: '끄기' },
        { id: 'no', label: '취소' }
      ]
    }
    return askOrRun('system', opts.safeMode(), prompt, async () => {
      const r = await exec('docker', ['stop', n])
      if (r.code !== 0) return say(`${n} 컨테이너를 끄지 못했어요`)
      return { present: bubble(`${n} 컨테이너를 껐어요`), ok: true }
    })
  }

  return { list, start, stop }
}
