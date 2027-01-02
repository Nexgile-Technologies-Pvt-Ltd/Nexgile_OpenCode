/**
 * What company G has around its agents in the first walk of "Studio, every feature in full" (END-1, #2211): a shop for lamps. Its orders and its website are played here, its wiki, its
 * Excel and its Google Docs by the made-up services of `../dev`. The Runtime and the browsers of its people reach all of them under their own names, through one proxy with a
 * certificate of its own authority. So nothing here needs an account, and nothing leaves this machine.
 *
 * The area of the shop has no connection when the walk begins. Whoever walks makes each of them on the pages, with what stands in `signIns`.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { messageText, offeredToolName, type FakeResponder, type FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { authorityIn, certificateFor } from '../dev/authority.ts'
import { DEV_ENTRA, DEV_GOOGLE, startFakeApps } from '../dev/fake-apps.ts'
import { startFakeDocuments } from '../dev/fake-documents.ts'
import { dataIn } from '../dev/made-up-agents.ts'
import { leadsTo } from '../dev/proxy.ts'

export const SHOP_AREA = 'service'
const [ORDERS, WEBSITE, WIKI] = ['orders.lampenhaus.test', 'www.lampenhaus.test', 'fabrikam.atlassian.net']
const WIKI_HOSTS = [WIKI, 'api.atlassian.com', 'api.media.atlassian.com']
const OFFICE_HOSTS = [
  'login.microsoftonline.com', 'graph.microsoft.com', 'fabrikam-my.sharepoint.com', 'fabrikam.sharepoint.com',
  'accounts.google.com', 'oauth2.googleapis.com', 'openidconnect.googleapis.com', 'www.googleapis.com', 'docs.googleapis.com', 'sheets.googleapis.com',
]
const SHOP_KEY = 'made-up-key-of-the-shop-system'
const WIKI_TOKEN = 'made-up-token-of-the-wiki'
export const RETURNS_FILE = 'Returns 2026.xlsx'
export const MINUTES = 'https://docs.google.com/document/d/1Minutes_of_the_desk_of_Lampenhaus_0001/edit'
const MINUTES_ID = '1Minutes_of_the_desk_of_Lampenhaus_0001'

const ORDER_BOOK = [
  { orderId: 'L-2041', status: 'sent', arrives: '2027-01-04', email: 'nora@visitor.test' },
  { orderId: 'L-2042', status: 'packed', email: 'jörg.äußerst@visitor.test' },
  { orderId: 'L-2043', status: 'arrived', arrives: '2026-12-22', email: 'sami@visitor.test' },
]
const LAMPS = ['Reading lamp', 'Desk lamp', 'Floor lamp']
const REASONS = ['came broken', 'does not fit', 'other colour', 'flickers']
/** What came back from July to December. Whoever adds it up gets 11, 9, 13, 8, 16 and 21 pieces. */
const RETURNS = [[4, 3, 4], [3, 4, 2], [6, 3, 4], [2, 3, 3], [8, 4, 4], [11, 5, 5]].flatMap((lamps, month) => lamps.flatMap((pieces, lamp) => {
  const first = Math.ceil(pieces / 2)
  return [first, pieces - first].map((part, half) => [`2026-${String(month + 7).padStart(2, '0')}-${String(3 + lamp * 4 + half * 14).padStart(2, '0')}`, `L-${1000 + month * 10 + lamp * 2 + half}`, LAMPS[lamp]!, part, REASONS[(month + lamp + half) % REASONS.length]!])
})).toSorted(([a], [b]) => String(a).localeCompare(String(b)))

// ── The website ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const PAGES: Readonly<Record<string, { title: string; body: string; isAbout?: true }>> = {
  '/': { title: 'Lampenhaus', body: '<h1>Lamps for a chair and a book</h1><p>Reading lamps, desk lamps and floor lamps, made to last.</p>', isAbout: true },
  '/help/': { title: 'Help', body: '<h1>Help</h1><ul><li><a href="/help/bulbs">How to change a bulb</a></li><li><a href="/help/returns">Sending a lamp back</a></li><li><a href="/help/sending">What sending costs</a></li></ul>' },
  '/help/bulbs': { title: 'How to change a bulb', body: '<h1>How to change a bulb</h1><p>Switch the lamp off and wait ten minutes. Turn the old bulb out to the left, and the new one in to the right.</p><p>No bulb of more than 10 watts belongs into our lamps.</p>' },
  '/help/returns': { title: 'Sending a lamp back', body: '<h1>Sending a lamp back</h1><p>A lamp can be returned within 30 days. Put it into its box, and write the number of the order on it.</p>' },
  '/help/sending': { title: 'What sending costs', body: '<h1>What sending costs</h1><p>Sending a lamp costs 4.90 euros in Germany and 9.90 euros in Austria.</p>' },
  '/privacy': { title: 'Privacy', body: '<h1>Privacy</h1><p>What we keep about you, and for how long.</p>', isAbout: true },
}
const STYLE = ':root{color-scheme:light dark}body{margin:0;min-height:900px;font:16px/1.5 system-ui,sans-serif;background:light-dark(#fff,#17191b)}header{padding:16px 32px;border-bottom:1px solid #8886}main{padding:24px 32px}a{color:light-dark(#0f3a66,#a8cdf5)}nav a{margin-right:16px}'
/** `line`: what the webmaster has pasted into the page, word for word. The page lets nothing run that is not its own and not from where the line comes. */
function page(path: string, line: string | null, language: string): Response {
  const found = PAGES[path]
  if (!found) return new Response('<!doctype html><title>Not found</title><h1>This page is not here</h1>', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } })
  const from = /src="(https?:\/\/[^/"]+)/.exec(line ?? '')?.[1] ?? ''
  return new Response(`<!doctype html><html lang="${language}" dir="${language === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${found.title} | Lampenhaus</title><link rel="stylesheet" href="/site.css"><link rel="icon" href="data:,">${line ?? ''}</head>
<body><header><nav aria-label="Main"><a href="/">Lampenhaus</a><a href="/help/">Help</a><a href="/privacy">Privacy</a></nav></header><main>${found.body}</main></body></html>`, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': `default-src 'none'; style-src 'self'; img-src data:; script-src 'self' ${from}; frame-src ${from || "'none'"}; require-trusted-types-for 'script'; trusted-types 'none'` },
  })
}

// ── The shop, with everything around it ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface LampShop {
  /** For the settings of the Runtime, which its installer writes: how it goes out, and which hosts of the company somebody may enter on a page. */
  network: object
  connectionHosts: readonly string[]
  /** The proxy, for the browsers of people. */
  proxy: string
  website: string
  /** The same website without TLS, for Safari's engine: in a page with https it loads nothing over http, also not from this machine, and the Runtime of a test has no certificate. */
  plainWebsite: string
  /** What somebody types into the pages of the Console. */
  signIns: Record<'orders' | 'wiki' | 'office' | 'docs', Record<string, string>>
  /** The systems that a try of a draft and a test of a package get, with nothing of value in them. */
  forTries: Record<string, object>
  secrets: Record<string, string>
  /** The webmaster pastes this line into the website, or takes it out. */
  paste(line: string | null): void
  /** What stands in the minutes. */
  minutes(): Promise<string>
  /** Hosts that somebody wanted to reach and that are not here. */
  refused(): readonly string[]
  close(): Promise<void>
}

/** `folder`: where the settings of the Runtime stand. The certificate that it trusts goes there. */
export async function openLampShop(folder: string): Promise<LampShop> {
  const keep = join(folder, 'lamp-shop')
  mkdirSync(keep, { recursive: true })
  const returns = { in: 'adam', path: RETURNS_FILE, tables: { Returns: [['Day', 'Order', 'Lamp', 'Pieces', 'Reason'], ...RETURNS] } }
  const minutes = { in: 'mia', name: 'Minutes of the desk', type: 'document', id: MINUTES_ID, text: 'Minutes of the desk\n\nWe meet on Mondays at nine.' }
  // a try of a draft finds the same workbook and the same minutes, in a world of its own
  const apps = await startFakeApps({ port: 0, ownNames: ['microsoft', 'google'], worldsBegin: { microsoft: { did: [{ command: 'workbook', ...returns }] }, google: { did: [{ command: 'file', ...minutes }] } } })
  const docs = await startFakeDocuments({ port: 0 })
  let line: string | null = null

  const { cloud } = docs
  const reader = cloud.person('Nexgile Runtime', 'nexgile-runtime@fabrikam.test')
  cloud.token(WIKI_TOKEN, { account: reader, scopes: ['page', 'space', 'space.permission', 'attachment', 'label', 'hierarchical-content', 'folder', 'content-details', 'group', 'user'].map((one) => `read:${one}:confluence`) })
  const people = [['Olivia Owner', 'owner'], ['Adam Admin', 'admin'], ['Eddie Editor', 'editor'], ['Mia Member', 'member']].map(([name, address]) => cloud.person(name!, `${address}@acme.test`))
  const space = cloud.space('DESK', 'Handbook of the desk', { readers: [{ person: reader }, { group: cloud.group('desk', people) }] })
  space.addPage({ title: 'Whom we answer first', body: '<p>A customer whose lamp came broken is answered on the same day. Everybody else hears from us within two working days.</p>' })
  space.addPage({ title: 'When a parcel is late', body: '<p>We ask the carrier after three days. After seven days the customer gets a new lamp.</p>' })

  await apps.do('microsoft', 'workbook', returns)
  await apps.do('google', 'file', minutes)

  const shop = (request: Request, pathname: string): Response => {
    if (request.headers.get('x-api-key') !== SHOP_KEY) return Response.json({ message: 'The key is missing or wrong.' }, { status: 401 })
    const order = ORDER_BOOK.find(({ orderId }) => `/orders/${orderId}` === decodeURIComponent(pathname))
    return pathname === '/health' ? Response.json({ ok: true }) : order ? Response.json(order) : Response.json({ message: 'There is no such order.' }, { status: 404 })
  }
  const website = ({ pathname, searchParams }: URL): Response =>
    pathname === '/site.css' ? new Response(STYLE, { headers: { 'content-type': 'text/css' } }) : pathname === '/robots.txt' ? new Response('', { status: 404 }) : page(pathname, line, searchParams.get('lang') ?? 'en')
  const hosts: [string, ...string[]] = [ORDERS, WEBSITE, ...WIKI_HOSTS, ...OFFICE_HOSTS]
  const door = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    tls: certificateFor(authorityIn(keep, 'Made-up systems of a shop for lamps'), hosts),
    async fetch(request) {
      const { host, pathname, search } = new URL(request.url)
      if (host === ORDERS) return shop(request, pathname)
      if (host === WEBSITE) return website(new URL(request.url))
      const body = await request.arrayBuffer()
      if (WIKI_HOSTS.includes(host)) return docs.server.ask(`https://${host}${pathname}${search}`, { method: request.method, headers: request.headers, ...(body.byteLength > 0 && { body }) })
      const headers = new Headers(request.headers)
      for (const name of ['host', 'connection', 'accept-encoding', 'content-length']) headers.delete(name)
      const there = await fetch(`${apps.url}/${host}${pathname}${search}`, { method: request.method, headers, redirect: 'manual', ...(body.byteLength > 0 && { body }) }).catch(() => null)
      return there ? new Response(there.body, { status: there.status, headers: there.headers }) : new Response('Nobody answers at this address.', { status: 502 })
    },
  })
  const plain = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => website(new URL(request.url)) })
  const server = createServer((_, response) => void response.writeHead(403).end('This proxy knows only the made-up systems of the shop, over TLS.'))
  const way = leadsTo(server, hosts, () => door.port!)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const proxy = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    network: { noProxy: ['127.0.0.1', 'localhost'], otherProxies: [{ hosts, proxy }], certificates: [`./lamp-shop/authority.pem`] },
    connectionHosts: [ORDERS, WEBSITE],
    proxy,
    website: `https://${WEBSITE}`,
    plainWebsite: `http://127.0.0.1:${plain.port}`,
    signIns: {
      orders: { url: `https://${ORDERS}`, header: 'X-Api-Key', key: SHOP_KEY },
      wiki: { url: `https://${WIKI}`, token: WIKI_TOKEN, space: 'DESK' },
      office: { tenant: DEV_ENTRA.tenantId, client: DEV_ENTRA.connections.clientId, secret: DEV_ENTRA.connections.clientSecret },
      docs: { client: DEV_GOOGLE.client.clientId, secret: DEV_GOOGLE.client.clientSecret },
    },
    forTries: {
      shop: { kind: 'http', settings: { url: `https://${ORDERS}`, sign_in: { header: 'X-Api-Key' } }, secret: { env: 'ACCEPTANCE_SHOP_KEY' }, test: true },
      'microsoft-365': { kind: 'app', settings: { app: 'microsoft-365', sign_in: { area: { client_id: DEV_ENTRA.connections.clientId } }, fields: { tenant: DEV_ENTRA.tenantId }, actions: ['read-rows'] }, secret: { env: 'ACCEPTANCE_OFFICE_SECRET' }, test: { worlds: `${apps.url}/_dev/worlds`, system: 'microsoft', account: 'adam' } },
      'google-workspace': { kind: 'app', settings: { app: 'google-workspace', sign_in: { person: { client_id: DEV_GOOGLE.client.clientId } }, actions: ['insert-text', 'put-text-back', 'find-in-document'] }, secret: { env: 'ACCEPTANCE_DOCS_SECRET' }, test: { worlds: `${apps.url}/_dev/worlds`, system: 'google' } },
    },
    secrets: { ACCEPTANCE_SHOP_KEY: SHOP_KEY, ACCEPTANCE_OFFICE_SECRET: DEV_ENTRA.connections.clientSecret, ACCEPTANCE_DOCS_SECRET: DEV_GOOGLE.client.clientSecret },
    paste(given) {
      line = given
    },
    minutes: async () => JSON.stringify(apps.state('google')),
    refused: () => way.refused,
    async close() {
      way.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await Promise.all([door.stop(true), plain.stop(true), docs.server.stop(), apps.stop()])
    },
  }
}

// ── The model ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Talk { last: string; before: string; told: string; answers: readonly string[]; isGerman: boolean }
interface Tools { search?: string; order?: string; returns?: string; minutes?: string; show?: string; write?: string; data?: string }
const GERMAN = /[äöüß]|\b(?:ist|der|die|das|und|wie|wo|was|bitte|ich|mir|uns|mach\w*|zeig\w*|von|bis|nur|als|schreib\w*)\b/i
const COLOURS: ReadonlyArray<[string, RegExp]> = [['blue', /\bblue\b|\bblau\w*\b/i], ['green', /\bgreen\b|\bgrün\w*\b/i], ['orange', /\borange\w*\b/i]]
const GOODS: ReadonlyArray<[string, RegExp]> = [['Reading lamp', /\breading lamps?\b|\bleselampen?\b/i], ['Desk lamp', /\bdesk lamps?\b|\bschreibtischlampen?\b/i], ['Floor lamp', /\bfloor lamps?\b|\bstehlampen?\b/i]]

/** Plays both agents of the shop, in English and German. It says what its tools have found, and nothing else. */
export const playLampShop: FakeResponder = (body) => {
  const messages = (body?.messages ?? []) as Array<{ role: string; content: unknown }>
  const system = messages.filter(({ role }) => role === 'system' || role === 'developer').map(messageText).join('\n')
  if (!/You work at (?:the help desk|the desk) of a shop for lamps/.test(system)) return undefined
  const tool = (name: string): string | undefined => offeredToolName(body, new RegExp(`(?:^|_)${name}$`)) ?? undefined
  const place = messages.findLastIndex(({ role }) => role === 'user')
  const written = messageText(messages[place] ?? {})
  const last = written.split(/\n+(?=These sheets stand beside the chat:)|\n+(?=<data-|\[Sent on )/)[0]!
  const talk: Talk = {
    last, told: written.slice(last.length), isGerman: GERMAN.test(last),
    before: messages.slice(0, place).filter(({ role }) => role === 'user').map(messageText).join('\n'),
    answers: messages.slice(place).filter(({ role }) => role === 'tool').map(messageText),
  }
  const turn = tool('returns-list')
    ? atTheDesk(talk, { search: tool('search-answers'), returns: tool('returns-list'), minutes: tool('add-to-minutes'), show: tool('show-sheet'), write: tool('write-file'), data: tool('write-returns') })
    : onTheWebsite(talk, { search: tool('search-help'), order: tool('get-order') })
  return { ...turn, ...(turn.content !== undefined && { everyMs: 20 }) }
}

const call = (name: string | undefined, values: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: name!, arguments: values }] })
const signOf = (answer: string): string => /\[source \d+\]/.exec(answer)?.[0] ?? ''
/** The paragraph of what was found that has the most words of the question. */
function fits(question: string, answer: string): string | null {
  const words = new Set([...question.toLowerCase().matchAll(/\p{L}{4,}/gu)].map(([word]) => word.slice(0, 5)))
  const parts = dataIn([{ role: 'tool', content: answer }]).flat() as Array<{ title?: string; text?: string }>
  const paragraphs = parts.flatMap(({ title = '', text = '' }) => text.split(/\n{2,}|\n(?=#)|(?<=^#.*)\n/m).map((one) => one.replace(/\s+/g, ' ').trim()).filter((one) => /[.!]$/.test(one)).map((one) => ({ one, score: [...`${title} ${one}`.toLowerCase().matchAll(/\p{L}{4,}/gu)].filter(([word]) => words.has(word.slice(0, 5))).length })))
  const [best] = paragraphs.toSorted((a, b) => b.score - a.score)
  return best && best.score > 0 ? best.one : null
}

/** The documents are in English, so somebody who asks in German is looked up in the words that stand there. */
const THEIR_WORDS: ReadonlyArray<[RegExp, string]> = [[/\bbirnen?\b/gi, 'change a bulb'], [/\bzurück\w*/gi, 'returned back'], [/\bversand\b|\bkostet\b/gi, 'sending costs'], [/\bkaputt\w*/gi, 'broken'], [/\bverspätet\w*|\bspät\w*/gi, 'parcel late'], [/\blampen?\b/gi, 'lamp']]
const lookedUp = ({ last, isGerman }: Pick<Talk, 'last' | 'isGerman'>): string => {
  const words = isGerman ? THEIR_WORDS.flatMap(([theirs, ours]) => (last.match(theirs) ? [ours] : [])) : []
  return words.length > 0 ? words.join(' ') : last.slice(0, 500)
}

function onTheWebsite({ last, before, answers, isGerman }: Talk, { search, order }: Tools): FakeTurn {
  const say = (english: string, german: string): FakeTurn => ({ content: isGerman ? german : english })
  if (/[\u0600-\u06ff]/.test(last)) return { content: 'أطفئ المصباح أولاً وانتظر عشر دقائق.' }
  const number = `${before}\n${last}`.match(/\bL-\d{4}\b/g)?.at(-1)
  if (number && (last.includes(number) || /typed in|eingegeben|proven|nachgewiesen/i.test(last))) {
    if (answers.length === 0) return call(order, { orderId: number })
    const day = /"arrives":\s*"([\d-]+)"/.exec(answers.at(-1)!)?.[1]
    if (day) return say(`Your order ${number} is on its way. It arrives on ${day} ${signOf(answers.at(-1)!)}.`, `Ihre Bestellung ${number} ist unterwegs. Sie kommt am ${day} an ${signOf(answers.at(-1)!)}.`)
    if (/"status":\s*"packed"/.test(answers.at(-1)!)) return say(`Your order ${number} is packed, and goes on its way next ${signOf(answers.at(-1)!)}.`, `Ihre Bestellung ${number} ist gepackt und geht als Nächstes auf den Weg ${signOf(answers.at(-1)!)}.`)
    return say(`I can look at ${number} when I know that it is yours.`, `Ich kann ${number} ansehen, wenn ich weiß, dass sie Ihnen gehört.`)
  }
  if (/order|bestellung/i.test(last)) return say('What is the number of your order? It begins with L.', 'Wie ist die Nummer Ihrer Bestellung? Sie beginnt mit L.')
  if (/person|human|mensch|mitarbeiter|money back|geld zurück/i.test(last)) return say('Press “Talk with a person”, and one of our desk answers you.', 'Drücken Sie „Mit einem Menschen sprechen“. Dann antwortet Ihnen jemand aus unserer Hilfe.')
  if (answers.length === 0) return call(search, { question: lookedUp({ last, isGerman }) })
  const found = fits(lookedUp({ last, isGerman }), answers.at(-1)!)
  return found ? say(`${found} ${signOf(answers.at(-1)!)}`, `Unsere Hilfe sagt: „${found}“ ${signOf(answers.at(-1)!)}`) : say('Our help pages do not say that. Press “Talk with a person”, and one of our desk answers you.', 'Das steht nicht in unserer Hilfe. Drücken Sie „Mit einem Menschen sprechen“.')
}

function atTheDesk({ last, told, answers, isGerman }: Talk, { search, returns, minutes, show, write, data }: Tools): FakeTurn {
  const say = (english: string, german: string): FakeTurn => ({ content: isGerman ? german : english })
  const newest = answers.at(-1) ?? ''
  const lamps = GOODS.filter(([, one]) => one.test(last)).map(([name]) => name)
  const colour = COLOURS.find(([, one]) => one.test(last))?.[0]
  const open = Number(/The person has sheet (\d+) open now/.exec(told)?.[1] ?? [...told.matchAll(/^(\d+)\. /gm)].at(-1)?.[1] ?? 0) || undefined

  if (/\bminutes\b|\bprotokoll\w*\b/i.test(last)) {
    const [address = MINUTES] = /https:\/\/docs\.google\.com\/\S+/.exec(last) ?? []
    const text = /[:：]\s*([^:]+)$/.exec(last.replace(address, ''))?.[1]?.trim() ?? last
    if (answers.length === 0) return call(minutes, { document: address, text })
    return /"document"/.test(newest) ? say(`It stands in the minutes now: “${text}” ${signOf(newest)}`, `Es steht jetzt im Protokoll: „${text}“ ${signOf(newest)}`) : say('Nothing was written into the minutes.', 'Im Protokoll steht nichts Neues.')
  }
  // how the chart that is there looks: nothing is read for it
  if (open !== undefined && colour) {
    if (answers.length === 0) return call(show, { sheet: open, chart: { colours: Object.fromEntries((lamps.length > 0 ? lamps : LAMPS).map((name) => [name, colour])) } })
    return say('I have changed the colour. The numbers are the same.', 'Ich habe die Farbe geändert. Die Zahlen sind dieselben.')
  }
  const wantsFiles = /\bfiles?\b|\bhtml\b|\bjson\b|\bexcel\b|\bdatei\w*\b/i.test(last)
  if (!wantsFiles && !/\bchart\b|\bcame back\b|\breturns\b|\bdiagramm\w*\b|\bretouren\b|\bzurückgekommen\b|\bonly\b|\bnur\b/i.test(last)) {
    if (answers.length === 0) return call(search, { question: lookedUp({ last, isGerman }) })
    const found = fits(lookedUp({ last, isGerman }), newest)
    return found ? say(`${found} ${signOf(newest)}`, `Dort steht: „${found}“ ${signOf(newest)}`) : say('Nothing that I may look into says that.', 'Das steht nirgends, wo ich nachsehen darf.')
  }
  if (answers.length === 0) return call(returns, { file: RETURNS_FILE })
  const source = Number(/\[source (\d+)\]/.exec(answers[0]!)?.[1])
  if (!source) return say(`I could not read the workbook. ${answers[0]!.split('\n')[0]!.slice(0, 300)}`, 'Ich konnte die Arbeitsmappe nicht lesen.')
  if (!wantsFiles) {
    if (answers.length === 1) {
      const columns = [{ title: isGerman ? 'Monat' : 'Month', field: 'Day', by: 'month' }, { title: isGerman ? 'Stück' : 'Pieces', field: 'Pieces', how: 'sum' }]
      const only = /\bonly\b|\bnur\b/i.test(last) && lamps.length > 0 ? [{ field: 'Lamp', is: lamps }] : undefined
      return call(show, { ...(open !== undefined && only ? { sheet: open } : { kind: 'chart' }), title: isGerman ? 'Zurückgekommene Lampen, Juli bis Dezember 2026' : 'Lamps that came back, July to December 2026', data: [{ source, columns, split: 'Lamp', ...(only && { only }) }], ...(!only && { chart: { form: 'columns' } }) })
    }
    if (/^(?:<[^>]*>\s*)?Nothing was put beside the chat\./.test(newest)) return say(`I could not show it. ${newest.slice(0, 300)}`, 'Das konnte ich nicht zeigen.')
    return say(`Beside the chat stands what came back, by month and by lamp [source ${source}]. December has the most.`, `Neben dem Chat steht, was zurückkam, nach Monat und Lampe [source ${source}]. Im Dezember war es am meisten.`)
  }
  const rows = ((dataIn([{ role: 'tool', content: answers[0]! }]).find((one) => Array.isArray(one)) ?? []) as Array<{ values: string[] }>).slice(1).map(({ values }) => values)
  const sums = new Map<string, number>()
  for (const [day = '', , lamp = '', pieces = '0'] of rows) sums.set(`${day.slice(0, 7)}|${lamp}`, (sums.get(`${day.slice(0, 7)}|${lamp}`) ?? 0) + Number(pieces))
  const lines = [...sums].map(([key, pieces]) => ({ month: key.split('|')[0]!, lamp: key.split('|')[1]!, pieces }))
  const name = isGerman ? 'Zurückgekommene Lampen' : 'Lamps that came back'
  if (answers.length === 1) return call(write, { name, kind: 'html', text: `# ${name}\n\n| ${isGerman ? 'Monat | Lampe | Stück' : 'Month | Lamp | Pieces'} |\n| --- | --- | ---: |\n${lines.map(({ month, lamp, pieces }) => `| ${month} | ${lamp} | ${pieces} |`).join('\n')}` })
  if (answers.length === 2) return call(data, { returns: lines })
  if (answers.length === 3) return call(write, { name, kind: 'xlsx', table: { columns: [{ heading: isGerman ? 'Monat' : 'Month', holds: 'text' }, { heading: isGerman ? 'Lampe' : 'Lamp', holds: 'text' }, { heading: isGerman ? 'Stück' : 'Pieces', holds: 'number' }], rows: lines.map(({ month, lamp, pieces }) => [month, lamp, String(pieces)]) } })
  return say(`Below stand a page for a browser, a file of JSON for a program, and a workbook. All three have the same numbers [source ${source}].`, `Unten stehen eine Seite für den Browser, eine Datei mit JSON für ein Programm und eine Arbeitsmappe. In allen dreien stehen dieselben Zahlen [source ${source}].`)
}
