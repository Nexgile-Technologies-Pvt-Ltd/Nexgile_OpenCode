/**
 * SCP-10: for which variants a rule of the open document holds, and what differs, written into the document: the lines
 * `_Variants: …_` and `_Value: …_` under the rule (`@nexgile/spec-model/variant-marks`). The app writes them from its
 * dialog, platform-api suggests them when the agent brings copies together; both ask this module, so a line stands in
 * the same place whoever writes it.
 *
 * The rules and their marks are read in the document's Markdown (`variantUnits`), which is what an export, the checks and
 * the text of one variant read too, and then found in the document: rules by their order in their block, marks by their
 * order in the document. A mark is a `_Key: value_` line of a list with such lines (`specMetaLine`), or words in
 * italics on a line of their own in a paragraph or a list item.
 *
 * As a suggestion, everything is part of one. The Markdown leaves inserted text out while it waits, so a rule that has a
 * waiting mark is not marked yet. A `specMetaLine` holds no text that a suggestion could stand on: to change one, the
 * suggestion replaces its whole list (`'block'`).
 */
import type { Node as ProseMirrorNode, Schema } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { formatVariantMark, formatVariantValue, isVariantLine, readVariantMark, readVariantValue, type VariantMark, type VariantValue } from '@nexgile/spec-model/variant-marks'
import { variantUnits, withVariantLines, type VariantUnit } from '@nexgile/spec-model/variant-view'
import { parseSpecMarkdown, serializeSpecDocWithLines } from './codec.ts'
import type { SpecDocumentKind } from './kinds.ts'
import { N } from './nodes.ts'
import { blockSuggestionOf, proposeBlockSuggestion, suggestionMark } from './suggestions.ts'

/** A mark's line in the document. */
type LinePlace =
  | { type: 'meta'; pos: number; node: ProseMirrorNode }
  /** Words of a text block; `from` is before the line break in front of them, when there is one. */
  | { type: 'text'; from: number; to: number; start: number; block: number };

export interface VariantRule {
  unit: VariantUnit
  /** Its place among the document's rules. */
  at: number
  /** The text block that begins it, and the top-level block that has it. */
  pos: number
  node: ProseMirrorNode
  top: { pos: number; node: ProseMirrorNode; line: number }
}

export interface VariantRules {
  markdown: string
  units: VariantUnit[]
  rules: VariantRule[]
  /** Every line of a mark, by its line in the Markdown. */
  lines: Map<number, LinePlace>
  /** The top-level blocks that the Markdown has. */
  tops: VariantRule['top'][]
}

/** The lines of a text block that are all in italics, as the Markdown has them. */
function* italicLines(block: ProseMirrorNode, pos: number): Generator<{ text: string; from: number; start: number; to: number }> {
  let line = { text: '', from: pos + 1, start: pos + 1, italic: true, any: false }
  let to = pos + 1
  const done = () => (line.any && line.italic ? { text: `_${line.text}_`, from: line.from, start: line.start, to } : null)
  const found: Array<{ text: string; from: number; start: number; to: number }> = []
  block.forEach((node, offset) => {
    // what a suggestion inserts is not in the Markdown
    if (node.marks.some((m) => m.type.name === N.suggestionInsert)) return
    const at = pos + 1 + offset
    const pieces = node.isText ? node.text!.split(/(\n)/) : node.type.name === N.hardBreak ? ['\n'] : ['￼']
    let here = at
    for (const piece of pieces) {
      if (piece === '\n') {
        to = here
        const one = done()
        if (one) found.push(one)
        line = { text: '', from: here, start: here + 1, italic: true, any: false }
      } else if (piece !== '' && piece !== '\\') {
        // a lone `\` is the sign of a line break that a list of criteria keeps as it is written
        line.text += piece
        if (piece.trim() !== '') {
          line.any = true
          if (!node.marks.some((m) => m.type.name === N.italic)) line.italic = false
        }
      }
      here += piece.length
    }
    to = here
  })
  const last = done()
  if (last) found.push(last)
  yield* found
}

/** The rules of the document and where they and their marks are; null when the two cannot be told together. */
export function variantRules(doc: ProseMirrorNode, kind: SpecDocumentKind): VariantRules | null {
  const { markdown, blockLines } = serializeSpecDocWithLines(doc)
  const units = variantUnits(markdown, kind)
  const tops: VariantRule['top'][] = []
  doc.forEach((node, pos, index) => {
    if ((blockLines[index] ?? -1) >= 0 && blockSuggestionOf(node)?.kind !== 'insert') tops.push({ node, pos, line: blockLines[index]! })
  })
  const rules: VariantRule[] = []
  const places: LinePlace[] = []
  tops.forEach((top, t) => {
    const end = tops[t + 1]?.line ?? Number.POSITIVE_INFINITY
    const mine = units.map((unit, at) => ({ unit, at })).filter(({ unit }) => unit.line >= top.line && unit.line < end)
    const blocks: Array<{ pos: number; node: ProseMirrorNode }> = []
    const visit = (node: ProseMirrorNode, pos: number) => {
      if (node.type.name === N.specMetaLine && isVariantLine(`_${String(node.attrs.key)}: ${String(node.attrs.value)}_`)) places.push({ type: 'meta', pos, node })
      if (node.isTextblock && !node.type.spec.code) for (const line of italicLines(node, pos)) if (isVariantLine(line.text)) places.push({ type: 'text', from: line.from, start: line.start, to: line.to, block: pos })
    }
    if (top.node.type.name === N.heading || top.node.type.name === N.paragraph) blocks.push(top)
    visit(top.node, top.pos)
    top.node.descendants((node, offset) => {
      const pos = top.pos + 1 + offset
      visit(node, pos)
      if (node.type.name === N.listItem) {
        const first = node.firstChild
        if (first?.isTextblock) blocks.push({ pos: pos + 1, node: first })
      } else if (node.type.name === N.specTaskItem || (node.type.name === N.specListLine && String(node.attrs.marker) !== '')) blocks.push({ pos, node })
      return !node.isTextblock
    })
    // a table, a quote: one part of the document, without a text block of its own
    if (blocks.length === 0 && mine.length > 0) blocks.push(top)
    mine.forEach(({ unit, at }, i) => {
      if (blocks[i]) rules.push({ unit, at, pos: blocks[i]!.pos, node: blocks[i]!.node, top })
    })
  })
  const written = units.flatMap((u) => [...(u.mark ? [u.mark.line] : []), ...u.extraMarks, ...u.values.map((v) => v.line)]).sort((a, b) => a - b)
  if (written.length !== places.length || rules.length !== units.length) return null
  return { markdown, units, rules, tops, lines: new Map(written.map((line, i) => [line, places[i]!])) }
}

/** The rule a position is in: the innermost one, and a requirement for its story and its title. */
export function variantRuleAt(doc: ProseMirrorNode, kind: SpecDocumentKind, pos: number): { rules: VariantRules; rule: VariantRule } | null {
  const rules = variantRules(doc, kind)
  if (!rules) return null
  const before = rules.rules.filter((r) => r.pos <= pos)
  let rule = before.at(-1)
  if (!rule) return null
  // the words of a user story, and the heading of the criteria, are the requirement's
  if (kind === 'requirements' && rule.unit.id === null) {
    for (let p = rule.unit.parent; p !== null; p = rules.units[p]!.parent) {
      if (rules.units[p]!.id !== null) {
        rule = rules.rules[p]!
        break
      }
    }
  }
  return { rules, rule }
}

export interface VariantLines {
  /** Null: it holds for all, and has no line. */
  mark: VariantMark | null
  values: readonly VariantValue[]
}

/** What the dialog and the agent may change besides: words of the rule that become a value's name (`14` as `{Days to return}`). */
export interface TextChange {
  /** Places in the rule's text block, from its beginning. */
  from: number
  to: number
  text: string
}

export interface RuleChange {
  /** The rule's place among the document's. */
  at: number
  lines: VariantLines
  texts?: readonly TextChange[]
}

/** The marks and values of a rule that are lines of a list with such lines: no suggestion can stand on one. */
const onMetaLines = (rules: VariantRules, at: number): boolean => {
  const { mark, extraMarks, values } = rules.units[at]!
  return [...(mark ? [mark.line] : []), ...extraMarks, ...values.map((v) => v.line)].some((line) => rules.lines.get(line)?.type === 'meta')
}

/** Suggests changes of rules of one top-level block as the whole block, with everything else in it as it is. */
export function suggestBlockWith(tr: Transaction, kind: SpecDocumentKind, rules: VariantRules, changes: readonly RuleChange[], options: { language: SpecLanguage; suggestion: string }): void {
  const { top } = rules.rules[changes[0]!.at]!
  const first = rules.units.findIndex((u) => u.line >= top.line)
  const end = rules.tops.find((t) => t.line > top.line)?.line
  let text = rules.markdown.split(/(?<=\n)/).slice(top.line, end).join('')
  // from the end, so that the lines before stay where they are
  for (const { at, lines, texts = [] } of [...changes].sort((a, b) => b.at - a.at)) {
    const { node } = rules.rules[at]!
    const units = variantUnits(text, 'other')
    const own = text.split(/(?<=\n)/)
    const line = units[at - first]!.line
    for (const t of [...texts].sort((a, b) => b.from - a.from)) {
      const old = node.textBetween(t.from, t.to)
      const nth = node.textBetween(0, t.from).split(old).length - 1
      let i = -1
      for (let n = 0; n <= nth; n++) i = own[line]!.indexOf(old, i + 1)
      if (i >= 0) own[line] = `${own[line]!.slice(0, i)}${t.text}${own[line]!.slice(i + old.length)}`
    }
    text = withVariantLines(own.join(''), units, at - first, lines, options.language)
  }
  const blocks = (parseSpecMarkdown(text, kind).doc.content ?? []).map((json) => tr.doc.type.schema.nodeFromJSON(json))
  proposeBlockSuggestion(tr, { id: options.suggestion, from: top.pos, to: top.pos + top.node.nodeSize, blocks })
}

/** The places of the changes that a suggestion can only make together: those of a block that it has to replace. */
export function blockChanges(rules: VariantRules, changes: ReadonlyArray<{ at: number }>): Map<VariantRule['top'], number[]> {
  const tops = Map.groupBy(changes.keys(), (i) => rules.rules[changes[i]!.at]!.top)
  return new Map([...tops].filter(([, places]) => places.some((i) => onMetaLines(rules, changes[i]!.at))))
}

const italic = (schema: Schema) => schema.marks[N.italic]!.create({ delim: '_' })

/**
 * Writes the lines of a rule. `suggestion`: the id of the one suggestion that it is then. Answers how: `'none'` when the
 * rule says it already, `'lines'`, or `'block'` when a suggestion had to replace the whole list.
 */
export function setVariantLines(tr: Transaction, kind: SpecDocumentKind, rules: VariantRules, at: number, lines: VariantLines, options: { language: SpecLanguage; suggestion?: string; texts?: readonly TextChange[] }): 'none' | 'lines' | 'block' {
  const { language, suggestion } = options
  const { schema } = tr.doc.type
  const { unit, pos, node, top } = rules.rules[at]!
  const texts = options.texts ?? []
  const old = [...(unit.mark ? [{ line: unit.mark.line, text: formatVariantMark(unit.mark.mark, language) }] : []), ...unit.values.map((v) => ({ line: v.line, text: formatVariantValue(v.value, language) }))]
  const spare = unit.extraMarks.map((line) => ({ line, text: '' }))
  const mark = lines.mark && (lines.mark.kind === 'only' || lines.mark.codes.length > 0) ? [formatVariantMark(lines.mark, language)] : []
  const values = lines.values.map((v) => formatVariantValue(v, language))
  // each kind of line is written over its own, the rest is added after the last
  const pairs: Array<{ line: number; text: string | null }> = []
  const added: string[] = []
  const settle = (was: Array<{ line: number; text: string }>, now: string[]) => {
    was.forEach((w, i) => {
      if (now[i] === undefined) pairs.push({ line: w.line, text: null })
      else if (now[i] !== w.text) pairs.push({ line: w.line, text: now[i]! })
    })
    added.push(...now.slice(was.length))
  }
  settle(unit.mark ? old.slice(0, 1) : [], mark)
  settle(old.slice(unit.mark ? 1 : 0), values)
  for (const s of spare) pairs.push({ line: s.line, text: null })
  if (pairs.length === 0 && added.length === 0 && texts.length === 0) return 'none'

  if (suggestion !== undefined && pairs.some((p) => rules.lines.get(p.line)?.type === 'meta')) {
    suggestBlockWith(tr, kind, rules, [{ at, lines, texts }], { language, suggestion })
    return 'block'
  }

  const inserted = suggestion === undefined ? [] : [suggestionMark(schema, 'insert', suggestion)]
  const deleted = suggestion === undefined ? null : suggestionMark(schema, 'delete', suggestion)
  const words = (text: string) => schema.text(text.slice(1, -1), [...inserted, italic(schema)])
  const meta = (text: string, indent: string) => {
    const [, key, value] = /^_([^:]*?)\s*:\s*(.*)_$/s.exec(text)!
    return schema.nodes[N.specMetaLine]!.create({ key, value, bullet: '', indent })
  }

  // the places in the document of today; everything is written from the end, so that the earlier places stay right
  const writes: Array<{ at: number; run: () => void }> = []
  for (const { line, text } of pairs) {
    const place = rules.lines.get(line)!
    if (place.type === 'meta') {
      writes.push({ at: place.pos, run: () => void (text === null ? tr.delete(place.pos, place.pos + place.node.nodeSize) : tr.setNodeMarkup(place.pos, undefined, meta(text, String(place.node.attrs.indent)).attrs)) })
      continue
    }
    const block = rules.markdown === '' ? null : tr.doc.nodeAt(place.block)!
    const whole = block !== null && place.start === place.block + 1 && place.to === place.block + 1 + block.content.size
    const { from, start, to } = place
    if (text !== null) {
      writes.push({
        at: start,
        run: () => {
          if (deleted) {
            tr.insert(to, words(text))
            tr.addMark(start, to, deleted)
          } else tr.replaceWith(start, to, words(text))
        },
      })
    } else if (deleted) writes.push({ at: from, run: () => void tr.addMark(from, to, deleted) })
    // a paragraph that was the mark alone goes as a whole
    else if (whole && tr.doc.resolve(place.block).parent.childCount > 1) writes.push({ at: place.block, run: () => void tr.delete(place.block, place.block + block.nodeSize) })
    else writes.push({ at: from, run: () => void tr.delete(from, whole ? to : Math.min(to + (from === start ? 1 : 0), place.block + 1 + block!.content.size)) })
  }
  for (const t of texts) {
    const from = pos + 1 + t.from
    const to = pos + 1 + t.to
    const marks = tr.doc.resolve(from + 1).marks().filter((m) => m.type.name !== N.suggestionInsert && m.type.name !== N.suggestionDelete)
    writes.push({
      at: from,
      run: () => {
        const text = schema.text(t.text, [...inserted, ...marks])
        if (deleted) {
          tr.insert(to, text)
          tr.addMark(from, to, deleted)
        } else tr.replaceWith(from, to, text)
      },
    })
  }
  if (added.length > 0) {
    const last = Math.max(-1, ...(unit.mark ? [unit.mark.line] : []), ...unit.values.map((v) => v.line))
    const after = rules.lines.get(last)
    if (after?.type === 'meta' || (after === undefined && node.type.name === N.specListLine && suggestion === undefined)) {
      const end = after?.type === 'meta' ? after.pos + after.node.nodeSize : pos + node.nodeSize
      const indent = after?.type === 'meta' ? String(after.node.attrs.indent) : `${String(node.attrs.indent)}${' '.repeat(String(node.attrs.marker).length + 1)}`
      writes.push({ at: end, run: () => void tr.insert(end, added.map((text) => meta(text, indent))) })
    } else if (after?.type === 'text' || (node.isTextblock && node.type.name !== N.heading)) {
      const end = after?.type === 'text' ? after.to : pos + 1 + node.content.size
      const breaks = () => schema.text('\n', inserted)
      writes.push({ at: end, run: () => void tr.insert(end, added.flatMap((text) => [breaks(), words(text)])) })
    } else {
      // under a heading, or below a table: a paragraph of its own
      const end = node.type.name === N.heading ? pos + node.nodeSize : top.pos + top.node.nodeSize
      const paragraphs = added.map((text) => schema.nodes[N.paragraph]!.create(null, schema.text(text.slice(1, -1), [italic(schema)])))
      writes.push({
        at: end,
        run: () => {
          if (suggestion === undefined) tr.insert(end, paragraphs)
          else proposeBlockSuggestion(tr, { id: suggestion, from: end, to: end, blocks: paragraphs })
        },
      })
    }
  }
  // the later first; of two at one place, what is added after what is changed
  writes.map((w, i) => ({ ...w, i })).sort((a, b) => b.at - a.at || b.i - a.i).forEach((w) => w.run())
  return 'lines'
}
