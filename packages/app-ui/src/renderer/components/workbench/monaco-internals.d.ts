// Typings for the few Monaco internals the workbench uses (Monaco ships types for its public API only).

declare module 'monaco-editor/esm/vs/base/common/keyCodes.js' {
  export const KeyCodeUtils: {
    /** A VS Code keybinding key name ("k", "f1", "pageup", "[", "numpad_add") as a KeyCode; 0 if unknown. */
    fromUserSettings(key: string): number
  }
}

/** The state of an editor that its keys go by, such as whether a suggestion shows */
declare module 'monaco-editor/esm/vs/platform/contextkey/common/contextkey.js' {
  import type { IEvent } from 'monaco-editor'

  export interface ContextKeys {
    readonly onDidChangeContext: IEvent<unknown>
    getContextKeyValue<T>(key: string): T | undefined
  }
  /** The name of the service, for `editor.invokeWithinContext` */
  export const IContextKeyService: unique symbol
}

/** The adapters Monaco registers for TypeScript itself, unless its mode configuration says not to */
declare module 'monaco-editor/esm/vs/language/typescript/tsMode.js' {
  import type { languages, Uri } from 'monaco-editor'

  type Worker = (...uris: Uri[]) => Promise<languages.typescript.TypeScriptWorker>
  export class LibFiles { constructor(worker: Worker) }
  export const DefinitionAdapter: new (libFiles: LibFiles, worker: Worker) => languages.DefinitionProvider
  export const ReferenceAdapter: new (libFiles: LibFiles, worker: Worker) => languages.ReferenceProvider
  export const RenameAdapter: new (libFiles: LibFiles, worker: Worker) => languages.RenameProvider
  export const QuickInfoAdapter: new (worker: Worker) => languages.HoverProvider
}
