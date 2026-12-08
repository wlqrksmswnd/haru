import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'

// index.ts is not unit-tested (Electron). The tray menu is built inside start() long before the
// integration manager is set up, and its `hasIntegrations` item reads parsedIntegrations(): a
// `const` declared after the first refreshTray() threw "Cannot access 'parsedIntegrations' before
// initialization" and stopped the whole app from starting (found in the stage 3.5-8 dev-app check).
test('parsedIntegrations is declared before the tray items that call it at startup', () => {
  const src = readFileSync(path.join(__dirname, '../../src/main/index.ts'), 'utf8')
  const declared = src.indexOf('const parsedIntegrations')
  const trayItems = src.indexOf('const trayItems: TrayItems')
  expect(declared).toBeGreaterThan(-1)
  expect(trayItems).toBeGreaterThan(-1)
  expect(declared).toBeLessThan(trayItems)
})
