/**
 * The code editor's settings in a browser (WEB-02): the desktop reads them from its
 * editor-settings.json. The web app answers what the renderer uses when no file exists
 * (`lib/editor-settings.ts`), so editors open with their defaults and never fail; the setters and
 * the file are the desktop's (hidden).
 */
import type { EditorSettingsState } from '@nexgile/shared/editor-settings'
import type { WebHostMethods } from './types'

export const DEFAULT_EDITOR_SETTINGS: Readonly<EditorSettingsState> = Object.freeze({ path: '', values: {}, issues: [], editable: false })

export const editorSettingsMethods: WebHostMethods = () => ({
  getEditorSettings: async () => ({ ...DEFAULT_EDITOR_SETTINGS, values: {}, issues: [] }),
})
