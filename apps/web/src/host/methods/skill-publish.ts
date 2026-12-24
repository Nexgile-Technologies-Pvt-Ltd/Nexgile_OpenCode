/**
 * Publish to organisation in a cloud workspace (SAG-03 step 4): the shared skill page's `publishSkillToLibrary`, which
 * the desktop answers in its main process (`skills:publishToLibrary`), is the web host's here. It calls the platform's
 * `skills.library.publishFromWorkspace` for the page's own workspace and organisation (`conn.platform`); platform-api
 * has the workspace's runner pack the folder (`skills:exportBundle`, PLT-15's `callRunner` with `service: 'skills'`)
 * and stores the new version. The page's runner workspace id is not sent: the platform workspace stands for it.
 *
 * - A global (**Save for me** puts one there), workspace or project skill, and only to the workspace's own organisation; the development runner has no platform behind it, so nothing is sent there.
 * - One `Idempotency-Key` per press, so the client's retries make one version (PLT-13).
 * - The answer is the skill page's `SkillPublishResult`; a refusal is worded from its code (never the API's English
 *   message), with the rule and file of `bundle_invalid` and the findings of `scan_blocked`.
 */
import { createIdempotencyKey, LIBRARY_WORKSPACE_SOURCES, PlatformApiError, type PlatformClient } from '@nexgile/platform-client'
import type { SkillPublishRequest, SkillPublishResult } from '@nexgile/shared/skills/library-publish-types'
import { isBundleRule, RULE_KEYS } from '../../specs/skills-library/rule-keys'
import type { PlatformWorkspace } from '../files/large-files'

type Translate = (key: string, values?: Record<string, unknown>) => string

export interface SkillPublishDeps {
  platform: Pick<PlatformClient, 'call'>
  /** The page's organisation and platform workspace; null on the development runner. */
  target: () => PlatformWorkspace | null
  /** The organisation's name, for the page's answer (the session's memberships). */
  orgName: (orgId: string) => string
  t: Translate
  /** A test passes its own. */
  idempotencyKey?: () => string
}

/** Most findings the answer lists (the library's report keeps up to 100). */
const FINDINGS_SHOWN = 20

function findingLines(details: unknown): string[] {
  const list = (details as { findings?: unknown } | undefined)?.findings
  if (!Array.isArray(list)) return []
  return list.slice(0, FINDINGS_SHOWN).map((f) => {
    const x = f as { ruleId?: unknown; file?: unknown; line?: unknown }
    const where = typeof x.file === 'string' ? ` (${x.file}${typeof x.line === 'number' && x.line > 0 ? `:${x.line}` : ''})` : ''
    return `${typeof x.ruleId === 'string' ? x.ruleId : 'finding'}${where}`
  })
}

/** A refusal of the publish route as the skill page shows it. */
export function publishRefusal(error: unknown, t: Translate): Extract<SkillPublishResult, { ok: false }> {
  if (!(error instanceof PlatformApiError)) return { ok: false, code: 'unreachable', message: t('specs.skillsLibrary.publish.unreachable') }
  const details = error.details as { rule?: unknown; file?: unknown; reason?: unknown } | undefined
  switch (error.code) {
    case 'bundle_invalid': {
      const rule = isBundleRule(details?.rule) ? details.rule : 'tar'
      const file = typeof details?.file === 'string' ? details.file : undefined
      return {
        ok: false,
        code: 'bundle_invalid',
        message: file ? t('specs.skillsLibrary.publish.bundleInvalidFile', { rule: t(RULE_KEYS[rule]), file }) : t('specs.skillsLibrary.publish.bundleInvalid', { rule: t(RULE_KEYS[rule]) }),
        rule,
        ...(file ? { file } : {}),
      }
    }
    case 'bundle_too_large':
      return { ok: false, code: 'bundle_too_large', message: t('specs.skillsLibrary.errors.bundleTooLarge') }
    case 'scan_blocked':
      return { ok: false, code: 'scan_blocked', message: t('specs.skillsLibrary.errors.scanBlocked'), findings: findingLines(error.details) }
    case 'feature_disabled':
      return { ok: false, code: 'feature_disabled', message: t('specs.skillsLibrary.errors.disabled') }
    case 'forbidden':
      return { ok: false, code: 'forbidden', message: t('specs.skillsLibrary.publish.forbidden') }
    case 'not_found':
      return { ok: false, code: 'not_found', message: t('specs.skillsLibrary.publish.notFound') }
    case 'conflict':
      if (details?.reason === 'workspace_not_running') return { ok: false, code: 'failed', message: t('specs.skillsLibrary.publish.notRunning') }
      break
    case 'rate_limited':
      return { ok: false, code: 'failed', message: t('specs.skillsLibrary.publish.rateLimited', { seconds: error.retryAfterSeconds ?? 60 }) }
    case 'unavailable':
    case 'network':
    case 'timeout':
      return { ok: false, code: 'unreachable', message: t('specs.skillsLibrary.publish.unreachable') }
  }
  return {
    ok: false,
    code: 'failed',
    message: error.requestId ? t('specs.skillsLibrary.publish.failedWithId', { requestId: error.requestId }) : t('specs.skillsLibrary.publish.failed'),
  }
}

export function createSkillPublish(deps: SkillPublishDeps): Pick<import('@nexgile/app-ui/shared/types').ElectronAPI, 'publishSkillToLibrary'> {
  const key = deps.idempotencyKey ?? createIdempotencyKey
  return {
    async publishSkillToLibrary(_workspaceId: string, request: SkillPublishRequest): Promise<SkillPublishResult> {
      const target = deps.target()
      if (!target) return { ok: false, code: 'not_found', message: deps.t('specs.skillsLibrary.publish.noCloudWorkspace') }
      if (request.orgId !== target.orgId) return { ok: false, code: 'not_found', message: deps.t('specs.skillsLibrary.publish.otherOrganisation') }
      if (!(LIBRARY_WORKSPACE_SOURCES as readonly string[]).includes(request.source)) return { ok: false, code: 'not_found', message: deps.t('specs.skillsLibrary.publish.notFound') }
      try {
        const { skill, version } = await deps.platform.call(
          'skills.library.publishFromWorkspace',
          {
            params: { orgId: target.orgId, workspaceId: target.workspaceId },
            body: { slug: request.slug, source: request.source, ...(request.source === 'project' && request.workingDirectory ? { workingDirectory: request.workingDirectory } : {}) },
          },
          { idempotencyKey: key() },
        )
        return {
          ok: true,
          orgId: target.orgId,
          orgName: deps.orgName(target.orgId),
          skillId: skill.id,
          version: version.version,
          review: version.review,
          scan: version.scan.counts,
        }
      } catch (error) {
        return publishRefusal(error, deps.t)
      }
    },
  }
}
