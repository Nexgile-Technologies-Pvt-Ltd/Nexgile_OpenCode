/**
 * "The lamp has burnt my daughter's hand" or "you have sent me the invoice of somebody else", in the middle of a letter about a return (#2215, docs/agents/danger-in-a-letter.md): each letter that comes in is read
 * for such a sentence by a program without a model. People of the company have it at once, the agent hears that they do, and what it does about that letter goes
 * out only when a person has said yes.
 */
import { type Danger, DANGERS, dangersIn } from '@nexgile/agent-spec/danger'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { ApprovalRequest, Clock, Json, JsonObject, RunScope } from '../contracts/index.ts'
import type { PreparedAction } from '../gateway/release.ts'
import type { Letter } from '../person-requests/letters.ts'
import { openCaseKey, type RuntimeKeys, unwrapUnlessLost } from '../record/index.ts'
import { addDangerReport, addTrouble, type AreaTx, type DangerNear, getRun, isDangerRead, listDangerNear, type Store } from '../store/index.ts'
import { goesOut } from './goes-out.ts'
import { amongOthers, type NamedLetter, namedByInput } from './names.ts'
import { closeWords, placeOfDanger, type SaidOfDanger } from './said.ts'

export const DANGER_MAY_HAVE_COME = 'danger.may_have_come'
/** Whoever reads an old conversation finds what people have looked after long ago. */
const OLDEST_MS = 92 * 86_400_000
/** So many letters of one answer are kept at most. */
const MOST_FOUND = 50

export interface DangerInLetter { kinds: Danger[]; sentences: string[]; letter: Omit<Letter, 'text'>; among: { names: readonly string[]; others: readonly string[] } | null }
/** The run that was given the mail with which a file came, and the answer of a system in which that mail stood. Empty: the run began with it. */
export interface CameIn { runId: string; readIn: string }

export interface LetterDangersOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  /** Whether the area has the page for them. Without it nobody would look, so nothing is looked for. */
  isOn(areaId: string): boolean
  /** In a Runtime for development every run is a test, and its letters are there to be tried. Elsewhere nobody has to look at what came for a test. */
  countsTests?: boolean
}
type Scope = Pick<RunScope, 'areaId' | 'caseId' | 'runId'>

export class LetterDangers {
  private readonly sealer: Sealer
  constructor(private readonly options: LetterDangersOptions) {
    this.sealer = createSealer(options.keys)
  }

  /** Before the transaction that writes down what came in. `among`: the letters beside the one with which a file came. */
  find(areaId: string, letters: () => ReadonlyArray<Letter & NamedLetter>, among?: ReadonlyArray<Letter & NamedLetter>): DangerInLetter[] {
    if (!this.options.isOn(areaId)) return []
    const now = this.options.clock.now().getTime()
    const all = letters()
    const found = all.filter(({ at }) => at === null || now - at.getTime() <= OLDEST_MS).flatMap((one): DangerInLetter[] => {
      const dangers = dangersIn(one.text)
      if (dangers.length === 0) return []
      const { at, by, sender, name, contact, file } = one
      return [{ kinds: DANGERS.filter((kind) => dangers.some(({ what }) => what === kind)), sentences: [...new Set(dangers.map(({ sentence }) => sentence))], letter: { at, by, sender, name, contact, ...(file !== undefined && { file }) }, among: amongOthers(file === undefined ? one : { ...one, sender: file.cameFrom }, among ?? all) }]
    })
    return found.toSorted((a, b) => (b.letter.at?.getTime() ?? now) - (a.letter.at?.getTime() ?? now)).slice(0, MOST_FOUND)
  }

  /** Of an answer, which needs no transaction of its own: whoever reads it once more finds the same. */
  keep(scope: Scope, found: readonly DangerInLetter[], readIn: string | undefined, cameIn?: CameIn): Promise<Danger[]> {
    return found.length === 0 ? Promise.resolve([]) : this.options.store.inArea(scope.areaId, (tx) => this.write(tx, scope, found, readIn, cameIn), 'danger.found')
  }

  /** Writes them down, in the transaction of what came in and after its run. Gives what people have before them now. */
  async write(tx: AreaTx, { areaId, caseId, runId }: Scope, found: readonly DangerInLetter[], readIn?: string, cameIn?: CameIn): Promise<Danger[]> {
    if (found.length === 0) return []
    const run = await getRun(tx, runId)
    if (!run || (!this.options.countsTests && run.isTest) || !(await isDangerRead(tx, run.package))) return []
    const { clock, keys } = this.options
    const key = await openCaseKey(keys, tx, { areaId, caseId }, unwrapUnlessLost)
    // the data of this case is deleted, or nobody can open it
    if (key === null) return []
    const now = clock.now()
    let hasNews = false
    const withPeople = new Set<Danger>()
    // two answers with the same letters take them in the same order
    const inOrder = found.map((one) => ({ ...one, words: this.sealer.digests(JSON.stringify(one.sentences), ['words of a danger', areaId]) })).toSorted((a, b) => (a.words[0]! < b.words[0]! ? -1 : 1))
    for (const { kinds, sentences, words, among, letter: { at, by, sender, name, contact, file } } of inOrder) {
      const id = Bun.randomUUIDv7()
      const said: SaidOfDanger = { sentences, name, contact }
      const { isNew, isWithPeople } = await addDangerReport(tx, {
        // a clock over there that goes fast gives no day that has not been yet
        id, kinds, cameAt: at === null || at > now ? now : at, cameBy: by, foundAt: now, said: closeWords(key, placeOfDanger(areaId, id), said),
        senders: this.senderOf(areaId, sender), words,
        place: { runId, caseId, ...(readIn !== undefined && { readIn }), among: among && { names: this.names(areaId, among.names, 1), others: this.names(areaId, among.others, 1) } },
        ...(file !== undefined && { file: { id: file.id, ...(cameIn && { mail: { ...cameIn, senders: this.senderOf(areaId, file.cameFrom) } }) } }),
      })
      hasNews ||= isNew
      if (isWithPeople) for (const kind of kinds) withPeople.add(kind)
    }
    if (hasNews) await addTrouble(tx, { code: DANGER_MAY_HAVE_COME, about: {}, at: now, message: 'A letter may say that somebody was hurt or can be, or that data is in the wrong hands. Look at it on the page "Danger in letters": until a person says that it is done or none, the agent sends and pays nothing about it without a yes.' })
    return DANGERS.filter((kind) => withPeople.has(kind))
  }

  private senderOf(areaId: string, sender: string | null): string[] {
    return sender === null ? [] : this.sealer.digests(sender.toLowerCase(), ['sender of a danger', areaId])
  }

  /** Short: there can be a thousand beside each other. `keys`: of so many keys, the current one first. */
  private names(areaId: string, names: readonly string[], keys = Number.POSITIVE_INFINITY): string[] {
    return names.flatMap((name) => this.sealer.digests(name, ['names beside a danger', areaId]).slice(0, keys).map((digest) => digest.slice(0, 16)))
  }

  /** What people have before them now of the letters that this work of an agent began with, or that its run has read before. `input`: of several letters, each is the work of one agent. */
  async inWork(scope: Scope, input?: Json): Promise<Danger[]> {
    const kinds = new Set((await this.near(scope, input ?? null, null)).flatMap((one) => one.kinds))
    return DANGERS.filter((kind) => kinds.has(kind))
  }

  /** Why a person decides about this action: the letters it rests on. Empty: there is none, or nothing goes out with it. */
  async forAction(scope: Scope, tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>, input: JsonObject, { observationIds, isWrittenAnew }: { observationIds: readonly string[]; isWrittenAnew: boolean }): Promise<NonNullable<ApprovalRequest['danger']>> {
    const near = await this.near(scope, input, observationIds)
    return near.length === 0 || !goesOut(tool, input, { isWrittenAnew }) ? [] : near.map(({ id, kinds }) => ({ id, what: kinds }))
  }

  private near({ areaId, caseId, runId }: Scope, about: Json, readIn: readonly string[] | null): Promise<DangerNear[]> {
    if (!this.options.isOn(areaId)) return Promise.resolve([])
    return this.options.store.inArea(areaId, (tx) => listDangerNear(tx, { runId, caseId, readIn, names: this.names(areaId, namedByInput(about)) }), 'danger.near')
  }
}
