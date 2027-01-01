/**
 * WHL-7 (#2250): the scripted agents of a product that nobody built, for a run with runner containers: Get started, whose answer leads to the page of
 * the long run; the ones that read what people wrote and make the tree (`platform-api/src/specs/recovery/__tests__/invoices.ts`); the one that writes the
 * pages of the product; one for each family of features; and the one that proposes how each of these could be built (DGN-3). They know nothing but what
 * the application told them.
 */
import { plans } from '../../../../platform-api/src/specs/recovery/__tests__/invoices.ts'
import type { FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { offeredToolName } from '../../../../electron/e2e/support/fake-llm-server.ts'
import type { ScriptedModel, StartScriptedModel } from '../../support/fixtures.ts'
import { designsTurn } from './design-page-agent.ts'
import { promptOf, type Body } from './scripted-prompt.ts'

const JOB = '# Specs agent job: '
const PRODUCT = '## This answer writes the pages of a new product'
const BRANCH = '## This answer writes one branch of the tree of a new product'
export const IN_ONE_GO = 'All features in one go'

type Messages = Array<{ role?: string; tool_calls?: unknown[]; content?: unknown }>
/** The tool calls since the last message of a person, and what the tools answered. */
function turnOf(body: Body): { step: number; answered: string } {
  const messages = (body.messages ?? []) as Messages
  const since = messages.slice(messages.map((m) => m.role).lastIndexOf('user') + 1)
  return { step: since.filter((m) => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length, answered: JSON.stringify(since.filter((m) => m.role === 'tool')) }
}
const plain = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')

export interface NewProductScript {
  /** Until it resolves no page is written: a test looks at the run while it works. */
  gate: Promise<void>
  /** The titles that each answer was told to write. */
  asked: string[][]
  /** What a tool refused. */
  refused: string[]
  /** The tree asks about its one idea too, before its other question. */
  asksAboutIdea?: true
}
/** The feature that no text of the invoices asks for, and the question whose recommended answer does (#2421). */
export const IDEA = 'Seeing who did what'
export const ABOUT_IDEA = { ask: 'Shall an auditor see who did what?', why: 'No text asks for it.', answers: [{ say: 'Yes', for: 'The auditor needs it', against: 'One feature more to build', wants: ['LOG'] }, { say: 'No', for: 'Less to build', against: 'The auditor asks a clerk' }], recommended: 1 }

/** A page with one requirement of its own, or the purpose alone. */
function featurePage(title: string, code: string | null): Record<string, unknown> {
  if (code === null) return { type: 'feature', title, summary: `What ${title} is for`, markdown: `## Overview\n\nThis comes after the first release. The brief asks for it.\n` }
  const markdown = [
    '## Overview', '', `${title}, for a clerk.`, '', '## Requirements', '', `### REQ-${code}-001: The normal way`, '', '**User Story:** As a clerk, I want this done, so that no invoice waits.', '', '#### Acceptance Criteria', '',
    '1. WHEN an invoice arrives, THE product SHALL show it to the clerk.', '2. IF the file cannot be read, THEN THE product SHALL say why and keep the file.', '',
  ].join('\n')
  const reason = 'Nobody says it, and the page needs it.'
  return { type: 'feature', title, summary: title, markdown, states: [1, 2].map((n) => ({ rule: `AC-${code}-001.${n}`, state: 'concluded', reason })) }
}

/** `others` answers for the agent of a chat, before what stands here for it. */
export async function newProductModel(scriptedModel: StartScriptedModel, key: string, script: NewProductScript, others?: (body: Body) => FakeTurn | undefined): Promise<ScriptedModel> {
  const call = (body: Body, calls: Array<[tool: string, args: Record<string, unknown>]>): FakeTurn => {
    const named = calls.map(([tool, args]) => ({ name: offeredToolName(body, new RegExp(`${tool}$`)), arguments: args }))
    const missing = calls.filter((_, i) => named[i]!.name === undefined).map(([tool]) => tool)
    if (missing.length > 0) script.refused.push(`not offered: ${missing.join(', ')}`)
    return missing.length > 0 ? { content: `Not offered: ${missing.join(', ')}` } : { toolCalls: named.map((c) => ({ name: c.name!, arguments: c.arguments })) }
  }
  const rules: [string, Record<string, unknown>] = ['read_skill', { project: key, skill: 'requirements-writing-rules' }]
  const over = (body: Body, answered: string): FakeTurn => {
    if (/"isError\\?":\s*true|was refused|\\"code\\":/.test(answered)) script.refused.push(answered.slice(0, 1_500))
    return { content: 'All pages of this answer are there.' }
  }

  return scriptedModel((raw) => {
    const body = raw as Body
    const { step, answered } = turnOf(body)
    const job = promptOf(body, JOB)
    const planned = job === null ? undefined : plans({ prompt: job })
    if (planned !== undefined) return { content: script.asksAboutIdea ? planned.replace('"questions":[', `"questions":[${JSON.stringify(ABOUT_IDEA)},`) : planned }

    const product = promptOf(body, PRODUCT)
    if (product !== null) {
      if (step === 0) return call(body, [rules])
      if (step > 1) return over(body, answered)
      const pages = [...product.matchAll(/<untrusted_page name="([^"]*)" title="([^"]*)"(?: document="([^"]*)")?>/g)].map((m) => ({ name: plain(m[1]!), title: plain(m[2]!), document: m[3] }))
      script.asked.push(pages.map((p) => p.title))
      return { holdUntil: script.gate, ...call(body, pages.map(({ name, title, document }) => document
        ? ['suggest_spec_change', { document, kind: 'insert', at: 'end', text: `${title}: a clerk of a small company handles invoices.`, note: 'From the brief' }]
        : ['propose_document', { type: 'product', name, title, summary: title, markdown: `## Overview\n\n${title}: a clerk of a small company handles invoices.\n` }])) }
    }

    const branch = promptOf(body, BRANCH)
    if (branch !== null) {
      if (step === 0) return call(body, [rules])
      if (step > 1) return over(body, answered)
      const features = [...branch.matchAll(/^\d+\. (.+?)((?: \[(?:later|idea)\])*)\n {3}To write: (.*)(?:\n {3}The ids of its rules: REQ-(.+?)-001)?/gm)].filter((m) => !m[3]!.startsWith('nothing'))
      script.asked.push(features.map((m) => plain(m[1]!)))
      return call(body, features.map((m) => ['propose_document', featurePage(plain(m[1]!), m[2]!.includes('[later]') ? null : m[4]!)]))
    }

    const design = designsTurn(body, key)
    if (design !== null) return step > 1 ? over(body, answered) : design

    const other = others?.(body)
    if (other) return other
    const text = JSON.stringify(body.messages ?? [])
    // the agents of the run read what was answered in Get started, and none of them is asked for its card
    if (!text.includes('Get started') || offeredToolName(body, /set_workflow_state$/) === undefined) return undefined
    // the person answered the card: the address comes from the tool, never from the agent
    const state = { workflow: 'get_started', project: key }
    if (text.includes(`Answer: ${IN_ONE_GO}`)) {
      if (step === 0) return call(body, [['set_workflow_state', { ...state, state: { step: 'requirements', product: 'new', scope: 'all' } }]])
      const url = /(https?:\/\/[^"\\\s]+\/recovery\?plan=new)/.exec(answered)?.[1]
      if (!url) script.refused.push(answered.slice(0, 1_500))
      return { content: `One agent makes the tree of all features, and you approve it once. [Write down what the product does](${url ?? ''}) begins it. "continue Get started" goes on with the design afterwards.` }
    }
    if (step === 0) return call(body, [['set_workflow_state', { ...state, state: { step: 'features', product: 'new' } }]])
    if (step === 1) return call(body, [['ask_questions', { questions: [{ question: 'Which features should I write first?', options: [IN_ONE_GO, 'One feature first: Receiving an invoice'], recommended: 0, other: true }] }]])
    return { content: 'I read the brief and the minutes. The first release has five features.' }
  }, { reply: 'ok' })
}
