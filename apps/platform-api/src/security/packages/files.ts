/** The lists of packages for others (SCN-4): one file in the CycloneDX format for a repository and version, or a ZIP with one for each. */
import type { Db, OrgTx } from '@nexgile/db'
import type { PackageEcosystem } from '@nexgile/shared/lock-packages'
import { ApiError } from '../../http/errors.ts'
import type { OpenRepositories } from '../findings/access.ts'
import { inOpenRepository } from '../findings/rows.ts'
import { cycloneDx, type ListedPlace } from './cyclonedx.ts'
import type { PackageRow } from './store.ts'
import { zipOf } from './zip-file.ts'

const BY = { name: 'Nexgile', version: '1' }

/** The list of one place; null when it was not read yet or is gone. */
async function listOf(tx: OrgTx, placeId: string): Promise<ListedPlace | null> {
  const [place] = await tx.named('security.packages_file_place')<{ repository: string; ref: string; commit: string; isCut: boolean }>`
    select r.full_name as repository, p.ref_name as ref, p.commit_sha as commit, p.is_cut as "isCut" from security_package_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null
    where p.org_id = ${tx.orgId} and p.id = ${placeId} and p.commit_sha is not null`
  if (!place) return null
  const files = await tx.named('security.packages_file_files')<{ id: string; path: string; ecosystem: PackageEcosystem; isWhole: boolean; isRead: boolean; needs: number[][] | null }>`
    select id, path, ecosystem, is_whole as "isWhole", problem is null as "isRead", needs from security_package_files where org_id = ${tx.orgId} and place_id = ${placeId} order by path`
  const rows = await tx.named('security.packages_file_rows')<PackageRow & { fileId: string }>`
    select k.file_id as "fileId", k.name, k.version, k.asks, k.is_direct as "isDirect", k.is_dev as "isDev", k.is_git as "isGit", k.git_commit as "gitCommit", to_jsonb(k.through) as through
    from security_package_files f join security_packages k on k.org_id = f.org_id and k.file_id = f.id where f.org_id = ${tx.orgId} and f.place_id = ${placeId}`
  const own = Map.groupBy(rows, ({ fileId }) => fileId)
  return { ...place, files: files.map(({ id, ...file }) => ({ ...file, packages: own.get(id) ?? [] })) }
}

/** `acme-shop-main.cdx.json`: no character that a system of files does not take. */
const nameOf = ({ repository, ref }: Pick<ListedPlace, 'repository' | 'ref'>): string => `${repository}-${ref}`.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[.-]+/, '').slice(0, 180)

export async function placeFile(db: Db, orgId: string, placeId: string, now: Date): Promise<{ body: string; fileName: string }> {
  const list = await db.withOrg(orgId, (tx) => listOf(tx, placeId), { name: 'security.packages_file' })
  if (!list) throw new ApiError('conflict', 'This version was not read yet.', { details: { reason: 'not_read' } })
  return { body: cycloneDx(list, { now, serial: crypto.randomUUID(), by: BY }), fileName: `${nameOf(list)}.cdx.json` }
}

/** The places that stand in the ZIP: the default branches, and with `isMarked` the marked versions too. */
export const placesToSend = (tx: OrgTx, open: OpenRepositories, isMarked: boolean): Promise<Array<{ id: string }>> => tx.named('security.packages_files_places')<{ id: string }>`
  select p.id from security_package_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null
  where p.org_id = ${tx.orgId} and p.commit_sha is not null and ${isMarked ? tx.fragment`true` : tx.fragment`p.kind = 'main'`} and ${inOpenRepository(tx, tx.fragment`p.repository_id`, open)} order by lower(r.full_name), r.id, p.kind, p.ref_name`

export function placesFile(db: Db, orgId: string, ids: readonly string[], now: Date): ReadableStream<Uint8Array> {
  const used = new Set<string>()
  async function* lists(): AsyncGenerator<{ name: string; text: string }> {
    for (const id of ids) {
      // Each in its own transaction: none stays open for as long as somebody loads a large file
      const list = await db.withOrg(orgId, (tx) => listOf(tx, id), { name: 'security.packages_file' })
      if (!list) continue
      const own = nameOf(list)
      let name = own
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${own}-${n}`
      used.add(name.toLowerCase())
      yield { name: `${name}.cdx.json`, text: cycloneDx(list, { now, serial: crypto.randomUUID(), by: BY }) }
    }
  }
  const pieces = zipOf(lists())
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await pieces.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    async cancel() {
      await pieces.return(undefined)
    },
  })
}
