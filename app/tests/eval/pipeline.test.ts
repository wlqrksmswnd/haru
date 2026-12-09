import { describe, expect, test } from 'vitest'
import { CASES } from '../../eval/cases'
import { TOOLS } from '../../eval/fixtures/fake-mcp.mjs'
import { INTEGRATIONS } from '../../eval/fixture'
import { describe as show, runCase } from '../../eval/harness'

/**
 * The evaluation set without the AI. Sentences the rules should understand must come out right;
 * sentences that need the AI must not make the rules run something else instead.
 */
describe('eval set without AI', () => {
  const name = (c: (typeof CASES)[number]) =>
    `${c.text}${c.opts?.ai === false ? ' (호출어 없음)' : ''} → ${show(c.expect)}`

  for (const c of CASES.filter((c) => c.layer === 'rule' && !c.known)) {
    test(`rule: ${name(c)}`, async () => {
      const r = await runCase(c)
      // Making a macro or a routine is no command run, so it leaves no history line
      const anyone = c.expect.do === 'nothing' || c.expect.do === 'saveMacro' || c.expect.do === 'defineRoutine'
      expect({ actual: r.actions.map(show), handledBy: r.handledBy }).toEqual({
        actual: c.expectAll ? c.expectAll.map(show) : c.expect.do === 'nothing' ? [] : [show(c.expect)],
        handledBy: anyone ? r.handledBy : 'rule'
      })
    })
  }

  for (const c of CASES.filter((c) => c.layer === 'ai' && !c.known)) {
    test(`ai, rules leave it alone: ${name(c)}`, async () => {
      const r = await runCase(c)
      expect(r.wrongAction ? r.actions.map(show) : []).toEqual([])
    })
  }

  for (const c of CASES.filter((c) => c.layer === 'learned' && !c.known)) {
    test(`learned: ${name(c)}`, async () => {
      const r = await runCase(c)
      expect({ actual: r.actions.map(show), handledBy: r.handledBy }).toEqual({
        actual: c.expect.do === 'nothing' ? [] : [show(c.expect)],
        handledBy: c.expect.do === 'nothing' ? r.handledBy : 'learned'
      })
    })
  }

  // A known gap: fails here once the rules are fixed, so the case can lose its `known` note.
  for (const c of CASES.filter((c) => c.known)) {
    test(`known gap: ${name(c)} (${c.known})`, async () => {
      const r = await runCase(c)
      expect(r.correct).toBe(false)
    })
  }

  test('the fixture integrations store the same tools as fake-mcp.mjs', () => {
    for (const { tools } of INTEGRATIONS) {
      expect(tools.map((t) => t.name)).toEqual(TOOLS.map((t: { name: string }) => t.name))
      for (const t of tools) {
        const fake = TOOLS.find((x: { name: string }) => x.name === t.name)
        expect(t.description).toBe(fake.description)
        expect(t.inputSchema).toEqual(fake.inputSchema)
        expect(t.readOnlyHint).toBe(fake.annotations?.readOnlyHint)
      }
    }
  })

  test('no duplicate sentences with the same options', () => {
    const keys = CASES.map(
      (c) =>
        `${c.text}|${JSON.stringify(c.opts ?? {})}|${JSON.stringify(c.learned ?? [])}|${JSON.stringify(c.rules ?? [])}|${JSON.stringify(c.macros ?? [])}`
    )
    expect(keys.length).toBe(new Set(keys).size)
  })
})
