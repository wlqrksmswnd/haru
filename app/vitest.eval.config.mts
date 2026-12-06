import { defineConfig } from 'vitest/config'

// `npm run eval`: the evaluation set with the real AI (eval/live.eval.ts). Not part of `npm test`.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['eval/**/*.eval.ts'],
    testTimeout: 20 * 60_000,
    // print the report as it is written, not buffered behind the test result
    disableConsoleIntercept: true
  }
})
