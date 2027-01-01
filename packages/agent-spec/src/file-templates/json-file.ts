/**
 * JSON for the next program (BLD-5): a value of the run in the shape that the package says. Its names come in the order of the shape, so the same value gives the
 * same bytes. A field that the shape does not name is left out, as from the result of every step. What does not fit is never written: whoever made the value hears each place that is wrong.
 */
import { sayPlace } from '../json-text/index.ts'
import { checkData, fitData } from '../schema/data-check.ts'
import type { DataSchema } from '../schema/data.ts'
import type { Json } from '../schema/values.ts'

export interface JsonHow {
  /** `text` is the usual way: "1234.50" keeps all of its digits in every program. `number`: 1234.50. */
  amounts?: 'text' | 'number'
  /** `readable` is the usual way: each field in a line of its own. `compact`: everything in one line, without a space. */
  layout?: 'readable' | 'compact'
  /** A field that the shape does not name does not fit, as in what a model has written. Without it, such a field is left out, as of a whole result that has more than the file needs. */
  isExact?: boolean
}

/** `place`: `articles[2].total`. Empty: the whole value. */
export interface Misfit {
  place: string
  message: string
}
export type WrittenJson = { ok: true; bytes: Uint8Array } | { ok: false; message: string; misfits: Misfit[]; /** The value as it came, to look at. */ draft: Uint8Array }

/** The first ones say enough, and a person reads all of them. */
const SAID = 5
/** So many problems are looked for (`fitData`). */
const MOST = 50
const sayMisfits = (misfits: readonly Misfit[]): string =>
  `${misfits.length === 1 ? 'One value does' : `${misfits.length === MOST ? `At least ${MOST}` : misfits.length} values do`} not fit the shape of the file, so it was not written. ${misfits.slice(0, SAID).map(({ place, message }) => (place === '' ? message : `${place}: ${message}`)).join(' ')}${misfits.length > SAID ? ` There are ${misfits.length === MOST ? `at least ${MOST - SAID}` : misfits.length - SAID} more of these.` : ''}`

/** `jsonl`: one line for each entry of a list, in the shape of the list. */
export function writeJson(as: 'json' | 'jsonl', value: Json, shape: DataSchema, { amounts = 'text', layout = 'readable', isExact = false }: JsonHow = {}): WrittenJson {
  const fitted = fitData(shape, value)
  const unnamed = isExact ? checkData(shape, value).filter(({ code }) => code === 'unknown_field') : []
  if (!fitted.ok || unnamed.length > 0) {
    const misfits = [...(fitted.ok ? [] : fitted.problems), ...unnamed].slice(0, MOST).map(({ path, message }): Misfit => ({ place: sayPlace(path), message }))
    return { ok: false, message: sayMisfits(misfits), misfits, draft: draftOf(as, value) }
  }
  const out = new Pieces()
  const isNumber = amounts === 'number'
  if (as === 'jsonl') {
    const { items } = shape as Extract<DataSchema, { type: 'array' }>
    for (const entry of (fitted.value ?? []) as readonly Json[]) {
      write(out, entry, items, isNumber, null)
      out.put('\n')
    }
  } else {
    write(out, fitted.value, shape, isNumber, layout === 'readable' ? '' : null)
    out.put('\n')
  }
  return { ok: true, bytes: out.whole() }
}

const encoder = new TextEncoder()
const AT_ONCE = 64 * 1024
/** Bytes as they come, so that a long list is never there as one text beside itself. */
class Pieces {
  private readonly done: Uint8Array[] = []
  private text = ''
  private size = 0
  put(text: string): void {
    this.text += text
    if (this.text.length >= AT_ONCE) this.flush()
  }
  whole(): Uint8Array {
    this.flush()
    const bytes = new Uint8Array(this.size)
    let at = 0
    for (const piece of this.done) {
      bytes.set(piece, at)
      at += piece.length
    }
    return bytes
  }
  private flush(): void {
    const bytes = encoder.encode(this.text)
    this.done.push(bytes)
    this.size += bytes.length
    this.text = ''
  }
}

/** `indent`: what stands before each line. Null: everything stands in one. */
function write(out: Pieces, value: Json, shape: DataSchema, isNumber: boolean, indent: string | null): void {
  if (value === null) return out.put('null')
  const inner = indent === null ? null : `${indent}  `
  const line = (before: string): void => out.put(inner === null ? before : `${before}\n${inner}`)
  switch (shape.type) {
    case 'object': {
      const fields = Object.keys(shape.properties).filter((name) => Object.hasOwn(value as object, name))
      if (fields.length === 0) return out.put('{}')
      fields.forEach((name, at) => {
        line(at === 0 ? '{' : ',')
        out.put(`${JSON.stringify(name)}:${indent === null ? '' : ' '}`)
        write(out, (value as Record<string, Json>)[name]!, shape.properties[name]!, isNumber, inner)
      })
      return out.put(indent === null ? '}' : `\n${indent}}`)
    }
    case 'array': {
      const entries = value as readonly Json[]
      if (entries.length === 0) return out.put('[]')
      entries.forEach((entry, at) => {
        line(at === 0 ? '[' : ',')
        write(out, entry, shape.items, isNumber, inner)
      })
      return out.put(indent === null ? ']' : `\n${indent}]`)
    }
    // all digits of an exact number are written, also more than the number of a program holds
    case 'string': return out.put(shape.format === 'decimal' && (isNumber || shape.sent_as === 'number') ? (value as string) : JSON.stringify(value))
    default: return out.put(JSON.stringify(value))
  }
}

/** Not the file: only what somebody looks at to see what is wrong. */
const draftOf = (as: 'json' | 'jsonl', value: Json): Uint8Array =>
  encoder.encode(as === 'jsonl' && Array.isArray(value) ? value.map((entry) => `${JSON.stringify(entry)}\n`).join('') : `${JSON.stringify(value, null, 2)}\n`)
