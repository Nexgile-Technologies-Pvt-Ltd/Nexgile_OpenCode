/**
 * A page's capability calls, checked and run on the server (ART-45, #278).
 *
 * The viewer's bridge (`artifact-capability-host`) forwards each `window.nexgile` call of a page
 * frame here, with the version the frame was drawn from (`base`). Every decision is made here, so
 * a page cannot get past one by posting to the viewer directly:
 *
 * 1. Settings: page capabilities (or artifacts) turned off refuse every call (`disabled`).
 * 2. The artifact is an html page, and the version it was drawn from declares the capability
 *    (`not_declared` otherwise, and nothing is asked).
 * 3. The person's answer (`capabilityGrants`): `artifact.read` is never asked; any other function is
 *    `needs_consent` until the person answers in the viewer, then runs, or is refused with
 *    `not_granted` until they reset it in Permissions.
 *    For a person who can only view the workspace (`viewOnly`, a viewer of a cloud workspace) a page reads and
 *    hands over files (`VIEWING_METHODS`); everything else answers `read_only`, and nothing is asked, because
 *    only the workspace's owner can allow it.
 * 4. A rate per artifact (`ArtifactCapabilityRateLimiter`), and sizes (publish 5 MB, a file 50 MB).
 *
 * `artifact.publish` writes the next version with the person as author: the viewer's script is
 * taken out, a form that sends a password away is refused (ART-24), the page contract lint runs
 * (ART-19: blocking findings refuse, the rest are kept on the version), and the store's secret
 * check applies (ART-23). Only the viewer calls this: no agent tool, scheduled task or automation can,
 * so nothing is granted without a person.
 *
 * `ai.complete` (ART-76) asks the person's model connection through `deps.ai`, never the frame: its
 * limits come from the policy at each call (prompt size, `maxTokens`, a minute's and a day's calls),
 * a prompt holding what looks like a credential is not sent (`refused`), and only `{ text }` goes
 * back. A model error is logged here and answered `failed` without its words, which can name the
 * connection. Each call's tokens are kept with the artifact (`aiUsage`).
 */

import {
  ArtifactCapabilityRateLimiter,
  CAPABILITY_DOWNLOAD_MAX_BYTES,
  VIEWING_METHODS,
  capabilityAccess,
  capabilityError,
  declaredCapabilities,
  injectCapabilityShim,
  resolveCapabilityCall,
  safeFileName,
  stripCapabilityShim,
  validatePublishArgs,
  type ArtifactCapabilityCallRequest,
  type ArtifactCapabilityCallResult,
} from '@nexgile/shared/artifacts/capabilities'
import { ArtifactStoreError, readArtifactPageContent } from '@nexgile/shared/artifacts/store'
import { isPageType } from '@nexgile/shared/artifacts/page-types'
import { ArtifactRowsError } from '@nexgile/shared/artifacts/rows'
import { ArtifactSecretError } from '@nexgile/shared/artifacts/secret-check'
import { ProjectFilesError, listProjectFiles, readProjectFile } from '@nexgile/shared/artifacts/project-files'
import type { ArtifactCapability, ArtifactConfig } from '@nexgile/core/types'
import { isArtifactId } from '@nexgile/shared/artifacts/validation'
import { credentialFormRefusal } from '@nexgile/shared/artifacts/trust'
import {
  ARTIFACT_AI_TIMEOUT_MS,
  ArtifactAiRateLimiter,
  DEFAULT_ARTIFACT_AI_LIMITS,
  artifactAiPrompt,
  artifactAiSystemPrompt,
  validateAiArgs,
  type ArtifactAiLimits,
} from '@nexgile/shared/artifacts/ai'
import { describeSecretFindings, findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { createLogger } from '@nexgile/shared/utils'
import type { ArtifactService, ArtifactWorkspace } from './service'
import { contractRefusalText, isBlockingFinding, lintPageContract } from './contract-lint'

const log = createLogger('artifact-ai')

/** What the model answered one page's call (ART-76). Only `text` reaches the page. */
export interface ArtifactAiAnswer {
  text: string
  inputTokens?: number
  outputTokens?: number
}

/** ART-76: how the server asks the model for a page, and with what limits. */
export interface ArtifactAiDeps {
  /** The limits in force (the policy's, read at each call). */
  limits: () => ArtifactAiLimits
  /**
   * One plain request on the person's model connection: no tools, files, web or history. Rejects
   * with `ArtifactAiUnavailableError` when no connection is set up.
   */
  ask: (config: ArtifactConfig, request: { systemPrompt: string; prompt: string; maxTokens: number; signal: AbortSignal }) => Promise<ArtifactAiAnswer>
  limiter: ArtifactAiRateLimiter
  /** How long a call may take (2 minutes when left out). */
  timeoutMs?: number
}

/** No model connection to ask (the page reads `unavailable`). */
export class ArtifactAiUnavailableError extends Error {}

export interface ArtifactCapabilityDeps {
  service: Pick<ArtifactService, 'get' | 'getVersion' | 'update' | 'readRows' | 'writeRows'> & Partial<Pick<ArtifactService, 'reserveAiCall' | 'recordAiCall'>>
  /** Settings → Creations: page capabilities on (and artifacts on). */
  enabled: () => boolean
  /** ART-37: whether the organisation lets pages be granted `capability` (all when left out). */
  allowed?: (capability: ArtifactCapability) => boolean
  /** The person can only view the workspace: the page reads, and changes nothing. */
  viewOnly?: boolean
  limiter: ArtifactCapabilityRateLimiter
  /**
   * ART-46 `files`: the artifact's project folder (the folder of the chat, project chat or thread
   * that made it), or undefined when it has none on this computer.
   */
  projectFolder?: (config: ArtifactConfig) => Promise<string | undefined>
  /** ART-76 `ai`: left out, a call answers `unavailable`. */
  ai?: ArtifactAiDeps
}

/** `ai.complete` (ART-76): one request to the person's model, within the limits, its tokens kept. */
async function callAi(workspace: ArtifactWorkspace, config: ArtifactConfig, args: unknown[], deps: ArtifactCapabilityDeps): Promise<ArtifactCapabilityCallResult> {
  const ai = deps.ai
  if (!ai || !deps.service.reserveAiCall || !deps.service.recordAiCall) {
    return capabilityError('unavailable', 'This page cannot ask the AI model here.')
  }
  const limits = { ...DEFAULT_ARTIFACT_AI_LIMITS, ...ai.limits() }
  const checked = validateAiArgs(args, limits)
  if (!checked.ok) return checked
  const { prompt, system, maxTokens } = checked.value
  const findings = findSecretsInContent(system ? `${system}\n${prompt}` : prompt)
  if (findings.length > 0) {
    return capabilityError('refused', `The prompt holds what looks like ${describeSecretFindings(findings).replace(/ in the content(, line \d+)?/g, '')}, so it was not sent to the model.`)
  }
  if (!ai.limiter.take(`${workspace.id}:${config.id}`, limits.perMinute)) {
    return capabilityError('rate_limited', `This page asked the AI model ${limits.perMinute} times in the last minute. Try again shortly.`)
  }
  if (!(await deps.service.reserveAiCall(workspace, config.id, limits.perDay))) {
    return capabilityError('rate_limited', `This page asked the AI model ${limits.perDay} times today, the most a page may. It can ask again tomorrow.`)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ai.timeoutMs ?? ARTIFACT_AI_TIMEOUT_MS)
  try {
    const answer = await ai.ask(config, {
      systemPrompt: artifactAiSystemPrompt(config.name, system),
      prompt: artifactAiPrompt(prompt),
      maxTokens,
      signal: controller.signal,
    })
    const usage = { inputTokens: answer.inputTokens ?? 0, outputTokens: answer.outputTokens ?? 0 }
    log.info(`[ai] artifact ${config.id}: ${usage.inputTokens} input tokens, ${usage.outputTokens} output tokens`)
    // A model that answers with no text (its tokens spent on thinking, a filtered answer, an empty
    // stream) is a failed call for the page, never an empty success it would show as a blank answer
    const text = typeof answer.text === 'string' ? answer.text : ''
    const empty = !text.trim()
    await deps.service.recordAiCall(workspace, config.id, { ok: !empty, ...usage }).catch(() => undefined)
    if (empty) {
      log.warn(`[ai] artifact ${config.id}: the model answered with no text (${usage.outputTokens} output tokens)`)
      return capabilityError('failed', 'The AI model gave no answer. Try again, or ask for more tokens (maxTokens) or a shorter answer.')
    }
    return { ok: true, value: { text } }
  } catch (error) {
    await deps.service.recordAiCall(workspace, config.id, { ok: false }).catch(() => undefined)
    if (error instanceof ArtifactAiUnavailableError) {
      return capabilityError('unavailable', 'No AI model is set up in Nexgile Code, so the page cannot ask one. Add one in Settings → AI.')
    }
    // The provider's words can name the connection, its address or a key: they stay in the log
    log.warn(`[ai] artifact ${config.id}: the model call failed: ${error instanceof Error ? error.message : String(error)}`)
    if (controller.signal.aborted) return capabilityError('failed', 'The AI model did not answer in time.')
    return capabilityError('failed', 'The AI model could not answer. Try again, or check the model in Settings → AI.')
  } finally {
    clearTimeout(timer)
  }
}

/** A rows or files refusal, as the page reads it. */
function rowsOrFilesError(error: unknown): ArtifactCapabilityCallResult {
  if (error instanceof ArtifactRowsError) {
    const code = error.code === 'too_large' ? 'too_large' : error.code === 'not_found' ? 'not_found' : error.code === 'bad_request' ? 'bad_request' : 'failed'
    return capabilityError(code, error.message)
  }
  if (error instanceof ProjectFilesError) return capabilityError(error.code, error.message)
  if (error instanceof ArtifactSecretError) return capabilityError('refused', error.message)
  return capabilityError('failed', error instanceof Error ? error.message : 'The call failed.')
}

/** `db` (ART-46): the page's own rows, written by the person. */
async function callDb(workspace: ArtifactWorkspace, id: string, method: string, args: unknown[], deps: ArtifactCapabilityDeps): Promise<ArtifactCapabilityCallResult> {
  const [collection, second, third] = args
  try {
    switch (method) {
      case 'get': {
        if (typeof collection !== 'string' || typeof second !== 'string') return capabilityError('bad_request', 'get takes a collection and a row id.')
        const read = await deps.service.readRows(workspace, id, collection)
        const row = read.collections[0]?.rows.find((one) => one.id === second)
        return { ok: true, value: row ? row.data : null }
      }
      case 'list': {
        if (typeof collection !== 'string') return capabilityError('bad_request', 'list takes a collection.')
        const read = await deps.service.readRows(workspace, id, collection)
        return { ok: true, value: read.collections[0]?.rows ?? [] }
      }
      case 'add': {
        const written = await deps.service.writeRows(workspace, id, [{ op: 'add', collection, data: second }], 'user')
        return { ok: true, value: { id: written.added[0] } }
      }
      case 'set':
        await deps.service.writeRows(workspace, id, [{ op: 'set', collection, id: second, data: third }], 'user')
        return { ok: true, value: null }
      case 'update':
        await deps.service.writeRows(workspace, id, [{ op: 'update', collection, id: second, data: third }], 'user')
        return { ok: true, value: null }
      case 'delete':
        await deps.service.writeRows(workspace, id, [{ op: 'delete', collection, id: second }], 'user')
        return { ok: true, value: null }
    }
  } catch (error) {
    return rowsOrFilesError(error)
  }
  return capabilityError('unknown_method', `"db" has no function "${method}".`)
}

/** `files` (ART-46): the project folder, read-only. Bytes travel as `{ $bytes }` (base64). */
async function callFiles(config: ArtifactConfig, method: string, args: unknown[], deps: ArtifactCapabilityDeps): Promise<ArtifactCapabilityCallResult> {
  try {
    const root = deps.projectFolder ? await deps.projectFolder(config).catch(() => undefined) : undefined
    if (method === 'list') {
      const options = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { path?: unknown; recursive?: unknown }
      return { ok: true, value: await listProjectFiles(root, options) }
    }
    if (method === 'read') {
      const options = (args[1] && typeof args[1] === 'object' ? args[1] : {}) as { offset?: unknown; length?: unknown }
      const read = await readProjectFile(root, args[0], options)
      return { ok: true, value: { path: read.path, size: read.size, offset: read.offset, truncated: read.truncated, bytes: { $bytes: read.bytes.toString('base64') } } }
    }
  } catch (error) {
    return rowsOrFilesError(error)
  }
  return capabilityError('unknown_method', `"files" has no function "${method}".`)
}

function isRequest(value: unknown): value is ArtifactCapabilityCallRequest {
  if (!value || typeof value !== 'object') return false
  const request = value as Partial<ArtifactCapabilityCallRequest>
  return (
    isArtifactId(request.id) &&
    typeof request.base === 'number' &&
    Number.isInteger(request.base) &&
    request.base >= 1 &&
    typeof request.capability === 'string' &&
    typeof request.method === 'string' &&
    (request.args === undefined || (Array.isArray(request.args) && request.args.length <= 4))
  )
}

export async function callArtifactCapability(
  workspace: ArtifactWorkspace,
  request: unknown,
  deps: ArtifactCapabilityDeps,
): Promise<ArtifactCapabilityCallResult> {
  if (!isRequest(request)) return capabilityError('bad_request', 'The call is not well formed.')
  if (!deps.enabled()) return capabilityError('disabled', 'Page capabilities are turned off in Settings → Creations.')

  const config = await deps.service.get(workspace, request.id)
  if (!config) return capabilityError('unavailable', 'This artifact no longer exists.')
  if (!isPageType(config.type)) return capabilityError('unavailable', 'Only pages have capabilities.')
  const drawn = await deps.service.getVersion(workspace, request.id, request.base).catch(() => null)
  if (!drawn || 'error' in drawn) return capabilityError('unavailable', `Version ${request.base} of this page cannot be read.`)
  // ART-65: what the frame drew is the page (an app's built page), so its declarations are read there
  const page = await readArtifactPageContent(workspace.rootPath, config, { n: drawn.version.n, content: drawn.content }).catch(() => null)
  if (page === null) return capabilityError('unavailable', `Version ${request.base} of this page has not been built.`)

  const resolved = resolveCapabilityCall(declaredCapabilities(config, page), request.capability, request.method)
  if (!resolved.ok) return resolved
  const { capability, method } = resolved.value
  if (deps.allowed && !deps.allowed(capability)) {
    return capabilityError('disabled', `Your organisation does not allow pages to use "${capability}".`)
  }
  if (deps.viewOnly && !VIEWING_METHODS[capability].includes(method)) {
    return capabilityError('read_only', 'You can only view this workspace, so this page can show its data but not change it.')
  }

  const access = capabilityAccess(config, capability, method)
  if (deps.viewOnly && access !== 'allowed') {
    return capabilityError('not_granted', `The owner of this workspace has not allowed this page to use "${capability}".`)
  }
  if (access === 'denied') {
    return capabilityError('not_granted', `You did not allow this page to use "${capability}". Change it in the viewer's Permissions.`)
  }
  if (access === 'ask') {
    return { ok: false, error: { code: 'needs_consent', message: 'The person has not answered yet.', capability } }
  }
  if (!deps.limiter.take(`${workspace.id}:${request.id}`, method)) {
    return capabilityError('rate_limited', 'This page made too many calls in the last minute. Try again shortly.')
  }

  const args = request.args ?? []
  if (capability === 'artifact' && method === 'read') {
    return { ok: true, value: { html: stripCapabilityShim(page), version: drawn.version.n, name: config.name } }
  }

  if (capability === 'artifact' && method === 'publish') {
    // publish saves HTML as the next version; an app's version is its TSX, so it does not apply (ART-65):
    // an app keeps data in rows (ART-70)
    if (config.type !== 'html') {
      return capabilityError('unavailable', 'An app cannot save its page as a new version: keep what people enter in rows (useRows from @nexgile/artifact).')
    }
    const checked = validatePublishArgs(args)
    if (!checked.ok) return checked
    if (request.base !== config.currentVersion) {
      return capabilityError(
        'stale',
        `Version ${config.currentVersion} was saved after version ${request.base}, which this page was drawn from, so nothing was saved. Reload the page and try again.`,
      )
    }
    const html = stripCapabilityShim(checked.value.html)
    const form = credentialFormRefusal(html)
    if (form) return capabilityError('refused', form)
    // ART-19: the page contract lint, as for the agent's writes: blocking findings refuse, the rest are kept on the version
    const findings = lintPageContract(html)
    const blocking = findings.filter(isBlockingFinding)
    if (blocking.length > 0) return capabilityError('refused', contractRefusalText(blocking))
    try {
      const written = await deps.service.update(
        workspace,
        request.id,
        {
          base: request.base,
          content: html,
          changeNote: 'Saved by the page',
          check: { ok: findings.length === 0, checkedAt: new Date().toISOString(), lint: findings },
        },
        { kind: 'user' },
      )
      return { ok: true, value: { version: written.version.n } }
    } catch (error) {
      if (error instanceof ArtifactStoreError) {
        if (error.problem === 'stale_base') return capabilityError('stale', 'A newer version was saved first, so nothing was saved. Reload the page and try again.')
        if (error.problem === 'secret') return capabilityError('refused', error.message)
        if (error.problem === 'too_large') return capabilityError('too_large', error.message)
      }
      return capabilityError('failed', error instanceof Error ? error.message : 'The page could not be saved.')
    }
  }

  if (capability === 'db') return callDb(workspace, request.id, method, args, deps)
  if (capability === 'files') return callFiles(config, method, args, deps)
  if (capability === 'ai' && method === 'complete') return callAi(workspace, config, args, deps)

  if (capability === 'downloads' && method === 'offer') {
    const file = args[0] as { name?: unknown; sizeBytes?: unknown } | undefined
    if (!file || typeof file.name !== 'string' || typeof file.sizeBytes !== 'number' || !Number.isFinite(file.sizeBytes) || file.sizeBytes < 0) {
      return capabilityError('bad_request', 'offer takes { name, mime, bytes }.')
    }
    if (file.sizeBytes > CAPABILITY_DOWNLOAD_MAX_BYTES) {
      return capabilityError('too_large', `The file is larger than ${CAPABILITY_DOWNLOAD_MAX_BYTES / (1024 * 1024)} MB, so it was not offered.`)
    }
    return { ok: true, value: { name: safeFileName(file.name) } }
  }

  return capabilityError('unknown_method', `"${capability}" has no function "${method}".`)
}

export type { ArtifactCapabilityCallRequest, ArtifactCapabilityCallResult }

/** What an exported page answers to a row write (ART-46): it is a copy. */
export const EXPORTED_ROWS_READ_ONLY = 'This is an exported copy of the page: its rows can be read here, but changed only in the app.'

/** What a page drawn in Compare answers to a row write (#550): both versions show the rows kept now. */
export const COMPARED_ROWS_READ_ONLY = 'This version is shown to compare: its rows can be read here, but changed only in the app.'

/**
 * A page's HTML (as built, without the viewer's script) with what it declared working read-only
 * (ART-46): `db` reads the rows kept now, every write answers `readOnly`, and the other
 * capabilities `unavailable`. A page that declares nothing is returned as it is. `rows` counts the
 * rows it holds.
 */
export async function pageWithKeptRows(
  workspace: ArtifactWorkspace,
  config: Pick<ArtifactConfig, 'id' | 'type' | 'capabilities'>,
  page: string,
  service: Pick<ArtifactService, 'readRows'>,
  readOnly: string,
): Promise<{ html: string; rows: number }> {
  const html = stripCapabilityShim(page)
  const declared = declaredCapabilities(config, html)
  if (declared.length === 0) return { html, rows: 0 }
  const kept = declared.includes('db') ? await service.readRows(workspace, config.id) : { collections: [] }
  const rows = kept.collections.reduce((sum, collection) => sum + collection.rows.length, 0)
  return { html: injectCapabilityShim(html, declared, { collections: kept.collections, readOnly }), rows }
}

/**
 * A page's HTML for an export (ART-36), with what it declared working read-only (`pageWithKeptRows`).
 */
export async function pageHtmlForExport(
  workspace: ArtifactWorkspace,
  id: string,
  version: number | undefined,
  service: Pick<ArtifactService, 'getVersion' | 'readRows'>,
): Promise<string> {
  const read = await service.getVersion(workspace, id, version)
  if ('error' in read) throw new Error(`Version ${read.version} of artifact "${id}" cannot be read.`)
  if (!isPageType(read.config.type)) return read.content
  // ART-65: an app's page is its built page (throws ArtifactPageNotBuiltError when it has none)
  const page = await readArtifactPageContent(workspace.rootPath, read.config, { n: read.version.n, content: read.content })
  return (await pageWithKeptRows(workspace, read.config, page, service, EXPORTED_ROWS_READ_ONLY)).html
}
