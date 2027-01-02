/** The service with a shop that can be asked, a company map, and people who write notes on databases and terms of Specs; the programs read them when a test says so (CMP-6). */
import { expect } from 'bun:test'
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import { RIGHT_IDS, CompanyNote, CompanyNoteEntry, CompanyNotes, DataNote, SpecTerm, type CompanyNoteChoice, type DataNoteAbout } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { modelsWorld } from '../../models/__tests__/models-world.ts'
import { type NotesEnv, readNotes } from '../read.ts'

type Compared = Record<string, 'same' | 'other' | 'both' | 'not_sure'>
/** A model that compares two texts by the second one, and calls everything else a word or a rule. */
export function modelThat({ compares = {}, same = {} }: { compares?: Compared; same?: Record<string, string> } = {}): DraftModel & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    async ask({ text }) {
      asked.push(text)
      const { said, pairs, words = [] } = JSON.parse(text) as { said?: { id: string; word?: string; table?: string }[]; pairs?: { id: string; second: string }[]; words?: { id: string; word: string; also?: string[] }[] }
      const idOf = (word: string | undefined) => (word === undefined ? '' : ([...words.map(({ id, word: own, also = [] }) => ({ id, words: [own, ...also] })), ...(said ?? []).map(({ id, word: own }) => ({ id, words: [own ?? ''] }))].find((one) => one.words.includes(word))?.id ?? ''))
      const answer = said ? { said: said.map(({ id, word, table }) => ({ id, is: table ? 'rule' : 'word', same_as: idOf(same[word ?? '']) })) } : { pairs: pairs!.map(({ id, second }) => ({ id, by: '', says: compares[second] ?? 'not_sure' })) }
      return { text: JSON.stringify(answer), model: 'made-up', usage: { input: 10, output: 5 } }
    },
  }
}

export async function notesWorld() {
  const m = await modelsWorld()
  const { w, A, ok, at, app } = m
  // somebody else with the rights of an editor: whoever writes the notes is not whoever writes the terms
  const member = await w.signIn('mia-member@a.test')
  await addMember(w, A, member, 'editor')
  const P = { ...m.P, member }
  const sql = w.t.admin
  const envWith = (model: DraftModel | null, over: Partial<NotesEnv> = {}): NotesEnv => ({ db: w.t.db, audit: w.deps.auditSink, now: w.deps.now, modelOf: async () => model, ...over })
  const read = (model: DraftModel | null = null, over?: Partial<NotesEnv>) => readNotes(envWith(model, over), A, new AbortController().signal)

  const aboutOf = (about: string): DataNoteAbout => { const [schema, table] = about.split('.'); return table === undefined ? { term: about } : { schema: schema!, table } }
  /** `about`: a word, or `sales.orders`. */
  const note = async (connectionId: string, about: string, text: string, who: Person = P.member): Promise<DataNote> =>
    DataNote.parse(((await ok(app.call(who, 'POST', `/api/v1/orgs/${A}/data-connections/${connectionId}/notes`, { about: aboutOf(about), note: text }), 201)) as { note: unknown }).note)
  const changeNote = async (connectionId: string, { id, version }: DataNote, text: string, who: Person = P.member): Promise<DataNote> =>
    DataNote.parse(((await ok(app.call(who, 'PATCH', `/api/v1/orgs/${A}/data-connections/${connectionId}/notes/${id}`, { expectedVersion: version, note: text }))) as { note: unknown }).note)
  /** A project of Specs: for everybody, or only for whoever made it. */
  async function project(key: string, visibility: 'organisation' | 'private' = 'organisation', by: Person = P.editor): Promise<string> {
    const id = Bun.randomUUIDv7()
    await sql.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${id}, ${A}, ${key}, ${`Project ${key}`}, ${visibility}, ${by.userId})`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${A}, ${id}, ${by.userId}, 'owner')`
    })
    return id
  }

  const terms = (project: string | null) => (project ? `/api/v1/orgs/${A}/spec-projects/${project}/terms` : `/api/v1/orgs/${A}/spec-terms`)
  /** In a project that everybody may read, when nothing else is said. `project: null`: one of the whole organisation, which an administrator writes. */
  const term = async (word: string, meaning: string, { project: of, who = of === null ? P.admin : P.editor, ...more }: { who?: Person; project?: string | null; allowed?: string[]; avoid?: string[]; language?: string; state?: string } = {}): Promise<SpecTerm> =>
    SpecTerm.parse(await ok(app.call(who, 'POST', terms(of === undefined ? (shop ??= await project('SHOP')) : of), { term: word, language: 'en', meaning, allowed: [], avoid: [], exceptions: [], codeName: null, ownerUserId: null, ...more }), 201))
  let shop: string | null = null
  // nobody can delete what stands in the audit log
  let audits = 0

  const list = async (query = '', who: Person = P.admin, orgId = A) => CompanyNotes.parse(await ok(app.call(who, 'GET', at(`/notes?limit=100${query}`, orgId))))
  const row = async (of: { id: string }, who?: Person): Promise<CompanyNote> => {
    const one = (await list('', who)).items.find((item) => item.of === of.id)
    if (!one) throw new Error(`${of.id} is in no list of theirs`)
    return one
  }
  const decideAs = (who: Person, id: string, right: CompanyNoteChoice, expectedVersion: number, by = app) => by.call(who, 'POST', at(`/notes/${id}`), { right, expectedVersion })
  return {
    ...m, P, sql, envWith, read, note, changeNote, term, terms, project, list, row, decideAs,
    /** What became of it, in a few words: `differs word/active-customer 12 months`. */
    became: async (of: { id: string }, who?: Person) => { const one = await row(of, who); return [one.state, one.entry && `${one.entry.kind}/${one.entry.id}`, one.why, one.differsBy].filter(Boolean).join(' ') },
    decide: async (one: CompanyNote, right: CompanyNoteChoice, who: Person = P.admin) => CompanyNote.parse(((await ok(decideAs(who, one.id!, right, one.version!))) as { note: unknown }).note),
    askAs: (who: Person, id: string) => app.call(who, 'POST', at(`/notes/${id}/ask`), {}),
    known: async (word: string, who: Person = P.editor) => { const { entry } = (await ok(app.call(who, 'GET', at(`/known-word?word=${encodeURIComponent(word)}`)))) as { entry: unknown }; return entry === null ? null : CompanyNoteEntry.parse(entry) },
    /** What somebody was told, and what stands in the audit log since `clear`: the type and the payload, the oldest first. */
    told: async (who: Person) => (await sql`select type, payload from notifications where user_id = ${who.userId} and type like 'company_map.note_%' order by created_at, id`) as { type: string; payload: Record<string, unknown> }[],
    audited: async () => ((await sql`select action, actor_type as actor, details from audit_events where org_id = ${A} and action like 'company_map.note_%' order by occurred_at, id`) as { action: string; actor: string; details: Record<string, unknown> }[]).slice(audits),
    /** With a role of the organisation that has these rights, for as long as `run` takes. */
    async withRights<T>(who: Person, rights: readonly string[], run: () => Promise<T>): Promise<T> {
      const roleId = Bun.randomUUIDv7()
      await m.flag('cloud.own_roles', true)
      await sql`insert into org_roles (org_id, id, name, description, rights, known) values (${A}, ${roleId}, ${`Role ${roleId}`}, '', ${[...rights]}, ${[...RIGHT_IDS]})`
      await sql`insert into org_role_grants (org_id, id, role_id, user_id) values (${A}, ${Bun.randomUUIDv7()}, ${roleId}, ${who.userId})`
      try {
        return await run()
      } finally {
        await sql`delete from org_role_grants where org_id = ${A} and role_id = ${roleId}`
        await m.flag('cloud.own_roles', false)
      }
    },
    /** As if nobody had written anything. */
    async clear() {
      shop = null
      audits = ((await sql`select count(*)::int as n from audit_events where org_id = ${A} and action like 'company_map.note_%'`) as { n: number }[])[0]!.n
      for (const table of ['company_map_notes', 'data_notes', 'spec_terms', 'notifications', 'spec_projects']) await sql.unsafe(`delete from ${table} where org_id = '${A}'`)
      await m.empty()
    },
    refused: async (call: ReturnType<typeof app.call>): Promise<unknown> => { const { status, body } = await call; const error = (body as { error?: { code: string; details?: { reason?: string } } }).error; return [status, error?.code, error?.details?.reason].filter((part) => part !== undefined).join(' ') },
  }
}
export type NotesWorld = Awaited<ReturnType<typeof notesWorld>>
