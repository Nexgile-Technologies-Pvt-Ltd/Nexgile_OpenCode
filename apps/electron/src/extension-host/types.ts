/**
 * The value types of the `vscode` API (#67): positions, ranges, URIs, events, edits and the
 * classes extensions construct (CompletionItem, Hover, ...). Behaviour follows VS Code's
 * vscode.d.ts closely enough for extensions written against it.
 */

import { fileURLToPath, pathToFileURL } from 'url'


export class Position {
  readonly line: number
  readonly character: number
  constructor(line: number, character: number) {
    if (line < 0 || character < 0) throw new Error('Illegal argument: line and character must be non-negative')
    this.line = line
    this.character = character
  }
  isBefore(other: Position): boolean { return this.line < other.line || (this.line === other.line && this.character < other.character) }
  isBeforeOrEqual(other: Position): boolean { return this.isBefore(other) || this.isEqual(other) }
  isAfter(other: Position): boolean { return !this.isBeforeOrEqual(other) }
  isAfterOrEqual(other: Position): boolean { return !this.isBefore(other) }
  isEqual(other: Position): boolean { return this.line === other.line && this.character === other.character }
  compareTo(other: Position): number { return this.isBefore(other) ? -1 : this.isEqual(other) ? 0 : 1 }
  translate(lineDelta: number | { lineDelta?: number; characterDelta?: number } = 0, characterDelta = 0): Position {
    if (typeof lineDelta === 'object') return new Position(this.line + (lineDelta.lineDelta ?? 0), this.character + (lineDelta.characterDelta ?? 0))
    return new Position(this.line + lineDelta, this.character + characterDelta)
  }
  with(line: number | { line?: number; character?: number } = this.line, character: number = this.character): Position {
    if (typeof line === 'object') return new Position(line.line ?? this.line, line.character ?? this.character)
    return new Position(line, character)
  }
  toJSON(): { line: number; character: number } { return { line: this.line, character: this.character } }
}

export class Range {
  readonly start: Position
  readonly end: Position
  constructor(startLine: number | Position, startCharacter: number | Position, endLine?: number, endCharacter?: number) {
    let start: Position
    let end: Position
    if (startLine instanceof Position || typeof startLine === 'object') {
      start = toPosition(startLine as Position)
      end = toPosition(startCharacter as Position)
    } else {
      start = new Position(startLine, startCharacter as number)
      end = new Position(endLine ?? startLine, endCharacter ?? (startCharacter as number))
    }
    if (end.isBefore(start)) [start, end] = [end, start]
    this.start = start
    this.end = end
  }
  get isEmpty(): boolean { return this.start.isEqual(this.end) }
  get isSingleLine(): boolean { return this.start.line === this.end.line }
  contains(value: Position | Range): boolean {
    if (value instanceof Range) return this.contains(value.start) && this.contains(value.end)
    return value.isAfterOrEqual(this.start) && value.isBeforeOrEqual(this.end)
  }
  isEqual(other: Range): boolean { return this.start.isEqual(other.start) && this.end.isEqual(other.end) }
  intersection(other: Range): Range | undefined {
    const start = this.start.isAfter(other.start) ? this.start : other.start
    const end = this.end.isBefore(other.end) ? this.end : other.end
    return start.isAfter(end) ? undefined : new Range(start, end)
  }
  union(other: Range): Range {
    return new Range(this.start.isBefore(other.start) ? this.start : other.start, this.end.isAfter(other.end) ? this.end : other.end)
  }
  with(start: Position | { start?: Position; end?: Position } = this.start, end: Position = this.end): Range {
    if (!(start instanceof Position)) return new Range(start.start ?? this.start, start.end ?? this.end)
    return new Range(start, end)
  }
  toJSON(): { start: { line: number; character: number }; end: { line: number; character: number } } {
    return { start: this.start.toJSON(), end: this.end.toJSON() }
  }
}

export class Selection extends Range {
  readonly anchor: Position
  readonly active: Position
  constructor(anchorLine: number | Position, anchorCharacter: number | Position, activeLine?: number, activeCharacter?: number) {
    const anchor = typeof anchorLine === 'number' ? new Position(anchorLine, anchorCharacter as number) : toPosition(anchorLine)
    const active = typeof anchorLine === 'number' ? new Position(activeLine ?? anchorLine, activeCharacter ?? (anchorCharacter as number)) : toPosition(anchorCharacter as Position)
    super(anchor, active)
    this.anchor = anchor
    this.active = active
  }
  get isReversed(): boolean { return this.active.isBefore(this.anchor) }
}

function toPosition(value: { line: number; character: number }): Position {
  return value instanceof Position ? value : new Position(value.line, value.character)
}

export function toRange(value: { start: { line: number; character: number }; end: { line: number; character: number } }): Range {
  return value instanceof Range ? value : new Range(toPosition(value.start), toPosition(value.end))
}

export class Uri {
  readonly scheme: string
  readonly authority: string
  readonly path: string
  readonly query: string
  readonly fragment: string
  private constructor(scheme: string, authority: string, path: string, query: string, fragment: string) {
    this.scheme = scheme
    this.authority = authority
    this.path = path
    this.query = query
    this.fragment = fragment
  }
  static file(path: string): Uri {
    const url = pathToFileURL(path)
    return new Uri('file', url.host, decodeURIComponent(url.pathname), '', '')
  }
  static parse(value: string): Uri {
    const match = /^([a-zA-Z][\w+.-]*):(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(value)
    if (!match) return new Uri('file', '', value, '', '')
    return new Uri(match[1]!.toLowerCase(), match[2] ?? '', decodeURIComponent(match[3] ?? ''), match[4] ?? '', match[5] ?? '')
  }
  static from(components: { scheme: string; authority?: string; path?: string; query?: string; fragment?: string }): Uri {
    return new Uri(components.scheme, components.authority ?? '', components.path ?? '', components.query ?? '', components.fragment ?? '')
  }
  static joinPath(base: Uri, ...segments: string[]): Uri {
    const parts: string[] = []
    for (const part of [base.path, ...segments].join('/').split('/')) {
      if (part === '..') parts.pop()
      else if (part && part !== '.') parts.push(part)
    }
    return base.with({ path: `${base.path.startsWith('/') ? '/' : ''}${parts.join('/')}` })
  }
  get fsPath(): string {
    if (this.scheme !== 'file') return this.path
    try {
      return fileURLToPath(`file://${this.authority}${encodeURI(this.path).replace(/#/g, '%23').replace(/\?/g, '%3F')}`)
    } catch {
      return this.path
    }
  }
  with(change: { scheme?: string; authority?: string; path?: string; query?: string; fragment?: string }): Uri {
    return new Uri(change.scheme ?? this.scheme, change.authority ?? this.authority, change.path ?? this.path, change.query ?? this.query, change.fragment ?? this.fragment)
  }
  toString(): string {
    const path = this.path.split('/').map(part => encodeURIComponent(part).replace(/%3A/gi, ':')).join('/')
    return `${this.scheme}:${this.scheme === 'file' || this.authority ? `//${this.authority}` : ''}${path}${this.query ? `?${this.query}` : ''}${this.fragment ? `#${this.fragment}` : ''}`
  }
  toJSON(): unknown { return { $mid: 1, scheme: this.scheme, authority: this.authority, path: this.path, query: this.query, fragment: this.fragment, fsPath: this.fsPath, external: this.toString() } }
}

export class Disposable {
  static from(...items: Array<{ dispose(): unknown }>): Disposable {
    return new Disposable(() => { for (const item of items) item?.dispose() })
  }
  private callback: (() => unknown) | undefined
  constructor(callback: () => unknown) { this.callback = callback }
  dispose(): void {
    const callback = this.callback
    this.callback = undefined
    callback?.()
  }
}

export type Event<T> = (listener: (e: T) => unknown, thisArgs?: unknown, disposables?: Disposable[]) => Disposable

export class EventEmitter<T> {
  private listeners = new Set<(e: T) => unknown>()
  readonly event: Event<T> = (listener, thisArgs, disposables) => {
    const bound = thisArgs ? listener.bind(thisArgs) : listener
    this.listeners.add(bound)
    const disposable = new Disposable(() => this.listeners.delete(bound))
    disposables?.push(disposable)
    return disposable
  }
  fire(data: T): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(data)
      } catch (error) {
        console.error('[extension-host] Event listener failed:', error)
      }
    }
  }
  dispose(): void { this.listeners.clear() }
}

export interface CancellationToken {
  isCancellationRequested: boolean
  onCancellationRequested: Event<unknown>
}

export class CancellationTokenSource {
  private emitter = new EventEmitter<unknown>()
  readonly token: CancellationToken = { isCancellationRequested: false, onCancellationRequested: this.emitter.event }
  cancel(): void {
    if (this.token.isCancellationRequested) return
    this.token.isCancellationRequested = true
    this.emitter.fire(undefined)
  }
  dispose(): void { this.emitter.dispose() }
}

export class CancellationError extends Error {
  constructor() { super('Canceled'); this.name = 'Canceled' }
}

export class MarkdownString {
  value: string
  isTrusted?: boolean
  supportThemeIcons?: boolean
  supportHtml?: boolean
  constructor(value = '', supportThemeIcons = false) {
    this.value = value
    this.supportThemeIcons = supportThemeIcons
  }
  appendText(value: string): MarkdownString {
    this.value += value.replace(/[\\`*_{}[\]()#+\-.!<>]/g, '\\$&')
    return this
  }
  appendMarkdown(value: string): MarkdownString {
    this.value += value
    return this
  }
  appendCodeblock(code: string, language = ''): MarkdownString {
    this.value += `\n\`\`\`${language}\n${code}\n\`\`\`\n`
    return this
  }
}

export class SnippetString {
  value: string
  private tabstop = 1
  constructor(value = '') { this.value = value }
  private static escape(value: string): string { return value.replace(/[$}\\]/g, '\\$&') }
  appendText(value: string): SnippetString { this.value += SnippetString.escape(value); return this }
  appendTabstop(number = this.tabstop++): SnippetString { this.value += `$${number}`; return this }
  appendPlaceholder(value: string | ((snippet: SnippetString) => unknown), number = this.tabstop++): SnippetString {
    if (typeof value === 'function') {
      const nested = new SnippetString()
      nested.tabstop = this.tabstop
      value(nested)
      this.tabstop = nested.tabstop
      this.value += `\${${number}:${nested.value}}`
    } else {
      this.value += `\${${number}:${SnippetString.escape(value)}}`
    }
    return this
  }
  appendChoice(values: string[], number = this.tabstop++): SnippetString {
    this.value += `\${${number}|${values.map(v => v.replace(/[,|\\]/g, '\\$&')).join(',')}|}`
    return this
  }
  appendVariable(name: string, defaultValue: string | ((snippet: SnippetString) => unknown)): SnippetString {
    if (typeof defaultValue === 'function') {
      const nested = new SnippetString()
      defaultValue(nested)
      this.value += `\${${name}:${nested.value}}`
    } else {
      this.value += `\${${name}:${SnippetString.escape(defaultValue)}}`
    }
    return this
  }
}

/** Snippet syntax as plain text (for edits made with insertSnippet). */
export function snippetToText(snippet: string): string {
  return snippet
    .replace(/\$\{\d+\|([^|]*)\|\}/g, (_m, choices: string) => choices.split(',')[0] ?? '')
    .replace(/\$\{\w+:([^}]*)\}/g, '$1')
    .replace(/\$\{\w+\}/g, '')
    .replace(/\$\d+/g, '')
    .replace(/\\([$}\\])/g, '$1')
}

export enum CompletionItemKind {
  Text = 0, Method = 1, Function = 2, Constructor = 3, Field = 4, Variable = 5, Class = 6, Interface = 7, Module = 8, Property = 9,
  Unit = 10, Value = 11, Enum = 12, Keyword = 13, Snippet = 14, Color = 15, File = 16, Reference = 17, Folder = 18, EnumMember = 19,
  Constant = 20, Struct = 21, Event = 22, Operator = 23, TypeParameter = 24, User = 25, Issue = 26,
}

export enum CompletionItemTag { Deprecated = 1 }
export enum CompletionTriggerKind { Invoke = 0, TriggerCharacter = 1, TriggerForIncompleteCompletions = 2 }

export class CompletionItem {
  label: string | { label: string; detail?: string; description?: string }
  kind?: CompletionItemKind
  tags?: CompletionItemTag[]
  detail?: string
  documentation?: string | MarkdownString
  sortText?: string
  filterText?: string
  preselect?: boolean
  insertText?: string | SnippetString
  range?: Range | { inserting: Range; replacing: Range }
  commitCharacters?: string[]
  keepWhitespace?: boolean
  additionalTextEdits?: TextEdit[]
  command?: { command: string; title: string; arguments?: unknown[] }
  constructor(label: CompletionItem['label'], kind?: CompletionItemKind) {
    this.label = label
    if (kind !== undefined) this.kind = kind
  }
}

export class CompletionList {
  isIncomplete: boolean
  items: CompletionItem[]
  constructor(items: CompletionItem[] = [], isIncomplete = false) {
    this.items = items
    this.isIncomplete = isIncomplete
  }
}

export type MarkedString = string | { language: string; value: string }

export class Hover {
  contents: Array<MarkdownString | MarkedString>
  range?: Range
  constructor(contents: MarkdownString | MarkedString | Array<MarkdownString | MarkedString>, range?: Range) {
    this.contents = Array.isArray(contents) ? contents : [contents]
    if (range) this.range = range
  }
}

export enum EndOfLine { LF = 1, CRLF = 2 }

export class TextEdit {
  range: Range
  newText: string
  newEol?: EndOfLine
  constructor(range: Range, newText: string) {
    this.range = range
    this.newText = newText
  }
  static replace(range: Range, newText: string): TextEdit { return new TextEdit(range, newText) }
  static insert(position: Position, newText: string): TextEdit { return new TextEdit(new Range(position, position), newText) }
  static delete(range: Range): TextEdit { return new TextEdit(range, '') }
  static setEndOfLine(eol: EndOfLine): TextEdit {
    const edit = new TextEdit(new Range(0, 0, 0, 0), '')
    edit.newEol = eol
    return edit
  }
}

export class Location {
  uri: Uri
  range: Range
  constructor(uri: Uri, rangeOrPosition: Range | Position) {
    this.uri = uri
    this.range = rangeOrPosition instanceof Position ? new Range(rangeOrPosition, rangeOrPosition) : rangeOrPosition
  }
}

export class WorkspaceEdit {
  private edits = new Map<string, { uri: Uri; edits: TextEdit[] }>()
  get size(): number { return this.edits.size }
  private bucket(uri: Uri): TextEdit[] {
    const key = uri.toString()
    let entry = this.edits.get(key)
    if (!entry) {
      entry = { uri, edits: [] }
      this.edits.set(key, entry)
    }
    return entry.edits
  }
  replace(uri: Uri, range: Range, newText: string): void { this.bucket(uri).push(TextEdit.replace(range, newText)) }
  insert(uri: Uri, position: Position, newText: string): void { this.bucket(uri).push(TextEdit.insert(position, newText)) }
  delete(uri: Uri, range: Range): void { this.bucket(uri).push(TextEdit.delete(range)) }
  has(uri: Uri): boolean { return this.edits.has(uri.toString()) }
  set(uri: Uri, edits: TextEdit[] | null | undefined): void {
    this.edits.set(uri.toString(), { uri, edits: [...(edits ?? [])] })
  }
  get(uri: Uri): TextEdit[] { return this.edits.get(uri.toString())?.edits ?? [] }
  entries(): Array<[Uri, TextEdit[]]> { return [...this.edits.values()].map(entry => [entry.uri, entry.edits]) }
}

export enum DiagnosticSeverity { Error = 0, Warning = 1, Information = 2, Hint = 3 }

export class Diagnostic {
  range: Range
  message: string
  severity: DiagnosticSeverity
  source?: string
  code?: string | number | { value: string | number; target: Uri }
  constructor(range: Range, message: string, severity: DiagnosticSeverity = DiagnosticSeverity.Error) {
    this.range = range
    this.message = message
    this.severity = severity
  }
}

export class ThemeColor { constructor(readonly id: string) {} }
export class ThemeIcon {
  static readonly File = new ThemeIcon('file')
  static readonly Folder = new ThemeIcon('folder')
  constructor(readonly id: string, readonly color?: ThemeColor) {}
}

export class RelativePattern {
  baseUri: Uri
  base: string
  pattern: string
  constructor(base: string | Uri | { uri: Uri }, pattern: string) {
    this.baseUri = typeof base === 'string' ? Uri.file(base) : base instanceof Uri ? base : base.uri
    this.base = this.baseUri.fsPath
    this.pattern = pattern
  }
}

export class TreeItem {
  label?: string
  collapsibleState?: number
  constructor(label: string, collapsibleState?: number) {
    this.label = label
    if (collapsibleState !== undefined) this.collapsibleState = collapsibleState
  }
}

export class CodeAction {
  title: string
  kind?: unknown
  edit?: WorkspaceEdit
  constructor(title: string, kind?: unknown) {
    this.title = title
    if (kind !== undefined) this.kind = kind
  }
}

export class CodeActionKind {
  static readonly Empty = new CodeActionKind('')
  static readonly QuickFix = new CodeActionKind('quickfix')
  static readonly Refactor = new CodeActionKind('refactor')
  static readonly Source = new CodeActionKind('source')
  static readonly SourceOrganizeImports = new CodeActionKind('source.organizeImports')
  constructor(readonly value: string) {}
  append(part: string): CodeActionKind { return new CodeActionKind(this.value ? `${this.value}.${part}` : part) }
  contains(other: CodeActionKind): boolean { return this.value === other.value || other.value.startsWith(`${this.value}.`) }
  intersects(other: CodeActionKind): boolean { return this.contains(other) || other.contains(this) }
}

export enum StatusBarAlignment { Left = 1, Right = 2 }
export enum ViewColumn { Active = -1, Beside = -2, One = 1, Two = 2, Three = 3 }
export enum ConfigurationTarget { Global = 1, Workspace = 2, WorkspaceFolder = 3 }
export enum TextEditorRevealType { Default = 0, InCenter = 1, InCenterIfOutsideViewport = 2, AtTop = 3 }
export enum ExtensionMode { Production = 1, Development = 2, Test = 3 }
export enum ExtensionKind { UI = 1, Workspace = 2 }
export enum ProgressLocation { SourceControl = 1, Window = 10, Notification = 15 }
export enum FileType { Unknown = 0, File = 1, Directory = 2, SymbolicLink = 64 }
export enum TreeItemCollapsibleState { None = 0, Collapsed = 1, Expanded = 2 }
export enum UIKind { Desktop = 1, Web = 2 }
export enum TextDocumentSaveReason { Manual = 1, AfterDelay = 2, FocusOut = 3 }
export enum OverviewRulerLane { Left = 1, Center = 2, Right = 4, Full = 7 }
export enum DecorationRangeBehavior { OpenOpen = 0, ClosedClosed = 1, OpenClosed = 2, ClosedOpen = 3 }
export enum LogLevel { Off = 0, Trace = 1, Debug = 2, Info = 3, Warning = 4, Error = 5 }
export enum IndentAction { None = 0, Indent = 1, IndentOutdent = 2, Outdent = 3 }
export enum QuickPickItemKind { Separator = -1, Default = 0 }
export enum TextEditorCursorStyle { Line = 1, Block = 2, Underline = 3, LineThin = 4, BlockOutline = 5, UnderlineThin = 6 }
export enum TextEditorLineNumbersStyle { Off = 0, On = 1, Relative = 2 }
export enum SymbolKind {
  File = 0, Module = 1, Namespace = 2, Package = 3, Class = 4, Method = 5, Property = 6, Field = 7, Constructor = 8, Enum = 9,
  Interface = 10, Function = 11, Variable = 12, Constant = 13, String = 14, Number = 15, Boolean = 16, Array = 17, Object = 18,
  Key = 19, Null = 20, EnumMember = 21, Struct = 22, Event = 23, Operator = 24, TypeParameter = 25,
}

export class FileSystemError extends Error {
  readonly code: string
  constructor(message: string | Uri = '', code = 'Unknown') {
    super(typeof message === 'string' ? message : message.toString())
    this.code = code
    this.name = `${code} (FileSystemError)`
  }
  static FileNotFound(uri?: string | Uri): FileSystemError { return new FileSystemError(uri ?? 'File not found', 'FileNotFound') }
  static FileExists(uri?: string | Uri): FileSystemError { return new FileSystemError(uri ?? 'File exists', 'FileExists') }
  static FileNotADirectory(uri?: string | Uri): FileSystemError { return new FileSystemError(uri ?? 'Not a directory', 'FileNotADirectory') }
  static FileIsADirectory(uri?: string | Uri): FileSystemError { return new FileSystemError(uri ?? 'Is a directory', 'FileIsADirectory') }
  static NoPermissions(uri?: string | Uri): FileSystemError { return new FileSystemError(uri ?? 'No permissions', 'NoPermissions') }
  static Unavailable(uri?: string | Uri): FileSystemError { return new FileSystemError(uri ?? 'Unavailable', 'Unavailable') }
}

/** Values of the API that are plain classes and enums, shared by every extension's `vscode` object. */
export const API_VALUES: Record<string, any> = {
  Position, Range, Selection, Uri, Disposable, EventEmitter, CancellationTokenSource, CancellationError, MarkdownString, SnippetString,
  CompletionItemKind, CompletionItemTag, CompletionTriggerKind, CompletionItem, CompletionList, Hover, EndOfLine, TextEdit, Location,
  WorkspaceEdit, DiagnosticSeverity, Diagnostic, ThemeColor, ThemeIcon, RelativePattern, TreeItem, CodeAction, CodeActionKind,
  StatusBarAlignment, ViewColumn, ConfigurationTarget, TextEditorRevealType, ExtensionMode, ExtensionKind, ProgressLocation, FileType,
  TreeItemCollapsibleState, UIKind, TextDocumentSaveReason, OverviewRulerLane, DecorationRangeBehavior, LogLevel, IndentAction,
  QuickPickItemKind, TextEditorCursorStyle, TextEditorLineNumbersStyle, SymbolKind, FileSystemError,
}
