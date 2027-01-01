/**
 * Takes a model into the company map (DRF-4): every entry of it is a draft, together with what the person said about the numbers that the map had already. All of it comes in, or nothing. The map is
 * held for that time, so the same file twice at once is there once.
 */
import type { OrgTx } from '@nexgile/db'
import { keyOf } from '@nexgile/agent-ontology/entry'
import { COMPANY_MAP_LIMITS, type CompanyModelTake, type CompanyModelTaken } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { putFinds, type CompanyFind } from '../drafts.ts'
import { ownNeeds } from '../needs.ts'
import type { Decider, MapEnv } from '../service.ts'
import { asEntry, lockMap, type MapRow } from '../store.ts'
import { besideOurs, readModelDrafts, saidBefore } from './compare.ts'
import { keepModel, type Remembered } from './store.ts'

/** So many places a model remembers, and then only those that its last file has. */
const MOST_CHOICES = COMPANY_MAP_LIMITS.entries

const invalid = (at: number, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.choices.${at}`, message }] })

export async function takeModel(env: MapEnv, tx: OrgTx, act: Decider, sent: z.output<typeof CompanyModelTake>): Promise<CompanyModelTaken> {
  await lockMap(tx)
  const { name, format, choices, owner, valid, from: cameFrom, left } = sent
  const { person, viewer } = act
  const model = await readModelDrafts(env, tx, viewer, sent)
  const { from, read, compared, onto, stays, ours, places, remembered } = model

  const keyFor = (row: MapRow): string => keyOf(asEntry(row.entry))
  const changed = choices.filter(({ at, seen }) => { const one = compared.get(at); return one !== undefined && (one.becomes !== 'unchanged' || ours.has(at)) && ours.get(at)?.row.digest !== seen }).map(({ at }) => at)
  if (changed.length > 0) throw new ApiError('conflict', 'Some of these numbers say something else here now. Look at them again.', { details: { reason: 'changed', changed } })

  /** What counts for each number that the map has already. */
  const said = new Map<number, 'ours' | 'theirs' | 'both'>()
  const theirs = new Map<string, number>()
  for (const [index, { at, choice }] of choices.entries()) {
    const other = ours.get(at)
    if (!other) continue
    if (choice === 'both' && other.isSame) throw invalid(index, 'This number came from this model before, so it is one number.')
    if (choice === 'theirs') {
      if (theirs.has(keyFor(other.row))) throw invalid(index, `Two numbers of the model cannot both take the place of "${other.row.entry.content.title}".`)
      theirs.set(keyFor(other.row), at)
    }
    said.set(at, choice)
    const place = places.get(at)
    if (!place) continue
    if (choice === 'theirs') remembered.delete(place.at)
    else remembered.set(place.at, { digest: place.digest, choice, entry: keyFor(other.row) })
  }
  const undecided = new Set<number>()
  for (const [at, { isSame, says }] of ours) {
    if (said.has(at)) continue
    // what says the same is in the map already. What came from here before waits beside the entry, as every other find
    if (saidBefore(model, at) !== null || (says === 'same' && !isSame)) said.set(at, 'ours')
    else if (!isSame) undecided.add(at)
  }

  const takes = new Map<number, string | null>()
  for (const [at, choice] of said) {
    const { row, isSame, waits } = ours.get(at)!
    if (choice === 'theirs') { takes.set(at, waits); if (!isSame) onto.set(at, keyFor(row)) }
    if (choice === 'both') {
      const index = read.taken.places.indexOf(at)
      const find = read.taken.finds[index]!
      read.taken.finds[index] = { ...find, content: { ...find.content, title: besideOurs(String(find.content.title), name) } }
    }
  }
  const stay = (at: number) => stays.has(at) || undecided.has(at) || said.get(at) === 'ours'
  const only = model.finds.flatMap((_, at) => (stay(at) ? [] : [at]))
  const { drafted, placed } = await putFinds(env, tx, act, viewer, {
    from, finds: model.finds, standing: { ...(owner !== undefined && { owner }), ...(valid !== undefined && { valid }) }, only, writer: person.userId, onto, takes: { at: takes, userId: person.userId },
  }, read)

  const numbers = model.finds.flatMap(({ kind }, at) => (kind === 'number' ? [at] : []))
  const titleOf = new Map(read.taken.places.map((at, index) => [at, String(read.taken.finds[index]!.content.title)]))
  const isIn = (at: number): boolean => placed[at] !== null && !stay(at) && compared.get(at)?.becomes !== 'stayRemoved'
  const there = new Map(read.rows.map((row) => [keyFor(row), row]))
  const given = new Set(model.finds.flatMap(({ kind, content }) => (kind === 'object' ? [content.id] : [])))
  const sources = new Set(read.taken.finds.flatMap(({ kind, content }) => [...ownNeeds(kind as CompanyFind['kind'], { ...content, id: 'x' }), ...(kind === 'number' && !given.has(String(content.object)) ? (there.get(`object/${String(content.object)}`)?.needs ?? []) : [])]))
  const here = new Set([...places.values()].map(({ at }) => at))
  const kept: ReadonlyMap<string, Remembered> = remembered.size <= MOST_CHOICES ? remembered : new Map([...remembered].filter(([at]) => here.has(at)))
  const stayedOut = numbers.filter((at) => !isIn(at) && said.get(at) !== 'ours').length
  await keepModel(tx, { name, format, from: cameFrom, sources: [...sources].filter((key) => !key.includes('|')).sort(), numbers: { taken: numbers.length - stayedOut, left: left + stayedOut }, choices: kept, by: person.userId, at: new Date(env.now()) })
  return {
    drafted,
    // one that only waits beside an entry is not what the map says now
    numbers: numbers.filter((at) => isIn(at) && (!ours.get(at)?.isSame || takes.has(at))).map((at) => ({ id: placed[at]!.slice('number/'.length), title: titleOf.get(at)! })),
    undecided: undecided.size,
  }
}
