// Typings for the few Monaco internals the workbench uses (Monaco ships types for its public API only).

declare module 'monaco-editor/esm/vs/base/common/keyCodes.js' {
  export const KeyCodeUtils: {
    /** A VS Code keybinding key name ("k", "f1", "pageup", "[", "numpad_add") as a KeyCode; 0 if unknown. */
    fromUserSettings(key: string): number
  }
}
