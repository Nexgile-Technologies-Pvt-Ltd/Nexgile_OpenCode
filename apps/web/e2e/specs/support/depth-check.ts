/**
 * DPH-5: a page of the shop, and a made-up model that plays the second agent, which looks whether the page is complete. The page is DPH-6's,
 * whose words are those of the drawings; what the agent finds on it is written here, case by case.
 */
import { REQUIREMENT_CASE_IDS, type RequirementCaseId } from '@nexgile/spec-model/requirement-cases'
import { lastUserText, offeredToolName, type FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { depthAgent, depthPromptIn, depthPromptKind, type DepthPlay } from '../../../../platform-api/test/helpers/scripted-depth.ts'
import { setFlag } from '../../support/admin.ts'
import type { StartScriptedModel } from '../../support/fixtures.ts'
import { shareConnection } from './chat-turns.ts'
import { PAYMENT, putCasedPage, type CasedPage } from './cased-page.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, type SpecsPerson, type SpecsTeam } from './specs-fixtures.ts'

export const KEY = 'SHO'
export const VOUCHER = 'What happens to a voucher when the order is given up?'
export const GIVE_BACK = 'WHEN the order is given up, THE shop SHALL give the voucher back.'
const HARD: Readonly<Record<string, Readonly<Record<string, string>>>> = { 'Try the payment again': { taken_back: VOUCHER } }

/** So many cases one criterion can answer; more than that is no answer (`CASES_FOR_ONE_CRITERION`). */
const OF_ONE = 3

/**
 * The criteria of a requirement answer its cases one after the other, and what is left does not come up. Those of `open` have no answer: a
 * requirement by its title, a case by its id, and the question that nobody can answer; an empty question is one that the agent leaves open.
 */
export function playOf(open: Readonly<Record<string, Readonly<Record<string, string>>>> = HARD, more: DepthPlay = {}): DepthPlay {
  return {
    looks: (requirement, id) => {
      const question = open[requirement.title.replace(/^REQ-[A-Z]+-\d+:? /, '')]?.[id]
      if (question !== undefined) return { is: 'nobody', why: 'Handbook, meeting and code do not say.' }
      const by = requirement.criteria[Math.floor(REQUIREMENT_CASE_IDS.indexOf(id as RequirementCaseId) / OF_ONE)]
      return by ? { is: 'answered', where: by.key, words: by.text.split(/\s+/).slice(0, 8).join(' ') } : { is: 'not_needed', why: 'It does not come up here.' }
    },
    fill: ({ key, requirement, caseId }, page) => {
      const { title } = page.requirements.find((r) => r.key === requirement)!
      const question = caseId ? open[title.replace(/^REQ-[A-Z]+-\d+:? /, '')]?.[caseId] : undefined
      return question
        ? {
            gap: key,
            do: 'question',
            question,
            why: 'Handbook, meeting and code do not say.',
            answers: [{ title: 'Give it back', text: GIVE_BACK }, { title: 'It is lost', text: 'WHEN the order is given up, THE shop SHALL keep the voucher.' }],
            who: 'P1',
          }
        : caseId && question === undefined
          ? { gap: key, do: 'not_needed', why: 'It does not come up here.' }
          : undefined
    },
    ...more,
  }
}

/** What somebody asks for in the chat, and the page that the agent proposes then. */
export const WRITE = 'Write the page about a payment that failed.'
export const WRITTEN = {
  title: 'Pay once more',
  name: 'pay-once-more',
  // with every section of a feature page, so that an empty one is no flag of its own
  markdown: PAYMENT.markdown
    .replace(/^#.*\n/, '## Overview\n')
    .replace('\n## Requirements\n', '\n## Words\n\n- **Try**: one request to the bank.\n\n## Requirements\n')
    .replace(/\n## Notes[\s\S]*$/, '\n## Rules\n\n- A basket is kept for 30 minutes.\n\n## Not part of this\n\n- Paying by invoice.\n'),
}

/** The agent of the chat: it reads the rules for a page of requirements, proposes the page, and says so. */
function writes(body: Parameters<typeof lastUserText>[0]): FakeTurn | null {
  if (!lastUserText(body).includes(WRITE)) return null
  const messages = (body as { messages?: Array<{ role?: string }> }).messages ?? []
  const step = messages.slice(messages.findLastIndex((m) => m.role === 'user') + 1).filter((m) => m.role === 'assistant').length
  const call = (tool: RegExp, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, tool) ?? 'missing', arguments: args }] })
  if (step === 0) return call(/read_skill$/, { project: KEY, skill: 'requirements-writing-rules' })
  if (step === 1) return call(/propose_document$/, { type: 'feature', title: WRITTEN.title, summary: 'What happens after a card was refused', markdown: WRITTEN.markdown })
  return { content: 'I wrote the page.' }
}

export interface DepthPage {
  team: SpecsTeam
  projectId: string
  documentId: string
  params: { orgId: string; documentId: string }
  path: string
  /** The kinds of prompts that the second agent got. */
  asked: string[]
  /** What the second agent says from now on; `holdUntil` keeps its answer back. */
  play(play: DepthPlay, holdUntil?: Promise<unknown>): void
}

/** An organisation with the switch on, whose shop has the page, and the people of `roles` in it. */
export async function depthPage(team: SpecsTeam, scriptedModel: StartScriptedModel, roles: Record<string, 'editor' | 'commenter' | 'viewer'>, page: CasedPage = { ...PAYMENT, cases: {} }): Promise<DepthPage> {
  const asked: string[] = []
  let agent = depthAgent(playOf())
  let hold: Promise<unknown> | undefined
  const model = await scriptedModel((body) => {
    const prompt = depthPromptIn(lastUserText(body))
    if (!prompt) return writes(body) ?? { content: 'ok' }
    asked.push(depthPromptKind(prompt)!)
    return { content: agent(prompt), ...(hold ? { holdUntil: hold.then(() => undefined) } : {}) }
  }, { reply: 'ok' })
  await shareConnection(team, model)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'The shop', key: KEY, visibility: 'private' })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  const documentId = await putCasedPage(team, project, page)
  return {
    team,
    projectId: project.id,
    documentId,
    params: { orgId: team.orgId, documentId },
    path: `${specsPaths.project(team.orgSlug, KEY)}/features/${page.name}`,
    asked,
    play: (play, holdUntil) => {
      agent = depthAgent(play)
      hold = holdUntil
    },
  }
}

/** Lets the second agent look, and waits until its questions stand in the page. */
export async function looked(at: DepthPage, as?: SpecsPerson): Promise<void> {
  const client = clientOf(at.team, as)
  await client.call('specs.depthCheck.start', { params: at.params, body: {} })
  await expect.poll(async () => (await client.call('specs.depthCheck.ofDocument', { params: at.params })).check?.state, { timeout: 60_000, intervals: [250, 500, 1_000] }).toBe('done')
}
