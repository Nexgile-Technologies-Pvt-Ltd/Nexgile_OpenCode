/**
 * SEC-013: names refuse the bidirectional embedding, override and isolate controls, which make a name read differently
 * than it is (`invoice_\u202Egnp.exe` shows as "invoice_exe.png"), in a list and in a confirmation alike. Right-to-left
 * text itself, emoji joiners and zero-width non-joiners stay allowed.
 */
import { describe, expect, test } from 'bun:test'
import {
  BIDI_CONTROLS_MESSAGE,
  CreateOrgBody,
  CreateSpecBody,
  CreateSpecProjectBody,
  DisplayName,
  KnowledgeFolderName,
  KnowledgeName,
  knowledgeNameProblem,
  noBidiControls,
  ROUTES,
  WorkItemTitle,
} from '../src/index.ts'

const CONTROLS = ['\u202A', '\u202B', '\u202C', '\u202D', '\u202E', '\u2066', '\u2067', '\u2068', '\u2069']
const messages = (r: { success: boolean; error?: { issues: Array<{ message: string }> } }) => (r.success ? [] : r.error!.issues.map((i) => i.message))

describe('bidirectional controls in names (SEC-013)', () => {
  test('each control is refused in every name, with one message', () => {
    for (const c of CONTROLS) {
      expect(noBidiControls(`a${c}b`)).toBe(false)
      expect(knowledgeNameProblem(`invoice_${c}gnp.exe`)).toBe(BIDI_CONTROLS_MESSAGE)
      expect(messages(KnowledgeName.safeParse(`notes_${c}dm.exe`))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(KnowledgeFolderName.safeParse(`Folder${c}`))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(DisplayName.safeParse(`Adam${c} Admin`))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(CreateOrgBody.safeParse({ name: `Acme${c}`, slug: 'acme-x' }))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(CreateSpecProjectBody.safeParse({ name: `Pay${c}stnemy`, key: 'PAY', visibility: 'private' }))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(CreateSpecBody.safeParse({ name: `Login${c}tixe`, type: 'feature' }))).toEqual([BIDI_CONTROLS_MESSAGE])
      expect(messages(WorkItemTitle.safeParse(`Fix${c}eteled`))).toEqual([BIDI_CONTROLS_MESSAGE])
    }
  })

  test('right-to-left words, the marks around them, emoji joiners and zero-width non-joiners are fine', () => {
    for (const name of ['تقرير المبيعات', 'דוח מכירות.pdf', 'Report \u200Fעברית\u200E 2026', '👩‍💻 team', 'می‌خواهم', 'Plain name']) {
      expect([name, knowledgeNameProblem(name)]).toEqual([name, null])
      expect([name, DisplayName.safeParse(name).success]).toEqual([name, true])
      expect([name, WorkItemTitle.safeParse(name).success]).toEqual([name, true])
      expect([name, CreateSpecProjectBody.safeParse({ name, key: 'RTL', visibility: 'private' }).success]).toEqual([name, true])
    }
  })

  test('no route takes such a character in a name, a title or a file name on one line', () => {
    const NAMED = /(^|[.\]])(name|title|fileName|named|saveAs)$/
    // read back as they are kept: a policy, a set of statuses and a set of labels are sent whole, old names included
    const KEPT = /(^|\.)steps\[\]\.name$|^statuses\[\]\.name$/
    // words of a sentence that is looked up in the code, not a name anybody reads or confirms
    const LOOKED_UP = /^names\[\]\.name$/
    const takes = (schema: Schema, value: string): boolean => schema.safeParse(value).success
    const isLoose = (schema: Schema): boolean => takes(schema, 'Night load') && !takes(schema, 'Night\nload') && takes(schema, 'Night \u202Eload')
    const loose = Object.values(ROUTES).flatMap((route) => ('body' in route && route.body ? fieldsOf(route.body as unknown as Schema) : [])
      .filter(([path, schema]) => NAMED.test(path) && !KEPT.test(path) && !LOOKED_UP.test(path) && isLoose(schema))
      .map(([path]) => `${route.id} ${path}`))
    expect([...new Set(loose)]).toEqual([])
  })
})

interface Schema {
  safeParse(value: unknown): { success: boolean }
  _zod: { def: Record<string, unknown> & { type: string } }
}

/** Every text field of a schema, with its path. */
function fieldsOf(schema: Schema, path = '', seen = new Set<Schema>()): Array<[string, Schema]> {
  if (seen.has(schema)) return []
  seen.add(schema)
  const { def } = schema._zod
  const into = (inner: unknown, at = path): Array<[string, Schema]> => fieldsOf(inner as Schema, at, new Set(seen))
  switch (def.type) {
    case 'object':
      return Object.entries(def.shape as Record<string, unknown>).flatMap(([key, value]) => into(value, path ? `${path}.${key}` : key))
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'readonly':
    case 'catch':
    case 'nonoptional':
      return into(def.innerType)
    case 'array':
      return into(def.element, `${path}[]`)
    case 'record':
      return into(def.valueType, `${path}{}`)
    case 'union':
      return (def.options as unknown[]).flatMap((option) => into(option))
    case 'pipe':
      return schema.safeParse('Night load').success ? [[path, schema]] : [...into(def.in), ...into(def.out)]
    case 'string':
      return [[path, schema]]
    default:
      return []
  }
}
