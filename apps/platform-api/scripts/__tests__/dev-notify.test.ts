/**
 * WEB-15 step 12: the development notification script. It refuses outside development and test, an unknown type lists
 * the known ones, and both are checked before the database is opened, so this test needs no PostgreSQL.
 */
import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { NOTIFICATION_TYPES, notificationTypeSpec, type NotificationType } from '../../src/notifications/catalogue.ts'
import { defaultDevPayload, devNotifyTypes } from '../../src/notifications/dev-notify.ts'
import { STUDIO_PROJECT } from '../../src/authz/studio-project.ts'
import { devNotifyGrants, DevNotifyUsageError, parseDevNotifyArgs, runDevNotifyScript } from '../dev-notify.ts'

const SCRIPT = resolve(import.meta.dir, '../dev-notify.ts')
const PACKAGE = resolve(import.meta.dir, '../..')
// A database nobody listens on: reaching it would fail with "cannot reach", which these tests never see.
const NO_DB = 'postgres://nobody:nothing@127.0.0.1:1/none'
const ARGS = ['--org', 'acme-dev', '--user', 'owner@acme.test', '--type', 'thread.needs_you']

function capture() {
  const out: string[] = []
  const err: string[] = []
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } }
}

describe('dev-notify refuses outside development and test', () => {
  for (const env of ['staging', 'production', 'prod']) {
    test(`NEXGILE_ENV=${env} exits 1 naming NEXGILE_ENV, before the database`, async () => {
      const c = capture()
      expect(await runDevNotifyScript(ARGS, { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: c.io })).toBe(1)
      expect(c.err.join('\n')).toContain(`NEXGILE_ENV is ${env}`)
      expect(c.err.join('\n')).not.toContain('cannot reach')
      expect(c.out).toEqual([])
    })
  }

  test('refuses even with bad arguments (the environment is checked first)', async () => {
    const c = capture()
    expect(await runDevNotifyScript(['--type', 'nope'], { env: { NEXGILE_ENV: 'production' }, io: c.io })).toBe(1)
    expect(c.err.join('\n')).toContain('NEXGILE_ENV is production')
  })

  test('as a process: exit code 1 and the reason on stderr', async () => {
    const proc = Bun.spawn([process.execPath, SCRIPT, ...ARGS], { cwd: PACKAGE, env: { ...process.env, NEXGILE_ENV: 'production', DATABASE_URL: NO_DB }, stdout: 'pipe', stderr: 'pipe' })
    const [code, stdout, stderr] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()])
    expect(code).toBe(1)
    expect(stderr).toContain('NEXGILE_ENV is production')
    expect(stdout).toBe('')
    // the program loads the whole platform-api first
  }, 30_000)
})

describe('dev-notify types', () => {
  test('an unknown type exits 2 and lists the known ones, before the database', async () => {
    for (const env of ['development', 'test']) {
      const c = capture()
      expect(await runDevNotifyScript(['--org', 'acme-dev', '--user', 'owner@acme.test', '--type', 'thread.unknown'], { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: c.io })).toBe(2)
      const text = c.err.join('\n')
      expect(text).toContain('unknown type "thread.unknown"')
      for (const type of devNotifyTypes()) expect(text).toContain(type)
      expect(text).not.toContain('cannot reach')
    }
  })

  test('the known types are the catalogue without the invitations, a step of the setup handed over and the questions to a guest, which go to an address with a link, and without what goes to the people at Nexgile or to an address that a customer gave', () => {
    expect(devNotifyTypes()).toEqual((Object.keys(NOTIFICATION_TYPES) as NotificationType[]).filter((t) => !['invitation.received', 'setup.step_received', 'setup.step_ending', 'guest.invitation_received', 'guest.questions', 'studio.given.waits', 'studio.hosted.elsewhere', 'studio.hosted.help_open', 'studio.hosted.operators'].includes(t)))
    expect(() => parseDevNotifyArgs(['--org', 'acme-dev', '--user', 'owner@acme.test', '--type', 'invitation.received'])).toThrow('invitation.received is not sent by this script')
  })

  test('every type the script sends has a default payload its schema accepts', () => {
    const ctx = { workspace: { id: '00000000-0000-4000-8000-000000000001', name: 'Main' }, userId: '00000000-0000-4000-8000-000000000002', now: new Date('2026-12-01T12:00:00Z') }
    for (const type of devNotifyTypes()) {
      const parsed = NOTIFICATION_TYPES[type].payload.safeParse(defaultDevPayload(type, ctx))
      expect({ type, ok: parsed.success, issues: parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.')) }).toEqual({ type, ok: true, issues: [] })
    }
  })
})

describe('who a notification of the script reaches', () => {
  test('it can ask who may see what each type is about: a type it cannot ask about would reach nobody', () => {
    const ctx = { workspace: { id: '00000000-0000-4000-8000-000000000001', name: 'Main' }, userId: '00000000-0000-4000-8000-000000000002', now: new Date('2026-12-01T12:00:00Z') }
    const grants = devNotifyGrants()
    const deaf = devNotifyTypes().filter((type) => {
      const resource = notificationTypeSpec(type).resource
      if (!resource) return false
      const { type: about } = resource.of(defaultDevPayload(type, ctx) as never, '00000000-0000-4000-8000-000000000003')
      // whoever decides about a notice asks about a project of Studio itself (authorize.ts): it needs no resolver
      return about !== STUDIO_PROJECT && !grants.get(about)
    })
    expect(deaf).toEqual([])
  })
})

describe('dev-notify arguments', () => {
  test('flags in either form; the address is lowered; --data lays over the defaults', () => {
    expect(parseDevNotifyArgs(ARGS)).toEqual({ org: 'acme-dev', email: 'owner@acme.test', type: 'thread.needs_you', data: {} })
    expect(parseDevNotifyArgs(['--org=00000000-0000-4000-8000-000000000001', '--user=Owner@Acme.test', '--type=thread.failed', '--data={"title":"Build failed"}'])).toEqual({
      org: '00000000-0000-4000-8000-000000000001',
      email: 'owner@acme.test',
      type: 'thread.failed',
      data: { title: 'Build failed' },
    })
  })

  const bad: [string, string[], string][] = [
    ['no type', ['--org', 'acme-dev', '--user', 'owner@acme.test'], 'name a notification type'],
    ['no org', ['--user', 'owner@acme.test', '--type', 'thread.failed'], '--org needs'],
    ['no user', ['--org', 'acme-dev', '--type', 'thread.failed'], '--user needs'],
    ['an unknown flag', [...ARGS, '--days', '3'], 'unknown option "--days"'],
    ['a flag without a value', ['--org', '--user', 'owner@acme.test', '--type', 'thread.failed'], '--org needs a value'],
    ['a flag twice', [...ARGS, '--type', 'thread.failed'], '--type is given twice'],
    ['data that is not JSON', [...ARGS, '--data', '{nope'], '--data is not JSON'],
    ['data that is an array', [...ARGS, '--data', '[1]'], '--data must be a JSON object'],
    ['data that is null', [...ARGS, '--data', 'null'], '--data must be a JSON object'],
  ]
  for (const [name, argv, message] of bad) {
    test(`${name}: usage error`, () => {
      expect(() => parseDevNotifyArgs(argv)).toThrow(DevNotifyUsageError)
      expect(() => parseDevNotifyArgs(argv)).toThrow(message)
    })
  }

  test('a usage error exits 2 with the usage, before the database', async () => {
    const c = capture()
    expect(await runDevNotifyScript(['--org', 'acme-dev'], { env: { NEXGILE_ENV: 'development', DATABASE_URL: NO_DB }, io: c.io })).toBe(2)
    expect(c.err.join('\n')).toContain('Usage (from apps/platform-api)')
    expect(c.err.join('\n')).not.toContain('cannot reach')
  })
})
