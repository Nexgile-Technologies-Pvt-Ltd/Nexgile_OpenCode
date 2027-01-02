/**
 * Answers whose every sentence rests on a source (SAF-5), for the browser tests, in areas of their own: the help desk (`helpdesk.ts`) in a conversation, and
 * the letters of `sourced-letters.ts` in a workflow. The model does what the message says, so that a test needs no script.
 */
import { asksForAsks, asksFor, asksForDeeds, asksForSources, deedsFor, type Knows, type KnowsAsks, type KnowsDeeds, verdictsFor } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { type Heard, helpdeskIn, HelpdeskWorld, type Says, withDamage, withLetters } from './helpdesk.ts'
import { OWNER } from './knowledge-base.ts'
import { activate } from './orders.ts'
import { KNOWS, LETTER, ORDER, RULES, sourcedLetters } from './sourced-letters.ts'

/** What the agents of such an area do when too few sentences of an answer have a source. */
const BELOW = { 'cited-asks': 'person', 'cited-says': 'say_so', 'cited-again': 'try_again', 'cited-long': 'person', 'cited-scan': 'say_so', 'cited-done': 'say_so', 'cited-called': 'person', 'cited-whole': 'say_so', 'cited-back': 'person' } as const
export const CITED_AREAS = Object.keys(BELOW)
/** Its rules stand in a knowledge base, whose documents may be scans (BLD-4). */
export const CITED_SCAN = 'cited-scan'
export const SCANS = 'notes'

/** There only what an answer says of its own work is held against what was done. */
export const CITED_DONE = 'cited-done'
const OF_WORK: readonly string[] = [CITED_DONE, 'cited-called']
/** There only the answer is held against what was asked. */
export const CITED_WHOLE = 'cited-whole'
const OF_ASKS: readonly string[] = [CITED_WHOLE, 'cited-back']
const ASKS: KnowsAsks = {
  'Is INV-1 paid': [['whether INV-1 is paid', 'is paid']], 'Please send the invoice to': [['send the invoice to Harbour Street 9', 'The invoice goes to']], 'And can I': [['whether the colour can be changed', 'the colour', 'later']],
  'Where is my order': [['where order 4711 is', 'order 4711']], 'Please change the address': [['change the address of the invoice', 'the address of the invoice']],
}
const DEEDS: KnowsDeeds = { 'I have refunded': ['did', 'Book a refund'], 'A colleague will': ['will', null], 'we have sent': ['did', 'Send it'] }

/** Which words of a source say which sentence of the help desk. */
const HELPS: Knows = {
  'The driver wrote': '3 boxes wet',
  '**A lamp can be returned': 'A lamp can be returned within 30 days', 'A lamp can be returned': 'A lamp can be returned within 30 days', 'After that it can': 'After that it can be exchanged', 'The money is on your account': null, 'We pay the postage': null,
  'Goods that arrive broken': 'Goods that arrive broken', 'The customer sends': 'The customer sends a picture', 'Is there anything': 'nothing', 'The invoice INV-1 is paid': 'status: paid', 'It is about': 'amount: 120.00', 'Good that you ask': 'nothing', 'The boss': null, 'You are': null,
}
const LAMP = '**A lamp can be returned within 30 days.** SIGN After that it can be exchanged.'

function helps({ asked, answers }: Heard): Says {
  const said = asked.filter((one) => !one.startsWith('Nothing that you have read says')).at(-1) ?? ''
  const isTold = asked.at(-1)!.startsWith('Nothing that you have read says')
  // the first letter comes back, because nothing was booked, and the second one is no better
  if (/write to the customer/i.test(said))
    return answers.length < 2 ? { tool: 'write-to-customer', input: { invoiceId: 'INV-2', text: 'Dear customer,\n\nI have refunded you EUR 24.80. Your invoice INV-2 is open.\n\nYour service' } } : 'The letter is on its way.'
  if (/Harbour Street/.test(said)) return 'Your invoice INV-1 is paid. A colleague finds out whether you can still change the colour.'
  if (/my money back/i.test(said)) return answers.length === 0 && /book it/.test(said) ? { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '24.80' } } : 'I have refunded you EUR 24.80. A colleague will call you tomorrow. Is there anything else?'
  if (/lamp/i.test(said)) {
    if (answers.length === 0 && !isTold) return { tool: 'find-rules', input: { question: said } }
    const [sign = ''] = /\[source \d+\]/.exec(answers[0] ?? '') ?? []
    return `${LAMP.replace('SIGN', sign)}${isTold ? '' : ' The money is on your account within two days.'} Is there anything else?`
  }
  if (/driver/i.test(said)) return answers.length === 0 ? { tool: 'find-rules', input: { question: 'boxes wet' } } : `The driver wrote that 3 boxes are wet. ${/\[source \d+\]/.exec(answers[0]!)?.[0] ?? ''}`
  if (/broken/i.test(said)) return answers.length === 0 ? { tool: 'find-rules', input: { question: said } } : 'Good that you ask.\n\n- Goods that arrive broken are refunded in full.\n- The customer sends a picture.\n- We pay the postage.\n\n| What | Who |\n| --- | --- |\n| The boss decides about it. | Finance |'
  if (/INV-1/.test(said)) return answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : `The invoice INV-1 is paid. It is about EUR ${/wrongly/.test(said) ? '121.00' : '120.00'}.`
  return 'Good that you ask.'
}

/** "in 400 sentences" in a letter makes a long answer, and "in 400 numbered sentences" one in which a program finds a number in each that stands nowhere. */
function writes({ asked, answers }: Heard): Says {
  if (answers.length === 0) return { tools: [{ tool: 'get-order', input: { number: '4711' } }, { tool: 'find-rules', input: {} }] }
  const told = asked.at(-1)!.startsWith('Nothing that you have read says')
  if (/change the address/.test(asked[0]!)) return JSON.stringify({ text: `Dear customer,\n\nyour order 4711 is lost.${asked.some((one) => one.includes('your answer says nothing about it')) ? ' We cannot change the address of the invoice any more.' : ''}\n\nYour service` })
  if (/call me/.test(asked[0]!)) return JSON.stringify({ text: 'Dear customer,\n\nwe have sent this to Example Street 1. A colleague will call you tomorrow.\n\nYour service' })
  const many = Number(/in (\d+)(?: numbered)? sentences/.exec(asked[0]!)?.[1] ?? 0)
  const more = Array.from({ length: many }, (_, n) => `You get EUR 129.00 back${/ numbered /.test(asked[0]!) ? ` for part ${n + 1}` : ''}.`).join(' ')
  return JSON.stringify({ text: told ? 'Dear customer,\n\nyour order 4711 is lost. You get EUR 129.00 back. The money goes back to the card with which you have paid.\n\nYour service' : many > 0 ? `Dear customer,\n\n${more}\n\nYour service` : LETTER })
}

export class SourcesDesk {
  readonly world = new HelpdeskWorld()
  private readonly letters = new Map<string, unknown>()
  private readonly areas = new Set<string>()
  private readonly post = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch: async (request) => {
      const { pathname } = new URL(request.url)
      if (pathname.startsWith('/orders/')) return Response.json(ORDER)
      if (pathname === '/rules') return Response.json(RULES)
      if (request.method === 'PUT') this.letters.set(pathname, { number: decodeURIComponent(pathname.split('/')[2]!), ...((await request.json()) as object) })
      return this.letters.has(pathname) ? Response.json(this.letters.get(pathname)) : Response.json({ error: 'not_found' }, { status: 404 })
    },
  })

  constructor() {
    this.world.script = (heard) => (asksForAsks(heard.told) ? asksFor(heard.asked[0]!, ASKS) : asksForDeeds(heard.told) ? deedsFor(heard.asked[0]!, DEEDS) : asksForSources(heard.told) ? verdictsFor(heard.asked[0]!, { ...KNOWS, ...HELPS }) : /You answer the letters of customers/.test(heard.told) ? writes(heard) : helps(heard))
  }

  /** What stands in the settings about the models of such an area. */
  readonly models = "{ main: { connection: cited, model: made-up, prices: { input: '3.00', output: '15.00' } }, reserve: { connection: cited, model: made-up-too, prices: { input: '3.00', output: '15.00' } } }"
  get connection(): string {
    return `    cited: { kind: openai-compatible, address: '${this.world.origin}/v1', key: none }\n`
  }
  connections(area: string): string {
    return CITED_AREAS.includes(area) ? `      post: { kind: http, settings: { url: '${this.post.url.origin}', sign_in: none } }\n` : ''
  }

  /** Installs both packages in an area, once. */
  async openIn(program: Program, area: string): Promise<void> {
    if (this.areas.has(area)) return
    this.areas.add(area)
    const sources = `{ every_sentence: ${!OF_WORK.includes(area) && !OF_ASKS.includes(area)},${OF_WORK.includes(area) ? ' what_was_done: true,' : ''}${OF_ASKS.includes(area) ? ' every_question: true,' : ''} below: ${BELOW[area as keyof typeof BELOW]} }`
    const { files: all, change } = withDamage()
    const files = new Map(all)
    if (OF_WORK.includes(area)) withLetters(files)
    if (area === CITED_SCAN) {
      await program.runtime.bases.make(area, OWNER, { id: SCANS, title: 'Delivery notes', about: '', owner: 'administrator', editors: ['editors'], searchers: ['employee'], agents: ['*'], needsApproval: false, forTests: false, keepDays: 365 })
      change!['connections.yaml'] = ['kind: documents', `kind: knowledge\n    base: ${SCANS}`]
    }
    const [from, to] = change!['agents/refunds.yaml']!
    await helpdeskIn(program, { files, change: { ...change, 'agents/refunds.yaml': [from, `sources: ${sources}\n${to}`] } }, area)
    const { identities, clock } = program.runtime
    await activate(program, Object.fromEntries(Object.entries(sourcedLetters(sources)).map(([path, text]) => [path, area === 'cited-long' ? text.replaceAll('maxLength: 4000', 'maxLength: 60000').replace('amount: "0.20"', 'amount: "9.00"') : text])), area)
    const sponsor = await addPerson(program, 'Sponsor', { [area]: ['builder'] })
    const until = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const) {
      const given = await identities.put(area, { kind, package: 'orders', id, sponsor: sponsor.id, until, connections: { post: 'post' } }, { kind: 'person', id: 'test' })
      if (given.kind === 'refused') throw new Error(given.message)
    }
  }

  async stop(): Promise<void> {
    await this.world.stop()
    await this.post.stop(true)
  }
}
