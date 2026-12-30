/**
 * The scripted model plays the agent of packages/agent-spec/fixtures/v1/turnover (docs/agents/sheets.md), in English and German: it reads the turnover and puts it beside the
 * chat as a chart, a table, a report, a page or a drawing, changes how a chart looks, and shows only some of the goods. A few rules, as for the other agents of
 * `made-up-agents.ts`: it knows nothing by itself, and every number of a chart and a table is taken from the source by the Runtime.
 */
import type { FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'

/** What it hears: what the person has said last, what the Runtime told with it about the sheets that are there, and what its tools have answered to it. */
export interface TurnoverTalk {
  last: string
  sheets: string
  answers: readonly string[]
}
export interface TurnoverTools {
  list: string
  show: string
}
interface Line { month: string; product: string; amount: string }

const GERMAN = /[äöüß]|\b(ist|der|die|das|und|wie|bitte|ich|mir|uns|mach\w*|zeig\w*|von|bis|nur|als|umsatz)\b/i
const KINDS: ReadonlyArray<[string, RegExp]> = [
  ['diagram', /\bflow\w*\b|\bhow (?:do|did) you\b|\bablauf\w*\b/i],
  ['page', /\b(?:web ?)?page\b|\bseite\b|\bposter\b/i],
  ['document', /\breport\b|\bdocument\b|\bwrite\b|\bbericht\w*\b|\bdokument\w*\b|\bschreib\w*\b/i],
  ['table', /\btables?\b|\blists?\b|\btabelle\w*\b|\bliste\w*\b/i],
  ['chart', /\bcharts?\b|\bgraph\b|\bdraw\b|\bdiagramm\w*\b|\bgrafik\w*\b|\bturnover\b|\bumsatz\w*\b|\bsold\b|\bverkauft\b/i],
]
const FORMS: ReadonlyArray<[string, RegExp]> = [
  ['line', /\blines?\b|\blinien?\w*\b/i], ['pie', /\bpie\b|\btorte\w*\b|\bkreis\w*\b/i], ['area', /\bareas?\b|\bfl\u00e4che\w*\b/i], ['bars', /\bbars?\b|\bbalken\w*\b/i], ['columns', /\bcolumns?\b|\bs\u00e4ulen?\w*\b/i],
]
const COLOURS: ReadonlyArray<[string, RegExp]> = [
  ['blue', /\bblue\b|\bblau\w*\b/i], ['green', /\bgreen\b|\bgr\u00fcn\w*\b/i], ['orange', /\borange\w*\b/i], ['yellow', /\byellow\b|\bgelb\w*\b/i], ['pink', /\bpink\w*\b|\brosa\b/i], ['purple', /\bpurple\b|\blila\b|\bviolett\w*\b/i], ['red', /\bred\b|\brot\w*\b/i], ['grey', /\bgr[ea]y\b|\bgrau\w*\b/i],
]
const GOODS: ReadonlyArray<[string, RegExp]> = [['Lamps', /\blamps?\b|\blampen?\b/i], ['Bulbs', /\bbulbs?\b|\bbirnen?\b|\bgl\u00fchbirnen?\b/i], ['Cables', /\bcables?\b|\bkabel\w*\b/i]]
const MONTHS = [/\bjan/i, /\bfeb/i, /\bmar(?:ch)?\b|\bm\u00e4r/i, /\bapr/i, /\bma[yi]\b/i, /\bjun/i, /\bjul/i, /\baug/i, /\bsep/i, /\bo[ck]t/i, /\bnov/i, /\bde[cz]/i]
const NEW = /\b(new|another|neue\w*|noch ein\w*|weitere\w*)\b/i
const DOWN = /\b(largest|highest|best|descending|gr\u00f6\u00dfte\w*|h\u00f6chste\w*|absteigend)\b/i
const ONLY = /\b(only|just|nur)\b/i
const ADD = /\b(add|adding|erg\u00e4nz\w*|hinzu|dazu)\b/i

const found = (all: ReadonlyArray<[string, RegExp]>, text: string): string | undefined => all.find(([, one]) => one.test(text))?.[0]

/** "from March to June 2026", "2026-03 to 2026-06", "in 2025". Without a time it is the year 2026. */
export function monthsIn(text: string): { first: string; last: string } {
  const written = [...text.matchAll(/\b(20\d{2})-(0[1-9]|1[0-2])\b/g)].map(([month]) => month).sort()
  if (written.length > 0) return { first: written[0]!, last: written.at(-1)! }
  const years = [...text.matchAll(/\b(20\d{2})\b/g)].map(([year]) => year).sort()
  const [from, to] = [years[0] ?? '2026', years.at(-1) ?? '2026']
  const named = [...text.matchAll(/\p{L}+/gu)].map(([word]) => MONTHS.findIndex((month) => month.test(word)) + 1).filter((number) => number > 0)
  if (named.length === 0) return { first: `${from}-01`, last: `${to}-12` }
  const month = (number: number) => String(number).padStart(2, '0')
  const [a, b] = [`${from}-${month(named[0]!)}`, `${to}-${month(named.at(-1)!)}`]
  return a <= b ? { first: a, last: b } : { first: b, last: a }
}

const total = (lines: readonly Line[]): string => {
  const cents = lines.reduce((sum, { amount }) => sum + BigInt(amount.replace('.', '')), 0n)
  const digits = (cents < 0n ? -cents : cents).toString().padStart(3, '0')
  return `${cents < 0n ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`
}
/** 1059973.11 as people write it: 1,059,973.11 and 1.059.973,11. */
const asWritten = (amount: string, isGerman: boolean): string => {
  const [whole, part] = amount.split('.') as [string, string]
  return `${whole.replace(/\B(?=(\d{3})+$)/g, isGerman ? '.' : ',')}${isGerman ? ',' : '.'}${part}`
}
const FLOW = 'graph LR\n  A[Finance system] --> B[Read the turnover]\n  B --> C{What was asked for?}\n  C --> D[Chart]\n  C --> E[Table]\n  C --> F[Report]'

export function playTurnover({ last, sheets, answers }: TurnoverTalk, tools: TurnoverTools, dataOf: (content: string) => unknown[]): FakeTurn {
  const isGerman = GERMAN.test(last)
  const say = (english: string, german: string): FakeTurn => ({ content: isGerman ? german : english })
  const call = (name: string, values: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name, arguments: values }] })
  const answer = answers.at(-1) ?? ''
  if (/^(?:<[^>]*>\s*)?Nothing was put beside the chat\./.test(answer)) return say(`I could not show it. ${answer.split('\n')[0]!.replace(/^.*?beside the chat\. /, '')}`, 'Das konnte ich nicht zeigen. Bitte sagen Sie es anders.')

  const open = Number(/The person has sheet (\d+) open now/.exec(sheets)?.[1] ?? [...sheets.matchAll(/^(\d+)\. /gm)].at(-1)?.[1] ?? 0) || undefined
  const isChart = open !== undefined && new RegExp(`^${open}\\. .*: chart\\b`, 'm').test(sheets)
  const [kind, named, colour, goods] = [found(KINDS, last), found(FORMS, last), found(COLOURS, last), GOODS.filter(([, one]) => one.test(last)).map(([name]) => name)]
  // "make the bars blue" is about the bars that are there, and wants no others
  const form = colour && named === 'bars' ? undefined : named
  const only = ONLY.test(last) && goods.length > 0 ? [{ field: 'product', is: goods }] : undefined

  // more months for the chart that is there, in the same words also with another colour
  if (isChart && ADD.test(last) && MONTHS.some((month) => month.test(last))) {
    const about = new RegExp(`^${open}\\. .*$`, 'm').exec(sheets)![0]
    const there = GOODS.map(([name]) => name).filter((name) => about.includes(name))
    if (answers.length === 0) return call(tools.list, monthsIn(last))
    const { first, last: end } = monthsIn(last)
    const name = first === end ? first : isGerman ? `${first} bis ${end}` : `${first} to ${end}`
    const sign = /\[source (\d+)\]/.exec(answers[0]!)
    if (!sign || !dataOf(answers[0]!).some((one) => Array.isArray(one) && one.length > 0)) return say('The finance system has no turnover for this time.', 'Für diese Zeit hat das Finanzsystem keinen Umsatz.')
    if (answers.length === 1) {
      const columns = [{ title: isGerman ? 'Monat' : 'Month', field: 'month' }, { title: isGerman ? 'Umsatz' : 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }]
      const data = [{ source: Number(sign[1]), columns, split: 'product', ...(there.length > 0 && { only: [{ field: 'product', is: there }] }) }]
      const looks = { ...(form && { form }), ...(colour && { colours: Object.fromEntries((goods.length > 0 ? goods : there.length > 0 ? there : GOODS.map(([one]) => one)).map((one) => [one, colour])) }) }
      // "…, 2026-01 to 2026-03" goes on to April
      const [, before, until] = /"(.*?)(\d{4}-\d{2})":/.exec(about) ?? []
      return call(tools.show, { sheet: open, add: true, ...(until !== undefined && until < end && { title: `${before}${end}` }), data, ...(Object.keys(looks).length > 0 && { chart: looks }) })
    }
    return say(`Done. ${name} is in the chart too ${sign[0]}.`, `Erledigt. ${name} steht jetzt auch im Diagramm ${sign[0]}.`)
  }
  // how the chart that is there looks: nothing is read for it
  if (isChart && !only && !NEW.test(last) && (form || colour) && !/\b20\d{2}\b/.test(last)) {
    if (answers.length === 0) return call(tools.show, { sheet: open, chart: { ...(form && { form }), ...(colour && { colours: Object.fromEntries((goods.length > 0 ? goods : GOODS.map(([name]) => name)).map((name) => [name, colour])) }) } })
    return say('I have changed how the chart looks. The numbers are the same.', 'Ich habe das Aussehen geändert. Die Zahlen sind dieselben.')
  }
  if (kind === 'diagram') {
    if (answers.length === 0) return call(tools.show, { kind, title: isGerman ? 'So entsteht die Antwort' : 'How an answer is made', text: FLOW })
    return say('The drawing beside the chat shows how I come to an answer.', 'Die Zeichnung neben dem Chat zeigt, wie ich zu einer Antwort komme.')
  }
  if (!kind && !only && !form) return say('I can show you the turnover of 2025 and 2026 by month and product: as a chart, a table, a report or a page. What would you like to see?', 'Ich kann Ihnen den Umsatz von 2025 und 2026 nach Monat und Produkt zeigen: als Diagramm, Tabelle, Bericht oder Seite. Was möchten Sie sehen?')

  if (answers.length === 0) return call(tools.list, monthsIn(last))
  const read = answers[0]!
  const lines = (dataOf(read).find((one) => Array.isArray(one)) ?? []) as Line[]
  const sign = /\[source (\d+)\]/.exec(read)
  if (lines.length === 0 || !sign) return say('The finance system has no turnover for this time.', 'Für diese Zeit hat das Finanzsystem keinen Umsatz.')
  const shown = only ? lines.filter(({ product }) => goods.includes(product)) : lines
  const [first, end] = [lines[0]!.month, lines.at(-1)!.month]
  const next = open !== undefined && !NEW.test(last) && (only !== undefined || kind === undefined) ? { sheet: open } : undefined
  const title = `${isGerman ? 'Umsatz' : 'Turnover'}${only ? `: ${goods.join(', ')}` : ''}, ${first}${first === end ? '' : ` to ${end}`}`.replace(' to ', isGerman ? ' bis ' : ' to ')
  if (answers.length === 1) {
    const sum = total(shown)
    if (kind === 'document') return call(tools.show, { kind, title, text: `# ${title}\n\n${isGerman ? 'Zusammen' : 'Together'}: **${asWritten(sum, isGerman)} EUR**.\n\n| ${isGerman ? 'Monat | Produkt | Umsatz' : 'Month | Product | Turnover'} |\n| --- | --- | ---: |\n${shown.map(({ month, product, amount }) => `| ${month} | ${product} | ${amount} EUR |`).join('\n')}\n` })
    if (kind === 'page') return call(tools.show, { kind, title, text: `<h1>${title}</h1><p style="font-size:3rem;font-weight:700">${sum} EUR</p><table><tr><th>${isGerman ? 'Monat</th><th>Produkt</th><th>Umsatz' : 'Month</th><th>Product</th><th>Turnover'}</th></tr>${shown.map(({ month, product, amount }) => `<tr><td>${month}</td><td>${product}</td><td>${amount}</td></tr>`).join('')}</table>` })
    const [month, amount] = isGerman ? ['Monat', 'Umsatz'] : ['Month', 'Turnover']
    const isPie = form === 'pie'
    const columns = [isPie ? { title: isGerman ? 'Produkt' : 'Product', field: 'product' } : { title: month, field: 'month' }, { title: amount, field: 'amount', how: 'sum', unit: 'EUR' }]
    const data = [{ source: Number(sign[1]), columns, ...(!isPie && { split: 'product' }), ...(only && { only }), ...(DOWN.test(last) && goods.length < 2 && only && { sort: { column: goods[0], down: true } }) }]
    return call(tools.show, { ...(next ?? { kind: kind === 'table' ? 'table' : 'chart' }), title, data, ...((form || (!next && kind !== 'table')) && { chart: { form: form ?? 'columns' } }) })
  }
  const sum = asWritten(total(shown), isGerman)
  return say(`Beside the chat stands the turnover from ${first} to ${end}${only ? `, only for ${goods.join(' and ')}` : ''}. Together it is ${sum} EUR ${sign[0]}.`, `Neben dem Chat steht der Umsatz von ${first} bis ${end}${only ? `, nur für ${goods.join(' und ')}` : ''}. Zusammen sind es ${sum} EUR ${sign[0]}.`)
}
