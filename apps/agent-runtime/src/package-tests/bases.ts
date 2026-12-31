/**
 * The knowledge bases of one test (KBS-2). A test has an area of its own, so nothing of the company's bases is in it: what a base says stands
 * in the test, below `start`, or in the documents of the package that its connection names (`test_documents`). Its owner has approved it.
 */
import { CannotTest, type TestSystem } from '@nexgile/agent-runtime/evals'
import { type FilledDocument, fillBase } from '@nexgile/agent-runtime/knowledge-bases'
import { type FactLink, type FilledFact, fillFacts } from '@nexgile/agent-runtime/knowledge-facts'
import type { AreaTx } from '@nexgile/agent-runtime/store'
import { valuesOf } from '@nexgile/agent-spec/documents'
import { graphOf } from '@nexgile/agent-spec/graph'
import { type AgentPackage, type BasesAsOne, basesAsOne, type PackageDocument, type PackageTest, pathText, readPart, type TestBaseDocument, TestBaseDocumentsSchema, type TestFact } from '@nexgile/agent-spec/schema'

const DAY_MS = 86_400_000

export interface TestBase {
  id: string
  /** The connections of the package that lead to it. */
  connections: string[]
  /** With these labels the package searches in it. */
  labels: string[]
  documents: FilledDocument[]
  /** What the documents say about the things of the company, for a read with `ask_facts`. */
  facts: FactOfTest[]
}
/** `kind` and `link`: their titles. */
interface FactOfTest extends FilledFact {
  /** On this side of the link there can be only one. */
  one: FactLink['one']
}

/** The bases that a package names, each with what is in it when the test begins. */
export function basesOf(pkg: AgentPackage, { start = {} }: Pick<PackageTest, 'start'>): TestBase[] {
  const bases = new Map<string, TestBase & { begins: string | null }>()
  for (const [name, connection] of Object.entries(pkg.connections?.connections ?? {})) {
    const { kind, base: single, test_documents: own = [] } = connection
    if (kind !== 'knowledge') continue
    const group = basesAsOne(connection)
    const begins = Object.hasOwn(start, name) ? readStart(name, start[name]) : null
    const byBase = group && begins ? Map.groupBy(begins, ({ base }) => base ?? firstOf(group)) : null
    // with a label, the test says which bases there are
    const ids = group === null ? [single!] : 'bases' in group ? group.bases : [...new Set([...(byBase?.keys() ?? []), ...(byBase ? [] : [firstOf(group)])])]
    for (const id of ids) {
      const base = bases.get(id) ?? { id, connections: [], labels: [], documents: [], facts: [], begins: null }
      bases.set(id, base)
      base.connections.push(name)
      if (group && 'label' in group) base.labels = [...new Set([...base.labels, group.label])]
      const read = byBase ? (byBase.get(id) ?? null) : begins
      if (read) {
        if (base.begins !== null) throw new CannotTest('bad_test', `The test says twice what stands in the knowledge base "${id}": "${base.begins}" and "${name}" lead to it.`)
        base.begins = name
        base.documents = read.map((one, at) => documentOf(pkg, one, at))
        base.facts = read.flatMap((one, at) => (one.facts ?? []).map((fact) => factOf(nameOf(one, at), fact)))
      }
      // the documents of the package stand in the first one of several
      if (begins || base.begins !== null || (group && id !== firstOf(group))) continue
      const known = new Set(base.documents.map((one) => one.name))
      for (const document of own.flatMap((one) => pkg.documents[one] ?? [])) {
        if (!known.has(document.id)) base.documents.push({ name: document.id, title: document.title, text: document.body, changedOn: document.date === undefined ? null : new Date(`${document.date}T00:00:00Z`), readers: null, fields: fieldsOf(document.fields), kept: { package: pkg.manifest.name } })
        if (!known.has(document.id)) base.facts.push(...factsOf(pkg, document.id))
      }
    }
  }
  return [...bases.values()].map(({ begins: _begins, ...base }) => base)
}

/** Where a document of several bases stands that says no base: in the first one, or in one that is called like the label. */
const firstOf = (group: BasesAsOne): string => ('label' in group ? group.label : group.bases[0]!)

function readStart(connection: string, start: unknown): TestBaseDocument[] {
  const read = readPart(TestBaseDocumentsSchema, start)
  if (!read.ok) throw new CannotTest('bad_test', `The documents of "${connection}" are not right: ${read.problems.map(({ path, message }) => `${pathText(['start', connection, ...path])}: ${message}`).join(' ')}`)
  return read.value
}
const nameOf = ({ key }: Pick<TestBaseDocument, 'key'>, at: number): string => key ?? `document-${at + 1}`
/** With a `key`, a step of this package has brought it before. */
const documentOf = ({ manifest }: AgentPackage, { key, title, text, changed_at: changedAt, made_at: madeAt, seen_by: seenBy, fields }: TestBaseDocument, at: number): FilledDocument => ({ name: nameOf({ key }, at), title, text, changedOn: changedAt === undefined ? null : new Date(changedAt), ...(madeAt !== undefined && { madeOn: new Date(madeAt) }), readers: seenBy?.map((one) => `person:${one}`) ?? null, fields: fieldsOf(fields), ...(key !== undefined && { kept: { package: manifest.name } }) })
const fieldsOf = (fields: PackageDocument['fields'] = {}): FilledDocument['fields'] => Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, valuesOf(value) ?? []]))

/** `roles`: whoever works in this test may search. */
export async function furnishBase(tx: AreaTx, { id, labels, documents, facts }: TestBase, { pkg, roles, by, at }: { pkg: AgentPackage; roles: readonly string[]; by: string; at: Date }): Promise<void> {
  const { name, owner } = pkg.manifest
  await fillBase(tx, {
    // of more than a few that are searched as one, it is chosen by what it says about itself, and a test says only what stands in it
    id, title: id, about: documents.map(({ title }) => title).join('. ').slice(0, 2_000), owner: owner.startsWith('role:') ? owner.slice('role:'.length) : 'administrator', editors: [], searchers: [...new Set(roles)], agents: [name], writers: [name], needsApproval: true, forTests: true, keepDays: 365, labels,
    documents, by, until: new Date(at.getTime() + 365 * DAY_MS).toISOString().slice(0, 10),
  }, at)
  if (facts.length > 0) await furnishFacts(tx, id, facts, by, at)
}

/** It stands in the Runtime itself: a package only reads it, and it is never away while the Runtime works. */
export const BASE_SYSTEM: TestSystem = {
  state: () => Promise.resolve({}),
  settle: () => Promise.resolve(),
  fault: ({ fault }) => Promise.reject(new CannotTest('bad_fault', `The test orders "${fault}" of a knowledge base. It stands in the Runtime itself, so nothing goes wrong with it on purpose.`)),
}

// --- Facts ------------------------------------------------------------------------------------------------------------------------------

const factOf = (document: string, { from, from_kind, relation, to, to_kind, words }: TestFact): FactOfTest => ({ document, from: { kind: from_kind, name: from }, link: relation, to: { kind: to_kind, name: to }, words, one: null })

/** The approved facts of a document of the package: its kinds of things and links are those of the business map. */
function factsOf(pkg: AgentPackage, document: string): FactOfTest[] {
  const { facts, things } = graphOf(pkg)
  const thingOf = (id: string): FilledFact['from'] => {
    const { kind, names } = things.get(id)!
    return { kind: pkg.objects[kind]?.title ?? kind, name: names[0]! }
  }
  return facts.filter((fact) => fact.document === document).map(({ from, link, to, words }) => {
    const { title, many } = pkg.links[link]!
    // the business map says on which side there are many
    return { document, from: thingOf(from), link: title, to: thingOf(to), words, one: many === 'none' ? 'both' : many === 'from' ? 'to' : many === 'to' ? 'from' : null }
  })
}

/** "is built into" becomes `is_built_into`, and no two titles get the same name. */
function idsFor(): (title: string) => string {
  const ids = new Map<string, string>()
  return (title) => {
    const known = ids.get(title)
    if (known !== undefined) return known
    const plain = title.normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    const word = (/^[a-z]/.test(plain) ? plain : `x_${plain}`).slice(0, 50).replace(/_+$/, '')
    const id = ids.values().some((one) => one === word) ? `${word}_${ids.size}` : word
    ids.set(title, id)
    return id
  }
}

async function furnishFacts(tx: AreaTx, base: string, facts: readonly FactOfTest[], by: string, at: Date): Promise<void> {
  const [kindId, linkId] = [idsFor(), idsFor()]
  const kinds = [...new Set(facts.flatMap(({ from, to }) => [from.kind, to.kind]))].map((title) => ({ id: kindId(title), title, about: '' }))
  const links = new Map<string, FactOfTest>()
  for (const fact of facts) {
    const known = links.get(fact.link) ?? fact
    if (known.from.kind !== fact.from.kind || known.to.kind !== fact.to.kind) throw new CannotTest('bad_test', `The facts of the knowledge base "${base}" are not right: "${fact.link}" joins "${known.from.kind}" with "${known.to.kind}", and once "${fact.from.kind}" with "${fact.to.kind}". Use other words for one of them.`)
    links.set(fact.link, known)
  }
  const map = { kinds, links: [...links.values()].map(({ from, link, to, one }) => ({ id: linkId(link), title: link, back: '', from: kindId(from.kind), to: kindId(to.kind), one, about: '' })) }
  const missing = await fillFacts(tx, base, map, facts.map(({ from, link, to, ...rest }) => ({ ...rest, from: { ...from, kind: kindId(from.kind) }, link: linkId(link), to: { ...to, kind: kindId(to.kind) } })), by, at)
  if (missing) throw new CannotTest('bad_test', `The words of a fact do not stand in its document in the knowledge base "${base}": "${missing.words}".`)
}
