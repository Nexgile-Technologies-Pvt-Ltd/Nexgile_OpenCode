/** PLT-02 step 6: every cross-organisation call site is listed in SYSTEM_DB_USES.md with its reason. */
import { describe, expect, test } from 'bun:test'
import { SYSTEM_TASKS } from '@nexgile/db'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { findSystemCalls, readListedUses, systemUseProblems } from '../../test/helpers/system-db-uses.ts'

const ROOT = resolve(import.meta.dir, '../../../..')
const SCANNED = ['apps/platform-api/src', 'packages/db/src']
const markdown = readFileSync(resolve(import.meta.dir, '../SYSTEM_DB_USES.md'), 'utf8')

describe('SYSTEM_DB_USES.md', () => {
  test('every db.system() call site is listed with its reason, and every row has a call', () => {
    const calls = findSystemCalls(ROOT, SCANNED)
    expect(calls.length).toBeGreaterThan(0)
    expect(systemUseProblems(calls, readListedUses(markdown), SYSTEM_TASKS)).toEqual([])
  })

  test('lists the tasks in use: jobs.claim, migrations, retention.sweep (PLT-02), idempotency (PLT-13), identity.lookup (PLT-03), invitations.lookup (PLT-04), audit.seal, audit.verify, audit.anchor, audit.retention (PLT-10), audit.count and audit.prove (SEE-6), keys.master, keys.signing (PLT-09) git.installation.attach, git.sync, webhook.route (PLT-05), git.person_accounts (PRQ-6), git.repository_rights (CTL-5), runner.reconcile and settings.write (PLT-07), runner.auth (PLT-15), storage.demo (PLT-17), storage.sweep, storage.usage and storage.purge (PLT-17), flags and beta (OPS-16), security.findings (SCN-1), legal.subprocessor_list (OPS-14), backups.snapshots (OPS-06), email.send (PLT-12), usage.meter and plans (PLT-11), runners.capacity, environments (MCH-3), suspension, abuse.detect and abuse.list (OPS-13), auth.api_token_lookup, api_tokens.sweep and api_tokens.dev_script (PLT-14), billing.webhook and billing.sweep (PLT-16), file_transfers.sweep (WEB-14), previews.door and previews.sweep (SHW-1), source_sign_in.lookup and source_sign_ins.sweep (WEB-16), notifications.dev_script (WEB-15), sso.domains, sso.routing, sso.sessions, sso.cleanup, sso.saml_replay and sso.certificates (PLT-18), privacy.deletion and privacy.retention (OPS-07), oauth.clients and oauth.verify (HND-06), launch.status (OPS-10), specs.work_items.count (SPC-10), specs.pr_sync.reconcile (SPC-12), specs.work_items.seed (SPC-11), knowledge.chunks.count, knowledge.rollback (SAG-02), knowledge.reconvert (DRD-1), knowledge.sync (SRC-5), knowledge.personal_data (DSI-6), knowledge.recognise_due (DRD-5), knowledge.removals (SRC-19), specs.collab.copies (WLK-4), specs.search.verify, specs.search.count and specs.search.reindex (SPC-14), search.languages (LNG-2), specs.skills.seed (SSK-2), specs.sources.from_notes (TRC-1), specs.approvals.remind (SGN-1), specs.theme_cases.due (SCP-8), REG-1, trackers.due (JSY-1), trackers.send_due and trackers.levels_due (JSY-2), specs.figma_due (DSI-5), relay (SRC-10), studio.runtimes (STU-12), studio.trials (HST-1), drift.differences (DFT-2), studio.registry (LIB-1), studio.skill_sources (BLD-7), db.server_stats (OPS-04), wiki.due (WIS-3), chat_moves.sweep (CLI-5), benefit.due (CTL-11), cowork_chat.due (DOR-4), review.look_sweep (PRQ-3)', () => {
    expect([...new Set(readListedUses(markdown).map((r) => r.task))].sort()).toEqual([
      'abuse.detect',
      'abuse.list',
      'address_lists',
      'address_lists.sweep',
      'address_lists.way_back',
      'api_tokens.dev_script',
      'api_tokens.sweep',
      'audit.anchor',
      'audit.count',
      'audit.prove',
      'audit.retention',
      'audit.seal',
      'audit.verify',
      'auth.api_token_lookup',
      'backups.snapshots',
      'benefit.due',
      'beta',
      'billing.sweep',
      'billing.webhook',
      'chat_moves.sweep',
      'code_index.hosted',
      'company.lookup',
      'company_map.draft_due',
      'company_map.home_due',
      'company_map.match_due',
      'company_map.measure_due',
      'company_map.notes_due',
      'company_map.number_due',
      'company_map.tell',
      'company_map.watch_due',
      'company_map.wrong_due',
      'company_sources.due',
      'computers.line',
      'computers.sweep',
      'connection_tries',
      'cowork.waiting',
      'cowork_chat.due',
      'customer_keys.watch',
      'data.due',
      'db.server_stats',
      'drift.differences',
      'email.send',
      'endings.due',
      'environments',
      'file_transfers.sweep',
      'flags',
      'git.installation.attach',
      'git.person_accounts',
      'git.repository_rights',
      'git.signing',
      'git.sync',
      'guests.expire',
      'guests.lookup',
      'idempotency',
      'identity.lookup',
      'installation',
      'installation.look',
      'invitations.lookup',
      'jobs.claim',
      'keys.master',
      'keys.signing',
      'knowledge.chunks.count',
      'knowledge.compare',
      'knowledge.connections',
      'knowledge.embed',
      'knowledge.personal_data',
      'knowledge.readers',
      'knowledge.recognise_due',
      'knowledge.reconvert',
      'knowledge.removals',
      'knowledge.rollback',
      'knowledge.source_changed',
      'knowledge.states',
      'knowledge.sync',
      'knowledge.transcribe_due',
      'knowledge.validity',
      'launch.status',
      'legal.subprocessor_list',
      'migrations',
      'notifications.dev_script',
      'oauth.clients',
      'oauth.verify',
      'org_plugins.due',
      'own_machines',
      'plans',
      'previews.door',
      'previews.sweep',
      'privacy.deletion',
      'privacy.retention',
      'publications.door',
      'publications.sweep',
      'push.devices',
      'push.keys',
      'relay',
      'retention.sweep',
      'review.approval_sweep',
      'review.look_sweep',
      'rule_reasons.follow',
      'runner.auth',
      'runner.reconcile',
      'runners.capacity',
      'search.languages',
      'security.findings',
      'security.searches',
      'settings.write',
      'shared_chats.sweep',
      'source_sign_in.lookup',
      'source_sign_ins.sweep',
      'specs.approvals.remind',
      'specs.closing.due',
      'specs.code_owners',
      'specs.collab.copies',
      'specs.comments.kinds_from_labels',
      'specs.controls',
      'specs.document_facts',
      'specs.figma_due',
      'specs.map_reads_due',
      'specs.new_code',
      'specs.old_systems',
      'specs.open_points.due',
      'specs.pr_sync.reconcile',
      'specs.project_requests',
      'specs.publications_due',
      'specs.question_sets',
      'specs.release_criteria',
      'specs.retirement.due',
      'specs.rule_checks',
      'specs.search.count',
      'specs.search.reindex',
      'specs.search.verify',
      'specs.skills.seed',
      'specs.source_questions',
      'specs.sources.from_notes',
      'specs.standards.sweep',
      'specs.theme_answers.due',
      'specs.theme_cases.due',
      'specs.urgent_fixes',
      'specs.work_items.count',
      'specs.work_items.seed',
      'sso.certificates',
      'sso.cleanup',
      'sso.domains',
      'sso.routing',
      'sso.saml_replay',
      'sso.sessions',
      'storage.demo',
      'storage.purge',
      'storage.sweep',
      'storage.usage',
      'studio.all_runtimes',
      'studio.git',
      'studio.given',
      'studio.hosted',
      'studio.improve',
      'studio.registry',
      'studio.runtimes',
      'studio.skill_sources',
      'studio.trials',
      'suspension',
      'trackers.due',
      'trackers.levels_due',
      'trackers.send_due',
      'usage.meter',
      'webhook.route',
      'wiki.due',
    ])
  })

  test('a new call in an unlisted file fails with the file and line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'system-db-uses-'))
    try {
      mkdirSync(join(dir, 'src'))
      writeFileSync(join(dir, 'src/sneaky.ts'), "import type { Db } from '@nexgile/db'\n\nexport const x = (db: Db) =>\n  db.system('jobs.claim', (tx) => tx.sql`select * from jobs`)\n")
      writeFileSync(join(dir, 'src/multi.ts'), "export const y = (db: any) => db.system(\n  'retention.sweep',\n  async () => 1,\n)\n")
      writeFileSync(join(dir, 'src/dynamic.ts'), 'export const z = (db: any, task: any) => db.system(task, async () => 1)\n')
      const problems = systemUseProblems(findSystemCalls(dir, ['src']), readListedUses(markdown), SYSTEM_TASKS)
      expect(problems).toContain("src/sneaky.ts:4: db.system('jobs.claim') is not listed in apps/platform-api/src/SYSTEM_DB_USES.md")
      expect(problems).toContain("src/multi.ts:1: db.system('retention.sweep') is not listed in apps/platform-api/src/SYSTEM_DB_USES.md")
      expect(problems).toContain('src/dynamic.ts:1: db.system() must name its task as a string literal')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a row without a reason, with an unknown task or without a call is reported', () => {
    const calls = [{ file: 'a.ts', line: 1, task: 'jobs.claim' }]
    const problems = systemUseProblems(calls, [{ task: 'jobs.claim', file: 'a.ts', why: 'x' }, { task: 'not.a_task', file: 'b.ts', why: 'a long enough reason here' }], SYSTEM_TASKS)
    expect(problems).toContain('SYSTEM_DB_USES.md: the row for jobs.claim in a.ts needs a reason')
    expect(problems).toContain('SYSTEM_DB_USES.md: not.a_task is not a SystemTask')
    expect(problems).toContain("SYSTEM_DB_USES.md: b.ts no longer calls db.system('not.a_task'); remove the row")
  })

  test('comments that mention Db.system() are not calls', () => {
    const dir = mkdtempSync(join(tmpdir(), 'system-db-uses-'))
    try {
      writeFileSync(join(dir, 'c.ts'), '/** Db.system() runs as nexgile_system; see db.system(). */\nexport {}\n')
      expect(findSystemCalls(dir, ['.'])).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
