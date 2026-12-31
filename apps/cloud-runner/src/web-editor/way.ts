/** What the way to a person's editor (`../previews.ts`) and the editors themselves (`editors.ts`) both know. */

/** OPS-16's switch. */
export const WEB_EDITOR_FEATURE = 'cloud.web_editor'

/** The runner says by it that a request comes from it, with the key of this start. Whatever a visitor sends under this name is taken out. */
export const EDITOR_KEY_HEADER = 'x-nexgile-editor-key'

export interface WayToEditor {
  /** The inbound socket of the editor's sandbox. */
  socket: string
  port: number
  key: string
}
