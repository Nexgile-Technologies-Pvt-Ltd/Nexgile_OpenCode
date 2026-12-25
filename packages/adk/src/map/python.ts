/**
 * The business map as Python: classes of the kind `TypedDict`, which are what `json.loads` gives. So a field keeps exactly its name, and a
 * program needs no other library.
 */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { aboutEntry, aboutField, type MapTypes, type TypedEntry } from './types.ts'

const FORMATS: Record<string, string> = { decimal: 'Decimal', date: 'Day', 'date-time': 'Moment', time: 'TimeOfDay' }
/** Words that cannot stand as the name of a field in a class, or that would hide what the types in this class use. */
const TAKEN = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield str int bool list dict object _t'.split(' '))

/** `#:` belongs to the line below it. A plain `# type: …` would be more than a comment for a type checker. */
const comment = (text: string, indent: string): string => (text ? `${indent}#: ${text}\n` : '')
const docstring = (lines: readonly string[], indent: string): string => {
  // a quote at the end would be taken for a part of the three that end the text
  const [first = '', ...rest] = lines.map((line) => line.replaceAll('\\', '\\\\').replaceAll('"""', '\\"\\"\\"').replace(/"$/, '\\"'))
  return rest.length === 0 ? `${indent}"""${first}"""\n` : `${indent}"""${first}\n\n${rest.map((line) => `${indent}${line}`.trimEnd()).join('\n')}\n${indent}"""\n`
}

/** Writes the classes of one file. A class inside of another one stands before it, because Python reads from top to bottom. */
class Writer {
  readonly blocks: string[] = []
  constructor(private readonly names: Set<string>) {}

  private free(name: string): string {
    let free = name
    for (let n = 2; this.names.has(free); n++) free = `${name}_${n}`
    this.names.add(free)
    return free
  }

  typeOf(shape: DataSchema, name: string): string {
    const type = shape.type === 'object' ? this.inner(shape, name) : shape.type === 'array' ? `list[${this.typeOf(shape.items, name)}]` : this.simple(shape)
    return shape.nullable ? `${type} | None` : type
  }

  private inner(shape: ObjectData, wish: string): string {
    if (Object.keys(shape.properties).length === 0) return 'dict[str, object]'
    const name = this.free(wish)
    this.write(name, shape, [])
    return name
  }

  private simple(shape: Extract<DataSchema, { type: 'string' | 'integer' | 'boolean' }>): string {
    if (shape.type === 'boolean') return 'bool'
    if (shape.enum) return `_t.Literal[${shape.enum.map((value) => JSON.stringify(value)).join(', ')}]`
    return shape.type === 'integer' ? 'int' : (FORMATS[shape.format ?? ''] ?? 'str')
  }

  write(name: string, { properties, required = [] }: ObjectData, about: readonly string[], linksOf?: (field: string) => readonly string[] | undefined): void {
    const all = Object.entries(properties).map(([field, shape]) => {
      const type = this.typeOf(shape, `${name}_${field}`)
      return { field, type: required.includes(field) ? type : `_t.NotRequired[${type}]`, says: aboutField(field, shape, linksOf?.(field)) }
    })
    // `class` and `from` are good names in a table, and no names in Python. In this form they are only texts
    const isPlain = all.every(({ field }) => !TAKEN.has(field) && !field.startsWith('__') && !this.names.has(field))
    const doc = (indent: string) => (about.length > 0 ? docstring(about, indent) : '')
    this.blocks.push(
      isPlain
        ? `class ${name}(_t.TypedDict):\n${doc('    ')}${about.length > 0 ? '\n' : ''}${all.map(({ field, type, says }) => `${comment(says, '    ')}    ${field}: ${type}\n`).join('')}`
        : `${name} = _t.TypedDict("${name}", {\n${all.map(({ field, type, says }) => `${comment(says, '    ')}    ${JSON.stringify(field)}: ${type},\n`).join('')}})\n${doc('')}`,
    )
  }
}

export function pythonOf({ entries, links }: MapTypes, head: readonly string[]): string {
  const names = new Set([...Object.values(FORMATS), ...entries.flatMap(({ parts }) => parts.map(({ name }) => name))])
  const writer = new Writer(names)
  const gone: Array<[string, string]> = []
  const write = (entry: TypedEntry): void => {
    for (const { name, what, shape } of entry.parts) {
      const about = aboutEntry(entry, what)
      if (entry.outdated) gone.push([name, `The ${entry.kind} ${entry.id} is outdated: ${entry.outdated}`])
      else if (shape.type === 'object' && !shape.nullable && Object.keys(shape.properties).length > 0) writer.write(name, shape, about, entry.kind === 'object' ? (field) => links.get(`${entry.id}.${field}`) : undefined)
      else {
        const type = writer.typeOf(shape, `${name}_item`)
        writer.blocks.push(`${name}: _t.TypeAlias = ${type}\n${docstring(about, '')}`)
      }
    }
  }
  for (const entry of entries) write(entry)
  const outdated = gone.length === 0 ? [] : [
    `# Outdated: a check of the types finds none of these names, and a program that imports one stops with the reason.\nif not _t.TYPE_CHECKING:\n    _OUTDATED = {\n${gone.map(([name, why]) => `        "${name}": ${JSON.stringify(why)},\n`).join('')}    }\n\n    def __getattr__(name):\n        if name in _OUTDATED:\n            raise ImportError(f"{name}: {_OUTDATED[name]}")\n        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")\n`,
  ]
  return [
    `${docstring(head, '')}# ruff: noqa\nimport typing as _t\n`,
    'Decimal: _t.TypeAlias = str\n"""An exact decimal number as text, such as "5000.00". Give it to decimal.Decimal: a float would lose digits."""\n\nDay: _t.TypeAlias = str\n"""A day, such as "2027-01-31"."""\n\nMoment: _t.TypeAlias = str\n"""A day, a time and a time zone, such as "2027-01-31T14:30:00Z"."""\n\nTimeOfDay: _t.TypeAlias = str\n"""A time of day, such as "14:30"."""\n',
    ...writer.blocks,
    ...outdated,
  ].join('\n\n')
}
