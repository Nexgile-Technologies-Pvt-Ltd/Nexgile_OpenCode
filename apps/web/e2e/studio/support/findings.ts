/** Findings for the browser tests (EVA-7): an agent for refunds, a Runtime that is new enough to say since when and how often, and short ways to the pages. Everything is made up. */
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import type { GroupsReport, ImproveState, MoreOfGroup, ProposedEdit, TriedTest, WrongGroup } from '@nexgile/agent-spec/improve'
import { STUDIO_FINDING_STATES, type StudioFindingLook, type StudioProject, type StudioWatchSet } from '@nexgile/platform-client'
import { platformClient } from '../../support/platform.ts'
import { ImproveRuntime, lookedAt, NONE, ran, stateOf, way, wrongGroup } from './improve.ts'
import type { TextFile } from './projects.ts'
import { helpDesk } from './rounds.ts'
import type { StudioOrg } from './studio.ts'

type Project = Pick<StudioProject, 'id'>
export const AREA = 'finance'
/** The one of the picture. */
export const WHOLE_INVOICE = 'Takes the amount of the whole invoice, not of one line'
export const DAY_MS = 86_400_000
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)

const READ = `id: refund-rules
title: Refund rules
description: Searches the rules for refunds by words.
connection: documents
call: { search: "\${input.question}", limit: 5 }
use: explain
input: { type: object, properties: { question: { type: string } }, required: [question] }
output: { type: array, maxItems: 5, items: { type: object, properties: { title: { type: string }, text: { type: string } }, required: [title, text] } }
state: approved
source: { kind: document, ref: documents/ }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`

export const refunds = (agent = 'Refunds'): TextFile[] => [
  ...helpDesk().filter(({ path }) => !path.startsWith('tests/')).map(({ path, content }) => ({ path, content: path === 'agents/refunds.yaml' ? content.replace(/^title: .*$/m, () => `title: ${JSON.stringify(agent)}`) : content })),
  { path: 'ontology/reads/refund-rules.yaml', content: READ },
  { path: 'tests/reads-the-sum.yaml', content: 'id: reads-the-sum\ntitle: Reads the sum\nagent: refunds\ninput: {}\nexpect: { state: done }\n' },
]

export const connectFor = (request: APIRequestContext, org: StudioOrg, name = 'Finance machine'): Promise<ImproveRuntime> => ImproveRuntime.connect(request, org, name, { link: 14 })

/** A mistake with so many cases on each of the last days, today last. */
export function mistake(name: string, days: readonly number[], over: Partial<WrongGroup> = {}, more: Partial<MoreOfGroup> = {}): WrongGroup {
  const now = Date.now()
  const told = days.map((cases, at) => ({ day: dayOf(now - (days.length - 1 - at) * DAY_MS), cases })).filter(({ cases }) => cases > 0)
  const cases = told.reduce((sum, one) => sum + one.cases, 0)
  const last = new Date(Math.max(now - 60_000, Date.parse(told.at(-1)!.day))).toISOString()
  return wrongGroup(name, {
    cases, from: { ...NONE, low_score: cases }, agent: 'refunds', since: { version: '1.8.0', isNew: true }, last: told.at(-1)!.day,
    more: {
      kind: 'value', first: `${told[0]!.day}T00:00:00.000Z`, last, days: told, versions: [{ version: '1.8.0', cases, last }], worst: null, isMoney: true,
      examples: [{ run: '4711', at: last, from: 'low_score', version: '1.8.0' }, { run: '4690', at: `${told[0]!.day}T00:00:00.000Z`, from: 'error', version: '1.8.0' }], ...more,
    },
    ...over,
  })
}
/** What each agent has done on each of the last 14 days. */
export const runsOf = (perDay: number, agent = 'refunds'): NonNullable<GroupsReport['runs']> => Array.from({ length: 14 }, (_, at) => ({ agent, day: dayOf(Date.now() - at * DAY_MS), runs: perDay }))

/** Somebody presses the button, and the look finds these. */
export const look = (request: APIRequestContext, org: StudioOrg, project: Project, runtime: ImproveRuntime, groups: readonly WrongGroup[], over: Partial<GroupsReport> = {}) =>
  lookedAt(request, org, project, runtime, groups, { runs: runsOf(82), ...over })

export async function findingOf(request: APIRequestContext, org: StudioOrg, project: Project, name = WHOLE_INVOICE): Promise<StudioFindingLook> {
  const client = platformClient(request)
  const { findings } = await client.call('studio.findings.list', { params: { orgId: org.id }, query: { projectId: project.id, q: name, state: STUDIO_FINDING_STATES.join(','), limit: 100 } })
  const those = findings.filter((one) => one.name === name)
  expect(those).toHaveLength(1)
  return client.call('studio.findings.get', { params: { orgId: org.id, projectId: project.id, findingId: those[0]!.id } })
}
export const watchBody = (runtime: { id: string }, over: Partial<StudioWatchSet> = {}): StudioWatchSet =>
  ({ runtimeId: runtime.id, area: AREA, agent: 'refunds', isOn: true, every: 'day', afterLow: 20, monthUsd: '20', proposeFrom: 'high', timeZone: 'UTC', version: 0, ...over })

export const LINE: ProposedEdit = { do: 'say', agent: 'refunds', text: 'When the letter speaks of one piece of several, take the line of the invoice and divide it by the number of pieces. Never the total.' }
/** As in the picture, but only the 20 newest cases of a mistake are tried: 18 of them are right, all 212 tests stay green, and two others were not better. */
export function repairs(cases = 20, right = 18): ImproveState {
  const runs = (good: number, usd: string) => Array.from({ length: cases }, (_, at) => ran(at < good, usd))
  const tests: TriedTest[] = Array.from({ length: 212 }, (_, at) => ({ id: at === 0 ? 'reads-the-sum' : `made-up-${at}`, title: at === 0 ? 'Reads the sum' : `Made up ${at}`, of: 'package', before: [ran(true, '0.031')], after: [ran(true, '0.032')], why: null }))
  return stateOf({
    cases: Array.from({ length: cases }, () => crypto.randomUUID()), before: runs(0, '0.031'), tests, testsOf: tests.length, spentUsd: '0.62', best: 0,
    ways: [
      way({ edits: [LINE], why: '28 of the letters speak of one piece of several. The agent never looked at the lines.', runs: runs(right, '0.032') }),
      way({ edits: [{ ...LINE, text: 'Read the lines of the invoice first.' } as ProposedEdit], why: 'It is short.', runs: runs(6, '0.031') }), way({ edits: [{ ...LINE, text: 'Ask when the letter names no amount.' } as ProposedEdit], why: 'It asks.', runs: runs(2, '0.031') }),
    ],
  })
}

/** The list of the findings one by one. The page over all agents stands above it (EVA-8). */
export const findingsPath = (org: StudioOrg, query: Record<string, string> = {}): string => `/o/${org.slug}/studio/findings/all${Object.keys(query).length > 0 ? `?${new URLSearchParams(query)}` : ''}`
export const findingPath = (org: StudioOrg, project: Project, id: string): string => `/o/${org.slug}/studio/findings/${project.id}/${id}`
export const card = (page: Page, name: 'change' | 'say' | 'where' | 'history' | 'watch' | 'needs'): Locator => page.locator(`[data-finding-part="${name}"]`)
export const listed = (page: Page, id: string): Locator => page.locator(`[data-finding="${id}"]`)
export const isOpen = (page: Page): Promise<void> => expect(page.locator('[data-finding-page][data-ready]')).toBeVisible()
export const isListed = (page: Page): Promise<void> => expect(page.locator('[data-findings][data-ready]')).toBeVisible()
export const state = (page: Page): Locator => page.locator('header [data-finding-state]')
