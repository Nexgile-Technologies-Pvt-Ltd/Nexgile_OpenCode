/**
 * What a person says to the changes of a document (DRF-3): the entries are right as they are, or the document is as it was. As with a source that changed (`../../watch/answers.ts`), an entry that
 * gave no answer counts again only when nothing is left that speaks against it, here and in every source, and it has the approval that it had.
 */
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapAnswerPaperChanges, CompanyMapPaperChangesAnswered } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { nameOf } from '../../needs.ts'
import { countAgain, type Decider, MapRefused, record } from '../../service.ts'
import { goOnElsewhere } from '../../watch/answers.ts'
import type { WatchEnv } from '../../watch/env.ts'
import { reasonOf } from '../../watch/judge.ts'
import { lockWatch, putWatched, type Watched, watchedOf } from '../../watch/store.ts'
import { tellOfRepair } from '../../watch/tell.ts'
import { paperSource, rightWith } from './judge.ts'
import { paperAsLooked, paperNames } from './look.ts'
import { seenPapers } from './view.ts'

const isOver = ({ finding, right }: Watched): boolean => finding!.state === 'back' || finding!.changes.every(({ place, is }) => right.some((one) => one.place === place && one.is === is))

export async function answerPaperChanges(env: WatchEnv, tx: OrgTx, act: Decider, paper: string, { mark, answers }: CompanyMapAnswerPaperChanges): Promise<CompanyMapPaperChangesAnswered> {
  await lockWatch(tx)
  const { papers: [seen], hits } = await seenPapers(tx, act.viewer, paper)
  if (!seen) throw new ApiError('not_found')
  const { fileId, groups, view } = seen
  // the document is another one again, and nobody has looked at it yet
  const version = await paperAsLooked(tx, fileId)
  if (view.mark !== mark || version === undefined) throw new MapRefused('changed', { reason: 'changed' })
  const said = new Map<string, Watched>()
  const asked = new Set<string>()
  for (const answer of answers) {
    const group = groups.find(({ id }) => id === answer.id)
    if (!group || !view.changes.find(({ id }) => id === answer.id)?.answers.includes(answer.is)) throw new MapRefused('changed', { reason: 'changed' })
    for (const row of group.rows) {
      const name = nameOf(row.key)
      asked.add(name)
      // a part of it is not for them
      if (hits.get(name)!.isCut) continue
      const known = said.get(name) ?? row
      said.set(name, answer.is === 'right' ? { ...known, right: [...known.right, { place: group.change.place, is: group.change.is }] } : known)
    }
  }
  const source = paperSource(fileId)
  const others = (await watchedOf(tx, null, { isFound: true })).filter((row) => said.has(nameOf(row.key)) && row.source !== source)
  const isStoppedElsewhere = new Set(others.filter(({ finding }) => finding!.state === 'stopped').map(({ key }) => nameOf(key)))
  const textOf = (name: string) => hits.get(name)!.text
  const goOn = [...said].filter(([name, row]) => isOver(row) && !(textOf(name).state === 'outdated' && isStoppedElsewhere.has(name)))
  const again = goOn.filter(([name]) => textOf(name).state === 'outdated')
  const counted = again.length === 0 ? null : await countAgain(env, tx, act, again.map(([name, { key, finding }]) => ({ key, digest: textOf(name).digest, rename: (content) => content, note: reasonOf(finding!.changes) })))
  const digests = new Map(counted?.counting.map(({ digest, ...key }) => [nameOf(key), digest]))
  const isRight = new Set(goOn.map(([name]) => name))
  const at = new Date(env.now())
  await putWatched(tx, [...said].map(([name, row]) => (isRight.has(name) ? { ...row, digest: digests.get(name) ?? row.digest, rightAt: at, finding: null, told: null, tables: rightWith(version) } : row)))
  await goOnElsewhere(tx, others, digests, counted?.version ?? null)
  const count = (is: string) => answers.filter((answer) => answer.is === is).length
  await record(env, tx, act, 'company_map.paper_changes_answered', { file: fileId, right: count('right'), again: count('again'), entries: isRight.size, version: counted?.version?.number ?? null })
  // whoever heard that an entry gives no answer hears that it does again
  const names = (userId: string) => paperNames(tx, [fileId], userId).then((all) => all.get(fileId) ?? null)
  await tellOfRepair(env, tx, { id: fileId, key: null, nameFor: names }, again.filter(([name]) => digests.has(name)).map(([, { key }]) => key), act.person.userId, at)
  return { paper: (await seenPapers(tx, act.viewer, paper)).papers[0]?.view ?? null, right: isRight.size, open: [...asked].filter((name) => !isRight.has(name)).length, version: counted?.version ?? null }
}
