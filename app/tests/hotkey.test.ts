import { expect, test, vi } from 'vitest'
import { registerHotkey } from '../src/main/hotkey'

test('returns what register returns and passes the hotkey and callback through', () => {
  const onPress = (): void => {}
  const register = vi.fn(() => true)
  expect(registerHotkey(register, 'Control+Shift+Space', onPress)).toBe(true)
  expect(register).toHaveBeenCalledWith('Control+Shift+Space', onPress)
  expect(registerHotkey(() => false, 'Control+Shift+Space', onPress)).toBe(false)
})

test('a throwing register (malformed accelerator) counts as failure and is logged', () => {
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const throwing = (): boolean => {
    throw new TypeError('Error processing argument at index 0, conversion failure from Ctrl++')
  }
  expect(registerHotkey(throwing, 'Ctrl++', () => {})).toBe(false)
  expect(errSpy).toHaveBeenCalledTimes(1)
  errSpy.mockRestore()
})
