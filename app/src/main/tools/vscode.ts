import type { Project } from '../context/projects'
import type { ToolOutcome } from '../commands/types'
import type { Exec } from '../shell'

// cmd.exe /c re-parses its command line, so these would split or expand the path.
const CMD_METACHARS = /[%"^&|<>()!]/

export async function openProjectTool(exec: Exec, project: Project): Promise<ToolOutcome> {
  if (CMD_METACHARS.test(project.path)) {
    return {
      present: { kind: 'bubble', text: '폴더 이름에 특수문자가 있어서 VS Code로 열 수 없어요' }
    }
  }
  const r = await exec('cmd.exe', ['/c', 'code', project.path])
  const text = r.code === 0 ? `${project.name} 열었어요` : 'VS Code를 열지 못했어요'
  return { present: { kind: 'bubble', text } }
}
