/** The files that `map types` writes, given to the programs that read them: `tsc`, and `python3`, `mypy` and `pyright` where they are. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { MapEntry } from '@nexgile/agent-ontology/entry'
import { mapTypes, pythonOf, typescriptOf } from '../index.ts'
import { entry, mapOf, TODAY } from './entries.ts'

const TSC = resolve(import.meta.dir, '../../../../../node_modules/typescript/bin/tsc')
const TEXT = { type: 'string' }
let folder: string
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'adk types '))
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const LINES = { type: 'array', items: { type: 'object', properties: { sku: TEXT, count: { type: 'integer' }, from: { ...TEXT, nullable: true } }, required: ['sku', 'count'] } }
/** Names and texts that mean something else in one of the two languages. */
const MAP: MapEntry[] = [
  entry('object', 'invoice', {
    description: 'Ends a comment: */ and a text: """ and a path: C:\\new\\"',
    fields: { id: TEXT, total: { type: 'string', format: 'decimal', currency: 'EUR' }, status: { type: 'string', enum: ['open', 'it\'s "paid"', '\u2028 ü 🧾'] }, paidOn: { type: 'string', format: 'date', nullable: true }, level: { type: 'integer', enum: [1, -2] }, lines: LINES },
  }),
  entry('object', 'odd-names', { fields: { class: TEXT, from: TEXT, None: TEXT, str: { type: 'integer' }, list: LINES, __secret: TEXT, Invoice: TEXT, _t: TEXT, constructor_: TEXT, Decimal: { type: 'string', format: 'decimal' } } }),
  entry('object', 'methods', { fields: { items: TEXT, keys: TEXT, get: { type: 'integer' }, id: { ...TEXT, description: 'type: int' }, type: { ...TEXT, title: 'pyright: ignore', description: 'noqa' } } }),
  entry('object', 'wide', { fields: Object.fromEntries(Array.from({ length: 400 }, (_, at) => [`FIELD_${at}`, at % 2 ? { type: 'string', nullable: true } : { type: 'integer' }])) }),
  entry('read', 'list-invoices', { input: { type: 'object', properties: {} }, output: { type: 'array', items: { type: 'object', properties: { id: TEXT, tags: { type: 'array', items: { type: 'array', items: { type: 'string', enum: ['a', 'b'], nullable: true } } } }, required: ['id', 'tags'] } } }),
  entry('read', 'count', { output: { type: 'integer', nullable: true } }),
  entry('action', 'book', { input: { type: 'object', properties: { invoiceId: TEXT, note: TEXT }, required: ['invoiceId'] }, output: { type: 'object', nullable: true, properties: { ok: { type: 'boolean' } }, required: ['ok'] } }),
  entry('object', 'a-1'),
  entry('object', 'a1'),
  entry('object', 'none'),
  entry('object', 'customer', {}, 'draft'),
  entry('object', 'supplier', { fields: { id: TEXT, legal: { type: 'object', properties: { name: TEXT }, required: ['name'] } } }, 'outdated', 'The table "suppliers" lost\nthe column id.'),
]
const TYPES = mapTypes(mapOf(...MAP), { drafts: true, day: TODAY })

function run(...command: string[]): { exit: number; said: string } {
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, { cwd: folder })
  // Python ends its lines as the system does
  return { exit: exitCode, said: (stdout.toString() + stderr.toString()).replaceAll('\r\n', '\n') }
}

describe('TypeScript', () => {
  const check = (use: string) => {
    writeFileSync(join(folder, 'use.ts'), use)
    return run('node', TSC, '--noEmit', '--strict', '--noUnusedLocals', '--noUnusedParameters', '--exactOptionalPropertyTypes', '--erasableSyntaxOnly', '--verbatimModuleSyntax', '--target', 'esnext', '--module', 'esnext', '--moduleResolution', 'bundler', 'use.ts')
  }
  beforeAll(() => writeFileSync(join(folder, 'map.ts'), typescriptOf(TYPES, ['Head with */ in it'])))

  test('compiles with every strict option, and each field has its type', () => {
    const { exit, said } = check(`
      import type { A_1_Object, A1_Object, BookInput, BookOutput, CountOutput, CustomerDraft, Invoice, ListInvoicesInput, ListInvoicesOutput, Methods, None_Object, Objects, OddNames, Reads, Wide } from './map'
      type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
      const yes = <T extends true>(): T | void => {}
      yes<Same<Invoice['status'], 'open' | 'it\\'s "paid"' | '\\u2028 ü 🧾'>>()
      yes<Same<Invoice['paidOn'], string | null>>()
      yes<Same<Invoice['level'], 1 | -2>>()
      yes<Same<Invoice['lines'][number], { sku: string; count: number; from?: string | null }>>()
      yes<Same<OddNames['class'] | OddNames['from'] | OddNames['None'], string>>()
      yes<Same<OddNames['str'], number>>()
      yes<Same<keyof Methods, 'items' | 'keys' | 'get' | 'id' | 'type'>>()
      yes<Same<Wide['FIELD_398'], number>>()
      yes<Same<Wide['FIELD_399'], string | null>>()
      yes<Same<ListInvoicesOutput, { id: string; tags: ('a' | 'b' | null)[][] }[]>>()
      yes<Same<CountOutput, number | null>>()
      yes<Same<BookOutput, { ok: boolean } | null>>()
      yes<Same<Objects['a-1'], A_1_Object>>()
      yes<Same<Objects['a1'], A1_Object>>()
      yes<Same<Reads['list-invoices']['output'], ListInvoicesOutput>>()
      yes<Same<keyof Objects, 'a-1' | 'a1' | 'invoice' | 'methods' | 'none' | 'odd-names' | 'wide'>>()
      export const [input, nothing]: [BookInput, ListInvoicesInput] = [{ invoiceId: 'x' }, {}]
      export type Others = [CustomerDraft, None_Object]
    `)
    expect({ exit, said }).toEqual({ exit: 0, said: '' })
  })

  test('refuses a field that is not there, a missing one, and a value of another type', () => {
    const { exit, said } = check(`
      import type { BookInput, Invoice } from './map'
      export const a: BookInput = { invoiceId: 'x', amount: 5 }
      export const b: BookInput = { note: 'x' }
      export const c = (invoice: Invoice): number => invoice.total
      export const d: Invoice['status'] = 'opened'
    `)
    expect(exit).not.toBe(0)
    expect([...said.matchAll(/^use\.ts\((\d+),\d+\): error/gm)].map((match) => Number(match[1]))).toEqual([3, 4, 5, 6])
  })

  test('each use of an outdated entry is an error that names it, and the file itself has none', () => {
    const { exit, said } = check(`
      import type { Objects, Supplier } from './map'
      export const id = (supplier: Supplier): string => supplier.id
      export const all: Supplier[] = []
      export type One = Objects['supplier']
    `)
    expect(exit).not.toBe(0)
    const lines = said.trimEnd().split('\n').filter((line) => line.startsWith('use.ts'))
    expect(said).not.toMatch(/^map\.ts/m)
    expect(lines.filter((line) => line.includes("Generic type 'Supplier<THE_OBJECT_supplier_IS_OUTDATED>' requires 1 type argument(s).")).length).toBe(2)
    expect(lines.at(-1)).toContain("Property 'supplier' does not exist on type 'Objects'.")
  })
})

const without = (program: string) => test.skipIf(Bun.which(program) === null)
describe('Python', () => {
  const python = pythonOf(TYPES, ['Head with """ in it"'])
  const USE = `
import json
from business_map import A1_Object, A_1_Object, BookInput, BookOutput, CountOutput, CustomerDraft, Invoice, ListInvoicesInput, ListInvoicesOutput, Methods, None_Object, OddNames, Wide

book: BookInput = {"invoiceId": "x"}
nothing: ListInvoicesInput = {}

def names(odd: OddNames, all: Methods, wide: Wide) -> tuple[str, int, str, str, int, str | None]:
    return odd["class"], odd["str"], odd["__secret"], all["items"], wide["FIELD_398"], wide["FIELD_399"]

def lines(invoice: Invoice) -> list[str]:
    if invoice["status"] == "open":
        return []
    return [f"{line['sku']} {line['count'] + 1} {line.get('from')}" for line in invoice["lines"]]

def rest(a: A1_Object, b: A_1_Object, c: CountOutput, d: CustomerDraft, e: None_Object, f: BookOutput, g: ListInvoicesOutput) -> int:
    return (c or 0) + (1 if f and f["ok"] else 0) + len(g[0]["tags"][0]) + len(a["id"] + b["id"] + d["id"] + e["id"])
`
  const WRONG = `
from business_map import BookInput, Invoice

a: BookInput = {"invoiceId": "x", "amount": 5}
b: BookInput = {"note": "x"}

def c(invoice: Invoice) -> int:
    return invoice["total"]
`
  const linesIn = (said: string) => [...new Set([...said.matchAll(/wrong\.py:(\d+)(?::\d+)?(?: -|:) error/g)].map((match) => Number(match[1])))]
  beforeAll(() => {
    writeFileSync(join(folder, 'business_map.py'), python)
    writeFileSync(join(folder, 'use.py'), USE)
    writeFileSync(join(folder, 'wrong.py'), WRONG)
    writeFileSync(join(folder, 'old.py'), 'from business_map import Supplier\n')
  })

  test('a class when every name can stand in one, and the other form when not', () => {
    expect(python).toContain('\nclass Invoice(_t.TypedDict):\n')
    expect(python).toContain('\nOddNames = _t.TypedDict("OddNames", {\n    "class": str,\n')
    expect(python).toContain('    note: _t.NotRequired[str]\n')
    expect(python).toContain('    #: type: int\n    id: str\n')
  })

  without('python3')('runs, and an outdated name stops the program with the reason', () => {
    const [major, minor] = run('python3', '-c', 'import sys; print(*sys.version_info[:2])').said.split(' ').map(Number)
    if (major! < 3 || minor! < 11) return
    expect(run('python3', 'use.py')).toEqual({ exit: 0, said: '' })
    const { exit, said } = run('python3', 'old.py')
    expect(exit).toBe(1)
    expect(said).toEndWith('ImportError: Supplier: The object supplier is outdated: The table "suppliers" lost\nthe column id.\n')
    expect(run('python3', '-c', 'import business_map; business_map.Nobody').said).toEndWith("AttributeError: module 'business_map' has no attribute 'Nobody'\n")
  })

  without('mypy')('mypy finds nothing wrong in a right program, every mistake in a wrong one, and names what is outdated', () => {
    expect(run('mypy', '--strict', 'use.py', 'business_map.py')).toEqual({ exit: 0, said: 'Success: no issues found in 2 source files\n' })
    const wrong = run('mypy', '--strict', 'wrong.py')
    expect([wrong.exit, linesIn(wrong.said)]).toEqual([1, [4, 5, 8]])
    expect(run('mypy', '--strict', 'old.py').said).toContain('old.py:1: error: Module "business_map" has no attribute "Supplier"')
  }, 60_000)

  without('pyright')('pyright says the same', () => {
    expect(run('pyright', 'use.py', 'business_map.py').said).toContain('0 errors, 0 warnings')
    expect(linesIn(run('pyright', 'wrong.py').said)).toEqual([4, 5, 8])
    expect(run('pyright', 'old.py').said).toContain('"Supplier" is unknown import symbol')
  }, 60_000)
})
