import { describe, expect, test } from 'vitest'
import { parseStreamLine } from '../../src/main/agent/streamParse'

// Shapes seen from Claude Code 2.1.336 (Task 1), trimmed.
const INIT =
  '{"type":"system","subtype":"init","cwd":"C:\\\\w","session_id":"e309-1","tools":["Bash","Read"],"mcp_servers":[],"model":"claude-sonnet-5-5","permissionMode":"dontAsk","apiKeySource":"none"}'
const TOOL =
  '{"type":"assistant","message":{"model":"claude-sonnet-5-5","role":"assistant","content":[{"type":"tool_use","id":"toolu_1","name":"Write","input":{"file_path":"C:\\\\w\\\\ok.txt","content":"hi"}}]},"session_id":"e309-1"}'
const TWO_TOOLS =
  '{"type":"assistant","message":{"content":[{"type":"text","text":"x"},{"type":"tool_use","name":"Read","input":{}},{"type":"tool_use","name":"WebSearch","input":{}}]}}'
const TEXT = '{"type":"assistant","message":{"content":[{"type":"text","text":"I created ok.txt"}]}}'
const USER =
  '{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"PreToolUse:Write hook error: no","is_error":true}]}}'
const RATE = '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}'
const OK =
  '{"duration_api_ms":3364,"stop_reason":"end_turn","session_id":"e309-1","total_cost_usd":0.035990999999999995,"permission_denials":[],"is_error":false,"num_turns":3,"subtype":"success","api_error_status":null,"result":"ok.txt를 만들었어요.","type":"result"}'
const ERR =
  '{"type":"result","subtype":"success","is_error":true,"api_error_status":401,"result":"Not logged in · Please run /login","session_id":"e309-2","total_cost_usd":0}'
const MAX_TURNS = '{"type":"result","subtype":"error_max_turns","is_error":true,"session_id":"e309-3"}'

describe('parseStreamLine', () => {
  test('init', () => {
    expect(parseStreamLine(INIT)).toEqual({ type: 'init', sessionId: 'e309-1' })
  })
  test('tool use: the last tool of the message', () => {
    expect(parseStreamLine(TOOL)).toEqual({ type: 'tool', name: 'Write' })
    expect(parseStreamLine(TWO_TOOLS)).toEqual({ type: 'tool', name: 'WebSearch' })
  })
  test('result', () => {
    expect(parseStreamLine(OK)).toEqual({
      type: 'result',
      ok: true,
      text: 'ok.txt를 만들었어요.',
      sessionId: 'e309-1',
      costUsd: 0.035990999999999995
    })
    expect(parseStreamLine(ERR)).toEqual({
      type: 'result',
      ok: false,
      text: 'Not logged in · Please run /login',
      sessionId: 'e309-2',
      costUsd: 0,
      errorStatus: 401
    })
    expect(parseStreamLine(MAX_TURNS)).toMatchObject({ type: 'result', ok: false, text: '' })
  })
  test('other and broken lines', () => {
    for (const l of [TEXT, USER, RATE, '', 'not json', '{"type":"result"', '[1,2]', 'null', '{"type":"system","subtype":"init"}']) {
      expect(parseStreamLine(l)).toBeNull()
    }
  })
  test('a BOM or \\r at the ends does not matter', () => {
    expect(parseStreamLine('\ufeff' + INIT + '\r')).toEqual({ type: 'init', sessionId: 'e309-1' })
  })
})
