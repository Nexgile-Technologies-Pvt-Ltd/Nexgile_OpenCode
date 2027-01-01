/**
 * "Repair" on the page "Are we affected?" (SCN-4): one thread and one pull request for each repository, one after the other like every group (SCN-3). What is
 * repaired stands in the list of findings, where its state and its history are: a weakness that the open database knows is there already, and one that only a
 * person spoke of is written there now, in their name.
 */
import type { OrgTx } from '@nexgile/db'
import type { RepairPackagesBody } from '@nexgile/platform-client'
import { isWeak, purlType } from '@nexgile/shared/package-versions'
import { ApiError } from '../../http/errors.ts'
import { type Group, groupOfPackage, type Groupable } from '../batches/groups.ts'
import { type BatchesEnv, startGroup } from '../batches/run.ts'
import { groupable, openBatchOf } from '../batches/store.ts'
import type { OpenRepositories } from '../findings/access.ts'
import { addFindings } from '../findings/index.ts'
import type { FindingActor } from '../findings/types.ts'
import { findingsOfHits, type Found, groupKeyOf, type Hit, look, repairableOf } from './answer.ts'
import { advisoryUrl, BY_PERSON, severityOf, weakOf } from './look.ts'

/** Starts the repair of what the answer shows; answers the id of the start. Whoever presses twice gets the one that is there. */
export function repairPackages(env: BatchesEnv, orgId: string, actor: FindingActor, open: OpenRepositories, { q, repositoryIds, note }: RepairPackagesBody): Promise<string> {
  return startGroup(env, orgId, actor, note ?? null, async (tx) => {
    const found = await look(tx, q)
    if (found.asked.kind === 'unclear') throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.q', message: 'is no package with a range of versions, and no number of a weakness' }] })
    const wanted = repositoryIds && new Set(repositoryIds.map((id) => id.toLowerCase()))
    const mine = found.hits.filter(({ repository }) => (open.ids === null || open.ids.includes(repository.id)) && (!wanted || wanted.has(repository.id)))
    const finding = await findingsOfHits(tx, mine, found.weaknesses)
    const hits = repairableOf(found, mine, finding)
    const keys = [...new Set(hits.map(groupKeyOf))].sort()
    const key = keys[0]
    if (key === undefined) {
      const theirs = mine[0] && (await openBatchOf(tx, groupKeyOf(mine[0])))
      return theirs ? { batchId: theirs } : null
    }
    await writeDown(env, tx, actor, found, hits)
    const isHit = new Map(hits.map((hit) => [`${hit.repository.id}\0${groupKeyOf(hit)}`, hit]))
    const ids = new Set(found.weaknesses.flatMap((one) => one.ids))
    const free = (await groupable(tx, open, undefined, keys)).filter((one) => isHit.has(`${one.repository.id}\0${one.groupKey}`) && (!one.advisories?.length || one.advisories.some((id) => ids.has(id))))
    if (free.length === 0) {
      const theirs = await openBatchOf(tx, key)
      return theirs ? { batchId: theirs } : null
    }
    return { group: groupOf(key, free, isHit) }
  })
}

/** One pull request for each repository: the package in all of its files, raised to the version that the answer names. */
function groupOf(key: string, free: readonly Groupable[], hits: ReadonlyMap<string, Hit>): Group {
  const target = (one: Groupable): string | null => hits.get(`${one.repository.id}\0${one.groupKey}`)!.fixedIn
  return groupOfPackage(key, free.map((one) => ({ ...one, fixes: target(one) === null ? one.fixes : [target(one)!] })))
}

/**
 * What no finding says yet: the package was named by a person, or the database was read after the last look at this repository. A weakness is only written down
 * where it holds.
 */
async function writeDown(env: BatchesEnv, tx: OrgTx, actor: FindingActor, { asked, weaknesses }: Found, hits: readonly Hit[]): Promise<void> {
  const finding = await findingsOfHits(tx, hits, weaknesses)
  const isWritten = (hit: Hit): boolean => ['new', 'confirmed', 'in_repair'].includes(finding(hit)?.state ?? '')
  const entries = hits.filter((hit) => !isWritten(hit)).map((hit) => ({ hit, weakness: weaknesses.find((one) => hit.rows.some((row) => weakOf(one, row).some((weak) => isWeak(row.ecosystem, row.version, weak) === true))) ?? null }))
  for (const own of Map.groupBy(entries, ({ hit, weakness }) => `${hit.repository.id}\0${weakness !== null}`).values()) {
    const { hit: { repository, place }, weakness: known } = own[0]!
    await addFindings(tx, { ...env.findings, tell: async () => undefined }, actor, {
      repositoryId: repository.id, branch: place.name, seenAt: new Date(env.now()), source: known ? { kind: 'advisory', name: 'advisory' } : { kind: 'person', name: 'person' }, whole: null,
      findings: own.flatMap(({ hit, weakness }) =>
        [...Map.groupBy(hit.rows, ({ path }) => path)].map(([path, rows]) => ({
          area: 'security', kind: 'vulnerable_dependency', rule: weakness?.id ?? null, key: `${hit.ecosystem}:${hit.name}:${path}:${weakness?.id ?? BY_PERSON}`.slice(0, 500), severity: weakness ? severityOf(weakness) : ('high' as const), confidence: 'sure' as const,
          title: weakness ? `${hit.name}: ${weakness.summary || 'a known weakness'}` : `${hit.name}: versions that are not to be used any more`,
          description: weakness ? null : `Somebody asked for ${asked.kind === 'package' ? asked.name : hit.name} in versions that are affected, and had it repaired. The project has ${[...new Set(rows.map(({ version }) => version))].join(', ')}.`,
          path, dependency: { ecosystem: purlType(hit.ecosystem), name: hit.name, version: rows[0]!.version, fixedIn: hit.fixedIn }, advisories: weakness?.ids.slice(0, 20) ?? [], url: weakness ? advisoryUrl(weakness.id) : null,
        })),
      ),
    })
  }
}
