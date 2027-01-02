/**
 * "My husband died on 3 December", and the next reminder goes to him (#2215, docs/agents/somebody-has-died.md). Asked before each action that an agent or a step
 * of a workflow wants: does it rest on a letter that says that somebody has died, and at which nobody has looked yet? Or does it go out to somebody of whom a
 * system itself says that they have died, in a field between forty others?
 */
import { type DeadRecord, deadRecords } from '@nexgile/agent-spec/passed-away'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { Clock, ContentChecks, Json, JsonObject, Observations, RunScope } from '../contracts/index.ts'
import { KINDS_FOR_WORK } from '../contracts/index.ts'
import { goesOut } from '../danger/goes-out.ts'
import { namedByInput } from '../danger/names.ts'
import type { PreparedAction } from '../gateway/release.ts'
import { openSaid, placeOf } from '../person-requests/asks.ts'
import { type RuntimeKeys, unwrapUnlessLost } from '../record/index.ts'
import { formsIn, recipientsIn } from '../said-no/marks.ts'
import { listCaseKeys, listDeathsNear, type Store } from '../store/index.ts'

export interface DeathsLookOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  content: Pick<ContentChecks, 'reveal'>
  observations: Pick<Observations, 'answers'>
  /** Whether the area has the page for such letters. Without it none is written down. */
  isOn(areaId: string): boolean
}
/** Why a person decides about an action. `letters`: their numbers on the page. `field`: a system says it there, of whoever gets this. */
export interface DiedBehind { letters: string[]; field: string | null }

/** So many answers are remembered as ones in which nobody has died: an agent rests on the same ones again and again. */
const MOST_KEPT = 20_000
/** What a record is called by, and not an amount in it. */
const CALLED = /(?:^|[^\p{L}])(?:id|ids|nr|no|num|number|nummer|numero|key|code|ref|reference|referenz|customer|kunde|kunden|client|cliente|klant|klient|account|konto|contract|vertrag|policy|police|member|mitglied|order|auftrag|bestellung|invoice|rechnung|ticket|case|fall|subscription|abo)(?:$|[^\p{L}])/iu
const isCalled = (name: string): boolean => CALLED.test(name.normalize('NFC').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2'))

export class DeathsLook {
  private readonly sealer: Sealer
  private readonly without = new Set<string>()
  constructor(private readonly options: DeathsLookOptions) {
    this.sealer = createSealer(options.keys)
  }

  /** Null: nobody has died there, or nothing goes out. `input`: with the true values. */
  async behind(scope: RunScope, tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>, input: JsonObject, { observationIds, isWrittenAnew }: { observationIds: readonly string[]; isWrittenAnew: boolean }): Promise<DiedBehind | null> {
    // a reminder that the company has written itself goes to whoever has died just as well. What confirms to everybody that a letter has come says nothing wrong
    if (!goesOut(tool, input, { isWrittenAnew: true })) return null
    const letters = goesOut(tool, input, { isWrittenAnew }) ? await this.letters(scope, input) : []
    const record = await this.record(scope, input, observationIds)
    return letters.length === 0 && record === null ? null : { letters, field: record?.field ?? null }
  }

  private async letters(scope: RunScope, input: JsonObject): Promise<string[]> {
    const { store, keys, isOn } = this.options
    const { areaId, caseId, runId } = scope
    if (!isOn(areaId)) return []
    const { near, opened } = await store.inArea(areaId, async (tx) => {
      const near = await listDeathsNear(tx, { runId, caseId })
      return { near, opened: near.length === 0 ? new Map<string, Uint8Array>() : await listCaseKeys(tx, [...new Set(near.map((one) => one.caseId))].toSorted()) }
    }, 'passed_away.near')
    if (near.length === 0) return []
    const named = new Set(namedByInput(input).flatMap((name) => this.sealer.digests(name, ['names beside a death', areaId]).map((digest) => digest.slice(0, 16))))
    return near.filter((one) => {
      const kept = opened.get(one.caseId)
      const key = kept === undefined ? null : unwrapUnlessLost(keys, { areaId, caseId: one.caseId }, kept)
      const about = key && openSaid(key, placeOf(areaId, one.caseId), one.said)?.near
      // nobody can open it any more
      if (!about) return one.isHere
      if (about.names.some((name) => named.has(name))) return true
      // what is done for the others, whose letters stood in the same answer, waits for nobody. Another work has perhaps read it between letters that this one does not know
      return one.isHere ? !about.others.some((name) => named.has(name)) : named.size === 0
    }).map(({ id }) => id)
  }

  private async record(scope: RunScope, input: JsonObject, observationIds: readonly string[]): Promise<DeadRecord | null> {
    const nameOf = (id: string): string => `${scope.areaId}/${id}`
    const unknown = observationIds.filter((id) => !this.without.has(nameOf(id)))
    if (unknown.length === 0) return null
    const year = this.options.clock.now().getUTCFullYear()
    const answers = await this.options.observations.answers(scope, unknown)
    const [to, all] = [recipientsIn(input), [...formsIn(input).keys()]]
    for (const [index, id] of unknown.entries()) {
      const output = answers[index]?.output
      if (output === undefined) continue
      if (deadRecords(output, { year }).length === 0) {
        this.remember(nameOf(id))
        continue
      }
      // what an area hides stands there as a sign
      const { value } = await this.options.content.reveal({ areaId: scope.areaId, caseId: scope.caseId, value: output, kinds: KINDS_FOR_WORK })
      const found = deadRecords(value, { year }).find(({ about }) => isAbout(about, { to, all }))
      if (found) return found
    }
    return null
  }

  private remember(name: string): void {
    if (this.without.size >= MOST_KEPT) this.without.clear()
    this.without.add(name)
  }
}

/** It goes to an address or a telephone in this record, or it names what the record is called by. */
function isAbout(about: Readonly<Record<string, Json>>, { to, all }: { to: readonly string[][]; all: readonly string[] }): boolean {
  const theirs = formsIn(about)
  if (to.some((forms) => forms.some((form) => theirs.has(form)))) return true
  const called = new Set([...theirs].filter(([form, places]) => form.startsWith('number:') && places.some(({ path }) => path.some(isCalled))).map(([form]) => form))
  return all.some((form) => called.has(form))
}
