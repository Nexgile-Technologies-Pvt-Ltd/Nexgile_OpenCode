/**
 * OLD-5: a project with an old system whose rules rest on code, for the browser tests of its random sample. The demo system
 * `policy-demo` is connected; the first rule of each document names real lines of it through the API, and the others get lines of their
 * own in the database, because fifty requests say nothing new.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RuleSample, RuleToGrade } from '@nexgile/platform-client'
import type { FakeGithubHelpers } from '../../support/fixtures.ts'
import { literal, systemSql } from './chat-turns.ts'
import { seedDocument } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

export const POLICY_PROGRAM = 'cobol/PRMDUE02.cbl'
export const POLICY_FILE = readFileSync(join(import.meta.dirname, '../../../../../infra/dev/fixtures/policy-demo', POLICY_PROGRAM), 'utf8')
const FILE = POLICY_FILE.split('\n')
/** From the line with these words, so many lines. */
export function programLines(words: string, count: number) {
  const from = FILE.findIndex((l) => l.includes(words)) + 1
  return { path: POLICY_PROGRAM, lineFrom: from, lineTo: from + count - 1, quote: FILE.slice(from - 1, from - 1 + count).join('\n') }
}

export interface SampledArea {
  name: string
  title: string
  prefix: string
  rules: readonly string[]
}

export interface SampledSystem {
  params: { orgId: string; projectId: string }
  systemId: string
  /** The page of the old system at the step Experts. */
  url: string
  /** The document of each area, by its name. */
  documents: Record<string, string>
  /** Its repository on GitHub, "owner/name". */
  repository: string
  /** The GitHub installation that its repository comes from. */
  githubInstallationId: number
}

const markdownOf = (a: SampledArea) => [`# ${a.title}`, '', '## Requirements', '', ...a.rules.map((text, i) => `- ${refOf(a, i)}: ${text}`), ''].join('\n')
export const refOf = (a: Pick<SampledArea, 'prefix'>, i: number) => `REQ-${a.prefix}-${String(i + 1).padStart(3, '0')}`

export async function sampledSystem(team: SpecsTeam, fakeGithub: FakeGithubHelpers, key: string, people: ReadonlyArray<readonly [string, 'editor' | 'commenter' | 'viewer']>, areas: readonly SampledArea[]): Promise<SampledSystem> {
  const client = clientOf(team)
  const { repositories, githubInstallationId } = await fakeGithub.installApp(team.org, { repositories: ['policy-demo'] })
  const project = await createProject(team, { name: 'Policy administration', key, visibility: 'private' })
  for (const [email, role] of people) await addProjectMember(team, project.id, email, role)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repositories[0]!.id } })
  const documents: Record<string, string> = {}
  for (const area of areas) {
    const { id } = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: area.name, title: area.title } })
    documents[area.name] = id
    await seedDocument(team, id, markdownOf(area))
    await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId: id }, body: { anchor: refOf(area, 0), target: { kind: 'code', ...programLines('WS-DAYS-LATE > 14', 4) } } }, { idempotencyKey: randomUUID() })
    // the rows of the rules follow the text once somebody reads them
    await client.call('specs.featureRules.list', { params: { orgId: team.orgId, documentId: id } })
    await systemSql([
      `with old as (select to_jsonb(s) as source, to_jsonb(c) as code from requirement_sources s join requirement_source_code c on c.source_id = s.id where s.document_id = ${literal(id)}),
         next as (select gen_random_uuid() as id, old.source, old.code, r.ref, r.text, r.text_key, r.position from old, feature_rules r where r.document_id = ${literal(id)} and r.gone_at is null and r.ref <> ${literal(refOf(area, 0))}),
         added as (insert into requirement_sources select (jsonb_populate_record(null::requirement_sources, source || jsonb_build_object('id', id, 'anchor', ref, 'anchor_text', text, 'wording_key', text_key))).* from next returning 1)
       insert into requirement_source_code select (jsonb_populate_record(null::requirement_source_code, code || jsonb_build_object('source_id', id))).* from next`,
    ])
  }
  const { system } = await client.call('specs.oldSystem.create', { params, body: { name: 'Policy administration', repositoryIds: (await client.call('specs.repositories.list', { params })).items.map((r) => r.id) } })
  return { params, systemId: system!.id, url: `${specsPaths.project(team.orgSlug, key)}/old-system?system=${system!.id}&step=experts`, documents, repository: repositories[0]!.fullName, githubInstallationId }
}

type Client = ReturnType<typeof clientOf>

/** A person grades through the API until they get no more rules, or so many. */
export async function gradeSome(client: Client, at: Pick<SampledSystem, 'params'>, sampleId: string, most: number, answer: (rule: RuleToGrade, i: number) => { answer: 'right' | 'wrong' | 'unknown' } = () => ({ answer: 'right' })): Promise<{ graded: number; sample: RuleSample }> {
  const params = { ...at.params, sampleId }
  let last = await client.call('specs.ruleSamples.next', { params })
  let graded = 0
  while (last.next && graded < most) {
    last = await client.call('specs.ruleSamples.grade', { params: { ...params, ruleId: last.next.id }, body: answer(last.next, graded) })
    graded += 1
  }
  return { graded, sample: last.sample }
}
