/**
 * A page and a program that change the same setting at the same moment (CLI-10), against PostgreSQL. Some routes of the pages take no version: there the
 * settings API waits for the page (`lock` of a kind, driver.ts), reads what the page wrote, and says that it was changed meanwhile.
 *
 * Each case holds a transaction open that did what the page does, with the lock that the page takes. The change of the program has to wait for it. Without
 * the lock it would read the value of before, find its tag right, and write over the page.
 */
import { expect, test } from 'bun:test'
import type { SettingsKind } from '@nexgile/platform-client'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { wordOf } from './samples.ts'
import { A, change, create, ctx, everything, member, openSettingsWorld, read, tryChange, w, type Token } from './settings-world.ts'

openSettingsWorld()

type Sql = typeof w.t.admin
interface Case {
  kind: SettingsKind
  what?: string
  /** Its id, where the organisation has more than one. */
  make?: (who: Token) => Promise<string>
  asks: Record<string, unknown>
  /** What the page does, in its transaction. */
  page(tx: Sql, id: string): Promise<unknown>
  /** What stands there afterwards. */
  stays: Record<string, unknown>
}
const spend = (tx: Sql) => tx`select pg_advisory_xact_lock(hashtext(${`spend:${A()}`}))`
const knowledge = (tx: Sql) => tx`select pg_advisory_xact_lock(hashtextextended(${`knowledge:${A()}`}, 0))`

/** Somebody approves another text of the word on its page. */
async function approvedByHand(tx: Sql): Promise<void> {
  const of = tx`org_id = ${A()} and kind = 'word' and entry_id = 'races'`
  await tx`select 1 from company_maps where org_id = ${A()} for update`
  await tx`update company_map_entries set state = 'approved', counts = true, title = 'By a person', content = jsonb_set(content::jsonb, '{title}', '"By a person"')::json, digest = ${`sha256:${'b'.repeat(64)}`}, about = (about::jsonb - 'inCode')::json where ${of}`
  await tx`
    insert into company_map_texts (org_id, kind, entry_id, from_version, state, revision, content, digest, about, title, owner, area, risk, rank, alone, sources, words, names, own, needs, changed, updated_at)
    select org_id, kind, entry_id, 1, state, revision, content, digest, '{"approved": {"by": {"kind": "person", "id": "person:x", "roles": []}, "at": "2027-01-01T00:00:00.000Z", "digest": "x"}}', title, owner, area, risk, rank, alone, sources, words, names, own, needs, changed, updated_at
    from company_map_entries where ${of}`
}

const CASES: Case[] = [
  { kind: 'organization', asks: { name: 'By a program' }, page: (tx) => tx`update organizations set name = 'By a person' where id = ${A()}`, stays: { name: 'By a person' } },
  { kind: 'members', make: async () => (await member('races')).userId, asks: { role: 'editor' }, page: (tx, id) => tx`update memberships set role = 'admin' where org_id = ${A()} and user_id = ${id}`, stays: { role: 'admin' } },
  { kind: 'groups', make: async (who) => (await create(who, 'groups', { name: 'Races', description: '' })).id, asks: { description: 'By a program' }, page: (tx, id) => tx`update org_groups set description = 'By a person' where id = ${id}`, stays: { description: 'By a person' } },
  // of a secret nobody reads the value: that it was written is what the tag knows
  { kind: 'secrets', make: async (who) => (await create(who, 'secrets', { name: 'RACES', kind: 'env', value: guardedValue() })).id, asks: { value: guardedValue() }, page: (tx, id) => tx`update secrets set updated_at = updated_at + interval '1 second' where id = ${id}`, stays: {} },
  { kind: 'repository-names', what: ' (the first time that anybody sets it)', asks: { nameRule: 'program-*' }, page: (tx) => tx`insert into org_git_settings (org_id, repository_name_rule) values (${A()}, 'person-*')`, stays: { nameRule: 'person-*' } },
  { kind: 'repository-names', asks: { nameRule: 'program-2-*' }, page: (tx) => tx`update org_git_settings set repository_name_rule = 'person-*' where org_id = ${A()}`, stays: { nameRule: 'person-*' } },
  { kind: 'budget-raises', asks: { on: true, amountUsd: 11 }, page: async (tx) => (await spend(tx), tx`insert into spend_orgs (org_id, raise_on, raise_microusd) values (${A()}, true, 22000000) on conflict (org_id) do update set raise_on = true, raise_microusd = 22000000`), stays: { on: true, amountUsd: 22 } },
  { kind: 'labels', make: async (who) => (await create(who, 'labels', { name: 'Races', origin: 'own', rule: 'search_only' })).id, asks: { name: 'By a program' }, page: async (tx, id) => (await knowledge(tx), tx`update knowledge_labels set name = 'By a person' where id = ${id}`), stays: { name: 'By a person' } },
  { kind: 'label-defaults', asks: { defaultRule: 'allow' }, page: async (tx) => (await knowledge(tx), tx`insert into knowledge_label_settings (org_id, default_rule) values (${A()}, 'no_copy') on conflict (org_id) do update set default_rule = 'no_copy'`), stays: { defaultRule: 'no_copy' } },
  { kind: 'skills-library', asks: { reviewRequired: false }, page: (tx) => tx`insert into library_settings (org_id, scan_level) values (${A()}, 'warn') on conflict (org_id) do update set scan_level = 'warn'`, stays: { scanLevel: 'warn', reviewRequired: true } },
  { kind: 'company-map-entries', make: async (who) => (await create(who, 'company-map-entries', { kind: 'word', content: wordOf('races') })).id, asks: { content: wordOf('races', 'By a program') }, page: approvedByHand, stays: { content: { title: 'By a person' } } },
]

const waitsForLock = async () => {
  for (let i = 0; i < 400; i++) {
    const [row] = await w.t.admin<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
    if (row!.n > 0) return
    await Bun.sleep(10)
  }
  throw new Error('nobody waits')
}

for (const { kind, what = '', make, asks, page, stays } of CASES) {
  test(`${kind}${what}: the program waits for the page, and is told that it was changed meanwhile`, async () => {
    const who = await everything(ctx.members.A.owner)
    const id = (await make?.(who)) ?? 'org'
    const was = await read(who, kind, id)
    let late: ReturnType<typeof tryChange> | undefined
    await w.t.admin.begin(async (tx) => {
      await page(tx as unknown as Sql, id)
      late = tryChange(who, kind, id, asks, was.etag)
      await waitsForLock()
    })
    const answer = await late!
    expect([answer.status, answer.body.error?.details?.reason]).toEqual([412, 'changed_meanwhile'])
    expect((await read(who, kind, id)).value).toMatchObject(stays)
    // with today's tag it goes
    w.clock.now += 5_000
    expect((await change(who, kind, id, asks, answer.body.error.details.etag)).etag).not.toBe(was.etag)
  })
}
