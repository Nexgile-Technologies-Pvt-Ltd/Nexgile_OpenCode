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
 * 4. A rate per artifact (`ArtifactCapabilityRateLimiter`), and sizes (publish 5 MB, a file 50 MB).
 *
 * `artifact.publish` writes the next version with the person as author: the viewer's script is
 * taken out, a form that sends a password away is refused (ART-24), the page contract lint runs
 * (ART-19: blocking findings refuse, the rest are kept on the version), and the store's secret
 * check applies (ART-23). Only the viewer calls this: no agent tool, scheduled task or automation can,
 * so nothing is granted without a person.
 */

import {
  ArtifactCapabilityRateLimiter,
  CAPABILITY_DOWNLOAD_MAX_BYTES,
  capabilityAccess,
  capabilityError,
  declaredCapabilities,
  resolveCapabilityCall,
  safeFileName,
  stripCapabilityShim,
  validatePublishArgs,
  type ArtifactCapabilityCallRequest,
  type ArtifactCapabilityCallResult,
} from '@nexgile/shared/artifacts/capabilities'
import { ArtifactStoreError } from '@nexgile/shared/artifacts/store'
import { isArtifactId } from '@nexgile/shared/artifacts/validation'
import { credentialFormRefusal } from '@nexgile/shared/artifacts/trust'
import type { ArtifactService, ArtifactWorkspace } from './service'
import { contractRefusalText, isBlockingFinding, lintPageContract } from './contract-lint'

export interface ArtifactCapabilityDeps {
  service: Pick<ArtifactService, 'get' | 'getVersion' | 'update'>
  /** Settings → Artifacts: page capabilities on (and artifacts on). */
  enabled: () => boolean
  limiter: ArtifactCapabilityRateLimiter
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
  if (!deps.enabled()) return capabilityError('disabled', 'Page capabilities are turned off in Settings → Artifacts.')

  const config = await deps.service.get(workspace, request.id)
  if (!config) return capabilityError('unavailable', 'This artifact no longer exists.')
  if (config.type !== 'html') return capabilityError('unavailable', 'Only pages have capabilities.')
  const drawn = await deps.service.getVersion(workspace, request.id, request.base).catch(() => null)
  if (!drawn || 'error' in drawn) return capabilityError('unavailable', `Version ${request.base} of this page cannot be read.`)

  const resolved = resolveCapabilityCall(declaredCapabilities(config, drawn.content), request.capability, request.method)
  if (!resolved.ok) return resolved
  const { capability, method } = resolved.value

  const access = capabilityAccess(config, capability, method)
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
    return { ok: true, value: { html: stripCapabilityShim(drawn.content), version: drawn.version.n, name: config.name } }
  }

  if (capability === 'artifact' && method === 'publish') {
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
