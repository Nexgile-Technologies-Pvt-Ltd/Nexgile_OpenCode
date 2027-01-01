/**
 * The agent of the browser tests that is asked about tables (DAT-5): the example "figures" (`figures-world.ts`) in areas of its own. Its model does what the
 * message says, so that a test needs no script. The years stand in the questions, because the clock there is that of the machine.
 */
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import type { Program } from '../program.ts'
import { figuresIn, FiguresWorld } from './figures-world.ts'
import type { Heard, Says } from './helpdesk.ts'

/** The one whose agent also answers out of the files of a person. */
export const WITH_OWN_FILES = 'figures-six'
export const FIGURE_AREAS = ['figures-one', 'figures-two', 'figures-three', 'figures-four', 'figures-five', WITH_OWN_FILES]

const MONTHS = "date_trunc('month', order_day) AS month"
/** What it asks, by words of the message. The first one that fits counts. */
const QUERIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/without Austria/, `SELECT ${MONTHS}, turnover FROM order WHERE order_day >= '2025-01-01' AND order_day < '2027-01-01' AND region <> 'AT' GROUP BY 1 ORDER BY 1`],
  [/by month.*2025/, `SELECT ${MONTHS}, turnover FROM order WHERE order_day >= '2025-01-01' AND order_day < '2027-01-01' GROUP BY 1 ORDER BY 1`],
  [/by country and month/, `SELECT ${MONTHS}, region, turnover FROM order WHERE order_day >= '2026-01-01' AND order_day < '2027-01-01' GROUP BY 1, 2 ORDER BY 1, 2`],
  [/by country/, "SELECT region, turnover FROM order WHERE order_day >= '2026-01-01' AND order_day < '2027-01-01' GROUP BY region ORDER BY 2 DESC"],
  [/day by day/, "SELECT order_day, count(*) AS orders FROM order WHERE order_day >= '2026-01-01' AND order_day < '2026-07-01' GROUP BY order_day ORDER BY order_day"],
  [/in all/, "SELECT turnover FROM order WHERE order_day >= '2026-01-01' AND order_day < '2027-01-01'"],
  [/every line/i, 'SELECT order_no, line_no, product, pieces, line_amount FROM order_line ORDER BY order_no, line_no'],
  [/every order/i, "SELECT order_no, order_day, region, net_amount, state, shipped_day FROM order WHERE order_day >= '2025-01-01' AND order_day < '2027-01-01' ORDER BY order_day, order_no"],
  [/customers/, 'SELECT name, city, since, blocked FROM customer ORDER BY customer_no'],
  [/Nobody/, "SELECT region, turnover FROM order WHERE order_day < '2000-01-01' GROUP BY region"],
]

export function figuresSay({ asked, answers, isSummary }: Heard): Says {
  if (isSummary) return '- The person has asked about the turnover (message 1)'
  const said = asked.at(-1) ?? ''
  const wild = /Say exactly: (.+)/s.exec(said)?.[1]
  if (wild !== undefined) return wild
  // the tables that somebody has added as a file have a read of their own
  const ofFiles = /^Ask the files: (.+)/.exec(said)?.[1]
  if (ofFiles !== undefined) return answers.length === 0 ? { tool: 'ask-tables', input: { query: ofFiles } } : `This is what the file says [source 1]. ${/No line/.test(answers[0]!) ? 'There is no such row.' : ''}`
  const ofOwn = /Ask my file: (.+)/.exec(said)?.[1]
  if (ofOwn !== undefined) return answers.length === 0 ? { tool: 'ask-own-files', input: { query: ofOwn } } : 'This is what your file says [source 1].'
  const query = QUERIES.find(([words]) => words.test(said))?.[1]
  if (query === undefined) return 'I cannot answer this from these tables.'
  const queries = [...(/Get it wrong first/.test(said) ? ['SELECT sum(bank_account) FROM order'] : []), query]
  if (answers.length < queries.length) return { tool: 'ask-figures', input: { query: queries[answers.length]! } }
  // whoever may not see the orders
  if (!/ lines?\b.*Each has:|No line\./.test(answers.at(-1)!)) return 'You cannot see this table.'
  return /without Austria/.test(said) ? 'Without Austria it looks like this [source 1].' : 'Turnover is **above** last year. This is what the tables say [source 1].'
}

/** The files of a person lie in no database, so the agent has a second read for them. */
const takesFiles = (path: string, text: string): string =>
  path === 'connections.yaml' ? `${text}  files:\n    kind: tables\n    title: Tables from files\n    access: itself\n`
    : path === 'agents/figures.yaml' ? text.replace('[read:ask-figures]', '[read:ask-figures, read:ask-own-files]')
      : path === 'policies/figures.cedar' ? `${text}\n${text.replaceAll('ask-figures', 'ask-own-files')}` : text
const ownFiles = (): string =>
  new TextDecoder().decode(exampleFiles('figures').get('ontology/reads/ask-figures.yaml')!)
    .replace('id: ask-figures', 'id: ask-own-files').replace(/^title: .*$/m, 'title: Ask about the files of the person').replace('connection: warehouse', 'connection: files')
    .replace(/^ {2}question: .*$/m, '  question: []\n  given_tables: true').replace('from: 2027-01-01', 'from: 2026-01-01')

export class FiguresDesk {
  private readonly areas = new Set<string>()
  private constructor(readonly world: FiguresWorld) {
    world.desk.script = figuresSay
  }

  static async open(): Promise<FiguresDesk> {
    const desk = new FiguresDesk(await FiguresWorld.open({ orders: 600 }))
    // what a database can hold
    await desk.world.admin`insert into trade.customers (cust_id, name1, seg, ort01, crea_dt, blkd, mail) values ('C-0000', ${'=1+1 <b>Bold</b> \u202eGmbH'}, 'web', null, '2024-01-01', false, 'nobody@customer.test')`
    return desk
  }

  /** What stands in the settings about the models of such an area. */
  readonly models = "{ main: { connection: figures, model: made-up, prices: { input: '3.00', output: '15.00' } } }"
  get connection(): string {
    return `    figures: { kind: openai-compatible, address: '${this.world.desk.origin}/v1', key: none }\n`
  }

  /** Installs it in an area, once. */
  async openIn(program: Program, area: string): Promise<void> {
    if (this.areas.has(area)) return
    this.areas.add(area)
    await figuresIn(program, { areaId: area, from: '2026-01-01', ...(area === WITH_OWN_FILES && { edit: takesFiles, change: { add: { 'ontology/reads/ask-own-files.yaml': ownFiles() } } }) })
  }
}
