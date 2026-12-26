/**
 * Language servers (issue #28, KR-24): the desktop app's main process runs Language Server
 * Protocol servers (TypeScript/JavaScript, Python, and any the user adds in editor-settings.json)
 * for the editor's folder. The editor sends the files it has open (didOpen / didChange / didClose)
 * and gets back the diagnostics the servers publish, for open files and, when a server reports
 * them, for the rest of the folder too.
 *
 * Positions are 1-based lines and columns (UTF-16 code units), as in the editor.
 */

export type LspDiagnosticSeverity = 'error' | 'warning' | 'info' | 'hint'

export interface LspDiagnostic {
  /** 1-based */
  line: number
  column: number
  endLine: number
  endColumn: number
  severity: LspDiagnosticSeverity
  message: string
  /** Who reported it, e.g. `typescript` or `Pyright` */
  source?: string
  /** The rule or error code, e.g. `2322` */
  code?: string
  /** Shown faded (unused code) */
  unnecessary?: boolean
  /** Shown struck through */
  deprecated?: boolean
}

/** Every diagnostic one server reports for one file (an empty list clears them). */
export interface LspFileDiagnostics {
  /** The folder the server runs in */
  root: string
  serverId: string
  path: string
  diagnostics: LspDiagnostic[]
}

export interface LspTextDocument {
  /** The editor's folder: servers run per folder */
  root: string
  path: string
  /** The editor's language id (`typescript`, `python`…) */
  languageId: string
  version: number
  text: string
  /**
   * Ends the servers of this file and starts them again, although they run. Some read a project's packages only at
   * their start, so what `dotnet restore` or a package manager brought is unknown to them until then.
   */
  restart?: boolean
}

/** An edit to an open document; without `range` the text replaces the whole document. */
export interface LspContentChange {
  /** 1-based, the range before the edit */
  range?: { startLine: number; startColumn: number; endLine: number; endColumn: number }
  text: string
}

export type LspServerState = 'starting' | 'running' | 'stopped' | 'error'

export interface LspServerStatus {
  root: string
  serverId: string
  /** Shown to the user, e.g. `TypeScript` */
  name: string
  state: LspServerState
  /** Why it is not running (command not found, crashed…) */
  error?: string
  /** Editor languages it serves */
  languages: string[]
  /** What a running server can be asked for */
  features?: LspFeature[]
}

/** The servers that took a document (none when no server handles its language). */
export interface LspOpenResult {
  serverIds: string[]
  /**
   * The folder the servers run in, when it is not the document's `root`: in a cloud workspace, whose own folder is above
   * its repositories, the repository the file is in. Diagnostics and states name this folder.
   */
  root?: string
}

/** What is known for a folder: its servers and the diagnostics they reported. */
export interface LspRootState {
  servers: LspServerStatus[]
  diagnostics: LspFileDiagnostics[]
}

/** What the editor asks a language server for a place in a file, or for the file. */
export type LspFeature = 'definition' | 'references' | 'rename' | 'format' | 'hover'

export interface LspAskRequest {
  /** The folder the file is open in, as in {@link LspTextDocument} */
  root: string
  path: string
  feature: LspFeature
  /** 1-based; every feature but `format` needs the place */
  line?: number
  column?: number
  /** `rename` */
  newName?: string
  /** `format` */
  tabSize?: number
  insertSpaces?: boolean
}

export interface LspTextRange {
  /** 1-based, the end after the last character */
  line: number
  column: number
  endLine: number
  endColumn: number
}

/** A place in a file, open or not. */
export interface LspPlace extends LspTextRange {
  path: string
}

export interface LspFileEdits {
  path: string
  edits: Array<LspTextRange & { text: string }>
}

/** The answer of the file's servers. Without `error` and with nothing else in it, they know nothing there. */
export interface LspAnswer {
  /** `definition` and `references` */
  places?: LspPlace[]
  /** `rename` (each file of the folder it changes) and `format` (this file) */
  files?: LspFileEdits[]
  /** `hover`: Markdown */
  contents?: string[]
  /** `hover`: what the text is about */
  range?: LspTextRange
  /** Why it could not be done, in the server's words ("You cannot rename this element.") */
  error?: string
}
