/**
 * What people approved on the page goes into the home of the map as a pull request (USE-9). There is one at a time, and as long as it is open and only the platform has written on its branch, more goes
 * onto it. Nobody here merges it. An entry of which the file waits for a person is in none: two changes of one entry never pass each other in silence.
 *
 * Each step is written down before it is done, so that a program that goes on after another one stopped finds the branch, the commit and the pull request of that one, and makes no second.
 */
import { wordsOf } from '@nexgile/agent-spec/files'
import { type CompanyMapKey } from '@nexgile/platform-client'
import { gitBlobSha } from '../../../specs/repo-sync/git-host.ts'
import { branchToContinue } from '../../../specs/repo-sync/open-branch.ts'
import { commitOn, freeName } from '../../../studio/git/commit.ts'
import { inFolder } from '../../../studio/git/folder.ts'
import { nameOf } from '../../needs.ts'
import { record } from '../../service.ts'
import { keyOfRow, readEntries, readHead, readTexts } from '../../store.ts'
import { EVERYTHING } from '../../access.ts'
import { ITSELF } from '../../watch/look.ts'
import { fileOf, HEAD, isHead, PACKAGE_FILE_BYTES, type InPlace } from '../format.ts'
import { isOfCode, isOpenWithCode } from '../kept.ts'
import { approvedFor, type ApprovedFile } from '../out.ts'
import { allOf, treeOf, type Tree } from './come-in.ts'
import { WHOLE } from './env.ts'
import type { Head, Look } from './run.ts'
import { areasOfFiles, differences, putFiles, putRequest, readFiles, type HomeFile, type HomeRequest } from './store.ts'

export const HOME_BRANCH = 'nexgile/company-map'
/** Entries that the text of a pull request names. */
const NAMED = 100

/** What the folder has to say that it does not. */
interface Wanted {
  /** The number of the last write of the map that is in it. */
  changes: number
  /** By their path in the folder. Null: the file goes. */
  files: Map<string, Uint8Array | null>
  entries: { written: ApprovedFile[]; out: CompanyMapKey[] }
  /** The rows of the files, to remember what the platform wrote. */
  rows: ReadonlyMap<string, HomeFile>
}

async function wantedNow(at: Look, tree: Tree): Promise<Wanted> {
  const { env, host, ref } = at
  const read = await at.inOrg('company_map_home.wanted', async (tx) => {
    const { changes } = await readHead(tx)
    const { texts, files } = await differences(tx)
    const keys = texts.map(({ key }) => key)
    const counted = new Map((await readTexts(tx, EVERYTHING, { keys })).map((text) => [nameOf({ kind: text.kind, id: text.content.id }), text]))
    // what waits for somebody is left as it is
    const open = new Set((await readEntries(tx, keys)).filter((row) => { const text = counted.get(nameOf(keyOfRow(row))); return text && isOpenWithCode(row, text) }).map((row) => nameOf(keyOfRow(row))))
    const closed = texts.filter(({ key }) => !open.has(nameOf(key)))
    const removed = new Map((await readEntries(tx, files.map(({ key }) => key!))).map((row) => [nameOf(keyOfRow(row)), row]))
    return {
      changes, texts: closed, out: files.filter(({ key }) => !isOfCode(removed.get(nameOf(key!))!)), written: await approvedFor(tx, WHOLE, closed.map(({ key }) => key)), areas: await areasOfFiles(tx), rows: await readFiles(tx),
    }
  })
  const blob = async (path: string): Promise<Uint8Array | undefined> => (tree.has(path) ? host.readBlob(ref, tree.get(path)!.sha) : undefined)
  const pathOf = new Map(read.texts.map(({ key, file }) => [nameOf(key), file?.path ?? fileOf(key)]))
  const files = await allOf(read.written, async (entry): Promise<InPlace> => { const path = pathOf.get(nameOf(entry))!; const before = await blob(path); return { path, entry, ...(before && { before }) } })

  // the head says what the map says about areas: nobody has to approve that, and it is set on the page
  const out = new Set(read.out.map(({ key }) => nameOf(key!)))
  const areas = new Map(read.areas.filter((one) => !out.has(nameOf(one))).map(({ kind, id, area }) => [nameOf({ kind, id }), { kind, id, area }]))
  for (const { kind, id, area } of read.written) areas.set(nameOf({ kind, id }), { kind, id, area })
  const path = [...tree.keys()].find(isHead) ?? HEAD
  const withFile = new Set(read.areas.map(nameOf))
  const isOther = read.areas.some((one) => (out.has(nameOf(one)) ? one.says !== null : one.area !== one.says)) || read.written.some((one) => one.area !== null && !withFile.has(nameOf(one)))
  const before = isOther ? await blob(path) : undefined
  const head = isOther || (files.length > 0 && !tree.has(path)) ? { path, areas: [...areas.values()], ...(before && { before }) } : null
  const written: Map<string, Uint8Array | null> = files.length > 0 || head ? await env.files.place(files, head) : new Map()
  for (const { path: gone } of read.out) written.set(gone, null)
  for (const [path, bytes] of written) if (bytes ? tree.get(path)?.sha === gitBlobSha(bytes) : !tree.has(path)) written.delete(path)
  return { changes: read.changes, files: written, entries: { written: read.written.filter((one) => written.has(pathOf.get(nameOf(one))!)), out: read.out.flatMap(({ key, path: gone }) => (written.has(gone) ? [key!] : [])) }, rows: read.rows }
}

const shasOf = (files: ReadonlyMap<string, Uint8Array | null>): Record<string, string | null> => Object.fromEntries([...files].map(([path, bytes]) => [path, bytes && gitBlobSha(bytes)]))
/** It stays right while more goes onto it. */
const TITLE = 'Company map: what people approved'
const digestOf = (shas: Record<string, string | null>): string => new Bun.CryptoHasher('sha256').update(JSON.stringify(Object.entries(shas).sort(([left], [right]) => (left < right ? -1 : 1)))).digest('hex')

function textOf({ entries: { written, out }, rows }: Wanted, mapUrl: string): { message: string; title: string; body: string } {
  const isThere = new Set([...rows.values()].flatMap(({ key }) => (key ? [nameOf(key)] : [])))
  const lines = [...written.map((one) => `- \`${nameOf(one)}\`: ${isThere.has(nameOf(one)) ? 'says something else now' : 'is new here'}`), ...out.map((key) => `- \`${nameOf(key)}\`: was taken out of the map`)].sort()
  const many = lines.length
  return {
    message: many === 0 ? 'Company map: areas' : `Company map: ${many === 1 ? '1 entry' : `${many} entries`}`,
    title: TITLE,
    body: [
      `This repository is the home of the [company map](${mapUrl}), and people approved this on its page:`,
      lines.length > 0 ? [...lines.slice(0, NAMED), ...(lines.length > NAMED ? [`- and ${lines.length - NAMED} more`] : [])].join('\n') : '- Entries belong to another area.',
      'It counts already. Merge this, so that the files say the same. Is something wrong, change it in the map: this pull request follows as long as it is open and nobody else pushes to its branch.',
    ].join('\n\n'),
  }
}

/** Brings the pull request to what the map says now. Answers the number of the last write that is in it. */
export async function bringRequest(at: Look, head: Head): Promise<number> {
  const { env, host, ref, home } = at
  const tree = await treeOf(at, head)
  const wanted = await wantedNow(at, tree)
  const shas = shasOf(wanted.files)
  const wants = digestOf(shas)
  const save: Save = (request) => at.inOrg('company_map_home.request', async (tx) => { await at.assertMine(tx); await putRequest(tx, request); return request })
  const place = { host, ref, provider: at.provider, folder: home.folder }

  let { request, its } = await nowAtHost(at, save)
  if (request?.isTakenOver && request.state === 'open') return wanted.changes

  if (wanted.files.size === 0) {
    if (request && its) await giveUp(at, request, its, save)
    return wanted.changes
  }
  // somebody closed just this one: they do not want it, and the page says that the two are different
  if (request?.state === 'closed' && request.wants === wants) return wanted.changes

  if (request?.state === 'open' && its) {
    const files = [...wanted.files].map(([path, bytes]) => ({ path: inFolder(home.folder, path), content: bytes ?? '' }))
    const roots = home.folder === '' ? [] : [home.folder]
    if (!(await branchToContinue(host, ref, { branch: request.branch, commitSha: its.commitSha, prNumber: request.number! }, { ...head, branch: home.branch }, files, roots, (call) => call()))) {
      // the branch of the home changed the same files since: another one begins where it is now
      request = await giveUp(at, request, its, save)
      its = null
    }
  }
  const isOpen = request !== null && (request.state === 'open' || request.state === 'making')
  if (request?.state === 'closed') {
    // what the next one says has all of it
    const left = await host.getBranchHead(ref, request.branch)
    if (left && left.commitSha === request.commit) await at.change(() => host.deleteBranch(ref, request!.branch, left.commitSha))
  }
  let now: HomeRequest = isOpen ? { ...request!, wants, entries: 0 } : { state: 'making', branch: await freeName(place, HOME_BRANCH), commit: null, before: null, files: {}, number: null, url: null, wants, entries: 0, isTakenOver: false }
  now.entries = wanted.entries.written.length + wanted.entries.out.length

  // what an earlier commit of it changed and nobody wants any more is again as on the branch of the home
  const onIt = its ? await treeOf(at, its) : tree
  const target = new Map<string, string | null>([...Object.keys(now.files).map((path) => [path, tree.get(path)?.sha ?? null] as const), ...Object.entries(shas)])
  const other = [...target].filter(([path, sha]) => (onIt.get(path)?.sha ?? null) !== sha)
  const { message, title, body } = textOf(wanted, at.mapUrl)
  if (other.length > 0 || !its) {
    const texts = new Map<string, string>()
    for (const [path, sha] of other) if (sha !== null) texts.set(path, wordsOf(wanted.files.get(path) ?? (await host.readBlob(ref, sha))))
    now = await at.inOrg('company_map_home.request', async (tx) => {
      await at.assertMine(tx)
      const next = { ...now, commit: null, before: its?.commitSha ?? null, files: Object.fromEntries(target) }
      await putRequest(tx, next)
      // merging it is no change by somebody
      const digests = new Map(wanted.entries.written.map((one) => [nameOf(one), one.digest]))
      await putFiles(tx, [...wanted.rows.values()].flatMap((row) => { const digest = row.key && digests.get(nameOf(row.key)); return digest && !row.sent.includes(digest) ? [{ ...row, sent: [...row.sent, digest] }] : [] }), [])
      return next
    })
    const onto = its
    its = { commitSha: await at.change(() => commitOn(place, { branch: now.branch, isThere: onto !== null, parentSha: (onto ?? head).commitSha, texts, gone: other.flatMap(([path, sha]) => (sha === null ? [path] : [])), message })), treeSha: '' }
  }
  // its commit stays unsaid until all the rest is done as well: who goes on after a program that stopped sees that
  if (now.commit === null || now.number === null) {
    const isNew = now.number === null
    const made = now.number === null ? await host.findOpenPullRequest(ref, now.branch, home.branch) : { number: now.number, url: now.url! }
    if (made) await at.change(() => host.updatePullRequestBody(ref, made.number, body))
    const { number, url } = made ?? (await at.change(() => host.openPullRequest(ref, { head: now.branch, base: home.branch, title, body })))
    now = { ...now, commit: its.commitSha, state: 'open', number, url }
    await at.inOrg('company_map_home.request', async (tx) => {
      await at.assertMine(tx)
      await putRequest(tx, now)
      await record(env, tx, ITSELF, 'company_map.home_pull_request', { number, entries: now.entries, isNew })
    })
  } else if (request?.wants !== wants || request.entries !== now.entries) await save(now)
  return wanted.changes
}

type Save = (request: HomeRequest) => Promise<HomeRequest>

/** Nobody needs it any more, and nobody but the platform has written in it. */
async function giveUp(at: Look, request: HomeRequest, its: Head, save: Save): Promise<HomeRequest> {
  const { host, ref } = at
  if (request.number !== null) await at.change(() => host.closePullRequest(ref, request.number!))
  await at.change(() => host.deleteBranch(ref, request.branch, its.commitSha))
  return save({ ...request, state: 'done' })
}

/** What became of it at its host since the last look. `its`: the newest commit of its branch, when it goes on. */
async function nowAtHost(at: Look, save: Save): Promise<{ request: HomeRequest | null; its: Head | null }> {
  const { host, ref, home, home: { request } } = at
  if (!request || (request.state !== 'open' && request.state !== 'making')) return { request, its: null }
  const its = await host.getBranchHead(ref, request.branch)
  const isOurs = its !== null && (its.commitSha === request.commit || (request.commit === null && (its.commitSha === request.before || (await saysAll(at, its, request.files)))))
  if (request.number !== null) {
    const state = host.readPullRequest ? (await host.readPullRequest(ref, request.number))?.state ?? 'closed' : (await host.findOpenPullRequest(ref, request.branch, home.branch)) ? 'open' : 'closed'
    // without its branch nothing of it is left
    if (state !== 'open' || !its) {
      if (state === 'merged' && isOurs) await at.change(() => host.deleteBranch(ref, request.branch, its!.commitSha))
      return { request: await save({ ...request, state: state === 'open' ? 'closed' : state }), its: null }
    }
    if (!isOurs) return { request: await save({ ...request, isTakenOver: true }), its }
  } else if (its && !isOurs) {
    // a branch of somebody else with the same name, made between our look and our commit
    return { request: await save({ ...request, branch: await freeName({ host, ref }, HOME_BRANCH), before: null, files: {} }), its: null }
  }
  return { request, its }
}

/** A commit that was in the making when the program before this one stopped. */
async function saysAll(at: Look, its: Head, files: HomeRequest['files']): Promise<boolean> {
  const tree = await treeOf(at, its)
  return Object.keys(files).length > 0 && Object.entries(files).every(([path, sha]) => (tree.get(path)?.sha ?? null) === sha)
}
