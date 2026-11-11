/**
 * TextDocument and TextEditor for the extension host (#67). The editor sends a snapshot of the
 * document with each request; edits an extension makes are applied to the snapshot (so it reads
 * its own changes) and recorded for the editor to apply.
 */

import type { DocumentSnapshot, EditorSnapshot, SnapshotTextEdit } from '@nexgile/shared/extensions'
import { EndOfLine, Position, Range, Selection, Uri, snippetToText, toRange, type SnippetString, type TextEdit } from './types'

export interface TextLine {
  lineNumber: number
  text: string
  range: Range
  rangeIncludingLineBreak: Range
  firstNonWhitespaceCharacterIndex: number
  isEmptyOrWhitespace: boolean
}

const DEFAULT_WORD = /(-?\d*\.\d\w*)|([^`~!@#$%^&*()\-=+[{\]}\\|;:'",.<>/?\s]+)/g

export class HostTextDocument {
  readonly uri: Uri
  readonly fileName: string
  readonly isUntitled = false
  readonly isClosed = false
  languageId: string
  version: number
  eol: EndOfLine = EndOfLine.LF
  private text: string
  private lines: string[]
  /** Edits applied through the extension, in order, for the editor to replay. */
  readonly appliedEdits: SnapshotTextEdit[][] = []

  constructor(snapshot: DocumentSnapshot) {
    this.uri = Uri.parse(snapshot.uri)
    this.fileName = this.uri.fsPath
    this.languageId = snapshot.languageId
    this.version = snapshot.version
    this.text = snapshot.text.replace(/\r\n/g, '\n')
    this.lines = this.text.split('\n')
  }

  get isDirty(): boolean { return this.appliedEdits.length > 0 }
  get lineCount(): number { return this.lines.length }

  getText(range?: Range): string {
    if (!range) return this.text
    const r = this.validateRange(range)
    return this.text.slice(this.offsetAt(r.start), this.offsetAt(r.end))
  }

  lineAt(lineOrPosition: number | Position): TextLine {
    const line = typeof lineOrPosition === 'number' ? lineOrPosition : lineOrPosition.line
    if (line < 0 || line >= this.lines.length) throw new Error('Illegal value for `line`')
    const text = this.lines[line]!
    const firstNonWhitespace = text.search(/\S/)
    return {
      lineNumber: line,
      text,
      range: new Range(line, 0, line, text.length),
      rangeIncludingLineBreak: line < this.lines.length - 1 ? new Range(line, 0, line + 1, 0) : new Range(line, 0, line, text.length),
      firstNonWhitespaceCharacterIndex: firstNonWhitespace === -1 ? text.length : firstNonWhitespace,
      isEmptyOrWhitespace: firstNonWhitespace === -1,
    }
  }

  offsetAt(position: Position): number {
    const p = this.validatePosition(position)
    let offset = 0
    for (let i = 0; i < p.line; i++) offset += this.lines[i]!.length + 1
    return offset + p.character
  }

  positionAt(offset: number): Position {
    let rest = Math.max(0, Math.min(offset, this.text.length))
    for (let line = 0; line < this.lines.length; line++) {
      const length = this.lines[line]!.length
      if (rest <= length) return new Position(line, rest)
      rest -= length + 1
    }
    const last = this.lines.length - 1
    return new Position(last, this.lines[last]!.length)
  }

  validatePosition(position: Position): Position {
    // Past the last line is the end of the document, as in VS Code
    if (position.line >= this.lines.length) {
      const last = this.lines.length - 1
      return new Position(last, this.lines[last]!.length)
    }
    const line = Math.max(0, position.line)
    const character = Math.max(0, Math.min(position.character, this.lines[line]!.length))
    return line === position.line && character === position.character && position instanceof Position ? position : new Position(line, character)
  }

  validateRange(range: Range): Range {
    const r = toRange(range)
    return new Range(this.validatePosition(r.start), this.validatePosition(r.end))
  }

  getWordRangeAtPosition(position: Position, regex?: RegExp): Range | undefined {
    const p = this.validatePosition(position)
    const text = this.lines[p.line]!
    const pattern = new RegExp((regex ?? DEFAULT_WORD).source, (regex?.flags ?? 'g').includes('g') ? regex?.flags ?? 'g' : `${regex?.flags ?? ''}g`)
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text))) {
      const start = match.index
      const end = start + match[0].length
      if (start <= p.character && p.character <= end && match[0].length > 0) return new Range(p.line, start, p.line, end)
      if (match[0].length === 0) pattern.lastIndex++
    }
    return undefined
  }

  save(): Promise<boolean> { return Promise.resolve(false) }

  /** Applies edits (in the coordinates of the current text) and records them. */
  applyEdits(edits: Array<{ range: Range; newText: string }>): void {
    if (edits.length === 0) return
    const resolved = edits
      .map(edit => ({ range: this.validateRange(edit.range), newText: edit.newText.replace(/\r\n/g, '\n') }))
      .map(edit => ({ ...edit, start: this.offsetAt(edit.range.start), end: this.offsetAt(edit.range.end) }))
    // Apply from the end, so earlier offsets stay valid
    let text = this.text
    for (const edit of [...resolved].sort((a, b) => b.start - a.start || b.end - a.end)) {
      text = text.slice(0, edit.start) + edit.newText + text.slice(edit.end)
    }
    this.appliedEdits.push(resolved.map(edit => ({ range: edit.range.toJSON(), newText: edit.newText })))
    this.text = text
    this.lines = text.split('\n')
    this.version++
  }
}

export class TextEditorEdit {
  readonly edits: Array<{ range: Range; newText: string }> = []
  replace(location: Position | Range | Selection, value: string): void {
    this.edits.push({ range: location instanceof Position ? new Range(location, location) : toRange(location), newText: value })
  }
  insert(location: Position, value: string): void { this.edits.push({ range: new Range(location, location), newText: value }) }
  delete(location: Range | Selection): void { this.edits.push({ range: toRange(location), newText: '' }) }
  setEndOfLine(_eol: EndOfLine): void { /* Documents use the editor's line endings */ }
}

export class HostTextEditor {
  readonly document: HostTextDocument
  selections: Selection[]
  options: { tabSize: number; insertSpaces: boolean }
  readonly viewColumn = 1
  /** Set when the extension changed the selection. */
  selectionsChanged = false

  constructor(document: HostTextDocument, snapshot: EditorSnapshot) {
    this.document = document
    this.selections = snapshot.selections.length
      ? snapshot.selections.map(s => new Selection(s.anchor.line, s.anchor.character, s.active.line, s.active.character))
      : [new Selection(0, 0, 0, 0)]
    this.options = { tabSize: snapshot.options?.tabSize ?? 4, insertSpaces: snapshot.options?.insertSpaces ?? true }
  }

  get selection(): Selection { return this.selections[0]! }
  set selection(value: Selection) { this.setSelections([value]) }

  setSelections(value: Selection[]): void {
    this.selections = value
    this.selectionsChanged = true
  }

  async edit(callback: (builder: TextEditorEdit) => void): Promise<boolean> {
    const builder = new TextEditorEdit()
    callback(builder)
    this.document.applyEdits(builder.edits)
    return true
  }

  async insertSnippet(snippet: SnippetString, location?: Position | Range | readonly Position[] | readonly Range[]): Promise<boolean> {
    const text = snippetToText(snippet.value)
    const targets = location === undefined ? this.selections : Array.isArray(location) ? location : [location]
    this.document.applyEdits(targets.map(target => ({ range: target instanceof Position ? new Range(target, target) : toRange(target as Range), newText: text })))
    return true
  }

  revealRange(): void { /* The editor keeps its scroll position */ }
  setDecorations(): void { /* Decorations aren't shown */ }
  show(): void {}
  hide(): void {}
}

/** TextEdit objects (from providers) in the wire format. */
export function serializeEdits(edits: readonly TextEdit[] | null | undefined): SnapshotTextEdit[] {
  return (edits ?? []).filter(edit => edit && edit.range).map(edit => ({ range: toRange(edit.range).toJSON(), newText: edit.newText ?? '' }))
}
