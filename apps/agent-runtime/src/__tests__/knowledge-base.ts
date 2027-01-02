/** Knowledge bases in the area `finance`, for tests of the routes. Its administrators own one, and its approvers search in it. */
import { type Asker, BaseKeeper, type GivenDocument } from '@nexgile/agent-runtime/knowledge-bases'
import { fillFacts } from '@nexgile/agent-runtime/knowledge-facts'
import { getBase, getBaseDocument } from '@nexgile/agent-runtime/store'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { hasFeature } from '../features.ts'
import type { Program } from '../program.ts'

export const OWNER: Asker = { kind: 'person', id: 'test', roles: new Set(['administrator']) }
export const PATH = '/api/v1/areas/finance/knowledge-bases'

export interface MadeBase {
  id: string
  path: string
  put(...documents: GivenDocument[]): Promise<number>
}

/** Bases that were made for one call each, the oldest first. An area has 500 at most, and every route is called by about 45 callers. */
const forOneCall = new WeakMap<Program, string[]>()
const KEPT = 20

type Change = Parameters<Program['runtime']['bases']['whenRead']>[3]
/** Where the part is switched off, nobody reads anything, so this does it. */
async function readNow({ runtime: { bases, settings, store, clock, files } }: Program, id: string, change: Change): Promise<Change> {
  if (!hasFeature(settings, 'finance', 'knowledge')) await new BaseKeeper({ store, clock, files, areas: () => ['finance'], isStopped: async () => false, log: { info() {}, warn() {} } }).round('finance', new AbortController().signal)
  return await bases.whenRead('finance', OWNER, id, change, 20_000)
}

/** With one document and one version, unless `isEmpty`. `needsApproval`: that version waits. It is for one call and goes some calls later, unless it `stays`. */
export async function newBase(program: Program, { isEmpty = false, needsApproval = false, stays = false }: { isEmpty?: boolean; needsApproval?: boolean; stays?: boolean } = {}): Promise<MadeBase> {
  const { bases } = program.runtime
  const id = `rules-${crypto.randomUUID().replaceAll('-', '-n')}`
  await bases.make('finance', OWNER, { id, title: 'Refund rules', about: '', owner: 'administrator', editors: [], searchers: ['approver'], agents: ['*'], needsApproval, forTests: false, keepDays: 365 })
  const put = async (...documents: GivenDocument[]): Promise<number> => {
    const change = await bases.change('finance', OWNER, id, { put: documents })
    const { endedAt, number } = await readNow(program, id, change)
    if (!endedAt) throw new Error('Nobody has read the documents.')
    return number
  }
  if (!isEmpty) await put({ key: 'limits', text: '# Limits\n\nWe refund 80 euros for a night.' })
  if (!stays) {
    const all = forOneCall.get(program) ?? []
    forOneCall.set(program, all)
    all.push(id)
    // the call that it was made for can have deleted it
    for (const old of all.splice(0, Math.max(0, all.length - KEPT))) await bases.remove('finance', OWNER, old).catch((error: unknown) => { if ((error as { code?: unknown }).code !== 'not_there') throw error })
  }
  return { id, path: `${PATH}/${id}`, put }
}

const shared = new WeakMap<Program, Promise<MadeBase>>()
/** One for all calls that change nothing. */
export function sameBase(program: Program): Promise<MadeBase> {
  const made = shared.get(program) ?? newBase(program, { stays: true })
  shared.set(program, made)
  return made
}

const empty = new WeakMap<Program, Promise<MadeBase>>()
/** One without any document, for calls that leave it like that. */
export function emptyBase(program: Program): Promise<MadeBase> {
  const made = empty.get(program) ?? newBase(program, { isEmpty: true, stays: true })
  empty.set(program, made)
  return made
}

const printed = new WeakMap<Program, Promise<MadeBase>>()
/** One with a PDF, `letter`, whose only page has a text. For calls that change nothing. */
export function printedBase(program: Program): Promise<MadeBase> {
  const made = printed.get(program) ?? (async () => {
    const base = await newBase(program, { stays: true })
    const bytes = pdfFile([{ lines: ['We refund 80 euros for a night.'] }])
    const change = await program.runtime.bases.put('finance', OWNER, base.id, { key: 'letter' }, { name: 'letter.pdf', size: bytes.length, bytes: (async function* () { yield bytes })() })
    await readNow(program, base.id, change)
    return base
  })()
  printed.set(program, made)
  return made
}

const known = new WeakMap<Program, Promise<MadeBase>>()
/** One in which the answer of a question is known, and it was measured: its measurement has the number 1. */
export function knownBase(program: Program): Promise<MadeBase> {
  const made = known.get(program) ?? (async () => {
    const base = await newBase(program, { stays: true })
    await program.runtime.questionsOfBases.add('finance', OWNER, base.id, { question: 'How much for a night?', right: [{ document: 'limits', text: 'We refund 80 euros for a night.' }] })
    await program.runtime.measurements.start('finance', OWNER, base.id)
    return base
  })()
  known.set(program, made)
  return made
}

/** A website that nobody has: the end of its name belongs to no one. */
export const NO_SITE = 'https://help.invalid/'
const withSource = new WeakMap<Program, Promise<MadeBase & { source: string }>>()
/** One with a website as a source, which the program tries to read. */
export async function newSource(program: Program, { stays = false }: { stays?: boolean } = {}): Promise<MadeBase & { source: string }> {
  const base = await newBase(program, { isEmpty: true, stays })
  return { ...base, source: (await program.runtime.sourcesOfBases.add('finance', OWNER, base.id, { start: [NO_SITE], repeats: null })).id }
}
export function sameSource(program: Program): Promise<MadeBase & { source: string }> {
  const made = withSource.get(program) ?? newSource(program, { stays: true })
  withSource.set(program, made)
  return made
}

export const FACT_KINDS = { kinds: [{ id: 'part', title: 'Part', about: '' }, { id: 'unit', title: 'Unit', about: '' }], links: [{ id: 'built_into', title: 'is built into', back: 'contains', from: 'part', to: 'unit', one: null, about: '' }] }
export interface FactBase extends MadeBase {
  document: string
  part: string
  unit: string
  fact: string
}
const withFacts = new WeakMap<Program, Promise<FactBase>>()
/** One with an approved fact: the part P-20 is built into the unit U-1. `hasReading`: a model was asked to read, and this area has none, so that waits. */
export async function newFactBase(program: Program, { hasReading = false, stays = false }: { hasReading?: boolean; stays?: boolean } = {}): Promise<FactBase> {
  const base = await newBase(program, { isEmpty: true, stays })
  const words = 'Part P-20 is built into unit U-1.'
  await base.put({ key: 'parts', text: words })
  const { store, clock, facts } = program.runtime
  await store.inArea('finance', (tx) => fillFacts(tx, base.id, FACT_KINDS, [{ document: 'parts', from: { kind: 'part', name: 'P-20' }, link: 'built_into', to: { kind: 'unit', name: 'U-1' }, words }], OWNER.id, clock.now()))
  if (hasReading) await facts.begin('finance', OWNER, base.id, { sources: null, names: null, again: true }, 1)
  const { things } = await facts.things('finance', OWNER, base.id, { find: 'P-20' })
  const { facts: [fact] } = await facts.around('finance', OWNER, base.id, things[0]!.id)
  const document = await store.inArea('finance', async (tx) => {
    const { shelf, inUse } = (await getBase(tx, base.id))!
    return (await getBaseDocument(tx, shelf, { name: 'parts', edition: inUse, reader: null }))!.id
  })
  return { ...base, document, part: fact!.from.id, unit: fact!.to.id, fact: fact!.id }
}
export function sameFactBase(program: Program): Promise<FactBase> {
  const made = withFacts.get(program) ?? newFactBase(program, { stays: true })
  withFacts.set(program, made)
  return made
}
