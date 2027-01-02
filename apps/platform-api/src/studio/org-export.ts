/**
 * What an organisation has made in Studio, in its export (OPS-07), as the files that other programs take: a company that leaves goes on with
 * them in an installation of its own, in a Runtime, or with the kit. `tables/studio_….jsonl` has every version and every decision, but out of rows
 * nobody makes an agent without writing a program first.
 *
 * In `studio/` of the archive are, for each project that whoever asked may open: its newest version as the file of "Save as a file" (FLW-8), the signed
 * file of each of its releases, and its test sets; the public keys of the signatures; and of the library the skills, the judges and the decision tables
 * that projects can take. `projects.json` says what belongs together, and why something is not there.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioSetTests } from '@nexgile/platform-client'
import { archiveOf } from '@nexgile/agent-spec/as-file'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { inJsonLines } from '@nexgile/agent-spec/make-tests'
import { asWhoAsked } from '../privacy/export-tables.ts'
import { safeSegment, type ExportPartContext } from '../privacy/index.ts'
import * as tables from './decision-tables/store.ts'
import { pathOf as tablePath } from './decision-tables/reading.ts'
import { pathOf as judgePath, readJudge, scriptOf } from './judges/file.ts'
import * as judges from './judges/store.ts'
import { readFiles } from './projects/store.ts'
import { packageReading } from './reading/index.ts'
import { readArchive } from './releases/store.ts'
import { savedCases } from './tests/runs/store.ts'
import * as texts from './texts/store.ts'

export const STUDIO_FILES_EXPORT_PART = 'studio-files'
/** The signed files are beside the rows, and an export with more than 5 GB fails. So many bytes of them go along: of each project its newest one first. */
export const MOST_RELEASE_BYTES = 1024 ** 3
/** A name of a folder, so that whoever unpacks the archive on Windows stays below the longest path there. */
const LONGEST_NAME = 60
/** Cases of a test set in one piece of its file. */
const CASES_AT_ONCE = 200

interface ProjectOfExport {
  id: string
  title: string
  branchOf: string | null
  branchName: string | null
}
interface ReleaseOfExport {
  id: string
  projectId: string
  package: string
  version: string
  state: 'published' | 'taken_back' | 'replaced'
  forTests: boolean
  publishedAt: Date
  bytes: number
  key: string
}
interface SavedRelease {
  version: string
  state: ReleaseOfExport['state']
  forTests: boolean
  publishedAt: string
  /** Null: not here, because all signed files together are too large. Studio has it on the page of the release. */
  file: string | null
  signedWith: string | null
}
interface SavedProject {
  id: string
  title: string
  branch?: string
  version: number
  /** Null: `why` says why there is none. */
  file: string | null
  why?: string
  releases: SavedRelease[]
  testSets: Array<{ title: string; cases: number; file: string }>
}

/** Names in one folder of the archive, each once, also where capitals do not count. */
class Names {
  private readonly taken = new Set<string>()
  next(words: string, otherwise: string, end = ''): string {
    const plain = safeSegment(words.normalize('NFKD').replace(/\p{M}/gu, '')).slice(0, LONGEST_NAME).replace(/^[_.]+|[_.]+$/g, '')
    const name = plain === '' ? otherwise : plain
    for (let n = 1; ; n++) {
      const one = `${name}${n === 1 ? '' : `-${n}`}${end}`
      if (this.taken.has(one.toLowerCase())) continue
      this.taken.add(one.toLowerCase())
      return one
    }
  }
}

const README = `What your organisation has made in Studio, as files

projects.json     which project is in which folder, and why something is not here
projects/         a folder for each project:
  <name>-<version>-v<n>.zip    its newest version. Studio takes it in under "New project", "A file", and
                               "nexgile-agents check <folder>" of the kit reads it when it is unpacked
  releases/                    each release as it was signed. A Runtime installs it without Studio
  test-sets/                   the cases that your people have settled. Studio takes them in under "Test sets"
  branches/                    the same for each branch of the project
signing-keys/     the public keys with which a Runtime proves your releases ("releases", "keys" in its settings)
library/          what all projects could take:
  skills/                      Studio takes each of them in under "Skills", "Take in a zip"
  judges/, scripts/,           put a file at the same place in a package, and a project has it
  ontology/rules/

Older versions, and who decided what and when, are in "tables", one file for each table. Not here are the keys and passwords of
your connections, because Studio never has them, and private keys.
docs/cloud/leaving.md says step by step how you go on with this.
`

const noLonger = (ctx: ExportPartContext): void => {
  if (ctx.signal.aborted) throw new Error('the job was taken over')
}

export async function studioFilesPart(ctx: ExportPartContext, mostReleaseBytes = MOST_RELEASE_BYTES): Promise<void> {
  const orgId = ctx.orgId
  if (!orgId) return
  const inOrg = <T>(work: (tx: OrgTx) => Promise<T>): Promise<T> => ctx.db.withOrg(orgId, work, { name: 'studio.org_export', ...asWhoAsked(ctx) })
  const { projects, releases, keys } = await inOrg(async (tx) => ({
    // a project before its branches, and a branch whose project somebody deleted is gone with it
    projects: await tx.named('studio.org_export.projects')<ProjectOfExport>`
      select p.id, p.title, p.branch_of as "branchOf", p.branch_name as "branchName" from studio_projects p
      where p.org_id = ${tx.orgId} and p.deleted_at is null order by p.branch_of nulls first, lower(p.title), p.id`,
    releases: await tx.named('studio.org_export.releases')<ReleaseOfExport>`
      select r.id, r.project_id as "projectId", r.package, r.version, r.state, r.for_tests as "forTests", r.published_at as "publishedAt", r.file_bytes as bytes, r.signed_with as key
      from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
      where r.org_id = ${tx.orgId} and r.published_at is not null and r.file_bytes is not null
      order by row_number() over (partition by r.project_id order by (r.state = 'published') desc, r.published_at desc, r.id desc) > 1, r.published_at desc, r.id desc`,
    keys: await tx.named('studio.org_export.keys')<{ id: string; name: string; publicKey: string }>`
      select id, name, public_key as "publicKey" from studio_signing_keys where org_id = ${tx.orgId} order by created_at, id`,
  }))
  const shelf = await writeLibrary(ctx, inOrg)
  if (projects.length + keys.length + shelf === 0) return

  const keyFiles = new Map<string, string>()
  const keyNames = new Names()
  for (const key of keys) {
    const path = `signing-keys/${keyNames.next(key.name, 'key', '.pub')}`
    ctx.archive.addText(`studio/${path}`, `${key.publicKey.trim()}\n`)
    keyFiles.set(key.id, path)
  }

  let room = mostReleaseBytes
  const goAlong = new Set(releases.flatMap(({ id, bytes }) => (bytes <= room ? ((room -= bytes), [id]) : [])))
  const folders = new Map<string, string>()
  const [main, branches] = [new Names(), new Map<string, Names>()]
  const saved: SavedProject[] = []
  for (const project of projects) {
    noLonger(ctx)
    const above = project.branchOf === null ? undefined : folders.get(project.branchOf)
    let folder: string
    if (above === undefined) folder = `projects/${main.next(project.title, 'project')}`
    else {
      const names = branches.get(above) ?? new Names()
      branches.set(above, names)
      folder = `${above}/branches/${names.next(project.branchName ?? '', 'branch')}`
    }
    folders.set(project.id, folder)
    const one = await writeProject(ctx, inOrg, project, folder)
    // somebody deleted it meanwhile
    if (!one) continue
    const names = new Names()
    const own = releases.filter(({ projectId }) => projectId === project.id)
    for (const release of own.toSorted((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime())) {
      noLonger(ctx)
      const archive = goAlong.has(release.id) ? await inOrg((tx) => readArchive(tx, release.id)) : null
      const file = archive && `${folder}/releases/${names.next(`${release.package}-${release.version}`, 'release', '.release.tar.gz')}`
      if (archive && file) ctx.archive.addBytes(`studio/${file}`, archive)
      one.releases.push({ version: release.version, state: release.state, forTests: release.forTests, publishedAt: release.publishedAt.toISOString(), file, signedWith: keyFiles.get(release.key) ?? null })
    }
    saved.push(one)
  }

  const [without, left] = [saved.filter(({ file }) => file === null).length, releases.length - goAlong.size]
  if (without > 0) ctx.note('studioProjects', `projects of Studio without a file: ${without}. studio/projects.json says why, and their rows are in tables/studio_files.jsonl`)
  if (left > 0) ctx.note('studioReleases', `signed files of releases that are not here because all of them together are too large: ${left}. Each is on the page of its release`)
  ctx.archive.addRedactedJson('studio/projects.json', { projects: saved })
  ctx.archive.addText('studio/README.txt', README)
  ctx.count('studioProjects', saved.length - without)
  ctx.count('studioReleases', saved.reduce((sum, { releases: own }) => sum + own.filter(({ file }) => file !== null).length, 0))
  ctx.count('studioTestSets', saved.reduce((sum, { testSets }) => sum + testSets.length, 0))
  ctx.count('studioLibrary', shelf)
}

type InOrg = <T>(work: (tx: OrgTx) => Promise<T>) => Promise<T>

async function writeProject(ctx: ExportPartContext, inOrg: InOrg, { id, title, branchName }: ProjectOfExport, folder: string): Promise<SavedProject | null> {
  const read = await inOrg(async (tx) => {
    const [row] = await tx.named('studio.org_export.version')<{ version: number }>`select version from studio_projects where org_id = ${tx.orgId} and id = ${id} and deleted_at is null`
    if (!row) return null
    // a set that is still on its way from a Runtime is not whole
    const sets = await tx.named('studio.org_export.sets')<{ id: string; title: string; kind: StudioSetTests['kind']; tested: string }>`
      select id, title, tests_kind as kind, tests_id as tested from studio_test_sets where org_id = ${tx.orgId} and project_id = ${id} and is_whole order by created_at, id`
    return { version: row.version, files: await readFiles(tx, id, row.version, null, { notes: true }), sets }
  })
  if (!read) return null
  const { version, files, sets } = read
  const one: SavedProject = { id, title, ...(branchName !== null && { branch: branchName }), version, file: null, releases: [], testSets: [] }
  // no connection is held while the files are packed
  const packed = await packageReading().asFile({ files: files.map(({ path, content }) => [path, content]), as: 'zip' })
  if (packed?.ok) {
    one.file = `${folder}/${[safeSegment(packed.name ?? 'package'), packed.version, `v${version}`].filter((part) => part !== null).join('-')}.zip`
    ctx.archive.addBytes(`studio/${one.file}`, packed.file)
  } else if (!packed) one.why = 'Packing this project took too long.'
  else if (packed.why === 'cannot_pack') one.why = packed.message
  else one.why = `Something looks like a key or a password in ${packed.places.slice(0, 20).map(({ path, line }) => `${path}, line ${line}`).join('; ')}. Take it out in Studio and export again: whoever gets a file can read all of it.`

  const names = new Names()
  for (const set of sets) {
    noLonger(ctx)
    const cases = (await inOrg((tx) => savedCases(tx, { id: set.id, tests: { kind: set.kind, id: set.tested } }, true))).map(({ one: kept }) => kept)
    if (cases.length === 0) continue
    const file = `${folder}/test-sets/${names.next(set.title, 'set', '.jsonl')}`
    let at = 0
    const pieces = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at >= cases.length) return controller.close()
        controller.enqueue(bytesOfWords(inJsonLines(cases.slice(at, (at += CASES_AT_ONCE)))))
      },
    })
    await ctx.archive.addStream(`studio/${file}`, pieces, ctx.signal)
    one.testSets.push({ title: set.title, cases: cases.length, file })
  }
  return one
}

/** What the library has for every project, at the place that it has in a package. What nobody has approved yet is in the tables alone. Returns how much it is. */
async function writeLibrary(ctx: ExportPartContext, inOrg: InOrg): Promise<number> {
  const add = (path: string, content: Uint8Array) => ctx.archive.addBytes(`studio/library/${path}`, content)
  interface Kept { id: string; name: string; version: number }
  const { skills, ownJudges, ownTables } = await inOrg(async (tx) => ({
    skills: await tx.named('studio.org_export.skills')<Kept>`
      select t.id, t.name, t.version from studio_texts t join studio_text_versions v on v.org_id = t.org_id and v.text_id = t.id and v.version = t.version and v.state = 'open'
      where t.org_id = ${tx.orgId} order by t.name`,
    ownJudges: await tx.named('studio.org_export.judges')<Kept>`
      select j.id, j.name, j.version from studio_judges j join studio_judge_versions v on v.org_id = j.org_id and v.judge_id = j.id and v.version = j.version and v.state = 'open'
      where j.org_id = ${tx.orgId} order by j.name`,
    ownTables: await tx.named('studio.org_export.tables')<Kept>`
      select t.id, t.name, t.version from studio_decision_tables t join studio_decision_table_versions v on v.org_id = t.org_id and v.table_id = t.id and v.version = t.version and v.state = 'open'
      where t.org_id = ${tx.orgId} order by t.name`,
  }))
  for (const { id, name, version } of skills) {
    noLonger(ctx)
    const [text, beside] = await inOrg(async (tx) => [await texts.findVersion(tx, id, version), await texts.filesAt(tx, id, version)] as const)
    if (!text) continue
    const files = [{ path: 'SKILL.md', content: text.file }, ...beside]
    add(`skills/${name}.zip`, archiveOf(new Map(files.map(({ path, content }) => [`${name}/${path}`, bytesOfWords(content)])), 'zip'))
  }
  for (const { id, name, version } of ownJudges) {
    const one = await inOrg((tx) => judges.findVersion(tx, id, version))
    if (!one) continue
    add(judgePath(name), bytesOfWords(one.file))
    const code = one.code && readJudge(name, one.file)?.code
    if (one.code && code) add(scriptOf(code), bytesOfWords(one.code.text))
  }
  for (const { id, name, version } of ownTables) {
    const newest = await inOrg((tx) => tables.ruleOf(tx, id, version))
    const taken = newest === null ? null : await packageReading().takeTable({ name, newest, here: null, old: null })
    if (taken?.ok) add(tablePath(name), bytesOfWords(taken.content))
  }
  return skills.length + ownJudges.length + ownTables.length
}
