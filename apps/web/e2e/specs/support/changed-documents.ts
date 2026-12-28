/**
 * LIV-5: a made-up shop in which the agent changed three documents in one answer, as in the drawing of the plan: Basket merge (three
 * additions and one replacement), Saved basket (two additions) and the design of the Checkout service (three additions). The changes
 * are made with the tools of the chat's turn (`turn-tools.ts`), so they are the agent's, of that chat, for the person who asked.
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { ScriptedModel } from '../../support/fixtures.ts'
import { shareConnection } from './chat-turns.ts'
import { seedDocuments, type EditorSpec } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, setNewScreens, userIdOf, type SpecsTeam } from './specs-fixtures.ts'
import { askedChat, callTool, turnClient, turnToken } from './turn-tools.ts'

export const MERGE = [
  '# Basket merge',
  '',
  'What happens when a customer signs in with items in two baskets.',
  '',
  '## Requirements',
  '',
  '### Requirement 1: One basket after sign-in',
  '',
  '**User Story:** As a customer, I want one basket with everything in it, so that nothing I picked is lost.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a customer signs in THEN the system SHALL keep every item of both baskets in the merged one',
  '2. IF an item is in both baskets THEN the numbers are added',
  '',
  '## Not part of this',
  '',
  'Merging baskets of two customers.',
  '',
].join('\n')

export const SAVED = [
  '# Saved basket',
  '',
  'A customer finds the basket again on every device.',
  '',
  '## Requirements',
  '',
  '### Requirement 1: The basket stays',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a customer comes back THEN the system SHALL show the basket of the last visit',
  '',
].join('\n')

export const CHECKOUT = ['# Design', '', '## Overview', '', 'The checkout service reads the merged basket.', '', '## Data', '', 'Prices come from the price list.', ''].join('\n')

export interface Shop {
  project: EditorSpec['project']
  specs: Record<'merge' | 'saved' | 'checkout', EditorSpec['spec']>
  documents: Record<'merge' | 'saved' | 'checkout', string>
}

/** The three documents, on the new screens. */
export async function aShop(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>, roles: Parameters<typeof addProjectMember>[3] extends infer R ? Record<string, R> : never, key = 'SH', { newScreens = true }: { newScreens?: boolean } = {}): Promise<Shop> {
  await shareConnection(team, model)
  const project = await createProject(team, { name: 'Storefront checkout', key })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  const merge = await createSpec(team, project.id, { name: 'Basket merge', type: 'feature' })
  const saved = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  const checkout = await createSpec(team, project.id, { name: 'Checkout service', type: 'feature' })
  const of = (spec: EditorSpec['spec'], kind: string) => spec.documents.find((d) => d.kind === kind)!.id
  const documents = { merge: of(merge, 'requirements'), saved: of(saved, 'requirements'), checkout: of(checkout, 'design') }
  await seedDocuments(team, [
    { document: documents.merge, markdown: MERGE },
    { document: documents.saved, markdown: SAVED },
    { document: documents.checkout, markdown: CHECKOUT },
  ])
  if (newScreens) await setNewScreens(team, true)
  return { project, specs: { merge, saved, checkout }, documents }
}

/** One change that the agent suggests: `text` in place of `exact`, after it, or without it. */
export interface AgentChange {
  document: string
  kind: 'insert' | 'replace' | 'delete'
  exact: string
  text?: string
  note?: string
}

/** The nine changes of the drawing, in the order of the documents. */
export const nineChanges = ({ documents: { merge, saved, checkout } }: Shop): AgentChange[] => [
  { document: merge, kind: 'replace', exact: 'the numbers are added', text: 'the higher number is kept', note: 'The meeting of 12 December decided this.' },
  { document: merge, kind: 'insert', exact: 'every item of both baskets in the merged one', text: ', also one that is no longer sold' },
  { document: merge, kind: 'insert', exact: 'Merging baskets of two customers.', text: ' Merging wish lists.' },
  { document: merge, kind: 'insert', exact: 'What happens when a customer signs in with items in two baskets.', text: ' It does not change prices.' },
  { document: saved, kind: 'insert', exact: 'A customer finds the basket again on every device.', text: ' It is kept for 90 days.' },
  { document: saved, kind: 'insert', exact: 'the basket of the last visit', text: ' without items that are no longer sold' },
  { document: checkout, kind: 'insert', exact: 'The checkout service reads the merged basket.', text: ' It never writes to it.' },
  { document: checkout, kind: 'insert', exact: 'Prices come from the price list.', text: ' They are read once for each order.' },
  { document: checkout, kind: 'insert', exact: 'Prices come from the price list.', text: ' A price that is missing stops the order.' },
]

export interface AgentAtWork {
  chatId: string
  messageId: string
  /** The agent suggests these, one after the other; their ids. */
  change(changes: readonly AgentChange[]): Promise<string[]>
  /** When the last change was asked for, and when the platform had it. */
  last(): { asked: number; written: number }
  comment(document: string, body: string): Promise<void>
  client: Client
  close(): Promise<void>
}

/** `email` asked, and the agent works on the answer: its tools, without a runner. */
export async function agentAtWork(team: SpecsTeam, email: string, projectId: string, question = 'Bring the requirements and the design in line with this meeting.'): Promise<AgentAtWork> {
  const { chatId, messageId } = await askedChat(team, email, projectId, question)
  const client = await turnClient(await turnToken({ userId: userIdOf(team, email), orgId: team.orgId, projectId, chatId, messageId }))
  let made = 0
  const last = { asked: 0, written: 0 }
  const done = (answer: Awaited<ReturnType<typeof callTool>>, what: string) => {
    if (answer.isError) throw new Error(`${what}: ${JSON.stringify(answer.structuredContent)}`)
    return answer.structuredContent
  }
  return {
    chatId,
    messageId,
    client,
    last: () => ({ ...last }),
    async change(changes) {
      const ids: string[] = []
      for (const { document, kind, exact, text, note = 'As the meeting decided.' } of changes) {
        const suggest = () => {
          last.asked = Date.now()
          return callTool(client, 'suggest_spec_change', { document, kind, quote: { exact }, ...(text === undefined ? {} : { text }), note, requestId: `liv5-${messageId}-${++made}` })
        }
        let answer = await suggest()
        // the team's writing rules of this kind of document come first, once for each answer
        if (answer.isError && answer.structuredContent.code === 'rules_not_read') {
          for (const { name } of answer.structuredContent.details.skills as Array<{ name: string }>) {
            let next: string | null | undefined
            do next = done(await callTool(client, 'read_skill', { skill: name, project: projectId, ...(next ? { cursor: next } : {}) }), name).next
            while (next)
          }
          answer = await suggest()
        }
        last.written = Date.now()
        ids.push(done(answer, exact).suggestion.id as string)
      }
      return ids
    },
    async comment(document, body) {
      done(await callTool(client, 'comment_on_document', { document, body, requestId: `liv5-${messageId}-c${++made}` }), body)
    },
    close: () => client.close(),
  }
}

/** The changes that wait in a document, as the server says. */
export const waitingIn = async (team: SpecsTeam, documentId: string): Promise<string[]> => (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items.map((s) => s.id)
