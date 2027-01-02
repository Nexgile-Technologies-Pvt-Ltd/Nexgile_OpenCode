/**
 * Reads TMDL, the text in which Power BI writes a semantic model, one file or a folder of them, into the same groups and lists as its JSON (`model.bim`).
 * https://learn.microsoft.com/en-us/analysis-services/tmdl/tmdl-overview
 *
 * What belongs to what is said by the spaces in front. An object is `type name`, a property is `name: value`, and what stands behind `=` is a formula that
 * is taken as it is, in one line or in the lines below it that are further in.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Group } from '../values.ts'

/** The list in which the JSON of a model holds the objects of a type. */
const LISTS: Readonly<Record<string, string>> = {
  table: 'tables', column: 'columns', measure: 'measures', partition: 'partitions', hierarchy: 'hierarchies', level: 'levels', relationship: 'relationships', role: 'roles', tablePermission: 'tablePermissions',
  columnPermission: 'columnPermissions', member: 'members', perspective: 'perspectives', perspectiveTable: 'tables', perspectiveColumn: 'columns', perspectiveMeasure: 'measures', perspectiveHierarchy: 'hierarchies',
  cultureInfo: 'cultures', culture: 'cultures', expression: 'expressions', queryGroup: 'queryGroups', calculationItem: 'calculationItems', annotation: 'annotations', extendedProperty: 'extendedProperties', changedProperty: 'changedProperties',
  variation: 'variations', dataSource: 'dataSources', function: 'functions', calendar: 'calendars', excludedArtifact: 'excludedArtifacts',
}
/** What stands behind the `=` of an object. */
const MAIN: Readonly<Record<string, string>> = { partition: 'type', tablePermission: 'filterExpression', annotation: 'value', extendedProperty: 'value', columnPermission: 'metadataPermission' }

interface Line { at: number; /** How far in it stands. */ in: number; text: string }

export interface TmdlMistake { line: number; message: string }

const NAMED = /^(?:(ref)\s+)?([A-Za-z]\w*)\s+((?:'(?:[^']|'')*'|[^\s=:'"]+)(?:\.(?:'(?:[^']|'')*'|[^\s=:'"]+))*)\s*(?:=(.*))?$/su
const PROPERTY = /^([A-Za-z_]\w*)\s*:(.*)$/s
const FORMULA = /^([A-Za-z_]\w*)\s*=(.*)$/s
const ALONE = /^[A-Za-z_]\w*$/

/** `'Customer''s name'` without its quotes. */
export const nameIn = (text: string): string => (/^'[^]*'$/.test(text) ? text.slice(1, -1).replaceAll("''", "'") : text)
/** `Sales.'Customer Key'` in its parts. */
export const partsIn = (text: string): string[] => [...text.matchAll(/'(?:[^']|'')*'|[^.]+/g)].map(([part]) => nameIn(part.trim()))
const valueIn = (text: string): string => { const value = text.trim(); return /^"[^]*"$/.test(value) && value.length > 1 ? value.slice(1, -1).replaceAll('""', '"') : value }

class Reader {
  private at = 0
  private readonly lines: Line[]
  readonly mistakes: TmdlMistake[] = []

  constructor(text: string) {
    const all = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
    // a tab is one step, and so are as many spaces as the first line that stands further in has
    const step = all.reduce((least, line) => { const spaces = /^( +)\S/.exec(line)?.[1]!.length ?? 0; return spaces > 0 && (least === 0 || spaces < least) ? spaces : least }, 0) || 4
    this.lines = all.map((line, at) => { const space = /^[\t ]*/.exec(line)![0]; const tabs = space.split('\t').length - 1; return { at: at + 1, in: tabs + Math.ceil((space.length - tabs) / step), text: line.slice(space.length).trimEnd() } })
  }

  /** The objects and properties that stand deeper than their parent. */
  group(parent: number, into: Group, depth = 0): void {
    let own: number | null = null
    let description: string[] = []
    if (depth > 40) { this.mistakes.push({ line: this.lines[this.at]!.at, message: 'it is too deep' }); this.at = this.lines.length; return }
    for (; this.at < this.lines.length;) {
      const line = this.lines[this.at]!
      if (line.text === '') { this.at++; continue }
      if (line.in <= parent) return
      if (line.text.startsWith('///')) { description.push(line.text.slice(3).trim()); this.at++; continue }
      own ??= line.in
      this.at++
      const named = NAMED.exec(line.text)
      const property = PROPERTY.exec(line.text)
      const formula = FORMULA.exec(line.text)
      if (property && !(named && property.index === 0 && named[4] !== undefined && line.text.indexOf('=') < line.text.indexOf(':'))) this.put(into, property[1]!, valueIn(property[2]!))
      else if (named && named[2] !== undefined) this.object(line, named, description, into, depth)
      else if (formula) {
        // it stands one step further in, or two when properties of its own stand between
        const first = this.lines.slice(this.at, this.at + 50).find(({ text }) => text !== '')
        const expression = this.formula(formula[2]!, line.in + (formula[2]!.trim() === '' && first && first.in >= line.in + 2 ? 2 : 1))
        const more: Group = {}
        this.group(line.in, more, depth + 1)
        // in the JSON, these two are groups with the formula inside
        this.put(into, formula[1]!, formula[1] === 'source' ? { expression, ...more } : formula[1] === 'linguisticMetadata' ? { content: expression, ...more } : expression)
      } else if (ALONE.test(line.text)) {
        const inside: Group = {}
        this.group(line.in, inside, depth + 1)
        this.put(into, line.text, Object.keys(inside).length > 0 ? inside : true)
      } else this.mistakes.push({ line: line.at, message: `"${startOf(line.text, 60)}" is no object and no property` })
      description = []
    }
  }

  private object(line: Line, [, ref, type, name, main]: RegExpExecArray, description: string[], into: Group, depth: number): void {
    const made: Group = { name: nameIn(name!), ...(description.length > 0 ? { description: description.join('\n') } : {}) }
    const isSimple = type === 'annotation' || type === 'changedProperty' || type === 'extendedProperty'
    if (main !== undefined) made[MAIN[type!] ?? 'expression'] = this.formula(main, line.in + (isSimple ? 1 : 2))
    this.group(line.in, made, depth + 1)
    // `ref table Sales` says only in which order the tables stand
    if (ref !== undefined && Object.keys(made).length === 1) return
    const list = LISTS[type!]
    if (type === 'partition') {
      const source = made.source
      made.source = { type: made.type ?? 'm', ...(typeof source === 'object' && source !== null ? source : {}) }
      delete made.type
    }
    if (type === 'linguisticMetadata' || list === undefined) { this.put(into, type!, made); return }
    const before = into[list]
    if (Array.isArray(before)) before.push(made)
    else into[list] = [made]
  }

  private put(into: Group, name: string, value: unknown): void {
    if (!Object.hasOwn(into, name)) { Object.defineProperty(into, name, { value, enumerable: true, configurable: true, writable: true }); return }
    const before = into[name]
    if (typeof before === 'object' && before !== null && !Array.isArray(before) && typeof value === 'object' && value !== null) Object.assign(before, value)
    else into[name] = value
  }

  /** What stands behind `=`. `inside`: the lines below belong to it when they are at least so far in. */
  private formula(first: string, inside: number): string {
    const begin = first.trim()
    if (begin.startsWith('```')) {
      const text = [begin.slice(3)]
      for (; this.at < this.lines.length; this.at++) { const line = this.lines[this.at]!; if (line.text.trim() === '```') { this.at++; break } text.push(`${' '.repeat(line.in * 4)}${line.text}`) }
      return text.join('\n').trim()
    }
    const text = begin === '' ? [] : [begin]
    for (let at = this.at; at < this.lines.length; at++) {
      const line = this.lines[at]!
      if (line.text === '') continue
      if (line.in < inside) break
      while (this.at < at) { text.push(''); this.at++ }
      text.push(`${' '.repeat((line.in - inside) * 4)}${line.text}`)
      this.at = at + 1
    }
    return text.join('\n').trim()
  }
}

/** The groups of one file, with what could not be read. Nothing of it is run. */
export function readTmdl(text: string): { value: Group; mistakes: TmdlMistake[] } {
  const reader = new Reader(text)
  const value: Group = {}
  reader.group(-1, value)
  return { value, mistakes: reader.mistakes }
}
