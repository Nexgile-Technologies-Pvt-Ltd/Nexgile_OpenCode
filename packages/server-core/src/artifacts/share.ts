/**
 * Send a copy and open a shared copy (ART-41, #274).
 *
 * Sending (`shareArtifact`): the chosen version (the current one by default) goes into a
 * `.nexgile-artifact` file (`@nexgile/shared/artifacts/bundle`) after the same checks as an
 * export: the organisation must allow exports (it leaves the app), and the version must hold no
 * secret. The record travels without session ids, owner, grants or references; the comments only
 * when the person chose them, and the sender's name only when they chose it. The first copy gives
 * the artifact a share id that every later copy carries.
 *
 * Opening (`importArtifactBundle`): the file is read and checked (size, zip-slip, record), the
 * policy must allow the type, and the content passes the secret check as any write does. A share
 * id seen before adds the copy as the next version when it is newer, and changes nothing when it
 * is not; a new one makes an artifact with `origin: 'imported'` (listed under Shared with you,
 * read by agents as data, ART-24), no capability grants (the person is asked again, ART-45), and
 * the comments marked as left open (they came with the file; nobody here was sent them).
 *
 * An app (ART-74, #316) travels as its TSX and the page it was built into (`built.html`), with the
 * versions of the kit's app libraries that build used. Opening it keeps that page as the new
 * version's build, unless this app's kit is newer (`isNewerAppKit`): then the TSX is built again
 * here, and the page that came is kept only when that build fails. Each version sent adds its TSX
 * and its build, so a copy opened again and again keeps every version with the page it showed.
 *
 * The rows a page keeps (ART-46) never travel: they can be private (a person's tasks, notes or
 * answers). The record says how many stayed behind (`rowsLeftOut`, #550), and the copy's viewer says
 * so, so the receiver does not take an empty app for a broken one.
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ArtifactComment,
  ArtifactConfig,
  ArtifactImportResult,
  ArtifactShareRequest,
  ArtifactShareResult,
} from '@nexgile/core/types'
import {
  ARTIFACT_BUNDLE_EXTENSION,
  artifactBundleFileName,
  buildArtifactBundle,
  isNewerAppKit,
  readArtifactBundle,
  type ArtifactBundleComment,
  type ArtifactBundleRecord,
} from '@nexgile/shared/artifacts/bundle'
import { artifactCommentsOf } from '@nexgile/shared/artifacts/comments'
import { artifactTypeRefusal, isExportFormatAllowed, type ArtifactsPolicyState } from '@nexgile/shared/artifacts/policy'
import { checkArtifactVersionSecrets, findSecretsInData, describeSecretFindings } from '@nexgile/shared/artifacts/secret-check'
import { artifactKitAppVersions } from '@nexgile/shared/artifacts/kit-catalog'
import { artifactPaths, listArtifactConfigs, readArtifactPageContent } from '@nexgile/shared/artifacts/store'
import { declaredCapabilities } from '@nexgile/shared/artifacts/capabilities'
import { isPageType } from '@nexgile/shared/artifacts/page-types'
import { readArtifactRows } from '@nexgile/shared/artifacts/rows'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import type { ArtifactService, ArtifactWorkspace, ArtifactWriter, ShippedAppPage } from './service'

export type ArtifactShareErrorCode = 'unreadable' | 'not_allowed' | 'secret'

export class ArtifactShareError extends Error {
  constructor(
    readonly code: ArtifactShareErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ArtifactShareError'
  }
}

export interface ShareArtifactDeps {
  workspace: ArtifactWorkspace
  service: Pick<ArtifactService, 'getVersion' | 'changeRecord'>
  policy: ArtifactsPolicyState
  /** The sender's name (Settings → Preferences), used only when the request includes it. */
  senderName?: () => string | undefined
  now?: () => string
  /** The kit's app library versions a build here uses (tests replace it); `artifactKitAppVersions` by default. */
  appKit?: () => Record<string, string>
}

async function dataSnapshot(rootPath: string, id: string): Promise<unknown> {
  try {
    const snapshot = JSON.parse(await readFile(join(artifactPaths(rootPath, id).data, 'snapshot.json'), 'utf8')) as { series?: unknown }
    // Only the series a dashboard draws: nothing else the store holds travels
    return snapshot && typeof snapshot === 'object' && snapshot.series && typeof snapshot.series === 'object' ? { series: snapshot.series } : undefined
  } catch {
    return undefined
  }
}

/**
 * How many rows a page keeps that a copy leaves behind (#550): only a page that declares `db` reads
 * its rows, so rows written beside any other page are not counted. 0 when unreadable.
 */
async function rowsLeftOutOf(rootPath: string, config: ArtifactConfig, page: string): Promise<number> {
  if (!isPageType(config.type) || !declaredCapabilities(config, page).includes('db')) return 0
  try {
    const kept = await readArtifactRows(rootPath, config.id)
    return kept.collections.reduce((sum, collection) => sum + collection.rows.length, 0)
  } catch {
    return 0
  }
}

function travellingComments(config: ArtifactConfig): ArtifactBundleComment[] {
  return artifactCommentsOf(config).map((comment) => ({
    id: comment.id,
    createdAt: comment.createdAt,
    text: comment.text,
    target: comment.target,
    ...(comment.at ? { at: comment.at } : {}),
  }))
}

/** Builds the `.nexgile-artifact` file for Send a copy. Throws `ArtifactShareError`; writes nothing but the share id. */
export async function shareArtifact(request: ArtifactShareRequest, deps: ShareArtifactDeps): Promise<ArtifactShareResult> {
  const read = await deps.service.getVersion(deps.workspace, request.id, request.version)
  if ('error' in read) throw new ArtifactShareError('unreadable', `Version ${read.version} of "${read.config.name}" cannot be read.`)
  const { config, content } = read
  const n = read.version.n
  // A copy leaves the app, as an export does
  if (!deps.policy.exportEnabled) throw new ArtifactShareError('not_allowed', 'Your organisation turned exports off, so copies cannot be sent.')
  // An organisation that lists the formats it allows lets copies go only when it lists this one
  if (!isExportFormatAllowed(deps.policy, ARTIFACT_BUNDLE_EXTENSION)) throw new ArtifactShareError('not_allowed', 'Your organisation does not allow sending copies of artifacts.')

  const secrets = await checkArtifactVersionSecrets(deps.workspace.rootPath, config.id, n)
  if (secrets.message) {
    throw new ArtifactShareError('secret', secrets.message.replace('cannot leave the app. Remove it in a new version, then export again.', 'cannot be sent. Remove it in a new version, then send a copy again.'))
  }
  const snapshot = config.type === 'data' ? await dataSnapshot(deps.workspace.rootPath, config.id) : undefined
  if (snapshot !== undefined) {
    const findings = findSecretsInData(snapshot)
    if (findings.length > 0) throw new ArtifactShareError('secret', `"${config.name}"'s data holds what looks like ${describeSecretFindings(findings)}, so it cannot be sent.`)
  }

  // ART-74: an app's page goes with it, built as it is shown here (built again when missing)
  let built: { html: string; appKit: Record<string, string> } | undefined
  if (config.type === 'app') {
    let html: string
    try {
      html = await readArtifactPageContent(deps.workspace.rootPath, config, { n, content })
    } catch (error) {
      throw new ArtifactShareError('unreadable', `Version ${n} of "${config.name}" has no built page to send: ${error instanceof Error ? error.message : String(error)}`)
    }
    const findings = findSecretsInContent(html)
    if (findings.length > 0) throw new ArtifactShareError('secret', `"${config.name}"'s built page holds what looks like ${describeSecretFindings(findings)}, so it cannot be sent.`)
    built = { html, appKit: (deps.appKit ?? artifactKitAppVersions)() }
  }
  const rowsLeftOut = await rowsLeftOutOf(deps.workspace.rootPath, config, built?.html ?? content)

  // Every copy of this artifact carries the same share id
  let shareId = config.shareId
  if (!shareId) {
    const marked = await deps.service.changeRecord(deps.workspace, config.id, (current) => ({ ...current, shareId: current.shareId ?? randomUUID() }))
    shareId = marked.shareId!
  }

  const comments = request.includeComments ? travellingComments(config) : []
  const record: ArtifactBundleRecord = {
    shareId,
    type: config.type,
    name: config.name,
    description: config.description,
    icon: config.icon,
    ...(config.language ? { language: config.language } : {}),
    createdAt: config.createdAt,
    updatedAt: config.updatedAt,
    version: { n, createdAt: read.version.createdAt },
    ...(config.capabilities?.length ? { capabilities: config.capabilities } : {}),
    ...(comments.length > 0 ? { comments } : {}),
    ...(rowsLeftOut > 0 ? { rowsLeftOut } : {}),
  }
  const from = request.includeName ? deps.senderName?.()?.trim() : undefined
  const bytes = buildArtifactBundle({
    record,
    content,
    sentAt: deps.now?.() ?? new Date().toISOString(),
    ...(from ? { from } : {}),
    ...(snapshot !== undefined ? { snapshot } : {}),
    ...(built ? { built } : {}),
  })
  return { fileName: artifactBundleFileName(config.name), base64: Buffer.from(bytes).toString('base64'), version: n, sizeBytes: bytes.byteLength }
}

export interface ImportArtifactBundleDeps {
  workspace: ArtifactWorkspace
  service: Pick<ArtifactService, 'create' | 'update' | 'changeRecord'>
  policy: ArtifactsPolicyState
  /** The person, in a project when the file was dropped on its Artifacts tab. */
  writer: ArtifactWriter
  now?: () => string
  /** The kit's app library versions a build here uses (tests replace it); `artifactKitAppVersions` by default. */
  appKit?: () => Record<string, string>
}

/**
 * What an app's version does with the page it came with (ART-74): kept as it came when this kit is
 * not newer than the one it was built with, built again here when it is (the page that came kept if
 * that fails). A file with no page (an older app's, or not an app) is built here as any write is.
 */
function shippedPageOf(bundle: ReturnType<typeof readArtifactBundle>, deps: Pick<ImportArtifactBundleDeps, 'appKit'>): ShippedAppPage | undefined {
  if (bundle.record.type !== 'app' || bundle.builtPage === undefined) return undefined
  return { html: bundle.builtPage, rebuild: isNewerAppKit((deps.appKit ?? artifactKitAppVersions)(), bundle.manifest.appKit) }
}

/** Comments that came with the file: shown, never sent anywhere (left open on the version that holds them). */
function arrivedComments(comments: readonly ArtifactBundleComment[] | undefined, version: number): ArtifactComment[] {
  return (comments ?? []).map((comment) => ({
    id: comment.id,
    version,
    createdAt: comment.createdAt,
    text: comment.text,
    target: comment.target as ArtifactComment['target'],
    ...(comment.at ? { at: comment.at as ArtifactComment['at'] } : {}),
    sentAt: comment.createdAt,
    leftOpenBy: version,
  }))
}

/**
 * Opens a shared artifact file's bytes. Throws `ArtifactBundleError` (a damaged, oversized or
 * unsafe file), the policy's refusal, or the secret check's.
 */
export async function importArtifactBundle(bytes: Uint8Array, fileName: string, deps: ImportArtifactBundleDeps): Promise<ArtifactImportResult> {
  const bundle = readArtifactBundle(bytes)
  const { record, manifest, content } = bundle
  const refusal = artifactTypeRefusal(deps.policy, record.type)
  if (refusal) throw new ArtifactShareError('not_allowed', refusal)
  if (bundle.snapshot !== undefined) {
    const findings = findSecretsInData(bundle.snapshot)
    if (findings.length > 0) throw new ArtifactShareError('secret', `This shared artifact's data holds what looks like ${describeSecretFindings(findings)}, so it was not opened.`)
  }
  const shippedPage = shippedPageOf(bundle, deps)
  const file = fileName.split(/[\\/]/).pop() || fileName
  const at = deps.now?.() ?? new Date().toISOString()
  const sharedFrom = {
    shareId: record.shareId,
    version: record.version.n,
    ...(manifest.from ? { from: manifest.from } : {}),
    file,
    at,
    // #550: the sender's rows stayed with them; the viewer says how many
    ...(record.rowsLeftOut ? { rowsLeftOut: record.rowsLeftOut } : {}),
  }

  const existing = (await listArtifactConfigs(deps.workspace.rootPath)).find((config) => config.origin === 'imported' && config.shared?.shareId === record.shareId)
  if (existing) {
    if (record.version.n <= (existing.shared?.version ?? 0)) {
      return { config: existing, status: 'unchanged', version: existing.currentVersion }
    }
    const written = await deps.service.update(
      deps.workspace,
      existing.id,
      { base: existing.currentVersion, content, changeNote: `Version ${record.version.n} opened from ${manifest.from ?? file}`, ...(shippedPage ? { shippedPage } : {}) },
      deps.writer,
    )
    const n = written.version.n
    await writeSnapshot(deps.workspace.rootPath, existing.id, bundle.snapshot)
    const config = await deps.service.changeRecord(deps.workspace, existing.id, (current) => ({
      ...current,
      shared: sharedFrom,
      importedFrom: manifest.from ?? file,
      ...(record.comments?.length ? { comments: [...(current.comments ?? []).filter((c) => !record.comments!.some((r) => r.id === (c as { id?: string }).id)), ...arrivedComments(record.comments, n)] } : {}),
    }), 'comments')
    return { config, status: 'updated', version: n, ...(written.shippedPage ? { appPage: written.shippedPage } : {}) }
  }

  const created = await deps.service.create(
    deps.workspace,
    {
      type: record.type,
      name: record.name,
      description: record.description,
      icon: record.icon,
      ...(record.language ? { language: record.language } : {}),
      content,
      origin: 'imported',
      importedFrom: manifest.from ?? file,
      changeNote: `Opened from ${manifest.from ?? file}`,
      ...(shippedPage ? { shippedPage } : {}),
    },
    deps.writer,
  )
  await writeSnapshot(deps.workspace.rootPath, created.config.id, bundle.snapshot)
  const config = await deps.service.changeRecord(deps.workspace, created.config.id, (current) => ({
    ...current,
    shared: sharedFrom,
    // The capabilities it declares come along; the answers to them never do
    ...(record.capabilities?.length ? { capabilities: record.capabilities } : {}),
    ...(record.comments?.length ? { comments: arrivedComments(record.comments, 1) } : {}),
  }), 'comments')
  return { config, status: 'created', version: created.version.n, ...(created.shippedPage ? { appPage: created.shippedPage } : {}) }
}

async function writeSnapshot(rootPath: string, id: string, snapshot: unknown): Promise<void> {
  if (snapshot === undefined) return
  const dir = artifactPaths(rootPath, id).data
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8')
}
