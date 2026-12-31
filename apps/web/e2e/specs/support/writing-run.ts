/**
 * WHL-4: a scripted model that reads a small shop, makes its tree and writes its pages, one helper for each branch. A test holds the helper of
 * the orders after its first page, so that something is at work for as long as the test looks at it.
 */
import { REQUIREMENT_CASE_IDS } from '@nexgile/spec-model/requirement-cases'
import { offeredToolName, type FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { askedOf } from '../../../../platform-api/src/specs/recovery/__tests__/shop.ts'
import { depthAgent, depthPromptIn } from '../../../../platform-api/test/helpers/scripted-depth.ts'
import { designsTurn } from './design-page-agent.ts'
import { ruleAnswer } from './rule-verdicts.ts'
import { promptOf, stepOfTurn, type Body } from './scripted-prompt.ts'

interface Feature {
  code: string
  under: string | null
  name: string
  path: string
  rules: Array<{ rule: string; code: string }>
}
const feature = (code: string, under: string | null, name: string, path: string, ...rules: Array<[string, string]>): Feature => ({ code, under, name, path, rules: rules.map(([rule, line]) => ({ rule, code: line })) })

export const FEATURES: readonly Feature[] = [
  feature('CAT', null, 'Finding a product', 'src/catalogue/list.ts', ['A list shows at most 24 products.', 'export const PAGE = 24']),
  feature('CAT-S', 'CAT', 'Searching by words', 'src/catalogue/search.ts', ['A search needs at least 2 letters.', 'export const LEAST_LETTERS = 2']),
  feature('CAT-R', 'CAT', 'Reviews of a product', 'src/catalogue/reviews.ts', ['A review has at most 2,000 characters.', 'export const REVIEW_CHARS = 2000']),
  feature('CAT-F', 'CAT', 'Filters of a list', 'src/catalogue/filters.ts', ['A list takes at most 5 filters.', 'export const MOST_FILTERS = 5']),
  feature('ORD', null, 'Ordering a basket', 'src/orders/place.ts', ['A basket is kept for 30 days.', 'export const KEEP_DAYS = 30'], ['A basket has at most 50 products.', 'export const MOST_LINES = 50']),
  feature('ORD-P', 'ORD', 'Paying an order', 'src/orders/pay.ts', ['A payment is tried 3 times.', 'export const TRIES = 3']),
  feature('ORD-R', 'ORD', 'Returning an order', 'src/orders/returns.ts', ['An order can be sent back for 30 days.', 'export const RETURN_DAYS = 30']),
  feature('ORD-C', 'ORD', 'Cancelling an order', 'src/orders/cancel.ts', ['An order can be cancelled within 15 minutes.', 'export const CANCEL_MINUTES = 15']),
]
export const ORDERS = 'Ordering a basket'
export const CATALOGUE = 'Finding a product'
/** What the helper of the orders asks at the first rule of its first page, and what somebody can answer. */
export const HOW_LONG = 'For how long does the shop keep a basket?'
const KEPT = '30 days, as the code does'
export const LONGER = '90 days, as the shop team wants'
const WHO_TELLS = 'Who tells the customer that a basket is gone?'

const files = Object.fromEntries(FEATURES.map((f) => [f.path, `${f.rules.map((r) => r.code).join('\n')}\n`]))
export const SHOP_FILES: Record<string, string> = files

const block = (language: string, value: unknown): FakeTurn => ({ content: `Sorted.\n\n\`\`\`${language}\n${JSON.stringify(value)}\n\`\`\`` })
const nameOf = (code: string | null) => FEATURES.find((f) => f.code === code)?.name ?? null

function reads(body: Body): FakeTurn | null {
  const text = promptOf(body, '# Specs agent job: ')
  if (text === null || !/^# Specs agent job: (what do people do with this part|one tree|the last corrections of a tree)/.test(text)) return null
  const asked = askedOf(text)
  const does = (f: Feature) => `Customers do this: ${f.name}.`
  if (asked.step === 'code') return block('product-part', { features: FEATURES.flatMap((f) => asked.items.filter((i) => i.name === f.path || i.name.endsWith(f.path)).map((i) => ({ name: f.name, does: does(f), under: nameOf(f.under), from: [i.key], says: [] }))), shared: [], leftOut: [] })
  if (asked.step !== 'tree') return block('product-tree-repair', { names: [], places: [] })
  return block('product-tree', { features: FEATURES.map((f) => ({ code: f.code, name: f.name, does: does(f), under: f.under, from: asked.findings.filter((x) => x.name === f.name || x.where.includes(f.path)).map((x) => x.id) })), shared: [], leftOut: [] })
}

function pageOf(f: Feature, repository: string) {
  const id = (i: number) => `REQ-${f.code}-${String(i + 1).padStart(3, '0')}`
  return {
    type: 'feature',
    title: f.name,
    summary: 'What a customer does',
    markdown: `## Overview\n\nWhat a customer does here: ${f.name}.\n\n## Requirements\n\n${f.rules.map((r, i) => `- ${id(i)}: ${r.rule}`).join('\n')}\n`,
    evidence: f.rules.map((r, i) => ({ rule: id(i), repository, path: f.path, lineFrom: i + 1, lineTo: i + 1, quote: r.code })),
    ...(f.name === ORDERS
      ? {
          flags: [
            {
              at: 'REQ-ORD-001', quote: '30 days', kind: 'missing', says: 'Nobody says whether the shop wants it so.', wrote: 'What the code does: 30 days.', question: HOW_LONG,
              answers: [{ title: KEPT, change: 'keep' }, { title: LONGER, change: 'replace', text: '90 days' }], recommended: 1,
            },
            { at: 'REQ-ORD-002', kind: 'missing', says: 'Nobody says who does it.', question: WHO_TELLS },
          ],
        }
      : {}),
  }
}

export interface Hold {
  /** What the helper of the orders waits for, after its first page. */
  until: Promise<void>
  release(): void
}
export function hold(): Hold {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { until: promise, release: resolve }
}

/** The whole agent. `held`: only the newest one counts, for a helper that somebody stopped begins anew. */
export function shopWriter(project: string, repository: () => string, held: () => Hold) {
  const looks = depthAgent({ notNeeded: Object.fromEntries(REQUIREMENT_CASE_IDS.map((id) => [id, 'It never comes up here.'])) })
  return (body: Body): FakeTurn => {
    const sorted = reads(body)
    if (sorted) return sorted
    const text = promptOf(body, '# Specs agent job: ')
    if (text !== null) {
      const rules = ruleAnswer(text, () => ({ verdict: 'agrees' }), (words) => words)
      const depth = depthPromptIn(text)
      return rules ?? { content: depth === null ? 'Nothing more was found.' : looks(depth) }
    }
    const designs = designsTurn(body, project)
    if (designs) return designs
    const prompt = promptOf(body, '## This answer writes one branch of the tree of a long run')
    const [readSkill, propose] = [offeredToolName(body as never, /read_skill$/), offeredToolName(body as never, /propose_document$/)]
    // a helper that goes on has what it did before in its chat
    const step = stepOfTurn(body)
    if (prompt === null || !readSkill || !propose) return { content: 'Nothing more was found.' }
    // a document is proposed only by who read its writing rules
    if (step === 0) return { toolCalls: [{ name: readSkill, arguments: { project, skill: 'requirements-writing-rules' } }] }
    const wanted = [...prompt.matchAll(/^\d+\. (.+)\n {3}To write: (.*)$/gm)].filter(([, , left]) => !left!.startsWith('nothing') && !left!.startsWith('its design')).flatMap(([, title]) => FEATURES.find((f) => f.name === title) ?? [])
    const next = wanted[step - 1]
    if (!next) return { content: 'The pages of this branch are proposed.' }
    const turn: FakeTurn = { toolCalls: [{ name: propose, arguments: pageOf(next, repository()) }] }
    return next.code.startsWith('ORD-') ? { ...turn, holdUntil: held().until } : turn
  }
}
