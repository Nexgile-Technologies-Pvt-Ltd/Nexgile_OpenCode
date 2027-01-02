/**
 * A commit of the home comes into the map (USE-9): each file that changed since the last one waits as a draft, or beside what a person wrote. With one mistake nothing of the commit comes in, as for an
 * archive. The entries, and the commit up to which they have come in, are written in one transaction: whatever stops in between, a commit comes in once or not at all.
 */
import { archiveOf } from '@nexgile/agent-spec/as-file'
import { COMPANY_MAP_FILE_LIMITS as F, COMPANY_MAP_HOME_LIMITS as L, COMPANY_MAP_LIMITS as M, type CompanyMapKey } from '@nexgile/platform-client'
import { blobUpTo, gitBlobSha, type GitTreeEntry } from '../../../specs/repo-sync/git-host.ts'
import { nameOf } from '../../needs.ts'
import { record } from '../../service.ts'
import { countEntries, lockMap, readEntries } from '../../store.ts'
import { allMistakes, coming, look, type Filed, type Found } from '../bring-in.ts'
import { fileOf, isHead, isOfMap, keyOfPath, PACKAGE_FILE_BYTES, type FileMistake } from '../format.ts'
import { bringBack, keepThese, leaveThese } from '../kept.ts'
import { approvedFor } from '../out.ts'
import { byRepository, WHOLE } from './env.ts'
import { mistakesOf, Stopped } from './out-of-step.ts'
import type { Head, Look } from './run.ts'
import { putCommit, putFiles, readFiles, UNHEARD, type HomeFile } from './store.ts'

const AT_ONCE = 8
/** With so many new files it is worth knowing which of them the map itself wrote: they are not read. */
const WORTH_KNOWING = 100
const TRIES = 5
const LINK = '120000'

const wrong = (file: string, message: string): FileMistake => ({ file, line: null, column: null, field: '', message })

/** A few at a time, in their order. */
export async function allOf<T, Out>(ones: readonly T[], work: (one: T) => Promise<Out>): Promise<Out[]> {
  const out: Out[] = []
  let next = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < ones.length) { const at = next++; out[at] = await work(ones[at]!) } }))
  return out
}

export type Tree = ReadonlyMap<string, GitTreeEntry>
/** The files of the map in the folder of this commit, by their paths in it. */
export async function treeOf(at: Look, head: Head): Promise<Tree> {
  const known = at.trees.get(head.treeSha) ?? readTree(at, head)
  at.trees.set(head.treeSha, known)
  return known
}
async function readTree({ host, ref, home: { folder } }: Look, { treeSha }: Head): Promise<Tree> {
  const { entries, truncated } = await host.readTreeListing(ref, treeSha, folder === '' ? undefined : [folder])
  if (truncated) throw new Stopped({ code: 'repository_too_large' })
  const start = folder === '' ? '' : `${folder}/`
  return new Map(entries.flatMap((one) => { const path = one.path.slice(start.length); return one.type !== 'tree' && one.path.startsWith(start) && isOfMap(path) ? [[path, one] as const] : [] }))
}

/** Of files that are new here, the entries of those that the map itself would write in just these bytes. */
async function ownOnes({ env, orgId }: Look, changed: ReadonlyMap<string, string>): Promise<Map<string, { key: CompanyMapKey; digest: string }>> {
  const entries = await env.db.withOrg(orgId, (tx) => approvedFor(tx, WHOLE), { name: 'company_map_home.own_files' })
  const wanted = entries.filter((entry) => changed.has(fileOf(entry)))
  const written = await env.files.place(wanted.map((entry) => ({ path: fileOf(entry), entry })), null)
  return new Map(wanted.flatMap((entry) => { const path = fileOf(entry); return gitBlobSha(written.get(path)!) === changed.get(path) ? [[path, { key: { kind: entry.kind, id: entry.id }, digest: entry.digest }] as const] : [] }))
}

/** What was there before the last commit says whether an old text is meant: somebody who brings back what once was approved wants that, and a file that nobody has touched does not. */
function isMeant(one: Filed, before: HomeFile | undefined): boolean {
  return one.becomes === 'older' && before?.digest !== undefined && before.digest !== null && before.digest !== one.digest && !before.sent.includes(one.digest)
}

/** `unheard`: files that are as they were, and are news all the same (store.ts). */
export async function comeIn(at: Look, head: Head, unheard: ReadonlySet<string>): Promise<void> {
  const { env, orgId, host, ref } = at
  const before = await at.inOrg('company_map_home.files', readFiles)
  const there = await treeOf(at, head)
  const changed = new Map([...there].flatMap(([path, { sha }]) => (before.get(path)?.blob === sha && !unheard.has(path) ? [] : [[path, sha] as const])))
  const gone = [...before.keys()].filter((path) => !there.has(path))
  const keysThere = new Set([...there.keys()].flatMap((path) => { const key = keyOfPath(path); return key ? [nameOf(key)] : [] }))
  const goneKeys = gone.flatMap((path) => { const key = before.get(path)!.key; return key && !keysThere.has(nameOf(key)) ? [key] : [] })
  if (there.size === 0 && before.size > 0) {
    // a folder that was moved or deleted in one go. One that is empty because the map is has no entry that counts
    const rows = await at.inOrg('company_map_home.still_there', (tx) => readEntries(tx, goneKeys))
    if (rows.some((row) => !row.removed)) throw new Stopped({ code: 'folder_gone', commit: head.commitSha })
  }

  const own = changed.size > WORTH_KNOWING ? await ownOnes(at, changed) : new Map<string, { key: CompanyMapKey; digest: string }>()
  const toRead = [...changed.keys()].filter((path) => !own.has(path) && !isHead(path))
  // one that is too large by itself is a mistake with its name, and is not read to its end
  const size = toRead.reduce((sum, path) => sum + Math.min(there.get(path)!.size ?? 0, PACKAGE_FILE_BYTES), 0)
  if (toRead.length > L.files || size > F.unpackedBytes) throw new Stopped({ code: 'too_many', commit: head.commitSha, total: toRead.length })
  // the head says to which area the others belong, so it is read with them
  const heads = changed.size + gone.length > 0 ? [...there.keys()].filter(isHead) : []

  const mistakes: FileMistake[] = []
  const names = new Map<string, string>()
  for (const path of there.keys()) { const key = keyOfPath(path); if (!key) continue; const twin = names.get(nameOf(key)); if (twin !== undefined) mistakes.push(wrong(path, `"${twin}" is there as well. The two are one file.`)); else names.set(nameOf(key), path) }
  const bytes = new Map<string, Uint8Array>()
  await allOf([...heads, ...toRead], async (path) => {
    const { sha, mode, type } = there.get(path)!
    if (type !== 'blob' || mode === LINK) { mistakes.push(wrong(path, 'This is a link and no file.')); return }
    const read = await blobUpTo(host, ref, sha, PACKAGE_FILE_BYTES)
    if (read) bytes.set(path, read)
    else mistakes.push(wrong(path, 'This file is larger than 1 MB.'))
  })
  const archive = archiveOf(new Map([...bytes].sort(([left], [right]) => (left < right ? -1 : 1))), 'tar.gz')
  const read = bytes.size > 0 ? await env.files.read(archive) : { entries: [], mistakes: [], others: [], hasHead: false, areas: {} }
  const by = byRepository(orgId)
  const areaOf = (key: CompanyMapKey): string | null => read.areas[nameOf(key)] ?? null

  for (let tries = 0; tries < TRIES; tries++) {
    const found = await at.inOrg('company_map_home.look', (tx) => look(tx, by, read, false))
    for (const one of found.filed) { bringBack(one); if (isMeant(one, before.get(one.file))) one.again = true }
    const all = [...mistakes, ...(await allMistakes(env, archive, read, found))].sort((left, right) => (left.file === right.file ? (left.line ?? 0) - (right.line ?? 0) : left.file < right.file ? -1 : 1))
    if (all.length > 0) throw mistakesOf(head.commitSha, all)
    const files = filesNow({ there, before, own, found, areaOf, isAreasKnown: changed.size + gone.length > 0 })
    const isIn = await at.inOrg('company_map_home.come_in', async (tx) => {
      await at.assertMine(tx)
      const map = await lockMap(tx)
      // somebody wrote in the map since it was compared
      if (map.changes !== found.changes) return false
      const news = coming(found).filter(({ becomes }) => becomes === 'new').length
      if (news > 0 && (await countEntries(tx)) + news > M.entries) throw new Stopped({ code: 'map_full', commit: head.commitSha })
      await keepThese(env, tx, map, by, WHOLE, found)
      if (goneKeys.length > 0) await leaveThese(env, tx, await lockMap(tx), by, (await readEntries(tx, goneKeys)).filter((row) => !row.removed))
      await putFiles(tx, files, gone)
      await putCommit(tx, head.commitSha, new Date(env.now()))
      if (found.filed.length + goneKeys.length > 0) await record(env, tx, by.doer, 'company_map.home_read', { commit: head.commitSha, files: found.filed.length, gone: goneKeys.length })
      return true
    })
    if (isIn) return
  }
  // people write in it all the time: the next look tries again
  throw new Stopped({ code: 'not_answering' })
}

/** What is known of each file whose row is another one now. */
function filesNow({ there, before, own, found, areaOf, isAreasKnown }: { there: Tree; before: ReadonlyMap<string, HomeFile>; own: ReadonlyMap<string, { key: CompanyMapKey; digest: string }>; found: Found; areaOf: (key: CompanyMapKey) => string | null; isAreasKnown: boolean }): HomeFile[] {
  const filed = new Map(found.filed.map((one) => [one.file, one]))
  const files: HomeFile[] = []
  for (const [path, { sha: blob }] of there) {
    const old = before.get(path)
    if (isHead(path)) { if (old?.blob !== blob) files.push({ path, blob, key: null, digest: null, area: null, sent: [] }); continue }
    const one = filed.get(path)
    const now = one ? { key: { kind: one.kind, id: one.id }, digest: one.digest } : own.get(path) ?? (old && { key: old.key!, digest: old.digest! })
    if (!now) continue
    const area = isAreasKnown ? areaOf(now.key) : old?.area ?? null
    // what the platform wrote before is no news any more once it is there
    const at = old ? old.sent.indexOf(now.digest) : -1
    const sent = one?.becomes === 'out' ? [UNHEARD] : old ? old.sent.slice(at + 1).filter((digest) => !one || digest !== UNHEARD) : []
    if (old?.blob !== blob || old.area !== area || sent.join() !== old.sent.join()) files.push({ path, blob, ...now, area, sent })
  }
  return files
}
