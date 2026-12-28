/**
 * The knowledge bases of one test (KBS-2). A test has an area of its own, so nothing of the company's bases is in it: what a base says stands
 * in the test, below `start`, or in the documents of the package that its connection names (`test_documents`). Its owner has approved it.
 */
import { CannotTest, type TestSystem } from '@nexgile/agent-runtime/evals'
import { type FilledDocument, fillBase } from '@nexgile/agent-runtime/knowledge-bases'
import type { AreaTx } from '@nexgile/agent-runtime/store'
import { valuesOf } from '@nexgile/agent-spec/documents'
import { type AgentPackage, type PackageDocument, type PackageTest, pathText, readPart, TestBaseDocumentsSchema } from '@nexgile/agent-spec/schema'

const DAY_MS = 86_400_000

export interface TestBase {
  id: string
  /** The connections of the package that lead to it. */
  connections: string[]
  documents: FilledDocument[]
}

/** The bases that a package names, each with what is in it when the test begins. */
export function basesOf(pkg: AgentPackage, { start = {} }: Pick<PackageTest, 'start'>): TestBase[] {
  const bases = new Map<string, TestBase & { begins: string | null }>()
  for (const [name, { kind, base: id, test_documents: own = [] }] of Object.entries(pkg.connections?.connections ?? {})) {
    if (kind !== 'knowledge') continue
    const base = bases.get(id!) ?? { id: id!, connections: [], documents: [], begins: null }
    bases.set(id!, base)
    base.connections.push(name)
    if (Object.hasOwn(start, name)) {
      if (base.begins !== null) throw new CannotTest('bad_test', `The test says twice what stands in the knowledge base "${id}": "${base.begins}" and "${name}" lead to it.`)
      base.begins = name
      base.documents = given(name, start[name])
    } else if (base.begins === null) {
      const known = new Set(base.documents.map((one) => one.name))
      for (const document of own.flatMap((one) => pkg.documents[one] ?? [])) {
        if (!known.has(document.id)) base.documents.push({ name: document.id, title: document.title, text: document.body, changedOn: document.date === undefined ? null : new Date(`${document.date}T00:00:00Z`), readers: null, fields: fieldsOf(document.fields) })
      }
    }
  }
  return [...bases.values()].map(({ begins: _begins, ...base }) => base)
}

function given(connection: string, start: unknown): FilledDocument[] {
  const read = readPart(TestBaseDocumentsSchema, start)
  if (!read.ok) throw new CannotTest('bad_test', `The documents of "${connection}" are not right: ${read.problems.map(({ path, message }) => `${pathText(['start', connection, ...path])}: ${message}`).join(' ')}`)
  return read.value.map(({ title, text, changed_at: changedAt, seen_by: seenBy, fields }, at) => ({ name: `document-${at + 1}`, title, text, changedOn: changedAt === undefined ? null : new Date(changedAt), readers: seenBy?.map((one) => `person:${one}`) ?? null, fields: fieldsOf(fields) }))
}
const fieldsOf = (fields: PackageDocument['fields'] = {}): FilledDocument['fields'] => Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, valuesOf(value) ?? []]))

/** `roles`: whoever works in this test may search. */
export async function furnishBase(tx: AreaTx, { id, documents }: TestBase, { pkg, roles, by, at }: { pkg: AgentPackage; roles: readonly string[]; by: string; at: Date }): Promise<void> {
  const { name, owner } = pkg.manifest
  await fillBase(tx, {
    id, title: id, about: '', owner: owner.startsWith('role:') ? owner.slice('role:'.length) : 'administrator', editors: [], searchers: [...new Set(roles)], agents: [name], needsApproval: true, forTests: true, keepDays: 365,
    documents, by, until: new Date(at.getTime() + 365 * DAY_MS).toISOString().slice(0, 10),
  }, at)
}

/** It stands in the Runtime itself: a package only reads it, and it is never away while the Runtime works. */
export const BASE_SYSTEM: TestSystem = {
  state: () => Promise.resolve({}),
  settle: () => Promise.resolve(),
  fault: ({ fault }) => Promise.reject(new CannotTest('bad_fault', `The test orders "${fault}" of a knowledge base. It stands in the Runtime itself, so nothing goes wrong with it on purpose.`)),
}
