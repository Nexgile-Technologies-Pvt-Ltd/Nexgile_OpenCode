/**
 * Whether somebody has said no to what an agent is about to do (docs/agents/said-no.md). Asked before each action that an agent or a step of a workflow wants:
 * whom is it about? They can stand in the action itself, in what the case began with, in the answers of the systems on which the action rests, or in what
 * somebody has written in a conversation. What stands in a list says nothing about one of its lines: a case about the invoices of a hundred customers is not
 * about one of them.
 */
import type { ContentChecks, Json, Observations, RunScope } from '../contracts/index.ts'
import { KINDS_FOR_WORK } from '../contracts/index.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { TalkTexts } from '../conversations/texts.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { type AreaTx, getTurnOfRun, hasSaidNo, inputsAbove, listEventsOfFamily, type SaidNoHolds, type SaidNoTo, saidNoOf, type Store } from '../store/index.ts'
import { formsIn, formsTyped, getsIt, isLetter } from './marks.ts'
import { printsOf } from './prints.ts'

/** How near they are to the action. `gets`: they stand where the action says to whom it goes. */
type Near = 'gets' | 'action' | 'case' | 'read' | 'talk'
/** What holds the action back: by which no, and what follows. */
export interface HeldBySaidNo {
  says: 'ask' | 'refuse'
  what: SaidNoTo
  /** The numbers of the entries, for whoever decides. */
  numbers: number[]
}
export interface SaidNoAsked {
  scope: RunScope
  /** With the true values. */
  input: Json
  /** On what the action rests. */
  observationIds: readonly string[]
  /** The address of the person for whom it is done, when it is not their own wish. */
  forEmail: string | null
}

/**
 * What a no means for an action. Where they stand in the action itself or in what its case began with, the action is about them, and a no to everything
 * refuses it. An answer of a system can name somebody by the way, so there a person looks.
 */
export function followOf(what: SaidNoTo, near: ReadonlySet<Near>, isOfLetter: boolean): 'ask' | 'refuse' | null {
  if (near.size === 0) return null
  if (what === 'decide') return 'ask'
  if (what === 'use') return near.has('gets') || near.has('action') || near.has('case') ? 'refuse' : 'ask'
  if (near.has('gets')) return 'refuse'
  // the number of a customer alone does not say whether it is a letter that goes out to them
  return near.has('action') || isOfLetter ? 'ask' : null
}

/** So many prints are kept between two actions of a run, which mostly rest on the same answers. */
const MOST_KEPT = 200_000

export interface SaidNoParts {
  store: Store
  keys: RuntimeKeys
  content: Pick<ContentChecks, 'reveal'>
  observations: Pick<Observations, 'answers'>
}

export class SaidNoLook {
  private readonly sealer: Sealer
  private readonly texts: TalkTexts
  private readonly kept = new Map<string, string[]>()
  private keptPrints = 0

  constructor(private readonly parts: SaidNoParts) {
    this.sealer = createSealer(parts.keys)
    this.texts = new TalkTexts(parts.store.objects)
  }

  /** Null: nobody has said no to this. */
  async holds({ scope, input, observationIds, forEmail }: SaidNoAsked): Promise<HeldBySaidNo | null> {
    const { store } = this.parts
    const { areaId } = scope
    if (!(await store.inArea(areaId, hasSaidNo, 'said_no.any'))) return null

    const near = new Map<string, Set<Near>>()
    const note = (prints: Iterable<string>, how: Near): void => {
      for (const print of prints) near.set(print, (near.get(print) ?? new Set()).add(how))
    }
    for (const [form, places] of formsIn(input)) note(printsOf(this.sealer, areaId, form), places.some(getsIt) ? 'gets' : 'action')
    if (forEmail !== null) note(this.printsIn(areaId, forEmail), 'case')
    for (const one of await this.began(scope)) note(one.prints, one.how)
    for (const prints of await this.read(scope, observationIds)) note(prints, 'read')

    const found = await store.inArea(areaId, (tx) => saidNoOf(tx, [...near.keys()]), 'said_no.of')
    return strictest(found, near, isLetter(input))
  }

  /** The prints of everything that can be a mark and does not stand in a list. */
  private printsIn(areaId: string, value: Json): string[] {
    return [...formsIn(value)].filter(([, places]) => places.some(({ inList }) => !inList)).flatMap(([form]) => printsOf(this.sealer, areaId, form))
  }

  /** With what this run and those above it began, and what was written to an agent. */
  private async began(scope: RunScope): Promise<Array<{ prints: string[]; how: Near }>> {
    const { store, keys } = this.parts
    const { areaId, runId } = scope
    const nameOf = (how: Near, id: string): string => `${areaId}/${how}/${id}`
    const { key, inputs, turns, talks } = await store.inArea(areaId, async (tx) => {
      const { firstRunIds } = await listEventsOfFamily(tx, runId, [])
      const turns = []
      for (const id of firstRunIds) {
        const turn = this.kept.has(nameOf('talk', id)) ? null : await getTurnOfRun(tx, id)
        if (turn) turns.push({ runId: id, said: turn.said })
      }
      return { key: turns.length === 0 ? null : await readCaseKey(keys, tx, scope), inputs: await inputsAbove(tx, runId), turns, talks: firstRunIds }
    }, 'said_no.began')
    const began: Array<{ prints: string[]; how: Near }> = []
    for (const { runId: of, caseId, input } of inputs) {
      const name = nameOf('case', of)
      began.push({ prints: this.kept.get(name) ?? this.keep(name, this.printsIn(areaId, await this.withTrueValues({ areaId, caseId }, await store.load(areaId, input)))), how: 'case' })
    }
    for (const { runId: of, said } of turns) {
      const text = (await this.texts.openSaid({ areaId, runId: of }, key, said))?.text ?? ''
      began.push({ prints: this.keep(nameOf('talk', of), this.printsIn(areaId, await this.withTrueValues(scope, text))), how: 'talk' })
    }
    for (const id of talks) if (!turns.some(({ runId: of }) => of === id)) began.push({ prints: this.kept.get(nameOf('talk', id)) ?? [], how: 'talk' })
    return began
  }

  private async read(scope: RunScope, observationIds: readonly string[]): Promise<string[][]> {
    const nameOf = (id: string): string => `${scope.areaId}/read/${id}`
    const before = observationIds.map((id) => this.kept.get(nameOf(id)))
    const missing = observationIds.filter((_, index) => before[index] === undefined)
    const answers = missing.length === 0 ? [] : await this.parts.observations.answers(scope, missing)
    const now = new Map<string, string[]>()
    for (const [index, id] of missing.entries()) {
      // what is not there any more is looked at by the check of the data, which refuses then
      const answer = answers[index]
      if (answer) now.set(id, this.keep(nameOf(id), this.printsIn(scope.areaId, await this.withTrueValues(scope, answer.output))))
    }
    return observationIds.map((id, index) => before[index] ?? now.get(id) ?? [])
  }

  /** None of it ever changes: a run begins once, and what a system has answered stays as it was. */
  private keep(name: string, prints: string[]): string[] {
    this.keptPrints -= this.kept.has(name) ? this.kept.get(name)!.length + 1 : 0
    this.kept.set(name, prints)
    // an answer without any is kept too, and counts
    this.keptPrints += prints.length + 1
    for (const [oldest, { length }] of this.kept) {
      if (this.keptPrints <= MOST_KEPT) break
      this.kept.delete(oldest)
      this.keptPrints -= length + 1
    }
    return prints
  }

  /** What an area hides stands there as a sign, and the same address has another sign in each case. */
  private async withTrueValues({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, value: Json): Promise<Json> {
    return (await this.parts.content.reveal({ areaId, caseId, value, kinds: KINDS_FOR_WORK })).value
  }
}

function strictest(found: readonly SaidNoHolds[], near: ReadonlyMap<string, ReadonlySet<Near>>, isOfLetter: boolean): HeldBySaidNo | null {
  const nearOf = new Map<number, { what: SaidNoTo; near: Set<Near> }>()
  for (const { number, what, print } of found) {
    const one = nearOf.get(number) ?? { what, near: new Set<Near>() }
    for (const how of near.get(print) ?? []) one.near.add(how)
    nearOf.set(number, one)
  }
  const held = [...nearOf].flatMap(([number, one]) => {
    const says = followOf(one.what, one.near, isOfLetter)
    return says === null ? [] : [{ number, what: one.what, says }]
  })
  const ORDER = ['use', 'died', 'write', 'decide'] as const
  for (const says of ['refuse', 'ask'] as const) {
    for (const what of ORDER) {
      const these = held.filter((one) => one.says === says && one.what === what)
      if (these.length > 0) return { says, what, numbers: these.map(({ number }) => number) }
    }
  }
  return null
}

/** Whether whoever has an address has said that no agent writes to them: for an email that the Runtime itself would send to somebody outside. */
export function lettersRefused(keys: RuntimeKeys): (tx: AreaTx, address: string) => Promise<boolean> {
  const sealer = createSealer(keys)
  return async (tx, address) => (await saidNoOf(tx, formsTyped(address).flatMap((form) => printsOf(sealer, tx.area, form)))).some(({ what }) => what !== 'decide')
}
