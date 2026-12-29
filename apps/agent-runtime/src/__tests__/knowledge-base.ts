/** Knowledge bases in the area `finance`, for tests of the routes. Its administrators own one, and its approvers search in it. */
import { type Asker, BaseKeeper, type GivenDocument } from '@nexgile/agent-runtime/knowledge-bases'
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

/** With one document and one version, unless `isEmpty`. `needsApproval`: that version waits. It is for one call and goes some calls later, unless it `stays`. */
export async function newBase(program: Program, { isEmpty = false, needsApproval = false, stays = false }: { isEmpty?: boolean; needsApproval?: boolean; stays?: boolean } = {}): Promise<MadeBase> {
  const { bases, settings, store, clock, files } = program.runtime
  const id = `rules-${crypto.randomUUID().replaceAll('-', '-n')}`
  await bases.make('finance', OWNER, { id, title: 'Refund rules', about: '', owner: 'administrator', editors: [], searchers: ['approver'], agents: ['*'], needsApproval, forTests: false, keepDays: 365 })
  const put = async (...documents: GivenDocument[]): Promise<number> => {
    const change = await bases.change('finance', OWNER, id, { put: documents })
    // where the part is switched off, nobody reads anything
    if (!hasFeature(settings, 'finance', 'knowledge')) await new BaseKeeper({ store, clock, files, areas: () => ['finance'], isStopped: async () => false, log: { info() {}, warn() {} } }).round('finance', new AbortController().signal)
    const { endedAt, number } = await bases.whenRead('finance', OWNER, id, change, 20_000)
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
