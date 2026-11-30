/**
 * Register a global hotkey. Electron's register returns false when the combination is taken
 * and throws when the accelerator string is malformed (it comes from user-editable config);
 * both count as failure.
 */
export function registerHotkey(
  register: (accelerator: string, cb: () => void) => boolean,
  hotkey: string,
  onPress: () => void
): boolean {
  try {
    return register(hotkey, onPress)
  } catch (e) {
    console.error(`[haru] invalid hotkey ${JSON.stringify(hotkey)}:`, e)
    return false
  }
}
