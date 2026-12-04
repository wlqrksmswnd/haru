import { expect, test } from 'vitest'
import { readBuildResult, readTestResult } from '../../src/main/tools/testOutput'

test('vitest pass', () => {
  const lines = [
    ' ✓ tests/a.test.ts (3 tests) 4ms',
    '',
    ' Test Files  18 passed (18)',
    '      Tests  319 passed (319)',
    '   Start at  10:46:27'
  ]
  expect(readTestResult(lines, 0)).toEqual({ ok: true, count: 319, failures: [] })
})

test('vitest fail', () => {
  const lines = [
    ' ❯ tests/a.test.ts (3 tests | 1 failed) 6ms',
    '   × adds numbers 3ms',
    ' FAIL  tests/a.test.ts > adds numbers',
    'AssertionError: expected 3 to be 4 // Object.is equality',
    ' Test Files  1 failed | 17 passed (18)',
    '      Tests  1 failed | 318 passed (319)'
  ]
  expect(readTestResult(lines, 1)).toEqual({
    ok: false,
    count: 318,
    failed: 1,
    failures: [
      '× adds numbers 3ms',
      'FAIL  tests/a.test.ts > adds numbers',
      'AssertionError: expected 3 to be 4 // Object.is equality'
    ]
  })
})

test('jest pass and fail', () => {
  expect(readTestResult(['Tests:       25 passed, 25 total'], 0)).toEqual({
    ok: true,
    count: 25,
    failures: []
  })
  const fail = readTestResult(
    [
      'FAIL src/sum.test.js',
      '  ✕ adds 1 + 2 (5 ms)',
      '    Error: expect(received).toBe(expected)',
      'Tests:       1 failed, 24 passed, 25 total'
    ],
    1
  )
  expect(fail.ok).toBe(false)
  expect(fail.count).toBe(24)
  expect(fail.failed).toBe(1)
  expect(fail.failures).toContain('FAIL src/sum.test.js')
  expect(fail.failures).toContain('Error: expect(received).toBe(expected)')
})

test('pytest pass and fail', () => {
  expect(readTestResult(['...', '3 passed in 0.12s'], 0)).toEqual({
    ok: true,
    count: 3,
    failures: []
  })
  expect(readTestResult(['============ 3 passed in 0.12s ============'], 0).count).toBe(3)
  const fail = readTestResult(
    [
      '..F.',
      'FAILED tests/test_x.py::test_wake - AssertionError: assert 1 == 2',
      '1 failed, 3 passed in 0.30s'
    ],
    1
  )
  expect(fail).toEqual({
    ok: false,
    count: 3,
    failed: 1,
    failures: ['FAILED tests/test_x.py::test_wake - AssertionError: assert 1 == 2']
  })
})

test('no count when the output does not say', () => {
  expect(readTestResult(['done'], 0)).toEqual({ ok: true, failures: [] })
  expect(readTestResult([], null)).toEqual({ ok: false, failures: [] })
})

test('failures capped at 10 and deduped', () => {
  const lines = [
    ...Array.from({ length: 15 }, (_, i) => `FAIL test ${i}`),
    'FAIL test 0',
    'FAIL test 0'
  ]
  const r = readTestResult(['FAIL test 0', ...lines], 1)
  expect(r.failures).toHaveLength(10)
  expect(new Set(r.failures).size).toBe(10)
  expect(r.failures[0]).toBe('FAIL test 0')
})

test('build errors', () => {
  expect(readBuildResult(['vite v5 building', '✓ built in 45ms'], 0)).toEqual({
    ok: true,
    failures: []
  })
  expect(
    readBuildResult(
      ['src/a.ts(3,1): error TS2304: Cannot find name x.', 'Found 1 error.', 'ERROR: build failed'],
      2
    )
  ).toEqual({
    ok: false,
    failures: [
      'src/a.ts(3,1): error TS2304: Cannot find name x.',
      'Found 1 error.',
      'ERROR: build failed'
    ]
  })
})
