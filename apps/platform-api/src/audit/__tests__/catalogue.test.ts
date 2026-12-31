/**
 * The audit action catalogue (PLT-10 step 1): names, details schemas, samples, and the boundary rules (only the
 * audit module names `audit_events`; platform-api never imports the `@nexgile/shared/audit` barrel).
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { API_TOKEN_SCOPE_NAMES } from '@nexgile/platform-client'
import { redactSensitiveValues } from '@nexgile/shared/utils/redaction'
import { z } from 'zod'
import { ACTIONS } from '../../authz/actions.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import { AUDIT_ACTION_NAME, AUDIT_ACTIONS, catalogueMarkdown, isAuditAction, type AuditActionSpec } from '../catalogue.ts'
import type { AuditSink } from '../sink.ts'

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..')
const ENTRIES = Object.entries(AUDIT_ACTIONS) as Array<[string, AuditActionSpec]>

/** Keys a details schema may never have: people's names and addresses, and anything secret. */
export const FORBIDDEN_DETAIL_KEYS = ['email', 'name', 'displayName', 'token', 'secret', 'password', 'key', 'value'] as const

type ZodLike = { _zod: { def: Record<string, unknown> & { type: string } }; maxLength?: number | null }

/** Problems of one details schema against the catalogue rules (exported for the meta test below). */
export function detailsSchemaProblems(action: string, schema: z.ZodType): string[] {
  const problems: string[] = []
  const root = (schema as unknown as ZodLike)._zod.def
  if (root.type !== 'object') return [`${action}: details must be a z.strictObject (got ${root.type})`]
  const walk = (node: ZodLike, path: string[]) => {
    const def = node._zod.def
    switch (def.type) {
      case 'object': {
        const catchall = (def.catchall as ZodLike | undefined)?._zod.def.type
        if (catchall !== 'never') problems.push(`${action}: ${path.join('.') || 'details'} is not strict (use z.strictObject)`)
        for (const [key, child] of Object.entries(def.shape as Record<string, ZodLike>)) {
          if ((FORBIDDEN_DETAIL_KEYS as readonly string[]).includes(key)) problems.push(`${action}: key "${[...path, key].join('.')}" is not allowed in audit details`)
          walk(child, [...path, key])
        }
        return
      }
      case 'optional':
      case 'nullable':
      case 'default':
        return walk(def.innerType as ZodLike, path)
      case 'array':
        return walk(def.element as ZodLike, [...path, '[]'])
      case 'string': {
        if (def.format) return // uuid, ISO datetime: bounded by their format
        const max = node.maxLength
        // A DNS name may be 253 characters (the egress allow-list's hosts, RUN-11's connection host, PLT-18's domains)
        const limit = action === 'org.egress_changed' || path[path.length - 1] === 'host' || path[path.length - 1] === 'domain' ? 253 : 200
        if (max === null || max === undefined) problems.push(`${action}: ${path.join('.')} has no max() length`)
        else if (max > limit) problems.push(`${action}: ${path.join('.')} allows ${max} characters (at most ${limit})`)
        return
      }
      case 'enum':
      case 'literal':
      case 'number':
      case 'boolean':
        return
      default:
        problems.push(`${action}: ${path.join('.')} has a ${def.type} schema (use strings, numbers, booleans, enums, arrays and strict objects)`)
    }
  }
  walk(schema as unknown as ZodLike, [])
  return problems
}

describe('the catalogue', () => {
  test('every action name looks like area.verb', () => {
    for (const [action] of ENTRIES) expect([action, AUDIT_ACTION_NAME.test(action)]).toEqual([action, true])
  })

  test('every details schema is a strict object of bounded strings, numbers, booleans and enums, without personal or secret keys', () => {
    const problems = ENTRIES.flatMap(([action, spec]) => detailsSchemaProblems(action, spec.details))
    expect(problems).toEqual([])
  })

  test('the rule catches a details schema with an email key (and the other forbidden keys, unbounded strings and loose objects)', () => {
    expect(detailsSchemaProblems('x.y', z.strictObject({ email: z.string().max(10) }))).toEqual(['x.y: key "email" is not allowed in audit details'])
    for (const key of FORBIDDEN_DETAIL_KEYS) expect(detailsSchemaProblems('x.y', z.strictObject({ [key]: z.boolean() })).length).toBe(1)
    expect(detailsSchemaProblems('x.y', z.strictObject({ nested: z.strictObject({ email: z.string().max(10) }) }))[0]).toContain('nested.email')
    expect(detailsSchemaProblems('x.y', z.strictObject({ note: z.string() }))[0]).toContain('no max()')
    expect(detailsSchemaProblems('x.y', z.strictObject({ note: z.string().max(201) }))[0]).toContain('at most 200')
    expect(detailsSchemaProblems('x.y', z.object({ a: z.boolean() }))[0]).toContain('not strict')
    expect(detailsSchemaProblems('x.y', z.strictObject({ any: z.unknown() }))[0]).toContain('unknown schema')
  })

  test("each sample passes its action's schema and comes through redactSensitiveValues unchanged", () => {
    for (const [action, spec] of ENTRIES) {
      const parsed = spec.details.safeParse(spec.sample)
      expect([action, parsed.success]).toEqual([action, true])
      expect([action, redactSensitiveValues(spec.sample)]).toEqual([action, spec.sample])
    }
  })

  test('authz.denied takes every action authorize() knows, camelCase ones too (specs.workItem.write)', () => {
    const refused = ACTIONS.filter((action) => !AUDIT_ACTIONS['authz.denied'].details.safeParse({ action, reason: 'role' }).success)
    expect(refused).toEqual([])
    expect(AUDIT_ACTIONS['authz.denied'].details.safeParse({ action: 'Specs.read', reason: 'role' }).success).toBe(false)
  })

  test('a token with every scope there is can be made: the record takes its scopes, however many there are', () => {
    const details = { kind: 'personal', scopes: [...API_TOKEN_SCOPE_NAMES], role: null, expires_at: '2027-02-28T12:00:00.000Z', source: 'api' }
    expect(AUDIT_ACTIONS['api_token.created'].details.safeParse(details).error).toBeUndefined()
  })

  test('a sample with an extra key is refused (strict schemas)', () => {
    for (const [action, spec] of ENTRIES) expect([action, spec.details.safeParse({ ...spec.sample, extra_field: 1 }).success]).toEqual([action, false])
  })

  test('activity entries name a verb and a visibility; descriptions are one line', () => {
    for (const [action, spec] of ENTRIES) {
      if (spec.activity) {
        expect([action, AUDIT_ACTION_NAME.test(spec.activity.verb)]).toEqual([action, true])
        expect(['org', 'resource']).toContain(spec.activity.visibility)
      }
      expect(spec.description.length).toBeGreaterThan(10)
      expect(spec.description).not.toContain('\n')
    }
  })

  test('isAuditAction knows the catalogue and nothing else', () => {
    expect(isAuditAction('org.created')).toBe(true)
    expect(isAuditAction('org.nope')).toBe(false)
    expect(isAuditAction('toString')).toBe(false)
    expect(isAuditAction(undefined)).toBe(false)
  })

  test('every action recorded on main is in the catalogue (PLT-03, PLT-04 and the binder)', () => {
    for (const action of [
      'user.created', 'user.disabled', 'auth.sign_in.succeeded', 'auth.sign_in.failed', 'auth.sign_out', 'auth.session.revoked',
      'authz.denied', 'org.created', 'org.updated', 'org.egress_changed', 'org.deleted', 'org.transferred', 'member.role_changed',
      'member.left', 'member.removed', 'invitation.created', 'invitation.revoked', 'invitation.resent', 'invitation.accepted',
    ]) expect([action, isAuditAction(action)]).toEqual([action, true])
  })

  test('the Markdown table has one row per action', () => {
    const md = catalogueMarkdown()
    expect(md.split('\n').length).toBe(ENTRIES.length + 2)
    for (const [action] of ENTRIES) expect(md).toContain(`| \`${action}\` |`)
  })

  test('docs/cloud/audit-log.md holds the current table (regenerate: cd apps/platform-api && bun scripts/audit.ts catalogue --markdown)', () => {
    const doc = readFileSync(join(REPO, 'docs/cloud/audit-log.md'), 'utf8')
    const table = doc.split(/<!-- catalogue:start[^>]*-->\n/)[1]?.split('\n<!-- catalogue:end -->')[0]
    expect(table).toBe(catalogueMarkdown())
  })
})

/** Never called: lines that must not compile (`bun run typecheck:platform` fails if any of them does). */
export function compileChecks(sink: AuditSink): void {
  // @ts-expect-error an action that is not in the catalogue does not compile
  void sink.record({ action: 'org.nope', orgId: null, actor: { type: 'system', id: null }, outcome: 'success', details: {} })
  // @ts-expect-error details of another action do not compile
  void sink.record({ action: 'member.role_changed', orgId: null, actor: { type: 'system', id: null }, outcome: 'success', details: { slug: 'x' } })
  const handler = {
    authz: { public: 'x' },
    rateLimit: { key: 'ip', limit: 1, windowSeconds: 60 },
    // @ts-expect-error a route's audit action must be in the catalogue
    audit: 'things.update',
    handle: async () => ({}),
  } satisfies HandlerDef
  void handler
}

// --- Boundaries --------------------------------------------------------------------------------------------------

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) {
      if (entry === 'test' || entry === '__tests__' || entry === 'e2e') continue
      out.push(...sourceFiles(path))
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.(test|integration|isolation|e2e)\.tsx?$/.test(entry)) {
      out.push(path)
    }
  }
  return out
}

const rel = (path: string) => relative(REPO, path).split(sep).join('/')

describe('module boundaries', () => {
  test('no source file outside src/audit/ (and the database layer the sink is built on) names audit_events', () => {
    // packages/db: the migrations, PLT-02's AuditWriter (the sink's implementation) and the migration verifier.
    const allowed = [/^apps\/platform-api\/src\/audit\//, /^packages\/db\/migrations\//, /^packages\/db\/src\/audit-writer\.ts$/, /^packages\/db\/src\/migrate\.ts$/]
    const roots = ['apps', 'packages'].flatMap((top) => readdirSync(join(REPO, top)).map((name) => join(REPO, top, name)))
    const offenders = roots
      .flatMap((root) => ['src', 'scripts'].map((d) => join(root, d)))
      .filter((dir) => {
        try {
          return statSync(dir).isDirectory()
        } catch {
          return false
        }
      })
      .flatMap(sourceFiles)
      .map(rel)
      .filter((file) => !allowed.some((re) => re.test(file)))
      .filter((file) => readFileSync(join(REPO, file), 'utf8').includes('audit_events'))
    expect(offenders).toEqual([])
  })

  test('platform-api imports @nexgile/shared/audit only through /chain, /csv and /types (the barrel pulls in desktop storage)', () => {
    const files = sourceFiles(join(REPO, 'apps/platform-api/src')).concat(sourceFiles(join(REPO, 'apps/platform-api/scripts')))
    const bad = files.filter((file) => /from\s+'@nexgile\/shared\/audit(?:\/(?!chain'|csv'|types')[^']*)?'/.test(readFileSync(file, 'utf8'))).map(rel)
    expect(bad).toEqual([])
  })
})
