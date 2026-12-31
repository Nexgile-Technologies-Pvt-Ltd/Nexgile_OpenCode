/**
 * What the editor asks a language server for beside diagnostics (#28): where something is defined and used, a rename, the
 * file formatted, and what stands under the pointer. This is the translation only: the editor's request to the
 * server's method, and the shapes a server may answer with to the app's own.
 *
 * https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/
 */

import type { LspAnswer, LspAskRequest, LspFeature, LspFileEdits, LspPlace, LspTextRange } from '@nexgile/shared/protocol'
import { uriToPath } from './uri'

interface WireRange { start: { line: number; character: number }; end: { line: number; character: number } }
interface WireTextEdit { range: WireRange; newText: string }

/** The server's capability for each feature, and the method that asks for it. */
const FEATURES: Record<LspFeature, { capability: string; method: string }> = {
  definition: { capability: 'definitionProvider', method: 'textDocument/definition' },
  references: { capability: 'referencesProvider', method: 'textDocument/references' },
  rename: { capability: 'renameProvider', method: 'textDocument/rename' },
  format: { capability: 'documentFormattingProvider', method: 'textDocument/formatting' },
  hover: { capability: 'hoverProvider', method: 'textDocument/hover' },
}

/** What this client understands of the answers, for `initialize`. */
export const FEATURE_CAPABILITIES = {
  definition: { dynamicRegistration: false, linkSupport: false },
  references: { dynamicRegistration: false },
  rename: { dynamicRegistration: false, prepareSupport: false },
  formatting: { dynamicRegistration: false },
  hover: { dynamicRegistration: false, contentFormat: ['markdown', 'plaintext'] },
  // The names in sight, for a suggestion while somebody types (SHW-7): the editor has no list of its own from the server
  completion: { dynamicRegistration: false, completionItem: { snippetSupport: false, labelDetailsSupport: true } },
} as const

/** What a server can be asked for, from the capabilities it answered `initialize` with. */
export function featuresOf(capabilities: Record<string, unknown> | undefined): LspFeature[] {
  return (Object.keys(FEATURES) as LspFeature[]).filter(feature => !!capabilities?.[FEATURES[feature].capability])
}

/** Text, keywords and snippets say nothing about the project. */
const NO_NAMES = new Set([1, 14, 15])

/** The names of a completion list (`CompletionItem[] | CompletionList | null`), the nearest first, each with its type when the server says it in short. */
export function toNames(wire: unknown, most: number): string[] {
  const list = (Array.isArray(wire) ? wire : ((wire as { items?: unknown } | null)?.items ?? [])) as Array<{ label?: unknown; kind?: number; detail?: unknown; sortText?: unknown; labelDetails?: { detail?: unknown } }>
  if (!Array.isArray(list)) return []
  const names = list.filter(one => typeof one?.label === 'string' && one.label.length < 100 && !NO_NAMES.has(one.kind ?? 0))
  const order = (one: (typeof names)[number]) => (typeof one.sortText === 'string' ? one.sortText : one.label as string)
  names.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0))
  return [...new Set(names.slice(0, most).map((one) => {
    const detail = [one.labelDetails?.detail, one.detail].find((each): each is string => typeof each === 'string' && each.trim() !== '' && each.length < 80)?.replace(/\s+/g, ' ').trim()
    return `${(one.label as string).trim()}${detail ? (detail.startsWith('(') ? detail : `: ${detail}`) : ''}`
  }))]
}

/** The most places shown for one question: a name used everywhere fills no list that anybody reads. */
export const MAX_PLACES = 2_000

/** The request for a server, or null when the question lacks what it needs. */
export function toWireRequest(request: LspAskRequest, uri: string): { method: string; params: unknown } | null {
  const { method } = FEATURES[request.feature] ?? {}
  if (!method) return null
  const textDocument = { uri }
  if (request.feature === 'format') {
    return { method, params: { textDocument, options: { tabSize: request.tabSize ?? 4, insertSpaces: request.insertSpaces ?? true } } }
  }
  if (!request.line || !request.column) return null
  const position = { line: request.line - 1, character: request.column - 1 }
  if (request.feature === 'references') return { method, params: { textDocument, position, context: { includeDeclaration: true } } }
  if (request.feature === 'rename') return request.newName ? { method, params: { textDocument, position, newName: request.newName } } : null
  return { method, params: { textDocument, position } }
}

function toRange(range: WireRange): LspTextRange {
  return { line: range.start.line + 1, column: range.start.character + 1, endLine: range.end.line + 1, endColumn: range.end.character + 1 }
}

/** `Location | Location[] | LocationLink[] | null`; places that are no files (a class inside a jar) are left out. */
export function toPlaces(wire: unknown): LspPlace[] {
  const list = Array.isArray(wire) ? wire : wire ? [wire] : []
  const places: LspPlace[] = []
  for (const each of list.slice(0, MAX_PLACES) as Array<{ uri?: string; range?: WireRange; targetUri?: string; targetSelectionRange?: WireRange }>) {
    const uri = each?.uri ?? each?.targetUri
    const range = each?.range ?? each?.targetSelectionRange
    const path = typeof uri === 'string' ? uriToPath(uri) : null
    if (path && range?.start && range.end) places.push({ path, ...toRange(range) })
  }
  return places
}

const toEdits = (edits: readonly WireTextEdit[]): LspFileEdits['edits'] => edits.map(edit => ({ ...toRange(edit.range), text: edit.newText }))

/** A `WorkspaceEdit`. Throws when it asks for more than other text in files: this client said it can do nothing else. */
export function toFileEdits(wire: unknown): LspFileEdits[] {
  const edit = (wire ?? {}) as { changes?: Record<string, WireTextEdit[]>; documentChanges?: Array<{ kind?: string; textDocument?: { uri: string }; edits?: WireTextEdit[] }> }
  const byUri: Array<[string, WireTextEdit[]]> = edit.documentChanges
    ? edit.documentChanges.map((change) => {
      if (change.kind || !change.textDocument) throw new Error(`The language server wants to ${change.kind ?? 'change'} files, which the editor cannot do`)
      return [change.textDocument.uri, change.edits ?? []]
    })
    : Object.entries(edit.changes ?? {})
  const files = new Map<string, LspFileEdits>()
  for (const [uri, edits] of byUri) {
    if (edits.length === 0) continue
    const path = uriToPath(uri)
    if (!path) throw new Error(`The language server wants to change ${uri}, which is not a file`)
    const file = files.get(path)
    if (file) file.edits.push(...toEdits(edits))
    else files.set(path, { path, edits: toEdits(edits) })
  }
  return [...files.values()]
}

/** `MarkupContent | MarkedString | MarkedString[]` as Markdown. */
function toContents(contents: unknown): string[] {
  const list = Array.isArray(contents) ? contents : [contents]
  return list.map((each: unknown) => {
    if (typeof each === 'string') return each
    const { kind, language, value } = (each ?? {}) as { kind?: string; language?: string; value?: unknown }
    if (typeof value !== 'string') return ''
    if (language) return `\`\`\`${language}\n${value}\n\`\`\``
    // Plain text can hold characters that mean something in Markdown
    return kind === 'plaintext' ? `\`\`\`\n${value}\n\`\`\`` : value
  }).filter(text => text.trim() !== '')
}

/** A server's answer in the app's terms; `path` is the file it was asked about. */
export function toAnswer(feature: LspFeature, path: string, wire: unknown): LspAnswer {
  switch (feature) {
    case 'definition':
    case 'references':
      return { places: toPlaces(wire) }
    case 'rename':
      return { files: toFileEdits(wire) }
    case 'format': {
      const edits = Array.isArray(wire) ? toEdits(wire as WireTextEdit[]) : []
      return { files: edits.length > 0 ? [{ path, edits }] : [] }
    }
    case 'hover': {
      const hover = wire as { contents?: unknown; range?: WireRange } | null
      const contents = hover ? toContents(hover.contents) : []
      return contents.length > 0 ? { contents, ...(hover?.range ? { range: toRange(hover.range) } : {}) } : {}
    }
  }
}

/** Several servers' answers for one file as one: each place once, all texts. */
export function joinAnswers(answers: readonly LspAnswer[]): LspAnswer {
  const joined: LspAnswer = {}
  const seen = new Set<string>()
  for (const answer of answers) {
    for (const place of answer.places ?? []) {
      const id = `${place.path}\n${place.line}:${place.column}-${place.endLine}:${place.endColumn}`
      if (seen.has(id)) continue
      seen.add(id)
      ;(joined.places ??= []).push(place)
    }
    if (answer.contents) (joined.contents ??= []).push(...answer.contents)
    joined.range ??= answer.range
  }
  if (joined.range === undefined) delete joined.range
  // Said only when no server had an answer
  const failed = answers.find(answer => answer.error)
  if (failed && !joined.places && !joined.contents) joined.error = failed.error
  return joined
}
