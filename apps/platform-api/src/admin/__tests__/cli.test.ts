/**
 * OPS-16 step 6 without a database: the operator commands' parsing (a flag change without `--reason` or `--operator`
 * is refused before anything is read), the rules a `flags set` makes, the env file of the local stack, and the exit
 * codes. The commands against PostgreSQL run in test/flags.integration.ts. OPS-13 step 7: `suspend` and `unsuspend`
 * name exactly one target and need `--reason` and `--operator` (test/suspension.integration.ts runs them).
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Db } from '@nexgile/db'
import { STUDIO_GAPS_GROUPS } from '@nexgile/platform-client'
import { KNOWN_PLATFORM_VARIABLES, loadConfig, testConfig } from '../../config.ts'
import { flagDefinition, type FlagDefinition } from '../../flags/registry.ts'
import { adminEnv, AdminUsageError, applyFlagChanges, describeRules, parseAdminArgs, parseEnvFile, resolveEnvReferences, runAdmin, type FlagSetChanges } from '../cli.ts'

const ACME = '0193a5b0-0000-7000-8000-000000000a01'
const GLOBEX = '0193a5b0-0000-7000-8000-000000000b02'
const OP = ['--operator', 'ops@nexgile.test']
const WHY = ['--reason', 'incident 42']

const usage = (argv: string[]) => {
  try {
    parseAdminArgs(argv)
    return null
  } catch (e) {
    if (e instanceof AdminUsageError) return e.message
    throw e
  }
}

describe('parseAdminArgs', () => {
  test('the new addresses of an installation', () => {
    expect(parseAdminArgs(['installation', 'addresses', 'list.csv', ...OP])).toEqual({ kind: 'installation.addresses', list: 'list.csv', isSure: false, operator: 'ops@nexgile.test' })
    expect(parseAdminArgs(['installation', 'addresses', '-', '--sure', ...OP])).toEqual({ kind: 'installation.addresses', list: '-', isSure: true, operator: 'ops@nexgile.test' })
    for (const args of [[], ['a.csv'], ['a.csv', 'b.csv', ...OP], ['--sure', ...OP], ['a.csv', '--sure', '--sure', '--name', 'x', ...OP]]) expect(() => parseAdminArgs(['installation', 'addresses', ...args])).toThrow(AdminUsageError)
  })

  test('the commands of step 6', () => {
    expect(parseAdminArgs(['flags', 'list'])).toEqual({ kind: 'flags.list' })
    expect(parseAdminArgs(['flags', 'kill', 'cloud.tasks.start', ...WHY, ...OP])).toEqual({ kind: 'flags.kill', key: 'cloud.tasks.start', reason: 'incident 42', operator: 'ops@nexgile.test' })
    expect(parseAdminArgs(['flags', 'set', 'cloud.terminal', '--enabled', 'true', '--percent', '25', '--allow-org', 'acme', '--deny-org', 'globex', '--deny-org', 'initech', ...WHY, ...OP])).toEqual({
      kind: 'flags.set',
      key: 'cloud.terminal',
      changes: { enabled: true, percent: 25, allowOrgs: ['acme'], denyOrgs: ['globex', 'initech'], removeAllowOrgs: [], removeDenyOrgs: [] },
      reason: 'incident 42',
      operator: 'ops@nexgile.test',
    })
    expect(parseAdminArgs(['flags', 'set', 'cloud.beta_allowlist', '--percent', 'none', '--environments', 'staging,production', ...WHY, ...OP])).toMatchObject({ changes: { percent: null, environments: ['staging', 'production'] } })
    expect(parseAdminArgs(['flags', 'set', 'cloud.beta_allowlist', '--environments', 'all', ...WHY, ...OP])).toMatchObject({ changes: { environments: null } })
    expect(parseAdminArgs(['flags', 'history'])).toEqual({ kind: 'flags.history', key: null, limit: 20 })
    expect(parseAdminArgs(['flags', 'history', 'cloud.signup', '--limit', '5'])).toEqual({ kind: 'flags.history', key: 'cloud.signup', limit: 5 })
    expect(parseAdminArgs(['beta', 'add', '--domain', 'nexgile.test', '--note', 'staff', ...OP])).toEqual({ kind: 'beta.add', entry: { kind: 'domain', value: 'nexgile.test' }, note: 'staff', operator: 'ops@nexgile.test' })
    expect(parseAdminArgs(['beta', 'add', '--org', 'acme', '--note', 'design partner', ...OP])).toMatchObject({ entry: { kind: 'org', value: 'acme' } })
    expect(parseAdminArgs(['beta', 'invite', '--waitlist', ACME, ...OP])).toEqual({ kind: 'beta.invite', waitlistId: ACME, operator: 'ops@nexgile.test' })
    expect(parseAdminArgs(['beta', 'remove', '--id', GLOBEX, ...OP])).toEqual({ kind: 'beta.remove', id: GLOBEX, operator: 'ops@nexgile.test' })
    expect(parseAdminArgs(['beta', 'list'])).toEqual({ kind: 'beta.list' })
    expect(parseAdminArgs(['beta', 'waitlist', '--pending'])).toEqual({ kind: 'beta.waitlist', pending: true })
  })

  test('private-area: whose, of which organisation, and for a hand-over from whom, to whom and why', () => {
    const list = ['private-area', 'list', '--org', 'acme', '--user', 'pia@acme.test']
    expect(parseAdminArgs(list)).toEqual({ kind: 'private-area.list', org: 'acme', user: 'pia@acme.test' })
    const give = { org: 'acme', project: 'SHOP', from: 'pia@acme.test', to: 'eddie@acme.test' }
    const args = (over: Partial<Record<keyof typeof give, string | null>> = {}, tail = [...WHY, ...OP]) => ['private-area', 'hand-over', ...Object.entries({ ...give, ...over }).flatMap(([name, value]) => (value === null ? [] : [`--${name}`, value])), ...tail]
    expect(parseAdminArgs(args())).toEqual({ kind: 'private-area.hand-over', ...give, reason: 'incident 42', operator: 'ops@nexgile.test' })
    expect(usage(['private-area'])).toBe('name a private-area command (list, hand-over)')
    expect(usage(['private-area', 'read', '--org', 'acme'])).toBe('unknown private-area command "read"')
    expect(usage(['private-area', 'list', '--org', 'acme'])).toBe('private-area list needs --user <email>')
    expect(usage(['private-area', 'list', '--user', 'pia@acme.test'])).toBe('private-area list needs --org <slug>')
    expect(usage([...list, 'pia'])).toBe('private-area list takes options only')
    // the reason belongs to what changes something
    expect(usage([...list, ...WHY])).toContain('--reason')
    for (const [name, what] of [['org', 'slug'], ['project', 'key'], ['from', 'email'], ['to', 'email']] as const) {
      expect(usage(args({ [name]: null }))).toBe(`private-area hand-over needs --${name} <${what}>`)
      expect(usage(args({ [name]: '  ' }))).toBe(`private-area hand-over needs --${name} <${what}>`)
    }
    expect(usage(args({ to: 'eddie' }))).toBe('--to needs an email address')
    expect(usage(args({}, OP))).toBe('a hand-over needs --reason "<text>"')
    expect(usage(args({}, ['--reason', 'x'.repeat(201), ...OP]))).toBe('--reason is longer than 200 characters')
    expect(usage(args({}, WHY))).toBe('a change needs --operator <email>')
  })

  test('a flag change without --reason, or without --operator, is refused', () => {
    expect(usage(['flags', 'kill', 'cloud.tasks.start', ...OP])).toBe('a flag change needs --reason "<text>"')
    expect(usage(['flags', 'kill', 'cloud.tasks.start', '--reason', '   ', ...OP])).toBe('a flag change needs --reason "<text>"')
    expect(usage(['flags', 'set', 'cloud.terminal', '--enabled', 'false', ...OP])).toBe('a flag change needs --reason "<text>"')
    expect(usage(['flags', 'kill', 'cloud.tasks.start', ...WHY])).toBe('a change needs --operator <email>')
    expect(usage(['flags', 'kill', 'cloud.tasks.start', ...WHY, '--operator', 'ops'])).toBe('--operator must be an email address')
    expect(usage(['flags', 'kill', 'cloud.tasks.start', '--reason', 'x'.repeat(1001), ...OP])).toBe('--reason is longer than 1000 characters')
    expect(usage(['beta', 'add', '--email', 'a@b.test', '--note', 'n'])).toBe('a change needs --operator <email>')
  })

  test('suspend and unsuspend (OPS-13): one of --org, --workspace and --user, with --reason and --operator', () => {
    expect(parseAdminArgs(['suspend', '--org', 'acme', ...WHY, ...OP])).toEqual({ kind: 'suspend', target: { kind: 'org', slug: 'acme' }, reason: 'incident 42', operator: 'ops@nexgile.test' })
    expect(parseAdminArgs(['unsuspend', '--workspace', ACME, ...WHY, ...OP])).toEqual({ kind: 'unsuspend', target: { kind: 'workspace', id: ACME }, reason: 'incident 42', operator: 'ops@nexgile.test' })
    expect(parseAdminArgs(['suspend', '--user', ' Mallory@Example.test ', ...WHY, ...OP])).toEqual({ kind: 'suspend', target: { kind: 'user', email: 'Mallory@Example.test' }, reason: 'incident 42', operator: 'ops@nexgile.test' })
    expect(usage(['suspend', '--org', 'acme', ...OP])).toBe('a suspension needs --reason "<text>"')
    expect(usage(['unsuspend', '--org', 'acme', '--reason', ' ', ...OP])).toBe('lifting a suspension needs --reason "<text>"')
    expect(usage(['suspend', '--org', 'acme', ...WHY])).toBe('a change needs --operator <email>')
    expect(usage(['suspend', '--org', 'acme', '--reason', 'x'.repeat(501), ...OP])).toBe('--reason is longer than 500 characters')
    expect(usage(['suspend', ...WHY, ...OP])).toBe('suspend needs exactly one of --org, --workspace and --user')
    expect(usage(['suspend', '--org', 'acme', '--user', 'm@e.test', ...WHY, ...OP])).toBe('suspend needs exactly one of --org, --workspace and --user')
    expect(usage(['suspend', 'acme', ...WHY, ...OP])).toBe('suspend takes options only')
    expect(usage(['suspend', '--workspace', 'ws-1', ...WHY, ...OP])).toBe('--workspace needs a workspace id')
    expect(usage(['suspend', '--user', 'mallory', ...WHY, ...OP])).toBe('--user needs an email address')
    expect(usage(['suspend', '--org', ' ', ...WHY, ...OP])).toBe('--org needs an organisation slug')
    expect(usage(['unsuspend', '--org', 'acme', '--force', ...WHY, ...OP])).toBe('unknown option "--force"')
  })

  test('abuse list (OPS-13): every organisation for 24 hours by default, or one, since a duration or a time, up to a limit', () => {
    expect(parseAdminArgs(['abuse', 'list'])).toEqual({ kind: 'abuse.list', org: null, since: { minutes: 1440 }, limit: 100 })
    expect(parseAdminArgs(['abuse', 'list', '--org', 'Acme-Dev', '--since', '90m', '--limit', '1000'])).toEqual({ kind: 'abuse.list', org: 'acme-dev', since: { minutes: 90 }, limit: 1000 })
    expect(parseAdminArgs(['abuse', 'list', '--since', '7d'])).toMatchObject({ since: { minutes: 7 * 1440 } })
    expect(parseAdminArgs(['abuse', 'list', '--since', '2026-11-30T12:00:00Z'])).toMatchObject({ since: { at: '2026-11-30T12:00:00.000Z' } })
    expect(parseAdminArgs(['abuse', 'list', '--since', '2026-11-30'])).toMatchObject({ since: { at: '2026-11-30T00:00:00.000Z' } })
    const since = '--since is a duration such as 90m, 24h or 7d (at most a year), or an ISO time such as 2026-11-30T12:00:00Z'
    for (const bad of ['yesterday', '24', '0h', '367d', '2026-13-01', '-1h']) expect([bad, usage(['abuse', 'list', '--since', bad])]).toEqual([bad, since])
    for (const bad of ['0', '1001', 'all']) expect(usage(['abuse', 'list', '--limit', bad])).toBe('--limit is a whole number from 1 to 1000')
    expect(usage(['abuse', 'list', '--org', 'Acme Corp'])).toBe('--org is an organisation slug')
    expect(usage(['abuse', 'list', 'acme'])).toBe('abuse list takes no arguments besides --org, --since and --limit')
    expect(usage(['abuse'])).toBe('name an abuse command (list)')
    expect(usage(['abuse', 'clear'])).toBe('unknown abuse command "clear"')
    expect(usage(['abuse', 'list', '--reason', 'x'])).toBe('unknown option "--reason"')
  })

  test('delete (OPS-07): --user with --reason (the ticket, at most 200 characters) and --operator', () => {
    expect(parseAdminArgs(['delete', '--user', ' Pat@Example.test ', '--reason', 'SUP-1234', ...OP])).toEqual({ kind: 'delete', email: 'Pat@Example.test', reason: 'SUP-1234', operator: 'ops@nexgile.test' })
    expect(usage(['delete', '--user', 'pat@example.test', ...OP])).toBe('a deletion needs --reason "<text>"')
    expect(usage(['delete', '--user', 'pat@example.test', ...WHY])).toBe('a change needs --operator <email>')
    expect(usage(['delete', '--user', 'pat@example.test', '--reason', 'x'.repeat(201), ...OP])).toBe('--reason is longer than 200 characters')
    expect(usage(['delete', ...WHY, ...OP])).toBe('delete needs --user <email>')
    expect(usage(['delete', '--user', 'pat', ...WHY, ...OP])).toBe('--user needs an email address')
    expect(usage(['delete', 'pat@example.test', ...WHY, ...OP])).toBe('delete takes options only')
    expect(usage(['delete', '--org', 'acme', ...WHY, ...OP])).toBe('unknown option "--org"')
    // `restore` takes the same options
    expect(parseAdminArgs(['restore', '--user', 'pat@example.test', '--reason', 'SUP-1235', ...OP])).toEqual({ kind: 'restore', email: 'pat@example.test', reason: 'SUP-1235', operator: 'ops@nexgile.test' })
    expect(usage(['restore', '--user', 'pat@example.test', ...OP])).toBe('a restore needs --reason "<text>"')
    expect(usage(['restore', ...WHY, ...OP])).toBe('restore needs --user <email>')
  })

  test('breach-notice (OPS-07): organisations by id, the incident, when it was found and the data; --send to send', () => {
    const A = '0195d8a4-6c1e-7a00-8000-0000000000a1'
    const B = '0195d8a4-6c1e-7a00-8000-0000000000b2'
    const base = ['breach-notice', '--org', A, '--incident', 'INC-2026-12-02', '--detected', '2026-12-02T08:15:00Z', '--data', 'personal, credential,personal', ...OP]
    expect(parseAdminArgs(base)).toEqual({ kind: 'breach-notice', orgIds: [A], incident: 'INC-2026-12-02', detectedAt: new Date('2026-12-02T08:15:00Z'), data: ['personal', 'credential'], operator: 'ops@nexgile.test', send: false })
    expect(parseAdminArgs([...base, '--org', B, '--send'])).toMatchObject({ orgIds: [A, B], send: true })
    const without = (name: string) => base.filter((_, i) => base[i] !== name && base[i - 1] !== name)
    expect(usage(without('--org'))).toBe('breach-notice needs --org <organisation id> (repeat it for each organisation)')
    expect(usage(['breach-notice', '--org', 'acme', ...base.slice(3)])).toBe('--org needs an organisation id (the incident timeline names organisations by id)')
    expect(usage(without('--incident'))).toBe('--incident needs the incident\'s reference: letters, digits, ".", "_" and "-", at most 64')
    expect(usage([...without('--incident'), '--incident', 'INC 1; rm'])).toBe('--incident needs the incident\'s reference: letters, digits, ".", "_" and "-", at most 64')
    for (const bad of ['yesterday', '2026-12-02', '2026-13-40T00:00:00Z']) expect(usage([...without('--detected'), '--detected', bad])).toBe('--detected needs the time the incident was found, as an ISO time such as 2026-12-01T08:15:00Z')
    for (const bad of ['', 'emails', 'personal,names']) expect(usage([...without('--data'), '--data', bad])).toBe('--data needs one or more of personal, customer-content, credential, separated by commas')
    expect(usage(without('--operator'))).toBe('a change needs --operator <email>')
    expect(usage([...base, 'extra'])).toBe('breach-notice takes options only')
  })

  test('oauth (HND-06): revoke-client [--disable] and enable-client name the client, with --reason (at most 200) and --operator', () => {
    const op = 'ops@nexgile.test'
    expect(parseAdminArgs(['oauth', 'revoke-client', '--client', ' ngc_abc ', ...WHY, ...OP])).toEqual({ kind: 'oauth.revoke-client', clientId: 'ngc_abc', disable: false, reason: 'incident 42', operator: op })
    expect(parseAdminArgs(['oauth', 'revoke-client', '--client', 'https://app.example.com/client.json', '--disable', ...WHY, ...OP])).toEqual({
      kind: 'oauth.revoke-client',
      clientId: 'https://app.example.com/client.json',
      disable: true,
      reason: 'incident 42',
      operator: op,
    })
    expect(parseAdminArgs(['oauth', 'enable-client', '--client', 'ngc_abc', ...WHY, ...OP])).toEqual({ kind: 'oauth.enable-client', clientId: 'ngc_abc', reason: 'incident 42', operator: op })
    expect(usage(['oauth'])).toBe('name an oauth command (revoke-client, enable-client)')
    expect(usage(['oauth', 'disable-client'])).toBe('unknown oauth command "disable-client"')
    expect(usage(['oauth', 'revoke-client', ...WHY, ...OP])).toStartWith('oauth revoke-client needs --client <client id>')
    expect(usage(['oauth', 'revoke-client', '--client', 'x'.repeat(201), ...WHY, ...OP])).toStartWith('oauth revoke-client needs --client <client id>')
    expect(usage(['oauth', 'revoke-client', '--client', 'ngc_abc', ...OP])).toBe('oauth revoke-client needs --reason "<text>"')
    expect(usage(['oauth', 'revoke-client', '--client', 'ngc_abc', '--reason', 'x'.repeat(201), ...OP])).toBe('--reason is longer than 200 characters')
    expect(usage(['oauth', 'revoke-client', '--client', 'ngc_abc', ...WHY])).toBe('a change needs --operator <email>')
    expect(usage(['oauth', 'enable-client', '--client', 'ngc_abc', '--disable', ...WHY, ...OP])).toBe('unknown option "--disable"')
    expect(usage(['oauth', 'revoke-client', 'ngc_abc', ...WHY, ...OP])).toBe('oauth revoke-client takes options only')
  })

  test('knowledge reconvert (DRD-1): one organisation or all; --yes is read, and asked for when it runs', () => {
    expect(parseAdminArgs(['knowledge', 'reconvert', '--org', ' acme '])).toEqual({ kind: 'knowledge.reconvert', org: 'acme', yes: false })
    expect(parseAdminArgs(['knowledge', 'reconvert', '--all'])).toEqual({ kind: 'knowledge.reconvert', org: null, yes: false })
    expect(parseAdminArgs(['knowledge', 'reconvert', '--all', '--yes'])).toEqual({ kind: 'knowledge.reconvert', org: null, yes: true })
    const one = 'knowledge reconvert needs exactly one of --org <slug> and --all'
    expect(usage(['knowledge', 'reconvert'])).toBe(one)
    expect(usage(['knowledge', 'reconvert', '--yes'])).toBe(one)
    expect(usage(['knowledge', 'reconvert', '--org', 'acme', '--all'])).toBe(one)
    expect(usage(['knowledge', 'reconvert', '--org', ' '])).toBe('--org needs an organisation slug')
    expect(usage(['knowledge', 'reconvert', '--org'])).toBe('--org needs a value')
    expect(usage(['knowledge', 'reconvert', 'acme', '--all'])).toBe('knowledge reconvert takes options only')
    expect(usage(['knowledge', 'reconvert', '--all', '--force'])).toBe('unknown option "--force"')
    expect(usage(['knowledge'])).toBe('name a knowledge command (reconvert)')
    expect(usage(['knowledge', 'purge'])).toBe('unknown knowledge command "purge"')
  })

  test('studio test-runtime (STU-10): looks, or one of --runtime and --off with --reason and --operator', () => {
    const id = '01a2273d-97a2-7000-9e62-918f72541c91'
    const op = 'ops@nexgile.test'
    const look = { kind: 'studio.test-runtime' as const, change: null }
    expect(parseAdminArgs(['studio', 'test-runtime'])).toEqual({ ...look, org: null })
    expect(parseAdminArgs(['studio', 'test-runtime', '--org', ' Acme '])).toEqual({ ...look, org: 'acme' })
    expect(parseAdminArgs(['studio', 'test-runtime', '--runtime', id.toUpperCase(), ...WHY, ...OP])).toEqual({ kind: 'studio.test-runtime', org: null, change: { runtimeId: id, reason: 'incident 42', operator: op } })
    expect(parseAdminArgs(['studio', 'test-runtime', '--off', ...WHY, ...OP])).toEqual({ kind: 'studio.test-runtime', org: null, change: { runtimeId: null, reason: 'incident 42', operator: op } })
    const one = 'studio test-runtime needs one of --runtime <id> and --off for a change, or --org <slug> to look'
    for (const wrong of [['--runtime', id, '--off', ...WHY, ...OP], [...WHY, ...OP], ['--org', 'acme', '--off', ...WHY, ...OP], ['--org', 'acme', '--runtime', id, ...WHY, ...OP]]) expect(usage(['studio', 'test-runtime', ...wrong])).toBe(one)
    expect(usage(['studio', 'test-runtime', '--runtime', 'Test Runtime', ...WHY, ...OP])).toBe('--runtime is the id of a Runtime (studio test-runtime --org <slug> shows them)')
    expect(usage(['studio', 'test-runtime', '--off', ...OP])).toBe('studio test-runtime needs --reason "<text>"')
    expect(usage(['studio', 'test-runtime', '--runtime', id, ...WHY])).toBe('a change needs --operator <email>')
    expect(usage(['studio', 'test-runtime', id])).toBe('studio test-runtime takes options only')
    expect(usage(['studio'])).toBe('name a studio command (test-runtime, parts, open, close)')
    expect(usage(['studio', 'runtimes'])).toBe('unknown studio command "runtimes"')
  })

  test('studio parts, open and close (RDY-1): what they take, and who hears no', () => {
    const op = { reason: 'incident 42', operator: 'ops@nexgile.test' }
    expect(parseAdminArgs(['studio', 'parts'])).toEqual({ kind: 'studio.parts', org: null, part: null })
    expect(parseAdminArgs(['studio', 'parts', '--org', ' Acme ', '--part', 'cnx'])).toEqual({ kind: 'studio.parts', org: 'acme', part: 'cnx' })
    expect(parseAdminArgs(['studio', 'open', 'cnx', '--org', 'acme', '--org', 'globex', ...WHY, ...OP])).toEqual({ kind: 'studio.open', isOpen: true, parts: ['cnx'], orgs: ['acme', 'globex'], reach: null, ...op })
    expect(parseAdminArgs(['studio', 'close', 'all', '--environment', 'staging', ...WHY, ...OP])).toEqual({ kind: 'studio.open', isOpen: false, parts: STUDIO_GAPS_GROUPS, orgs: [], reach: { environment: 'staging' }, ...op })
    expect(parseAdminArgs(['studio', 'open', 'cnx', '--everybody', ...WHY, ...OP])).toMatchObject({ reach: { everybody: true } })
    for (const reach of [[], ['--org', 'acme', '--everybody'], ['--environment', 'staging', '--everybody'], ['--org', 'acme', '--environment', 'staging']]) {
      expect(usage(['studio', 'open', 'cnx', ...reach, ...WHY, ...OP])).toBe('studio open needs one of --org <slug>, --environment <env> and --everybody')
    }
    expect(usage(['studio', 'close', '--everybody', ...WHY, ...OP])).toBe('studio close needs one part, or all (studio parts shows them)')
    expect(usage(['studio', 'open', 'cnx', 'org', '--everybody', ...WHY, ...OP])).toBe('studio open needs one part, or all (studio parts shows them)')
    expect(parseAdminArgs(['studio', 'open', 'studio.gaps.CNX', '--everybody', ...WHY, ...OP])).toMatchObject({ parts: ['cnx'] })
    expect(usage(['studio', 'parts', '--part', 'xyz'])).toContain('unknown part')
    expect(usage(['studio', 'parts', 'cnx'])).toBe('studio parts takes no arguments besides --org and --part')
    expect(usage(['studio', 'open', 'cnx', '--environment', 'prod', ...WHY, ...OP])).toBe('--environment is one of development, test, staging, production')
    expect(usage(['studio', 'open', 'cnx', '--everybody', ...OP])).toContain('--reason')
    expect(usage(['studio', 'open', 'cnx', '--everybody', ...WHY])).toBe('a change needs --operator <email>')
  })

  test('mistakes are named: unknown key, area, command and option; bad values; a value missing; an option twice', () => {
    expect(usage([])).toBe('name an area: flags, beta, suspend, unsuspend, abuse, delete, restore, breach-notice, knowledge, oauth or studio')
    expect(usage(['nope'])).toBe('unknown area "nope" (flags, beta, suspend, unsuspend, abuse, delete, restore, breach-notice, knowledge, oauth or studio)')
    expect(usage(['flags'])).toBe('name a flags command (list, set, kill, history)')
    expect(usage(['flags', 'remove'])).toBe('unknown flags command "remove"')
    expect(usage(['flags', 'kill', 'cloud.nope', ...WHY, ...OP])).toBe('unknown flag "cloud.nope" (bun run admin flags list shows them)')
    expect(usage(['flags', 'kill', ...WHY, ...OP])).toBe('flags kill needs exactly one flag key')
    for (const p of ['-1', '101', '1.5', 'ten']) expect(usage(['flags', 'set', 'cloud.terminal', '--percent', p, ...WHY, ...OP])).toBe('--percent is a whole number from 0 to 100, or none')
    expect(usage(['flags', 'set', 'cloud.terminal', '--enabled', 'yes', ...WHY, ...OP])).toBe('--enabled is true or false')
    expect(usage(['flags', 'set', 'cloud.terminal', '--environments', 'prod', ...WHY, ...OP])).toBe('--environments: unknown environment "prod" (development, test, staging, production, or all)')
    expect(usage(['flags', 'set', 'cloud.terminal', ...WHY, ...OP])).toStartWith('flags set needs at least one change')
    expect(usage(['flags', 'set', 'cloud.terminal', '--enabled', ...WHY, ...OP])).toBe('--enabled needs a value')
    expect(usage(['flags', 'set', 'cloud.terminal', '--enabled', 'true', '--enabled', 'false', ...WHY, ...OP])).toBe('--enabled is given twice')
    expect(usage(['flags', 'kill', 'cloud.terminal', '--force', ...WHY, ...OP])).toBe('unknown option "--force"')
    expect(usage(['flags', 'history', '--limit', '0'])).toBe('--limit is a whole number from 1 to 200')
    expect(usage(['beta', 'add', '--email', 'a@b.test', '--domain', 'b.test', '--note', 'n', ...OP])).toBe('beta add needs exactly one of --email, --domain and --org')
    expect(usage(['beta', 'add', '--email', 'a@b.test', ...OP])).toBe('beta add needs --note "<text>"')
    expect(usage(['beta', 'invite', '--waitlist', '42', ...OP])).toBe('beta invite needs --waitlist <id> (beta waitlist shows them)')
  })
})

describe('applyFlagChanges', () => {
  const none: FlagSetChanges = { allowOrgs: [], denyOrgs: [], removeAllowOrgs: [], removeDenyOrgs: [] }
  const ids = (o: Partial<{ allow: string[]; deny: string[]; removeAllow: string[]; removeDeny: string[] }> = {}) => ({ allow: [], deny: [], removeAllow: [], removeDeny: [], ...o })

  test('with no stored rules it starts from enabled true; kill is enabled false keeping the rest', () => {
    expect(applyFlagChanges(null, { ...none, percent: 10 }, ids())).toEqual({ enabled: true, percent: 10 })
    expect(applyFlagChanges({ enabled: true, denyOrgs: [ACME] }, { ...none, enabled: false }, ids())).toEqual({ enabled: false, denyOrgs: [ACME] })
  })

  test('organisations are added once and removed; an organisation is never both allowed and denied (the latest command wins)', () => {
    const allowed = applyFlagChanges({ enabled: true, allowOrgs: [ACME] }, none, ids({ allow: [ACME, GLOBEX] }))
    expect(allowed).toEqual({ enabled: true, allowOrgs: [ACME, GLOBEX] })
    expect(applyFlagChanges(allowed, none, ids({ deny: [ACME] }))).toEqual({ enabled: true, allowOrgs: [GLOBEX], denyOrgs: [ACME] })
    expect(applyFlagChanges({ enabled: true, denyOrgs: [ACME] }, none, ids({ removeDeny: [ACME] }))).toEqual({ enabled: true })
    expect(applyFlagChanges({ enabled: true, percent: 5, environments: ['staging'] }, { ...none, percent: null, environments: null }, ids())).toEqual({ enabled: true })
  })
})

describe('describeRules', () => {
  const terminal = flagDefinition('cloud.terminal') as FlagDefinition
  const beta = flagDefinition('cloud.beta_allowlist') as FlagDefinition
  test('one line an operator reads', () => {
    expect(describeRules(terminal, undefined, 'production')).toBe('default (on): no stored rules')
    expect(describeRules(terminal, { enabled: false }, 'production')).toBe('OFF everywhere (enabled false)')
    expect(describeRules(terminal, { enabled: true, environments: ['staging'] }, 'production')).toBe('OFF in production (environments: staging)')
    const open = { enabled: true, open: { orgs: [ACME], environments: ['staging' as const] } }
    expect(describeRules(flagDefinition('studio.gaps.cnx')!, open, 'production')).toBe('open for 1 named organisation(s); off otherwise (default off)')
    expect(describeRules(flagDefinition('studio.gaps.cnx')!, open, 'staging')).toBe('open for every organisation; open for 1 named organisation(s); off otherwise (default off)')
    expect(describeRules(terminal, { enabled: true, denyOrgs: [ACME] }, 'production')).toBe('off for 1 denied organisation(s); on otherwise (default on)')
    expect(describeRules(beta, { enabled: true, percent: 100 }, 'production')).toBe('on for everyone (percent 100); on otherwise')
    expect(describeRules(beta, { enabled: true, percent: 10, allowOrgs: [ACME] }, 'production')).toBe('on for 1 allowed organisation(s); on for 10% of organisations; off otherwise (default off)')
  })
})

describe('the local env file', () => {
  test('parseEnvFile reads KEY=VALUE lines, quotes, export and comments', () => {
    expect(parseEnvFile('# c\nexport A=1\nB="two words"\nC=\'x\'\n\nnot a line\nD = 4\n')).toEqual({ A: '1', B: 'two words', C: 'x', D: '4' })
  })

  test('adminEnv reads infra/.env.local only when DATABASE_URL is unset outside staging and production; set values win', () => {
    const dir = mkdtempSync(join(tmpdir(), 'admin-env-'))
    try {
      const file = join(dir, '.env.local')
      writeFileSync(file, 'DATABASE_URL=postgres://local/db\nNEXGILE_ENV=development\nEXTRA=1\n')
      expect(adminEnv({ NEXGILE_ENV: 'test' }, file)).toEqual({ DATABASE_URL: 'postgres://local/db', NEXGILE_ENV: 'test', EXTRA: '1' })
      expect(adminEnv({ DATABASE_URL: 'postgres://mine/db' }, file)).toEqual({ DATABASE_URL: 'postgres://mine/db' })
      expect(adminEnv({ NEXGILE_ENV: 'production' }, file)).toEqual({ NEXGILE_ENV: 'production' })
      expect(adminEnv({}, join(dir, 'missing'))).toEqual({})
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('adminEnv leaves the made-up GitHub App out while its key is not there, as after local:dev; set values stay', () => {
    const dir = mkdtempSync(join(tmpdir(), 'admin-env-'))
    try {
      const [file, key] = [join(dir, '.env.local'), join(dir, 'app-key.pem')]
      writeFileSync(file, `DATABASE_URL=postgres://local/db\nGITHUB_APP_ID=1\nGITHUB_APP_PRIVATE_KEY_FILE=${key}\n`)
      expect(adminEnv({}, file)).toEqual({ DATABASE_URL: 'postgres://local/db' })
      expect(adminEnv({ GITHUB_APP_ID: '2' }, file)).toEqual({ DATABASE_URL: 'postgres://local/db', GITHUB_APP_ID: '2' })
      writeFileSync(key, 'made up')
      expect(adminEnv({}, file)).toEqual({ DATABASE_URL: 'postgres://local/db', GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY_FILE: key })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('resolveEnvReferences: ${NAME} and ${NAME:-default} from the file, then from extra; cycles and unknowns give ""', () => {
    expect(resolveEnvReferences({ PORT: '5442', URL: 'postgres://x@127.0.0.1:${PORT}/db', ROOT: '${NEXGILE_REPO_ROOT}/infra', D: '${NOPE:-7}', E: '${NOPE}', A: '${B}', B: '${A}' }, { NEXGILE_REPO_ROOT: '/repo' }))
      .toEqual({ PORT: '5442', URL: 'postgres://x@127.0.0.1:5442/db', ROOT: '/repo/infra', D: '7', E: '', A: '', B: '' })
  })

  test("adminEnv on the local stack's own file: references resolved, PLATFORM_ lines platform-api does not read left out, and loadConfig accepts it", () => {
    const dir = mkdtempSync(join(tmpdir(), 'admin-env-'))
    try {
      const file = join(dir, '.env.local')
      // infra/.env.example with the values `cloud:dev` generates for its empty secrets, and no GitHub App key file
      const example = readFileSync(join(import.meta.dir, '../../../../../infra/.env.example'), 'utf8')
      writeFileSync(file, example
        .replace(/^PLATFORM_MASTER_KEY=$/m, `PLATFORM_MASTER_KEY=${Buffer.alloc(32, 7).toString('base64')}`)
        .replace(/^PLATFORM_BILLING_FAKE_SECRET=$/m, 'PLATFORM_BILLING_FAKE_SECRET=dev-only')
        .replace(/^PLATFORM_INBOUND_MAIL_SECRET=$/m, `PLATFORM_INBOUND_MAIL_SECRET=${'dev-only-'.repeat(4)}`)
        .replace(/^STUDIO_TRIALS_MODEL_KEY=$/m, 'STUDIO_TRIALS_MODEL_KEY=dev-only-model-key')
        .replace(/^GITHUB_APP_.*$/gm, ''))
      const env = adminEnv({}, file)
      expect(env.DATABASE_URL).toBe('postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile')
      expect(env.PLATFORM_PUBLIC_URL).toBe('http://localhost:5180')
      expect(Object.keys(env).filter((k) => k.startsWith('PLATFORM_') && !KNOWN_PLATFORM_VARIABLES.includes(k))).toEqual([])
      expect(Object.values(env).filter((v) => v?.includes('${'))).toEqual([])
      expect(loadConfig(env).database.url).toBe('postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile')
      expect(adminEnv({ NEXGILE_DEV_PG_PORT: '5432' }, file).DATABASE_URL).toBe('postgres://nexgile:nexgile-dev@127.0.0.1:5432/nexgile')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('runAdmin exit codes', () => {
  const untouchable = new Proxy({}, { get: () => { throw new Error('the database must not be touched') } }) as Db
  const io = () => {
    const out: string[] = []
    const err: string[] = []
    return { io: { out: (l: string) => void out.push(l), err: (l: string) => void err.push(l) }, out, err }
  }

  test('usage: exit 2 with the problem and the usage, and nothing read', async () => {
    const r = io()
    expect(await runAdmin(['flags', 'kill', 'cloud.tasks.start', ...OP], {}, { io: r.io, db: untouchable, config: testConfig() })).toBe(2)
    expect(r.err[0]).toBe('admin: a flag change needs --reason "<text>"')
    expect(r.err[1]).toStartWith('Usage: bun run admin <command>')
    expect(r.out).toEqual([])
  })

  test('a suspension without --reason: exit 2 and nothing read (OPS-13)', async () => {
    const r = io()
    expect(await runAdmin(['suspend', '--org', 'acme', ...OP], {}, { io: r.io, db: untouchable, config: testConfig() })).toBe(2)
    expect(r.err[0]).toBe('admin: a suspension needs --reason "<text>"')
    expect(r.err.join('\n')).toContain('suspend --org <slug> | --workspace <id> | --user <email> --reason "<text>" --operator <email>')
    expect(r.out).toEqual([])
  })

  test('no database reachable: exit 1 with one line', async () => {
    const r = io()
    const base = testConfig()
    const config = { ...base, database: { ...base.database, url: 'postgres://nobody:none@127.0.0.1:1/none', acquireTimeoutMs: 500 } }
    const code = await runAdmin(['flags', 'list'], {}, { io: r.io, config })
    expect(code).toBe(1)
    expect(r.err.at(-1)).toBe('admin: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
  })
})
