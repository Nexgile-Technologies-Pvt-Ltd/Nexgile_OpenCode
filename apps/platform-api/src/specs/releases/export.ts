/**
 * A frozen release as a zip (SCP-4 step 8): every text it holds as a file, a list of contents, and a SHA-256 sum of
 * each file, so somebody can check later, without us, that nothing changed.
 *
 * | File | What it is |
 * |---|---|
 * | `<specs root>/<slug>/<kind>.md`, `<steering root>/<name>.md`, … | The documents at the paths a repository export writes them to, with the names and folders of the freeze |
 * | `<specs root>/<slug>/api/<file name>` | The API contracts of a spec (DSI-1), byte for byte |
 * | `…/assets/<id>-<name>` | The images, prototypes and videos the texts show, beside the document that shows them |
 * | `CONTENTS.md` | The release, its documents with their sums, the phases, who approved them and who signed (SGN-11), what was decided about the requirements (SCP-11), what was taken over from before Nexgile (JSY-5), and how much of everything else |
 * | `release.json` | The same with the ids, and the recorded work items, test cases and open points |
 * | `SHA256SUMS` | The sum of every file above, as `sha256sum -c` and `shasum -a 256 -c` read it (docs/specs/releases.md has the commands) |
 *
 * The documents' files are the same bytes in every export of the release. `CONTENTS.md` and `release.json` name
 * people as they are called today, so those two can differ after an account was renamed or deleted.
 *
 * As for every download, a text that holds what looks like a credential stops it (422 `secret_in_export`), it is at most
 * 2,000 files and 50 MB (422 `limit_reached`), and it is recorded (`specs.release.exported`: counts and bytes).
 */
import type { OrgTx } from '@nexgile/db'
import { REPO_SYNC_LIMITS, type PastVersion, type ReleaseOpenPoint, type ReleaseRequirementScope, type ReleaseSpec, type ReleaseTestCase, type ReleaseWorkItem } from '@nexgile/platform-client'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { assetPath } from '../attachment-names.ts'
import { zipFiles, type Archive, type ArchiveEnv } from '../repo-sync/archive.ts'
import { ASSET_LIMITS, attachmentIdsIn, documentImages, toAssetLinks, type AssetAttachment } from '../repo-sync/assets.ts'
import { assetBytes, assertNoSecrets } from '../repo-sync/export.ts'
import { projectDocumentText } from '../repo-sync/layout.ts'
import { unsafePathReason } from '../repo-sync/paths.ts'
import { file, table, words } from '../markdown-table.ts'
import type { SpecsChangeActor } from '../store.ts'
import { takenOverUntil } from '../past-versions/store.ts'
import { decisionJson } from '../scope/decisions.ts'
import { printedMoment } from '../signatures/record.ts'
import { heldApprovals, heldDecisions, heldDocuments, heldPath, readFrozen, recordedAll, rootsOfRelease, type FrozenRow, type HeldApproval, type HeldDocument } from './contents.ts'

export const CONTENTS_FILE = 'CONTENTS.md'
export const RELEASE_FILE = 'release.json'
export const SUMS_FILE = 'SHA256SUMS'

const sha256 = (content: string | Uint8Array) => new Bun.CryptoHasher('sha256').update(content).digest('hex')

export interface ExportedDocument extends HeldDocument {
  path: string
  content: string
  /** The sum of the file; it is the stored text's (`sha256`) unless the file's links or its front matter were written for it. */
  fileSha256: string
}

/** The folder of a path, with its final slash; empty for a file at the top. */
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

/** Each document's path, once each: a second document at a path another has gets its number (`tech-2.md`). Pure. */
export function documentPaths(roots: { specsRoot: string; steeringRoot: string }, documents: readonly HeldDocument[]): Map<string, string> {
  const taken = new Set([CONTENTS_FILE, RELEASE_FILE, SUMS_FILE].map((f) => f.toLowerCase()))
  const out = new Map<string, string>()
  for (const d of documents) {
    const wanted = heldPath(roots, d)
    const path = unsafePathReason(wanted) === null ? wanted : `documents/${d.documentId}.md`
    let free = path
    for (let n = 2; taken.has(free.toLowerCase()); n++) free = path.replace(/(\.[^./]*)?$/, `-${n}$1`)
    taken.add(free.toLowerCase())
    out.set(d.documentId, free)
  }
  return out
}

/** `SHA256SUMS`: one line for each file, by path. Pure. */
export function sumsFile(files: readonly { path: string; content: string | Uint8Array }[]): string {
  return files
    .toSorted((a, b) => (a.path < b.path ? -1 : 1))
    .map((f) => `${sha256(f.content)}  ${f.path}\n`)
    .join('')
}

const minute = (at: Date) => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`
const KIND_WORDS: Record<string, string> = { requirements: 'Requirements', bugfix: 'Bugfix', design: 'Design', tasks: 'Tasks', product: 'Product', steering: 'Steering', system_design: 'System design', feature: 'Feature', skill: 'Skill', contract: 'API contract' }

const TAKEN_OVER_WORDS: Record<NonNullable<PastVersion['corrected']>[number], string> = { version: 'version', datedOn: 'date', author: 'author', approvedBy: 'approved by', approvedOn: 'approved on', meaning: 'meaning' }
const IMPORTANCE_WORDS: Record<NonNullable<ReleaseRequirementScope['importance']>, string> = { must: 'Must', should: 'Should', could: 'Could', not_now: 'Not now' }
/** `M (3 days)`, `2.5 days`. */
const effortWords = ({ effort, days }: Pick<ReleaseRequirementScope, 'effort' | 'days'>): string => {
  if (!effort || days === null) return ''
  return 'size' in effort ? `${effort.size} (${counted(days, 'day')})` : counted(days, 'day')
}

interface Described {
  project: { key: string; name: string }
  release: FrozenRow
  documents: readonly ExportedDocument[]
  assets: readonly { path: string; bytes: Uint8Array }[]
  specs: readonly ReleaseSpec[]
  approvals: readonly HeldApproval[]
  /** SCP-11: what was decided about the requirements when the release was frozen. */
  decisions: readonly ReleaseRequirementScope[]
  /** JSY-5: what was taken over from before Nexgile when the release was frozen, with the document it belongs to. */
  takenOver: ReadonlyArray<PastVersion & { document: ExportedDocument }>
}

const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** `Tech stack (Steering)`; a spec's document is often titled as its kind: `Design`. */
const documentWords = (d: ExportedDocument): string => {
  const kind = KIND_WORDS[d.kind] ?? d.kind
  return d.title === kind ? kind : `${words(d.title)} (${kind})`
}

/** `Dana Lee for Kim Example`; a guest with their mail domain. */
const personOf = (a: Pick<HeldApproval, 'name' | 'guestDomain' | 'asDeputy' | 'forName'>): string => {
  const gone = 'An account that is not there any more'
  if (a.name && a.guestDomain) return `${a.name} (guest, ${a.guestDomain})`
  return a.asDeputy ? `${a.name ?? gone} for ${a.forName ?? 'an account that is not there any more'}` : (a.name ?? gone)
}

/** `CONTENTS.md`. Pure. */
export function contentsFile(of: Described): string {
  const { release: r, project } = of
  const counts = r.counts!
  const titles = new Map(of.specs.map((s) => [s.id, s.title]))
  const facts: Array<[string, string]> = [
    ['Project', `${words(project.name)} (${project.key})`],
    ['Kind', r.kind === 'release' ? 'Release' : 'Baseline'],
    ['Frozen at', minute(r.frozenAt)],
    ['Frozen by', r.frozenByName ? words(r.frozenByName) : 'An account that is not there any more'],
    ...(r.date ? [['Date', r.date] as [string, string]] : []),
    ...r.repositories.map((g): [string, string] => ['Repository', `${words(g.fullName)}, ${g.refType} ${words(g.ref)}${g.commit ? ` (commit ${g.commit} when it was frozen)` : ''}`]),
    ['Holds', [counted(counts.documents, 'document'), counted(counts.specs, 'spec'), counted(counts.workItems, 'work item'), counted(counts.testCases, 'test case')].join(', ')],
    ['Open when it was frozen', [counted(counts.pendingSuggestions, 'suggestion'), counted(counts.openPoints, 'open point'), counted(counts.unapprovedPhases, 'phase without approval', 'phases without approval')].join(', ')],
  ]
  const parts = [
    `# ${words(r.name)}`,
    ...(r.note ? [r.note.split(/\r?\n/).map(words).join('  \n')] : []),
    table(['What', 'Value'], facts),
    '## Documents',
    `Each file is the text as it was in that moment. \`${SUMS_FILE}\` holds the sum of every file in this folder.`,
    table(
      ['File', 'Document', 'Spec', 'Approved', 'SHA-256'],
      of.documents.map((d) => [file(d.path), documentWords(d), d.specTitle === null ? '' : words(d.specTitle), d.approved ? 'Yes' : '', `\`${d.fileSha256}\``]),
    ),
  ]
  if (of.specs.some((s) => s.phases.length > 0)) {
    parts.push('## Phases', table(['Spec', 'Phase', 'Approved'], of.specs.flatMap((s) => s.phases.map((p) => [words(s.title), KIND_WORDS[p.phase] ?? words(p.phase), p.approved ? 'Yes' : 'No']))))
  }
  if (of.approvals.length > 0) {
    parts.push(
      '## Approvals',
      table(['Spec', 'Phase', 'Step', 'Person', 'When'], of.approvals.map((a) => [words(titles.get(a.specId) ?? a.specId), KIND_WORDS[a.phase] ?? words(a.phase), a.step ? words(a.step) : '', words(personOf(a)), minute(a.approvedAt)])),
    )
  }
  const signed = of.approvals.filter((a) => a.signature)
  if (signed.length > 0) {
    const files = new Map(of.documents.map((d) => [d.documentId, d.path]))
    parts.push(
      '## Signatures',
      'Each of these people signed in again to sign. The SHA-256 is of the text they signed: a file above has the same sum unless it shows pictures, whose addresses are written for this folder.',
      table(
        ['Text', 'Name', 'Meaning', 'Date and time', 'Revision', 'SHA-256 of the text'],
        signed.flatMap((a) =>
          [{ ...a.signature!, name: `${titles.get(a.specId) ?? a.specId}, ${KIND_WORDS[a.phase] ?? a.phase}` }, ...a.signature!.contracts].map((text) => {
            const path = files.get(text.documentId)
            return [path ? file(path) : words(text.name), words(personOf(a)), words(a.signature!.meaning), words(printedMoment(a.signature!)), String(text.revision), `\`${text.sha256}\``]
          }),
        ),
      ),
    )
  }
  if (of.decisions.length > 0) {
    parts.push(
      '## What was decided about the requirements',
      'Requirements that are "not now" are in the documents and were left out of the work.',
      table(
        ['Spec', 'Requirement', 'Importance', 'Value (1 to 5)', 'Effort', 'Said by'],
        of.decisions.map((d) => [words(titles.get(d.specId) ?? d.specId), words(d.title ? `${d.anchor}: ${d.title}` : d.anchor), d.importance ? IMPORTANCE_WORDS[d.importance] : '', d.value === null ? '' : String(d.value), effortWords(d), words(d.saidBy ?? '')]),
      ),
    )
  }
  if (of.takenOver.length > 0) {
    parts.push(
      '## Taken over from before Nexgile',
      'These are earlier versions and approvals as other systems, files or tables name them. A person copied them here with their proof. Nobody approved them in Nexgile, and Nexgile did not check them.',
      table(
        ['Document', 'Version', 'Date', 'Author', 'Approved by', 'Approved on', 'Meaning', 'Proof', 'SHA-256 of the proof', 'Taken over'],
        of.takenOver.map((p) => [
          file(p.document.path),
          words(p.version ?? ''),
          p.datedOn ?? '',
          p.namesLeftOut ? 'Name left out' : words(p.author ?? ''),
          p.namesLeftOut ? 'Name left out' : words(p.approvedBy ?? ''),
          p.approvedOn ?? '',
          words(p.meaning ?? ''),
          [p.proof.fileName && words(p.proof.fileName), p.sourceName && words(p.sourceName), p.proof.url && words(p.proof.url)].filter(Boolean).join(', '),
          p.proof.sha256 ? `\`${p.proof.sha256}\`` : '',
          `${p.takenOverByName ? words(p.takenOverByName) : 'An account that is not there any more'}, ${minute(new Date(p.takenOverAt!))}${p.corrected ? `, who corrected what the original says: ${p.corrected.map((f) => TAKEN_OVER_WORDS[f]).join(', ')}` : ''}`,
        ]),
      ),
    )
  }
  if (of.assets.length > 0) parts.push('## Files the documents show', table(['File', 'SHA-256'], of.assets.map((a) => [file(a.path), `\`${sha256(a.bytes)}\``])))
  return `${parts.join('\n\n')}\n`
}

/**
 * What was taken over into the release's documents before it was frozen (JSY-5). An entry is never changed, so a later
 * export says the same, but for one that was removed since. A document that is gone has its entries with its held version
 * (hold.ts).
 */
async function takenOverIn(tx: OrgTx, release: FrozenRow, documents: readonly ExportedDocument[]): Promise<Array<PastVersion & { document: ExportedDocument }>> {
  const rows = await tx.named('specs.releases.export.places')<{ versionId: string; documentId: string }>`
    select v.id as "versionId", v.document_id as "documentId" from spec_release_documents d join spec_document_versions v on v.org_id = d.org_id and v.id = d.version_id
    where d.org_id = ${tx.orgId} and d.release_id = ${release.id}`
  const versions = new Map(documents.map((d) => [d.versionId, d]))
  const byPlace = new Map(rows.map((r) => [r.documentId, versions.get(r.versionId)!]))
  const entries = await takenOverUntil(tx, [...byPlace.keys()], release.frozenAt)
  const place = new Map(documents.map((d, at) => [d, at]))
  return entries.map((entry) => ({ ...entry, document: byPlace.get(entry.documentId)! })).toSorted((a, b) => place.get(a.document)! - place.get(b.document)!)
}

/** Every file of the release's zip. */
async function filesOf(tx: OrgTx, env: ArchiveEnv, release: FrozenRow): Promise<{ projectKey: string; documents: ExportedDocument[]; files: Array<{ path: string; content: string | Uint8Array }> }> {
  const [project] = await tx.named('specs.releases.export.project')<{ key: string; name: string }>`select key, name from spec_projects where org_id = ${tx.orgId} and id = ${release.projectId}`
  if (!project) throw new ApiError('not_found')
  const held = await heldDocuments(tx, release.id)
  const tooMany = () => new ApiError('limit_reached', `An export holds at most ${REPO_SYNC_LIMITS.filesPerTransfer} files.`, { details: { limit: 'files_per_export', max: REPO_SYNC_LIMITS.filesPerTransfer } })
  if (held.length + 3 > REPO_SYNC_LIMITS.filesPerTransfer) throw tooMany()
  if (held.reduce((n, d) => n + d.sizeBytes, 0) > REPO_SYNC_LIMITS.importTextBytes) {
    throw new ApiError('limit_reached', 'The texts of an export add up to at most 50 MB.', { details: { limit: 'archive_bytes', max: REPO_SYNC_LIMITS.importTextBytes } })
  }
  const paths = documentPaths(await rootsOfRelease(tx, release.id), held)
  const texts = new Map(
    (
      await tx.named('specs.releases.export.texts')<{ id: string; markdown: string }>`
        select d.document_id as id, v.markdown from spec_release_documents d join spec_document_versions v on v.org_id = d.org_id and v.id = d.version_id
        where d.org_id = ${tx.orgId} and d.release_id = ${release.id}`
    ).map((r) => [r.id, r.markdown]),
  )
  const known: Map<string, AssetAttachment> = env.objects ? await documentImages(tx, release.projectId, [...new Set(held.flatMap((d) => (d.kind === 'contract' ? [] : attachmentIdsIn(texts.get(d.documentId) ?? '', tx.orgId))))]) : new Map()
  const shown = new Map<string, AssetAttachment>()
  const documents = held.map((d): ExportedDocument => {
    const path = paths.get(d.documentId)!
    const text = texts.get(d.documentId) ?? ''
    // an API contract is for other tools: no address in it is written anew
    const { markdown, used } = d.kind === 'contract' ? { markdown: text, used: [] } : toAssetLinks(text, tx.orgId, known)
    for (const id of used) shown.set(`${folderOf(path)}${assetPath(id, known.get(id)!.name)}`, known.get(id)!)
    const content = projectDocumentText({ kind: d.kind, name: d.name, markdown })
    return { ...d, path, content, fileSha256: sha256(content) }
  })
  try {
    assertNoSecrets(documents.map((d) => ({ path: d.path, content: d.content, documentId: d.documentId, specId: d.specId, revision: d.revision })))
  } catch (err) {
    // a frozen text cannot change, so the advice of a project's download does not help here
    if (err instanceof ApiError && err.code === 'secret_in_export') {
      const { path, line, kind } = err.details as { path: string; line: number | null; kind: string }
      throw new ApiError('secret_in_export', `${path} holds what looks like ${kind}${line ? ` on line ${line}` : ''}, and a frozen text cannot change. Take it out of the document, then freeze a new release.`, { details: err.details as object })
    }
    throw err
  }
  if (documents.length + shown.size + 3 > REPO_SYNC_LIMITS.filesPerTransfer) throw tooMany()
  const assetList = [...shown].map(([path, a]) => ({ path, attachmentId: a.id, objectId: a.objectId, specId: '', sizeBytes: a.sizeBytes })).toSorted((a, b) => (a.path < b.path ? -1 : 1))
  if (assetList.reduce((n, a) => n + a.sizeBytes, 0) > ASSET_LIMITS.exportBytes) {
    throw new ApiError('limit_reached', 'The images, prototypes and videos of an export add up to at most 100 MB.', { details: { limit: 'export_asset_bytes', max: ASSET_LIMITS.exportBytes } })
  }
  const bytes = env.objects && assetList.length > 0 ? await assetBytes(env.objects, tx.orgId, assetList) : []
  const assets = assetList.map((a, i) => ({ path: a.path, bytes: bytes[i]! }))
  const specs = await recordedAll<ReleaseSpec>(tx, release.id, 'specs')
  const approvals = await heldApprovals(tx, release.id)
  const takenOver = await takenOverIn(tx, release, documents)
  const decisions = (await heldDecisions(tx, release.id, documents)).map(decisionJson)
  const contents = contentsFile({ project, release, documents, assets, specs, approvals, decisions, takenOver })
  const json = `${JSON.stringify(
    {
      format: 1,
      project: { id: release.projectId, key: project.key, name: project.name },
      release: { id: release.id, name: release.name, kind: release.kind, date: release.date, note: release.note, frozenAt: release.frozenAt.toISOString(), frozenBy: release.frozenByName, scope: release.scope, repositories: release.repositories, counts: release.counts },
      documents: documents.map((d) => ({ path: d.path, sha256: d.fileSha256, documentId: d.documentId, versionId: d.versionId, revision: d.revision, textSha256: d.sha256, kind: d.kind, name: d.name, title: d.title, specId: d.specId, parentId: d.parentId, approved: d.approved })),
      assets: assets.map((a) => ({ path: a.path, sha256: sha256(a.bytes) })),
      specs,
      approvals: approvals.map((a) => ({ specId: a.specId, phase: a.phase, step: a.step, person: a.name, ...(a.asDeputy ? { standingInFor: a.forName ?? null } : {}), approvedAt: a.approvedAt.toISOString(), ...(a.signature ? { signature: a.signature } : {}) })),
      featureLinks: await recordedAll(tx, release.id, 'featureLinks'),
      workItems: await recordedAll<ReleaseWorkItem>(tx, release.id, 'workItems'),
      testCases: await recordedAll<ReleaseTestCase>(tx, release.id, 'testCases'),
      openPoints: await recordedAll<ReleaseOpenPoint>(tx, release.id, 'openPoints'),
      // absent without any, so that the export of a release from before SCP-11 or JSY-5 stays the same
      ...(decisions.length > 0 ? { requirementScope: decisions } : {}),
      ...(takenOver.length > 0
        ? {
            takenOver: takenOver.map(({ document, id, origin, version, datedOn, datedAt, author, approvedBy, approvedOn, meaning, namesLeftOut, corrected, sourceName, proof, takenOverByName, takenOverAt }) => ({
              path: document.path, documentId: document.documentId, id, origin, version, datedOn, datedAt, author, approvedBy, approvedOn, meaning, namesLeftOut, ...(corrected ? { corrected } : {}), sourceName,
              proof: { fileName: proof.fileName, sha256: proof.sha256, url: proof.url }, takenOverBy: takenOverByName, takenOverAt,
            })),
          }
        : {}),
    },
    null,
    2,
  )}\n`
  const files = [...documents.map((d) => ({ path: d.path, content: d.content as string | Uint8Array })), ...assets.map((a) => ({ path: a.path, content: a.bytes as string | Uint8Array })), { path: CONTENTS_FILE, content: contents }, { path: RELEASE_FILE, content: json }]
  return { projectKey: project.key, documents, files: [...files, { path: SUMS_FILE, content: sumsFile(files) }] }
}

/** The release's zip, `<project key>-<release name>.zip`; recorded in the audit log and the project's activity. */
export async function exportRelease(env: ArchiveEnv, orgId: string, actor: SpecsChangeActor, releaseId: string): Promise<Archive> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const release = await readFrozen(tx, releaseId)
      const { projectKey, documents, files } = await filesOf(tx, env, release)
      const bytes = zipFiles(files)
      if (bytes.byteLength > REPO_SYNC_LIMITS.archiveBytes) {
        throw new ApiError('limit_reached', 'The export is larger than 50 MB.', { details: { limit: 'archive_bytes', max: REPO_SYNC_LIMITS.archiveBytes } })
      }
      await recordSpecsEvent(tx, env.events, {
        projectId: release.projectId,
        verb: 'specs.release.exported',
        objectType: 'release',
        objectId: release.id,
        ...eventActor(actor),
        data: { projectId: release.projectId, releaseId: release.id, documents: documents.length, files: files.length, bytes: bytes.byteLength },
        meta: actor.meta,
      })
      return { bytes, fileName: `${projectKey.toLowerCase()}-${slugifySpecName(release.name) || release.kind}.zip`, projectId: release.projectId }
    },
    { userId: actor.userId, name: 'specs.releases.export' },
  )
}
