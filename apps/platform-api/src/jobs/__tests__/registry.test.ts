import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { redactSensitiveValues } from '@nexgile/shared/utils/redaction'
import { AUDIT_ANCHOR_EVERY_SECONDS, AUDIT_COUNT_EVERY_SECONDS, AUDIT_RETENTION_EVERY_SECONDS, AUDIT_SEAL_EVERY_SECONDS, AUDIT_VERIFY_EVERY_SECONDS } from '../../audit/jobs.ts'
import { registerPlatformJobs, RATE_LIMIT_CLEANUP_EVERY_SECONDS, RETENTION_SWEEP_EVERY_SECONDS } from '../platform-jobs.ts'
import type { GitServices } from '../../modules/git/index.ts'
import { registerGitJobs } from '../../modules/git/jobs.ts'
import { registerTokenJobs } from '../../modules/git/token-jobs.ts'
import { registerTokenValidateJobs } from '../../modules/git/token-validate.ts'
import { registerPushLook, type PushLookDeps } from '../../modules/git/push-look.ts'
import { registerGitLabWebhookJob, type GitLabWebhookJobDeps } from '../../modules/git/gitlab-webhooks.ts'
import type { GitTokenDeps } from '../../modules/git/connections.ts'
import { registerSsoJobs, type SsoJobDeps } from '../../modules/sso/jobs.ts'
import { defaultJobRegistry, JobRegistry } from '../registry.ts'

describe('job registry', () => {
  test('the platform jobs are registered with their schedules', () => {
    const registry = new JobRegistry()
    registerPlatformJobs(registry)
    registerPlatformJobs(registry) // twice is harmless
    expect(registry.names.sort()).toEqual([
      'audit.anchor',
      'audit.count',
      'audit.prove',
      'audit.retention',
      'audit.seal',
      'audit.verify',
      'idempotency.cleanup',
      'identity.cleanup',
      'invitations.cleanup',
      'org.on_deleted',
      'org_slugs.cleanup',
      'rate_limit.cleanup',
      'retention.sweep',
    ])
    expect(registry.get('identity.cleanup')!.schedule).toEqual({ everySeconds: 86_400 })
    expect(registry.get('invitations.cleanup')!.schedule).toEqual({ everySeconds: 86_400 })
    expect(registry.get('org_slugs.cleanup')!.schedule).toEqual({ everySeconds: 86_400 })
    // Enqueued by an organisation deletion, never on a schedule.
    expect(registry.get('org.on_deleted')!.schedule).toBeUndefined()
    expect(registry.get('idempotency.cleanup')!.schedule).toEqual({ everySeconds: 3600 })
    expect(registry.get('retention.sweep')!.schedule).toEqual({ everySeconds: RETENTION_SWEEP_EVERY_SECONDS })
    expect(registry.get('rate_limit.cleanup')!.schedule).toEqual({ everySeconds: RATE_LIMIT_CLEANUP_EVERY_SECONDS })
    // The audit log (PLT-10): sealing every 2 s, verification weekly, anchors and retention daily.
    expect(registry.get('audit.seal')!.schedule).toEqual({ everySeconds: AUDIT_SEAL_EVERY_SECONDS })
    expect(registry.get('audit.verify')!.schedule).toEqual({ everySeconds: AUDIT_VERIFY_EVERY_SECONDS })
    expect(registry.get('audit.anchor')!.schedule).toEqual({ everySeconds: AUDIT_ANCHOR_EVERY_SECONDS })
    expect(registry.get('audit.retention')!.schedule).toEqual({ everySeconds: AUDIT_RETENTION_EVERY_SECONDS })
    // SEE-6, the numbers above the log: the days are counted every 10 minutes, a proof is made when somebody asks for it
    expect(registry.get('audit.count')!.schedule).toEqual({ everySeconds: AUDIT_COUNT_EVERY_SECONDS })
    expect(registry.get('audit.prove')!.schedule).toBeUndefined()
    expect([AUDIT_SEAL_EVERY_SECONDS, AUDIT_VERIFY_EVERY_SECONDS, AUDIT_ANCHOR_EVERY_SECONDS, AUDIT_RETENTION_EVERY_SECONDS]).toEqual([2, 604_800, 86_400, 86_400])
    expect(RETENTION_SWEEP_EVERY_SECONDS).toBe(86_400)
    expect(RATE_LIMIT_CLEANUP_EVERY_SECONDS).toBe(300)
  })

  test('no sample payload of a registered kind holds a secret (redactSensitiveValues changes nothing)', async () => {
    registerPlatformJobs(defaultJobRegistry)
    // the job kinds of the test fixture too, as later issues' kinds will be
    await import('../../../test/fixtures/job-kinds.ts')
    const entries = defaultJobRegistry.entries()
    expect(entries.length).toBeGreaterThanOrEqual(3)
    for (const [kind, def] of entries) {
      expect({ kind, payload: redactSensitiveValues(def.samplePayload) }).toEqual({ kind, payload: def.samplePayload })
    }
  })

  test('the Git jobs (PLT-05): their kinds and schedules, and sample payloads without a secret', () => {
    const registry = new JobRegistry()
    registerGitJobs(registry, {} as GitServices)
    expect(registry.names.sort()).toEqual(['git.repositories.removed', 'github.deliveries.cleanup', 'github.deliveries.lost', 'github.repositories.sync', 'github.repositories.sync_all', 'github.webhook'])
    expect(registry.get('github.repositories.sync_all')!.schedule).toEqual({ everySeconds: 6 * 3600 })
    expect(registry.get('github.deliveries.cleanup')!.schedule).toEqual({ everySeconds: 86_400 })
    expect(registry.get('github.webhook')!.schedule).toBeUndefined()
    for (const [kind, def] of registry.entries()) {
      expect({ kind, payload: redactSensitiveValues(def.samplePayload) }).toEqual({ kind, payload: def.samplePayload })
      // a payload names rows and deliveries, never a token or a webhook body
      expect(JSON.stringify(def.samplePayload)).not.toMatch(/gh[supor]_|token|secret|payload/i)
    }
  })

  test('the token connection jobs (PLT-06): their kinds and schedule, and sample payloads without a secret', () => {
    const registry = new JobRegistry()
    registerTokenJobs(registry, () => ({}) as GitTokenDeps)
    expect(registry.names.sort()).toEqual(['git.tokens.sync', 'git.tokens.sync_all'])
    expect(registry.get('git.tokens.sync_all')!.schedule).toEqual({ everySeconds: 6 * 3600 })
    expect(registry.get('git.tokens.sync')!.schedule).toBeUndefined()
    for (const [kind, def] of registry.entries()) {
      expect({ kind, payload: redactSensitiveValues(def.samplePayload) }).toEqual({ kind, payload: def.samplePayload })
      expect(JSON.stringify(def.samplePayload)).not.toMatch(/glpat-|token"|secret|payload/i)
    }
  })

  test('the daily token validation and the GitLab webhook job (PLT-06): kinds, schedules, payloads without a secret or a body', () => {
    const registry = new JobRegistry()
    registerTokenValidateJobs(registry, () => ({}) as GitTokenDeps)
    registerGitLabWebhookJob(registry, () => ({}) as GitLabWebhookJobDeps, () => ({}) as never)
    expect(registry.names.sort()).toEqual(['git.token.validate', 'git.token.validate_one', 'gitlab.webhook'])
    expect(registry.get('git.token.validate')!.schedule).toEqual({ everySeconds: 86_400 })
    expect(registry.get('git.token.validate_one')!.schedule).toBeUndefined()
    expect(registry.get('gitlab.webhook')!.schedule).toBeUndefined()
    for (const [kind, def] of registry.entries()) {
      expect({ kind, payload: redactSensitiveValues(def.samplePayload) }).toEqual({ kind, payload: def.samplePayload })
      expect(JSON.stringify(def.samplePayload)).not.toMatch(/glpat-|whsec_|token"|secret|"payload"/i)
    }
  })

  test('the jobs of single sign-on (PLT-18): kinds, the daily re-check, certificate check and hourly cleanup, payloads of ids only', () => {
    const registry = new JobRegistry()
    registerSsoJobs(registry, () => ({}) as SsoJobDeps)
    registerSsoJobs(registry, () => ({}) as SsoJobDeps) // twice is harmless
    expect(registry.names.sort()).toEqual(['sso.certificates.check', 'sso.cleanup', 'sso.domains.recheck', 'sso.domains.recheck_one'])
    expect(registry.get('sso.cleanup')!.schedule).toEqual({ everySeconds: 3600 })
    expect(registry.get('sso.certificates.check')!.schedule).toEqual({ everySeconds: 86_400 })
    expect(registry.get('sso.domains.recheck')!.schedule).toEqual({ everySeconds: 86_400 })
    expect(registry.get('sso.domains.recheck_one')!.schedule).toBeUndefined()
    for (const [kind, def] of registry.entries()) {
      expect({ kind, payload: redactSensitiveValues(def.samplePayload) }).toEqual({ kind, payload: def.samplePayload })
      expect(JSON.stringify(def.samplePayload)).not.toMatch(/token|secret|domain"/i)
    }
  })

  test("the look for pushes to GitLab repositories (RPO-2.2): kinds, every 15 minutes, payloads without a secret", () => {
    const registry = new JobRegistry()
    registerPushLook(registry, () => ({}) as PushLookDeps)
    registerPushLook(registry, () => ({}) as PushLookDeps) // twice is harmless
    expect(registry.names.sort()).toEqual(['git.pushes.found', 'git.pushes.look', 'git.pushes.sweep'])
    expect(registry.get('git.pushes.sweep')!.schedule).toEqual({ everySeconds: 900 })
    for (const kind of ['git.pushes.look', 'git.pushes.found']) expect(registry.get(kind)!.schedule).toBeUndefined()
    for (const [kind, def] of registry.entries()) {
      expect({ kind, payload: redactSensitiveValues(def.samplePayload) }).toEqual({ kind, payload: def.samplePayload })
      expect(JSON.stringify(def.samplePayload)).not.toMatch(/glpat-|whsec_|token"|secret|"payload"/i)
    }
  })

  test('the redaction check would catch a token in a payload', () => {
    const payload = { installation_id: 42, access_token: 'ghs_abc' }
    expect(redactSensitiveValues(payload)).not.toEqual(payload)
  })

  test('refuses bad kinds, duplicates and missing parts', () => {
    const registry = new JobRegistry()
    const def = { handler: async () => {}, samplePayload: {} }
    registry.register('x.one', def)
    expect(() => registry.register('x.one', def)).toThrow('registered twice')
    expect(() => registry.register('nodot', def)).toThrow('area.action')
    expect(() => registry.register('x.two', { samplePayload: {} } as never)).toThrow('no handler')
    expect(() => registry.register('x.three', { handler: async () => {} } as never)).toThrow('no samplePayload')
    expect(() => registry.register('x.four', { ...def, schedule: { everySeconds: 0 } })).toThrow('everySeconds')
  })

  test('a job that a later release queued is read: no handler refuses a field that it does not know', async () => {
    const src = join(import.meta.dir, '../..')
    const strict: string[] = []
    let read = 0
    for await (const file of new Bun.Glob('**/*.ts').scan({ cwd: src })) {
      if (file.includes('__tests__')) continue
      const text = await Bun.file(join(src, file)).text()
      if (!/\bregistry\b|JobHandler/.test(text)) continue
      for (const [, schema] of text.matchAll(/(\w+|\))\.(?:safeParse|parse)\(payload\b/g)) {
        read++
        const isStrict = schema === ')' ? /strictObject\(.*\)\.(?:safeParse|parse)\(payload\b/.test(text) : new RegExp(`const ${schema}\\b[^=\\n]*= *z\\.strictObject`).test(text)
        if (isStrict) strict.push(`${file}: ${schema}`)
      }
    }
    expect(read).toBeGreaterThan(20)
    expect(strict).toEqual([])
  })
})
