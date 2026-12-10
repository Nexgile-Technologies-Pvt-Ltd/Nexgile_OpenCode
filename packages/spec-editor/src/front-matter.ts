/**
 * The front matter fields of steering and product documents (SPC-08 step 3). People change them through a panel,
 * never as free text: the fields are read with FND-06's `parseSteeringContent` (what the desktop reads once the
 * document is exported), and written with the `yaml` package's Document API, so keys the panel does not know, their
 * order and comments stay as they were.
 *
 * When front matter may be edited and what its fields lack are `@nexgile/spec-model/steering/front-matter-rules`,
 * re-exported here: the panel, the checks (`runSpecChecks`, in the browser and in platform-api) and the export apply
 * the one rule ({@link frontMatterProblem}: at most 16 KB, and `toJS({ maxAliasCount: 100 })` succeeds).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { isInclusion, normalizeFileMatchPattern } from '@nexgile/spec-model/steering/front-matter'
import { FRONT_MATTER_MAX_ALIAS_COUNT, frontMatterProblem, readFrontMatter, type FrontMatterFields, type FrontMatterProblem } from '@nexgile/spec-model/steering/front-matter-rules'
import { N } from './nodes.ts'

export {
  FRONT_MATTER_EDIT_MAX_BYTES,
  FRONT_MATTER_MAX_ALIAS_COUNT,
  bodyOfMarkdown,
  frontMatterFieldIssues,
  frontMatterOfMarkdown,
  frontMatterProblem,
  readFrontMatter,
  type FrontMatterFieldIssue,
  type FrontMatterFields,
  type FrontMatterProblem,
  type FrontMatterState,
} from '@nexgile/spec-model/steering/front-matter-rules'

/** Thrown by {@link setFrontMatterFields} for front matter the panel may not edit. */
export class FrontMatterNotEditable extends Error {
  constructor(readonly problem: FrontMatterProblem) {
    super(`The front matter cannot be edited here (${problem}).`)
    this.name = 'FrontMatterNotEditable'
  }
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
  const a = readFrontMatter(before).fields
  const b = readFrontMatter(after).fields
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
