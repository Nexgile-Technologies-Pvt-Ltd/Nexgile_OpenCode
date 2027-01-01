/**
 * What a person says to the changes of a source (CMP-8): it is the same under another name, the entries are right as they are, or the source is as it was. An entry counts again when nothing is left
 * that speaks against it, in this source and in every other one, and never before: who answers for one of two changes has said so, and the entry goes on waiting for the other one.
 */
import type { OrgTx } from '@nexgile/db'
import type { Renamed } from '@nexgile/agent-ontology/evidence'
import type { CompanyMapAnswerChanges, CompanyMapChangesAnswered } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { nameOf } from '../needs.ts'
import { countAgain, type Decider, MapRefused, record } from '../service.ts'
import type { WatchEnv } from './env.ts'
import { type Judged, reasonOf, withAnswers } from './judge.ts'
import { engineOf, judgeSource, keepJudged, keysOfSource, readSource } from './look.ts'
import { dropPrints, forgetWatched, lockWatch, putWatched, readLook, type StillRight, wantCountsOf, type Watched, watchedOf } from './store.ts'
import { tellOfRepair } from './tell.ts'
import { type SeenSource, seenChanges } from './view.ts'

export const rowName = ({ key, source }: Pick<Watched, 'key' | 'source'>): string => `${nameOf(key)} ${source}`
const isOver = ({ finding }: Pick<Judged, 'finding'>): boolean => finding === null || finding.state === 'back'

interface Said { same: Renamed[]; right: StillRight[] }
const MOST_NAMES = 50
/** The names of before with those that are confirmed now, each old name once. */
const namesOf = ({ names, same }: Pick<Watched, 'names' | 'same'>): Renamed[] => [...new Map([...names, ...same].toReversed().map((one) => [JSON.stringify(one.from), one])).values()].toReversed().slice(-MOST_NAMES)

/** What was said, for each row that it is about. An answer that does not fit the change is refused: the page was of another moment. */
function saidFor({ groups, view }: SeenSource, answers: CompanyMapAnswerChanges['answers'], isFor: (row: Watched) => boolean): Map<string, Said> {
  const all = new Map<string, Said>()
  for (const answer of answers) {
    const group = groups.find(({ id }) => id === answer.id)
    const shown = view.changes.find(({ id }) => id === answer.id)
    if (!group || !shown?.answers.includes(answer.is)) throw new MapRefused('changed', { reason: 'changed' })
    const { table, column, place, is, fits } = group.change
    const to = answer.is === 'same' ? fits[answer.fit] : undefined
    if (answer.is === 'same' && !to) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.answers', message: 'names none of the names that fit' }] })
    for (const row of group.rows.filter(isFor)) {
      const said = all.get(rowName(row)) ?? { same: [], right: [] }
      if (to) said.same.push({ from: { table, column }, to: { table: to.table, column: to.column } })
      if (answer.is === 'right') said.right.push({ place, is })
      all.set(rowName(row), said)
    }
  }
  return all
}

/** What another source, or a document, has found for an entry that counts again: what is over there begins anew with the next look, and what is still asked there stays a question, although somebody has approved the entry. */
export async function goOnElsewhere(tx: OrgTx, others: readonly Watched[], digests: ReadonlyMap<string, string>, version: CompanyMapChangesAnswered['version']): Promise<void> {
  const there = others.filter(({ key }) => digests.has(nameOf(key)))
  const isAsked = ({ finding }: Watched): boolean => finding!.state === 'asked' || finding!.state === 'waiting'
  await forgetWatched(tx, there.filter((row) => !isAsked(row)))
  await putWatched(tx, there.filter(isAsked).map((row) => ({ ...row, digest: digests.get(nameOf(row.key))!, finding: { ...row.finding!, foundAt: new Date(version!.at) } })))
}

export async function answerChanges(env: WatchEnv, tx: OrgTx, act: Decider, key: string, { mark, answers }: CompanyMapAnswerChanges): Promise<CompanyMapChangesAnswered> {
  await lockWatch(tx)
  const { sources: [seen], hits } = await seenChanges(env, tx, act.viewer, key)
  if (!seen) throw new ApiError('not_found')
  const before = await readLook(tx, seen.source.id)
  const read = await readSource(env, tx, seen.source.id, before)
  if (seen.view.mark !== mark || !before || !read) throw new MapRefused('changed', { reason: 'changed' })

  const asked = new Set(answers.flatMap(({ id }) => seen.groups.find((group) => group.id === id)?.rows.map(rowName) ?? []))
  const said = saidFor(seen, answers, (row) => !hits.get(nameOf(row.key))!.isCut)
  // judged with the tables as they are now, which can be others than those of the last look: then an entry stays where it is
  const situation = await judgeSource(tx, read, before, new Date(env.now()), (watched) => watched.map((row) => {
    const more = said.get(rowName(row))
    return more ? { ...row, same: [...row.same, ...more.same], right: [...row.right, ...more.right] } : row
  }))
  const own = situation.judged.filter((one) => said.has(rowName(one)))
  const mine = new Set(own.map(rowName))
  const byEntry = Map.groupBy(own, ({ key: of }) => nameOf(of))
  /** What the looks at other sources found for the same entries, and what was said about it while they waited for this one. */
  const others = Map.groupBy((await watchedOf(tx, null, { isFound: true })).filter((row) => byEntry.has(nameOf(row.key)) && !mine.has(rowName(row))), ({ key: of }) => nameOf(of))
  const engine = engineOf(seen.source.system)
  const goOn = [...byEntry].flatMap(([name, rows]) => {
    const { text } = rows[0]!
    const elsewhere = others.get(name) ?? []
    if (!rows.every(isOver) || (text.state === 'outdated' && elsewhere.some(({ finding }) => finding!.state === 'stopped'))) return []
    const same = [...situation.watched.filter((row) => mine.has(rowName(row)) && nameOf(row.key) === name), ...elsewhere].flatMap((row) => row.same)
    return [{ name, text, same, isOther: JSON.stringify(withAnswers(text.content, same, engine)) !== JSON.stringify(text.content) }]
  })
  // one in use whose name for a column is that of an object, such as a number, is right with the object
  const again = goOn.filter(({ text, isOther }) => text.state === 'outdated' || isOther)
  const factOf = (name: string): string => reasonOf(seen.groups.filter(({ rows }) => rows.some((row) => nameOf(row.key) === name && mine.has(rowName(row)))).map(({ change }) => change))
  const { version, counting, waiting } = again.length === 0 ? { version: null, counting: [], waiting: [] } : await countAgain(env, tx, act, again.map(({ name, text: { key: of, digest }, same }) => ({ key: of, digest, rename: (content) => withAnswers(content, same, engine), note: factOf(name) })))

  const waits = new Set(waiting.map(nameOf))
  const digests = new Map(counting.map(({ digest, ...of }) => [nameOf(of), digest]))
  const isRight = new Set(goOn.flatMap(({ name }) => (waits.has(name) ? [] : [name])))
  const earlier = new Map(seen.groups.flatMap(({ rows }) => rows.map((row) => [rowName(row), row])))
  await keepJudged(tx, situation, own.map((one): Judged => {
    const name = nameOf(one.key)
    if (isRight.has(name)) return { ...one, digest: digests.get(name) ?? one.digest, rightAt: read.readAt, finding: null, names: namesOf(one), same: [], right: [], found: [], told: null, isNews: false }
    // the draft has the new names, and other people approve it as any other one
    return waits.has(name) ? { ...one, finding: earlier.get(rowName(one))!.finding, names: namesOf(one), same: [], right: [], found: [], isNews: false } : { ...one, isNews: false }
  }))
  await goOnElsewhere(tx, [...others.values()].flat(), digests, version)
  await dropPrints(tx)
  // while an object was outdated nobody could count over it. What gives answers again through it is not left alone until the night
  if (isRight.size > 0) await wantCountsOf(tx, keysOfSource(seen.source), new Date(env.now()))
  const count = (is: string) => answers.filter((answer) => answer.is === is).length
  await record(env, tx, act, 'company_map.changes_answered', { source: seen.source.key, same: count('same'), right: count('right'), again: count('again'), entries: isRight.size, version: version?.number ?? null })
  // whoever heard that an entry gives no answer hears that it does again
  await tellOfRepair(env, tx, seen.source, again.filter(({ name, text }) => text.state === 'outdated' && digests.has(name)).map(({ text }) => text.key), act.person.userId, new Date(env.now()))
  const names = new Set([...asked].map((name) => name.slice(0, name.lastIndexOf(' '))))
  const left = (await seenChanges(env, tx, act.viewer, key)).sources[0]
  return { source: left && left.view.total + left.view.newTables.total > 0 ? left.view : null, right: isRight.size, waiting: waits.size, open: [...names].filter((name) => !isRight.has(name) && !waits.has(name)).length, version }
}
