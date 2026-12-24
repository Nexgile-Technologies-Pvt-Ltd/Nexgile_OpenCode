/**
 * SAG-03 step 4: Publish to organisation in a cloud workspace. The skill page's `publishSkillToLibrary` is the web
 * host's: it calls `skills.library.publishFromWorkspace` for the page's own workspace and organisation, with one
 * Idempotency-Key per press, and answers the skill page's `SkillPublishResult`. Nothing is sent on the development
 * runner, to another organisation, or for a skill of another source. Each refusal is worded from its code (with the
 * rule and file of `bundle_invalid` and the findings of `scan_blocked`), never the API's English message.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type LibraryPublishResult, type PlatformErrorCode } from '@nexgile/platform-client'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { createSkillPublish, publishRefusal } from '../methods/skill-publish'
import { METHOD_DISPOSITIONS } from '../method-dispositions'
import { setupHost } from './fakes'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const OTHER_ORG = '00000000-0000-4000-8000-0000000000a2'
const WORKSPACE = '00000000-0000-4000-8000-00000000d001'
const SKILL = '00000000-0000-4000-8000-00000000c001'
const T0 = '2026-12-10T09:00:00.000Z'
const messages = LOCALE_REGISTRY.en.messages as Record<string, string>

/** The English words, with `{{x}}` filled in (enough for these sentences). */
const t = (key: string, values: Record<string, unknown> = {}) => {
  const text = messages[key]
  if (text === undefined) throw new Error(`missing key ${key}`)
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name] ?? ''))
}

const ANSWER: LibraryPublishResult = {
  skill: {
    id: SKILL, orgId: ORG, name: 'release-notes', description: null, state: 'active', forEveryone: false, createdBy: null, createdAt: T0,
    latestVersion: 1, approvedVersion: null, pendingVersions: 1, installedForMe: false, workspaceInstalls: 0,
  },
  version: {
    skillId: SKILL, version: 1, sha256: 'b'.repeat(64), sizeBytes: 100, fileCount: 1,
    scan: { files: 1, bytes: 100, counts: { high: 0, medium: 1, low: 2 }, findings: [], truncated: false, level: 'block-high' },
    review: 'pending', reviewedBy: null, reviewedAt: null, publishedBy: null,
    publishedFrom: { kind: 'cloud_workspace', workspaceId: WORKSPACE, source: 'workspace' }, publishedAt: T0,
  },
}

type Call = { id: string; input: unknown; options: unknown }

function setup(opts: { answer?: () => Promise<unknown>; platform?: { orgId: string; workspaceId: string } | null } = {}) {
  const calls: Call[] = []
  let keys = 0
  const method = createSkillPublish({
    platform: {
      call: (async (id: string, input: unknown, options: unknown) => {
        calls.push({ id, input, options })
        return opts.answer ? opts.answer() : ANSWER
      }) as never,
    },
    target: () => (opts.platform === undefined ? { orgId: ORG, workspaceId: WORKSPACE } : opts.platform),
    orgName: (id) => (id === ORG ? 'Acme Dev' : ''),
    t,
    idempotencyKey: () => `key-${++keys}`,
  })
  return { calls, publish: method.publishSkillToLibrary }
}

const apiError = (status: number, code: PlatformErrorCode, details?: Record<string, unknown>, extra: { requestId?: string; retryAfterSeconds?: number } = {}) =>
  new PlatformApiError({ status, code, message: `${code}: the API's own English (test)`, ...extra, ...(details ? { details } : {}) })

describe('Publish to organisation in a cloud workspace', () => {
  test('a workspace skill: the publish route for the page\'s workspace, one key per press, the version as the page shows it', async () => {
    const { calls, publish } = setup()
    const result = await publish('runner-ws', { slug: 'release-notes', source: 'workspace', orgId: ORG })
    expect(result).toEqual({ ok: true, orgId: ORG, orgName: 'Acme Dev', skillId: SKILL, version: 1, review: 'pending', scan: { high: 0, medium: 1, low: 2 } })
    expect(calls).toEqual([{ id: 'skills.library.publishFromWorkspace', input: { params: { orgId: ORG, workspaceId: WORKSPACE }, body: { slug: 'release-notes', source: 'workspace' } }, options: { idempotencyKey: 'key-1' } }])
    await publish('runner-ws', { slug: 'release-notes', source: 'workspace', orgId: ORG })
    expect((calls[1]!.options as { idempotencyKey: string }).idempotencyKey).toBe('key-2')
  })

  test('a project skill sends its folder; a workspace skill never does', async () => {
    const { calls, publish } = setup()
    await publish('runner-ws', { slug: 'release-notes', source: 'project', orgId: ORG, workingDirectory: '/workspace/acme-app' })
    await publish('runner-ws', { slug: 'release-notes', source: 'workspace', orgId: ORG, workingDirectory: '/workspace/acme-app' })
    expect((calls[0]!.input as { body: unknown }).body).toEqual({ slug: 'release-notes', source: 'project', workingDirectory: '/workspace/acme-app' })
    expect((calls[1]!.input as { body: unknown }).body).toEqual({ slug: 'release-notes', source: 'workspace' })
  })

  test('a skill that somebody saved for themselves, in the global folder of the workspace, goes too', async () => {
    const { calls, publish } = setup()
    expect((await publish('runner-ws', { slug: 'java-without-jdk', source: 'global', orgId: ORG })).ok).toBe(true)
    expect((calls[0]!.input as { body: unknown }).body).toEqual({ slug: 'java-without-jdk', source: 'global' })
  })

  test('nothing is sent on the development runner, to another organisation or for a skill of Nexgile', async () => {
    const dev = setup({ platform: null })
    expect(await dev.publish('ws', { slug: 'x', source: 'workspace', orgId: ORG })).toEqual({ ok: false, code: 'not_found', message: t('specs.skillsLibrary.publish.noCloudWorkspace') })
    const cloud = setup()
    expect(await cloud.publish('ws', { slug: 'x', source: 'workspace', orgId: OTHER_ORG })).toEqual({ ok: false, code: 'not_found', message: t('specs.skillsLibrary.publish.otherOrganisation') })
    expect((await cloud.publish('ws', { slug: 'x', source: 'builtin' as never, orgId: ORG })).ok).toBe(false)
    expect(dev.calls).toEqual([])
    expect(cloud.calls).toEqual([])
  })

  test('each refusal in the page\'s words, never the API\'s English message', async () => {
    const cases: Array<[unknown, Record<string, unknown>]> = [
      [apiError(422, 'bundle_invalid', { rule: 'name_mismatch', file: 'SKILL.md' }), { code: 'bundle_invalid', rule: 'name_mismatch', file: 'SKILL.md', message: 'the name in SKILL.md must be the folder\'s name (SKILL.md).' }],
      [apiError(422, 'bundle_invalid', { rule: 'secret', file: 'notes/.env', line: 3, secretRule: 'aws-access-key' }), { code: 'bundle_invalid', rule: 'secret', file: 'notes/.env', message: 'a file holds what looks like a secret (notes/.env).' }],
      [apiError(422, 'bundle_invalid', { rule: 'something-new' }), { code: 'bundle_invalid', rule: 'tar', message: 'the folder could not be packed or read.' }],
      [apiError(422, 'bundle_too_large'), { code: 'bundle_too_large', message: t('specs.skillsLibrary.errors.bundleTooLarge') }],
      [apiError(422, 'scan_blocked', { findings: [{ ruleId: 'curl-pipe-shell', file: 'install.sh', line: 4 }, { ruleId: 'eval', file: 'run.js', line: 0 }] }), { code: 'scan_blocked', message: t('specs.skillsLibrary.errors.scanBlocked'), findings: ['curl-pipe-shell (install.sh:4)', 'eval (run.js)'] }],
      [apiError(403, 'feature_disabled'), { code: 'feature_disabled', message: t('specs.skillsLibrary.errors.disabled') }],
      [apiError(403, 'forbidden'), { code: 'forbidden', message: t('specs.skillsLibrary.publish.forbidden') }],
      [apiError(404, 'not_found'), { code: 'not_found', message: t('specs.skillsLibrary.publish.notFound') }],
      [apiError(409, 'conflict', { reason: 'workspace_not_running' }), { code: 'failed', message: t('specs.skillsLibrary.publish.notRunning') }],
      [apiError(429, 'rate_limited', undefined, { retryAfterSeconds: 120 }), { code: 'failed', message: 'Too many publishes in the last hour. Try again in 120 seconds.' }],
      [apiError(503, 'unavailable'), { code: 'unreachable', message: t('specs.skillsLibrary.publish.unreachable') }],
      [apiError(0, 'network'), { code: 'unreachable', message: t('specs.skillsLibrary.publish.unreachable') }],
      [new TypeError('Failed to fetch'), { code: 'unreachable', message: t('specs.skillsLibrary.publish.unreachable') }],
      [apiError(500, 'internal', undefined, { requestId: 'req_42' }), { code: 'failed', message: t('specs.skillsLibrary.publish.failedWithId', { requestId: 'req_42' }) }],
      [apiError(409, 'conflict', { reason: 'idempotency_key_reused' }), { code: 'failed', message: t('specs.skillsLibrary.publish.failed') }],
    ]
    for (const [error, expected] of cases) {
      const { publish } = setup({ answer: () => Promise.reject(error) })
      const result = await publish('ws', { slug: 'release-notes', source: 'workspace', orgId: ORG })
      expect(result).toEqual({ ok: false, ...expected } as never)
      if (!result.ok) expect(result.message).not.toContain('(test)')
    }
  })

  test('publishRefusal never says what a secret was', () => {
    const refusal = publishRefusal(apiError(422, 'bundle_invalid', { rule: 'secret', file: 'a.txt', line: 1, secretRule: 'aws-access-key' }), t)
    expect(JSON.stringify(refusal)).not.toContain('aws-access-key')
  })
})

describe('the web host answers it', () => {
  test('a browser method: in the host\'s own methods, offered whatever the runner registers', () => {
    expect(METHOD_DISPOSITIONS.publishSkillToLibrary).toEqual({ kind: 'browser' })
    const { host } = setupHost({ kind: 'cloud-runner', registered: [], conn: { platform: { orgId: ORG, workspaceId: WORKSPACE } } })
    try {
      expect(host.browserMethods.has('publishSkillToLibrary')).toBe(true)
      expect(host.capabilities.isMethodAvailable('publishSkillToLibrary')).toBe(true)
    } finally {
      host.dispose()
    }
  })

  test('through the host: the page\'s platform workspace and the given platform client', async () => {
    const calls: unknown[] = []
    const { host, api } = setupHost({
      kind: 'cloud-runner',
      conn: { platform: { orgId: ORG, workspaceId: WORKSPACE } },
      deps: {
        platform: { call: (async (id: string, input: unknown) => { calls.push({ id, input }); return ANSWER }) as never },
        orgName: () => 'Acme Dev',
      },
    })
    try {
      const result = await api.publishSkillToLibrary('runner-ws', { slug: 'release-notes', source: 'workspace', orgId: ORG })
      expect(result).toMatchObject({ ok: true, orgName: 'Acme Dev', version: 1, review: 'pending' })
      expect(calls).toEqual([{ id: 'skills.library.publishFromWorkspace', input: { params: { orgId: ORG, workspaceId: WORKSPACE }, body: { slug: 'release-notes', source: 'workspace' } } }])
    } finally {
      host.dispose()
    }
  })

  test('the development runner has no platform behind it: refused without a request', async () => {
    const calls: unknown[] = []
    const { host, api } = setupHost({ deps: { platform: { call: (async (id: string) => { calls.push(id); return ANSWER }) as never } } })
    try {
      expect(await api.publishSkillToLibrary('runner-ws', { slug: 'release-notes', source: 'workspace', orgId: ORG })).toMatchObject({ ok: false, code: 'not_found' })
      expect(calls).toEqual([])
    } finally {
      host.dispose()
    }
  })
})
