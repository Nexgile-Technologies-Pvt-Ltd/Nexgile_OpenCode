/**
 * LRN-4: what the tests of **Improve our skills** share: an organisation with a team, a project whose people corrected its agents, and the
 * agent played through `/mcp` from the first answer of a run to its last (test/helpers/agent-runs.ts, test/helpers/learning-places.ts).
 */
import { expect } from 'bun:test'
import { LearningRead, SkillProposal, SkillProposals } from '@nexgile/platform-client'
import { IMPROVE_SKILLS_ID } from '@nexgile/spec-model/automations/recommended'
import { agentRuns, toolCode, toolMessage, type AgentRuns, type RunnerTurn, type StartedRun, type ToolResult } from '../../../../test/helpers/agent-runs.ts'
import { learningPlaces, type LearningPlaces } from '../../../../test/helpers/learning-places.ts'
import { orgsWorld, twoOrgs, type Person } from '../../../../test/helpers/two-orgs.ts'

export const FOLLOW_UP = 'And what happens when something fails? Please add that.'
/** Words of a chat that nobody shared: nothing but the chat itself may hold them. */
export const PRIVATE = 'My private question about the salary export'
export const NOTE = { saw: 'People asked to add what happens when a step fails, after nearly each answer.', skill: 'review-requirements' }
export const LINE = 'For each step, say what happens when it fails.'

export type Project = Awaited<ReturnType<LearningPlaces['project']>>

export const ok = (r: ToolResult): ToolResult => {
  if (r.isError) throw new Error(`${toolCode(r)}: ${toolMessage(r)}`)
  return r
}
export const textOf = (r: ToolResult): string => r.content[0]!.text!
/** The code and the message of a refused call. */
export const refusal = (r: ToolResult): [string | null, string] => [toolCode(r), toolMessage(r)]
const PLACE = /<untrusted_place no="(\d+)"[^>]*>\n([\s\S]*?)\n<\/untrusted_place>/g
/** The numbers of the places whose words hold `words`. */
export const numbersOf = (read: string, words = ''): number[] => [...read.matchAll(PLACE)].filter((m) => m[2]!.includes(words)).map((m) => Number(m[1]))
/** The words of the one place that holds `words`, with its tag. */
export const placeWith = (read: string, words: string): string => {
  const found = [...read.matchAll(PLACE)].filter((m) => m[2]!.includes(words))
  if (found.length !== 1) throw new Error(`${found.length} places hold ${words}`)
  return found[0]![0]
}

export async function learningWorld(tag: string) {
  const w = await orgsWorld()
  const c = await twoOrgs(w, tag)
  const A = c.orgA.id
  const P: Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider' | 'mia' | 'commenter' | 'elsewhere', Person> = {
    owner: c.members.A.owner,
    admin: c.members.A.admin,
    editor: c.members.A.editor,
    viewer: c.members.A.viewer,
    outsider: c.members.B.owner,
    mia: await w.signIn(`${tag}-mia-${Date.now().toString(36)}@a.test`),
    commenter: await w.signIn(`${tag}-commenter-${Date.now().toString(36)}@a.test`),
    elsewhere: await w.signIn(`${tag}-elsewhere-${Date.now().toString(36)}@a.test`),
  }
  for (const who of [P.mia, P.commenter, P.elsewhere]) await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${who.userId}, 'editor')`
  const flags = { writes: true }
  const runs: AgentRuns = await agentRuns(w, A, P.owner, flags)
  const place = learningPlaces(w, A, runs)
  const org = `/api/v1/orgs/${A}`
  let starts = 0
  const call = (turn: RunnerTurn, name: string, args: Record<string, unknown> = {}) => runs.asAgent(turn, (c) => c(name, args))

  const self = {
    w,
    A,
    B: c.orgB.id,
    P,
    runs,
    flags,
    place,
    org,
    call,
    project: () => place.project([[P.admin, 'admin'], [P.editor, 'editor'], [P.mia, 'editor'], [P.viewer, 'viewer'], [P.commenter, 'commenter']]),
    /** **Improve our skills** in the project, added and switched on by its Admin. */
    async improve(p: Project, who: Person = P.admin): Promise<string> {
      const r = await w.call(who, 'POST', `${org}/spec-projects/${p.id}/recommended-automations/${IMPROVE_SKILLS_ID}/add`, {})
      if (r.status !== 201) throw new Error(`add answered ${r.status} ${r.text}`)
      return r.body.automation.id
    },
    /** Run now is asked by two people in turn: each may ask 30 times an hour. */
    start: (automationId: string) => runs.start(automationId, starts++ % 2 ? P.admin : P.owner),
    /** What became of a run that starts no answer. */
    skipped: (automationId: string): Promise<string> => self.start(automationId).then(() => 'it started', (err: Error) => err.message),
    /** Everything the run gives the agent to read, page after page. */
    async readAll(turn: RunnerTurn): Promise<string> {
      let from: number | null = 1
      let text = ''
      while (from !== null) {
        const r: ToolResult = ok(await call(turn, 'read_learning_places', { from }))
        text += `${textOf(r)}\n`
        from = r.structuredContent.next
      }
      return text
    },
    /** The first answer reads everything and notes the places that hold `words`; the run is at its second answer then. */
    async proposing(run: StartedRun, words = FOLLOW_UP, note: Record<string, unknown> = NOTE) {
      const read = await self.readAll(run.turn)
      const places = numbersOf(read, words)
      const noted = ok(await call(run.turn, 'note_learning_patterns', { patterns: [{ ...note, places }] })).structuredContent
      await runs.end(run)
      const second = { ...run, ...(await runs.turnNow(run.runId)) }
      return { read, places, noted, second, turn: second.turn }
    },
    propose: (turn: RunnerTurn, args: Record<string, unknown>) => call(turn, 'propose_improvement', { saw: NOTE.saw, ...args }),
    async skillOf(p: Project, name = 'review-requirements') {
      const [row] = (await w.t.admin`select id, title, markdown, revision::int as revision from spec_documents where project_id = ${p.id} and kind = 'skill' and name = ${name} and deleted_at is null`) as Array<{ id: string; title: string; markdown: string; revision: number }>
      if (!row) throw new Error(`no skill ${name}`)
      return row
    },
    /** The last line of the skill, and the same line with a new one after it. */
    async addsALine(p: Project, line = LINE, name = 'review-requirements') {
      const last = (await self.skillOf(p, name)).markdown.trimEnd().split('\n').at(-1)!
      return { kind: 'change_skill', skill: name, edits: [{ find: last, put: `${last}\n${line}` }] }
    },
    listed: async (p: Project, who: Person = P.editor, query = '') => SkillProposals.parse((await w.call(who, 'GET', `${org}/spec-projects/${p.id}/skill-proposals${query}`)).body),
    proposal: async (p: Project, id: string, who: Person = P.editor) => SkillProposal.parse((await w.call(who, 'GET', `${org}/spec-projects/${p.id}/skill-proposals/${id}`)).body),
    reject: (p: Project, id: string, body: unknown = {}, who: Person = P.editor) => w.call(who, 'POST', `${org}/spec-projects/${p.id}/skill-proposals/${id}/reject`, body),
    reads: async (automationId: string, who: Person = P.editor) => ((await w.call(who, 'GET', `${org}/automations/${automationId}/reads?limit=20`)).body.items as unknown[]).map((r) => LearningRead.parse(r)),
    runOf: async (runId: string) =>
      ((await w.t.admin`select status, skipped_reason as reason, error_code as code, cost_usd::float as cost from automation_runs where id = ${runId}`) as Array<{ status: string; reason: string | null; code: string | null; cost: number | null }>)[0]!,
    /** Eleven shared chats, eight of them with the same follow-up question, of three people on several days. */
    async elevenChats(p: Project): Promise<string[]> {
      const people = [P.editor, P.mia, P.admin]
      const alike: string[] = []
      for (let i = 0; i < 11; i++) {
        const c = { by: people[i % 3]!, days: 2 + i, title: `Chat ${i + 1}` }
        if (i % 4 !== 3 && alike.length < 8) alike.push(await place.shared(p, { ...c, said: [`Write the requirements of part ${i + 1}.`, FOLLOW_UP] }))
        else await place.shared(p, { ...c, said: [`Which documents name part ${i + 1}?`, 'Thanks.'] })
      }
      return alike
    },
    /** How many rows each table has. */
    async rows(): Promise<Record<string, number>> {
      const out: Record<string, number> = {}
      for (const { t } of (await w.t.admin`select tablename as t from pg_tables where schemaname = 'public' order by 1`) as Array<{ t: string }>) {
        out[t] = ((await w.t.admin`select count(*)::int as n from ${w.t.admin(t)}`) as Array<{ n: number }>)[0]!.n
      }
      return out
    },
    /** Ends the world; no log line, audit row or job of it holds one of the `words`. */
    async close(words: readonly string[]) {
      await runs.close()
      const logs = [...runs.log.lines, ...w.lines].join('\n')
      const audit = ((await w.t.admin`select details::text as t from audit_events where org_id = ${A}`) as Array<{ t: string }>).map((r) => r.t).join('\n')
      const payloads = ((await w.t.admin`select payload::text as t from jobs`) as Array<{ t: string }>).map((r) => r.t).join('\n')
      await w.close()
      expect([logs, audit, payloads].map((t) => words.filter((x) => t.includes(x)))).toEqual([[], [], []])
    },
  }
  return self
}
export type LearningWorld = Awaited<ReturnType<typeof learningWorld>>
