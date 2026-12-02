/**
 * The front matter fields of steering and product documents (SPC-08 step 3). People change them through a panel,
 * never as free text: the fields are read with FND-06's `parseSteeringContent` (what the desktop reads once the
 * document is exported), and written with the `yaml` package's Document API, so keys the panel does not know, their
 * order and comments stay as they were.
 *
 * Front matter is someone else's text. It is edited only when it is at most {@link FRONT_MATTER_EDIT_MAX_BYTES} and
 * `parseDocument(raw).toJS({ maxAliasCount: 100 })` succeeds (an alias chain that would expand into millions of
 * nodes stops there); otherwise the panel says so and leaves the text as it is. The server's checks and the export
 * apply the same rule ({@link frontMatterProblem}).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { isInclusion, isValidSteeringName, normalizeFileMatchPattern, parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import type { SteeringInclusion } from '@nexgile/spec-model/steering/types'
import { utf8Length } from './kinds.ts'
import { N } from './nodes.ts'

/** The largest front matter the panel edits, in UTF-8 bytes. */
export const FRONT_MATTER_EDIT_MAX_BYTES = 16 * 1024

/** The alias expansions `toJS` may make before the front matter counts as too complex (the `yaml` package's default). */
export const FRONT_MATTER_MAX_ALIAS_COUNT = 100

/** The fields of steering front matter (`packages/spec-model/src/steering/types.ts`). */
export interface FrontMatterFields {
  inclusion: SteeringInclusion
  /** The globs of a `fileMatch` document. */
  fileMatchPattern?: string[]
  /** What an `auto` document is about (the agent reads it to decide whether to read the document). */
  description?: string
  /** The `#name` the document answers to, when it is not its file name. */
  name?: string
}

/**
 * Why the panel cannot edit front matter: `too_large` (over 16 KB), `too_complex` (an alias expansion past
 * {@link FRONT_MATTER_MAX_ALIAS_COUNT}), `invalid` (not YAML, or not a map of keys).
 */
export type FrontMatterProblem = 'too_large' | 'too_complex' | 'invalid'

export interface FrontMatterState {
  /** The text between the `---` lines, or null when the document has no front matter. */
  raw: string | null
  /** The fields as the desktop reads them (`parseSteeringContent`; `always` when there is no front matter). */
  fields: FrontMatterFields
  /** Null when the panel may edit the front matter. */
  problem: FrontMatterProblem | null
  /** `parseSteeringContent`'s warning: the YAML did not parse and was read leniently. */
  warning?: string
}

/** Why a set of fields would not work as the person meant. */
export type FrontMatterFieldIssue = 'patterns_required' | 'description_required' | 'invalid_name'

/** Thrown by {@link setFrontMatterFields} for front matter the panel may not edit. */
export class FrontMatterNotEditable extends Error {
  constructor(readonly problem: FrontMatterProblem) {
    super(`The front matter cannot be edited here (${problem}).`)
    this.name = 'FrontMatterNotEditable'
  }
}

/** Why front matter may not be edited, or null when it may (no front matter at all may be). */
export function frontMatterProblem(raw: string | null): FrontMatterProblem | null {
  if (raw === null) return null
  if (raw.length > FRONT_MATTER_EDIT_MAX_BYTES || utf8Length(raw) > FRONT_MATTER_EDIT_MAX_BYTES) return 'too_large'
  const doc = parseDocument(raw, { uniqueKeys: true })
  if (doc.errors.length > 0) return 'invalid'
  if (doc.contents !== null && !isMap(doc.contents)) return 'invalid'
  try {
    doc.toJS({ maxAliasCount: FRONT_MATTER_MAX_ALIAS_COUNT })
  } catch (error) {
    // The `yaml` package's words for an expansion past maxAliasCount; an alias with no anchor (an unquoted
    // `**/*.ts`) is text that is not YAML
    return error instanceof Error && /alias count/i.test(error.message) ? 'too_complex' : 'invalid'
  }
  return null
}

/** The fields of a steering text's front matter, as the desktop reads them. */
function fieldsOf(raw: string | null): { fields: FrontMatterFields; warning?: string } {
  if (raw === null) return { fields: { inclusion: 'always' } }
  const parsed = parseSteeringContent(`---\n${raw}\n---\n`)
  const fields: FrontMatterFields = { inclusion: parsed.inclusion }
  if (parsed.fileMatchPattern) fields.fileMatchPattern = parsed.fileMatchPattern
  if (parsed.description) fields.description = parsed.description
  if (parsed.name) fields.name = parsed.name
  return parsed.warning ? { fields, warning: parsed.warning } : { fields }
}

/** What the panel shows for a document whose front matter is `raw` (null: none). */
export function readFrontMatter(raw: string | null): FrontMatterState {
  const problem = frontMatterProblem(raw)
  // Text past the edit limit is still what the desktop will read; the cap keeps the read bounded.
  const { fields, warning } = fieldsOf(raw)
  return { raw, fields, problem, ...(warning ? { warning } : {}) }
}

/** Front matter as `parseSteeringContent` finds it: `---` lines around the text, at the very start. */
const FRONT_MATTER_BLOCK = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/** The front matter text of a whole steering or product Markdown, as `parseSteeringContent` finds it, or null. */
export function frontMatterOfMarkdown(markdown: string): string | null {
  const m = markdown.replace(/^\ufeff/, '').match(FRONT_MATTER_BLOCK)
  return m ? m[1]!.replace(/\r\n/g, '\n') : null
}

/**
 * The text after the front matter (all of it when there is none): `parseSteeringContent`'s `body`, without reading
 * the YAML, so a crafted front matter costs nothing here.
 */
export function bodyOfMarkdown(markdown: string): string {
  const text = markdown.replace(/^\ufeff/, '')
  const m = text.match(FRONT_MATTER_BLOCK)
  return m ? text.slice(m[0].length) : text
}

/** What would not work in these fields: patterns for `fileMatch`, a description for `auto`, a usable `#name`. */
export function frontMatterFieldIssues(fields: FrontMatterFields): FrontMatterFieldIssue[] {
  const issues: FrontMatterFieldIssue[] = []
  if (fields.inclusion === 'fileMatch' && !normalizeFileMatchPattern(fields.fileMatchPattern)) issues.push('patterns_required')
  if (fields.inclusion === 'auto' && !fields.description?.trim()) issues.push('description_required')
  if (fields.name !== undefined && fields.name.trim() !== '' && !isValidSteeringName(fields.name.trim())) issues.push('invalid_name')
  return issues
}

/** Patterns as YAML: one without a comma as a string (the desktop splits a string on commas), else a list. */
function patternsValue(patterns: string[]): string | string[] {
  return patterns.length === 1 && !patterns[0]!.includes(',') ? patterns[0]! : patterns
}

/**
 * The front matter text with these fields set: `inclusion` always; `fileMatchPattern` only for `fileMatch` (removed
 * otherwise, as the desktop ignores it there); `description` and `name` when not empty (removed when empty). Other
 * keys, their order and comments stay. Throws {@link FrontMatterNotEditable} for front matter the panel may not edit.
 * The result has no `---` lines and no final line break, as the document's `frontMatter` node holds it.
 */
export function setFrontMatterFields(raw: string | null, fields: FrontMatterFields): string {
  if (!isInclusion(fields.inclusion)) throw new TypeError(`inclusion must be one of always, fileMatch, manual, auto`)
  const problem = frontMatterProblem(raw)
  if (problem) throw new FrontMatterNotEditable(problem)
  const doc = parseDocument(raw ?? '', { uniqueKeys: true })
  let changed = false
  const put = (key: string, value: string | string[]) => {
    const current = isMap(doc.contents) ? doc.get(key, true) : undefined
    if (typeof value === 'string' && isScalar(current)) {
      // A scalar keeps its node (its quotes and comment) when only its value changes
      if (current.value === value) return
      current.value = value
    } else if (Array.isArray(value) && isSeq(current) && current.items.length === value.length && current.items.every((item, i) => isScalar(item) && item.value === value[i])) {
      return
    } else {
      doc.set(key, value)
    }
    changed = true
  }
  const drop = (key: string) => {
    if (isMap(doc.contents) && doc.has(key)) {
      doc.delete(key)
      changed = true
    }
  }

  put('inclusion', fields.inclusion)
  const patterns = normalizeFileMatchPattern(fields.fileMatchPattern)
  if (fields.inclusion === 'fileMatch' && patterns) put('fileMatchPattern', patternsValue(patterns))
  else drop('fileMatchPattern')
  const description = fields.description?.trim()
  if (description) put('description', description)
  else drop('description')
  const name = fields.name?.trim()
  if (name) put('name', name)
  else drop('name')

  // Fields already so: the text stays as it was, byte for byte
  if (!changed && raw !== null) return raw
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false }).replace(/\n$/, '')
}

/**
 * Replaces the document's front matter with `raw` (inserting a `frontMatter` node first when there is none) in `tr`.
 * The change is one step of an ordinary transaction, so it reaches the others like any edit.
 */
export function replaceFrontMatter(tr: Transaction, raw: string): void {
  const schema = tr.doc.type.schema
  const type = schema.nodes[N.frontMatter]
  if (!type) throw new TypeError('this document kind has no front matter')
  const content = raw ? schema.text(raw) : null
  const first: ProseMirrorNode | null = tr.doc.firstChild
  if (first?.type === type) {
    if (first.textContent === raw) return
    tr.replaceWith(1, 1 + first.content.size, content ?? [])
  } else {
    tr.insert(0, type.create(null, content))
  }
}

/** The text of the document's `frontMatter` node, or null when it has none. */
export function frontMatterOfDoc(doc: ProseMirrorNode): string | null {
  const first = doc.firstChild
  return first?.type.name === N.frontMatter ? first.textContent : null
}

/** The front matter fields a change touched, as `specs.steering.front_matter_changed` names them. */
export type FrontMatterChangedField = 'inclusion' | 'fileMatchPattern' | 'description' | 'name' | 'other'

const KNOWN_KEYS = new Set(['inclusion', 'fileMatchPattern', 'description', 'name'])

/** The keys of front matter the panel does not know, as JSON, or null when the text cannot be read safely. */
function otherKeys(raw: string | null): string | null {
  if (raw === null) return '[]'
  if (frontMatterProblem(raw) !== null) return null
  const value = parseDocument(raw, { uniqueKeys: true }).toJS({ maxAliasCount: FRONT_MATTER_MAX_ALIAS_COUNT }) as unknown
  const entries = value && typeof value === 'object' ? Object.entries(value as Record<string, unknown>).filter(([key]) => !KNOWN_KEYS.has(key)) : []
  return JSON.stringify(entries)
}

/**
 * Which fields differ between two front matter texts (null: none), in a fixed order: the four the desktop reads,
 * then `other` when anything else changed (another key, or text that cannot be read safely). Names only, never values.
 */
export function frontMatterChanges(before: string | null, after: string | null): FrontMatterChangedField[] {
  if (before === after) return []
  const a = fieldsOf(before).fields
  const b = fieldsOf(after).fields
  const changed: FrontMatterChangedField[] = []
  if (a.inclusion !== b.inclusion) changed.push('inclusion')
  if (JSON.stringify(a.fileMatchPattern ?? null) !== JSON.stringify(b.fileMatchPattern ?? null)) changed.push('fileMatchPattern')
  if ((a.description ?? null) !== (b.description ?? null)) changed.push('description')
  if ((a.name ?? null) !== (b.name ?? null)) changed.push('name')
  const otherBefore = otherKeys(before)
  const otherAfter = otherKeys(after)
  if (otherBefore === null || otherAfter === null ? changed.length === 0 : otherBefore !== otherAfter) changed.push('other')
  return changed
}
