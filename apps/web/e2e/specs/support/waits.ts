/**
 * Things that wait for somebody (SHL-3), for the browser tests: written as rows by the makers of platform-api's own tests
 * (`apps/platform-api/src/specs/home-waits/__tests__/world.ts`), because many of them come from an agent's run, a program or a day
 * that passes. A step names a maker and what it is given after the database and the person. What a maker takes is said again
 * here: its own types would bring all of platform-api into the type check of the web app.
 */
import type { Page } from '@playwright/test'
import type { ProjectWaitKind } from '@nexgile/platform-client'
import { platformScript } from '../../support/admin.ts'

export interface WaitsFor {
  orgId: string
  projectId: string
  /** The user id of the person they wait for: an Editor of the project, or more. */
  person: string
  /** Who asked for them. */
  other: string
}

/** `real`: a spec made through the API; all its kinds then stand in documents that open, and a suggestion is made through the API too. `meeting`: a file with the words that the decision rests on. */
export type MakeWait =
  | ['oneOfEach', real?: { specId: string; requirements: string; design: string; meeting: string }]
  | ['aComment', documentId: string, of?: { body?: string; quote?: string }]
  | ['aSuggestion', documentId: string]
  | ['anApproval', of?: { title?: string }]
  | ['aLateItem', of?: { title?: string; dueOn?: string | null; status?: string }]
  | ['aBlockedItem', of?: { title?: string; reason?: string; dueOn?: string; priority?: 'urgent' | 'high' | 'medium' | 'low' }]

/** What `oneOfEach` answers: the ids that the list names them by; `anApproval`: its request, spec and document; the others an id. */
export type MadeWait = string | { id: string; specId: string; documentId: string } | Record<ProjectWaitKind, string>

/** Makes what the steps say, in their order. */
export async function makeWaits(o: WaitsFor, steps: readonly MakeWait[]): Promise<MadeWait[]> {
  const out = await platformScript(['-e', [
    "const world = await import('./src/specs/home-waits/__tests__/world.ts')",
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    `const o = { ...${JSON.stringify(o)}, now: Date.now() }`,
    'const made = []',
    `for (const [maker, ...given] of ${JSON.stringify(steps)}) made.push(await world[maker](sql, o, ...given))`,
    'await sql.end()',
    "console.log('\\n' + JSON.stringify(made))",
  ].join('\n')])
  return JSON.parse(out.trim().split('\n').at(-1)!) as MadeWait[]
}

/** The kinds as the blocks of **Needs attention** call them, which the home has without the new screens. */
const BLOCKS = {
  approval: 'approvals',
  suggestion: 'suggestions',
  contract_clause: 'contractClauses',
  expert_question: 'expertQuestions',
  rule_check: 'ruleChecks',
  question_set: 'questionSets',
} as const satisfies Partial<Record<ProjectWaitKind, string>>

/** The home says what waits for the person, with the new screens or without (`count`: how much). */
export const homeSays = (page: Page, count?: number) =>
  page.locator(count === undefined ? '[data-home-attention][data-attention-total], section[data-waits]:not([data-waits=""])' : `[data-home-attention][data-attention-total="${count}"], section[data-waits="${count}"]`)

/** Each thing of a kind that waits, on either home. */
export const waitsAtHome = (page: Page, kind: keyof typeof BLOCKS) => page.locator(`[data-attention="${BLOCKS[kind]}"] [data-attention-entry], [data-wait-kind="${kind}"]`)

/** What leads to it. */
export const wayFromHome = (page: Page, kind: keyof typeof BLOCKS) => waitsAtHome(page, kind).locator('[data-attention-link], [data-wait-go]')
