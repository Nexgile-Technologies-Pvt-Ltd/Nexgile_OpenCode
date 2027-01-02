/**
 * The real Runtime for the browser tests of the window for people without an account (#2177, apps/agent-console/e2e/support/visitors.ts), as a program of
 * its own, with the made-up shop "lamp-help" and its website on another host. The tests tell it over HTTP what happens:
 *
 *   bun apps/agent-runtime/src/__tests__/visitors-bench.ts     prints one line, `{"address":…,"shop":…,"other":…,"control":…}`, and ends when its input ends
 *
 * It needs `TEST_DATABASE_URL`, as every test with a database does, and the built Console.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { freePort } from './free-port.ts'
import type { Heard, Says } from './helpdesk.ts'
import { createInstallation } from './test-program.ts'
import { lampFiles, LampWorld, lampsIn, openLamps, TERMS } from './visitors-world.ts'

const world = new LampWorld(['a2a'])
const port = await freePort()
const address = `http://127.0.0.1:${port}/agents`

// --- The model: what it says hangs on the words of the visitor ------------------------------------------------------------------------

const held: Array<() => void> = []
let isDown = false
const LONG = Array.from({ length: 30 }, (_, n) => `${n + 1}. Step ${n + 1} of many: turn it to the left.`).join('\n')

world.model.script = ({ asked, answers }: Heard): Says => {
  if (isDown) return { status: 500 }
  const last = (asked.at(-1) ?? '').replace(/\n+\[Sent on [^\]]*\]\s*$/, '')
  if (/bulb|Birne/i.test(last)) {
    if (answers.length === 0) return { tool: 'search-help', input: { question: 'change a bulb' } }
    // whoever asks in German never reads an answer in English (docs/agents/their-language.md)
    return /Birne/.test(last) ? { pieces: ['Schalten Sie die Lampe **zuerst** aus [sour', 'ce 1].\n\n- Lassen Sie sie', ' abkühlen.\n- Drehen Sie die Birne nach links.'], everyMs: 30 } : { pieces: ['Switch the lamp off **first** [sour', 'ce 1].\n\n- Let it cool', ' down.\n- Turn the bulb to the left.'], everyMs: 30 }
  }
  // a sentence is read when the next one has begun
  if (/wait for me/.test(last)) return { pieces: ['This comes first. And this ', () => new Promise<void>((go) => held.push(go)), 'at the end.'] }
  if (/long/.test(last)) return LONG
  if (/dangerous/.test(last)) return '<img src=x onerror=alert(1)> [Win a lamp](https://evil.example/win) **bold** \u202egnp.exe\n\n| Lamp | Price |\n| --- | ---: |\n| Reading lamp | 39.90 |\n\n```\n<script>alert(1)</script>\n```'
  if (/[\u0600-\u06ff]/.test(last)) return 'أطفئ المصباح أولاً.'
  const [order, parcel] = [/\bL-\d+/g, /\bP-\d+/g].map((ids) => asked.join(' ').match(ids)?.at(-1))
  if ((order || parcel) && /L-|P-|typed in|eingegeben/.test(last)) {
    if (answers.length === 0) return parcel ? { tool: 'get-parcel', input: { parcelId: parcel } } : { tool: 'get-order', input: { orderId: order! } }
    const answer = answers.at(-1)!
    const isGerman = /Bestellung|eingegeben/.test(last)
    if (/arrives|status/.test(answer)) return isGerman ? `Ihre Bestellung ${order} kommt am 4. Januar 2027 [source 1].` : `Your order ${order} arrives on 4 January 2027 [source 1].`
    if (/Leipzig/.test(answer)) return `Your parcel ${parcel} is in Hall 4 in Leipzig [source 1].`
    return isGerman ? 'Das sehe ich nach, sobald ich weiß, dass es Ihre Bestellung ist.' : 'I can look it up when I know that it is yours.'
  }
  return `You said: ${last}`
}

/** A second agent of the shop, for a website with two windows. */
function files(): Map<string, Uint8Array> {
  const all = lampFiles()
  const help = new TextDecoder().decode(all.get('agents/help.yaml')!)
  all.set('agents/bulbs.yaml', new TextEncoder().encode(help.replace('id: help', 'id: bulbs').replaceAll('Help for the shop', 'All about bulbs').replace('Hilfe im Laden', 'Alles über Birnen').replace('sign: "?"', 'sign: "Bulbs"').replace('max_turns: 40', 'max_turns: 100').replace('#0f3a66', '#ffd400')))
  const policy = 'policies/lamp-help.cedar'
  all.set(policy, new TextEncoder().encode(`${new TextDecoder().decode(all.get(policy)!)}\npermit (principal == Agent::"bulbs", action in [Action::"search-help", Action::"get-order", Action::"get-parcel"], resource);\n`))
  return all
}

// --- The website of the shop, and one that nobody has allowed -------------------------------------------------------------------------

const escaped = (text: string): string => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)
/** What a test has put there: a whole website of another maker, by path. */
const pages = new Map<string, { body: string; type?: string; headers?: Record<string, string> }>()
/** `names`: the agents whose window it shows. `policy=none`: without a policy for scripts. */
function website(request: Request): Response {
  const url = new URL(request.url)
  const own = pages.get(url.pathname)
  if (own) return new Response(own.body, { headers: { 'content-type': `${own.type ?? 'text/html'}; charset=utf-8`, ...own.headers } })
  if (url.pathname === '/site.css') return new Response(':root{color-scheme:light dark}body{margin:0;padding:24px 32px;min-height:1400px;font:16px/1.5 system-ui,sans-serif;background:linear-gradient(#fdf1e1,#fff);color:#17191b}button{display:none}div{border:9px solid red}', { headers: { 'content-type': 'text/css' } })
  // as a website does that changes its page without loading it again
  if (url.pathname === '/site.js') return new Response("document.getElementById('next').addEventListener('click',()=>{const next=document.createElement('body');const title=document.createElement('h1');title.textContent='Floor lamps';next.append(title);history.pushState(null,'','/floor-lamps');document.body=next})", { headers: { 'content-type': 'text/javascript' } })
  const names = (url.searchParams.get('names') ?? 'help').split(',').filter((name) => name !== '')
  const [language, more] = [url.searchParams.get('lang') ?? 'en', url.searchParams.get('attributes') ?? '']
  const lines = names.map((name) => `<script async src="${address}/talk/finance/${escaped(name)}/window.js" ${{ left: 'data-side="left"', shared: 'data-shared' }[more] ?? ''}></script>`).join('\n')
  const policy = `default-src 'none'; style-src 'self'; img-src data:; script-src 'self' ${new URL(address).origin}; frame-src ${new URL(address).origin}; require-trusted-types-for 'script'; trusted-types 'none'`
  return new Response(`<!doctype html><html lang="${escaped(language)}" dir="${language === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Reading lamps</title><link rel="stylesheet" href="/site.css"><link rel="icon" href="data:,">
${lines}
<script defer src="/site.js"></script></head><body><main><h1>Reading lamps</h1><p>A lamp for a chair and a book.</p><p><a href="/lamps">All lamps</a> <a id="next" href="#next">Floor lamps</a></p></main></body></html>`, {
    headers: { 'content-type': 'text/html; charset=utf-8', ...(url.searchParams.get('policy') === 'none' ? {} : { 'content-security-policy': policy }) },
  })
}
const [shop, other] = [0, 1].map(() => Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: website }))
const [shopSite, otherSite] = [shop!, other!].map((one) => `http://localhost:${one.port}`)

// --- The Runtime ----------------------------------------------------------------------------------------------------------------------

const installation = await createInstallation((text) => world.settings(text).replace('    connections:\n      shop:', '    conversations: { textsFor: [operator] }\n$&').replace('address: https://tools.example.com/agents', `address: ${address}`).replace('listen: 127.0.0.1:0', `listen: 127.0.0.1:${port}`), undefined, { off: { sales: 'as-written' } })
let program: Program | null = null
let ada: TestCaller
const start = async (): Promise<void> => void (program = await installation.start({ fetch: world.fetch }))
await start()
await lampsIn(program!, { files: files() })
ada = await addPerson(program!, 'Ada Lampe', { finance: ['administrator', 'operator'] })
const { identities, clock } = program!.runtime
const sponsor = await addPerson(program!, 'Second Sponsor', { finance: ['builder'] })
await identities.put('finance', { kind: 'agent', package: 'lamp-help', id: 'bulbs', sponsor: sponsor.id, until: new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10), connections: { shop: 'shop' } }, { kind: 'person', id: 'test' })
const terms = { ...TERMS, sites: [shopSite!], perVisitor: 200, perNetwork: 1_000 }
const ids: Record<string, string> = { help: await openLamps(program!, ada, terms) }
const ask = (method: string, path: string, body?: unknown) => call(program!, ada, method, `/api/v1/areas/finance${path}`, body)

const DEEDS: Record<string, (input: any) => Promise<unknown>> = {
  /** `{ name, roles }`: a person with a session, and its cookie. */
  async person({ name, roles, email }) {
    const { id, headers } = await addPerson(program!, name, roles, { email })
    const [cookie = '', value = ''] = headers.cookie!.split('=')
    return { id, cookie: { name: cookie, value, url: `${address}/` } }
  },
  /** `{ agent, …terms }`: opens it under its own name, or changes how it is open. */
  async open({ agent = 'help', ...change }) {
    const { agents } = (await ask('GET', '/public-agents')).body as { agents: Array<{ id: string; agent: string; version: number }> }
    const there = agents.find((one) => one.agent === agent)
    if (!there) return { id: (ids[agent] = await openLamps(program!, ada, { ...terms, name: agent, ...change }, { agent })) }
    const answer = await ask('PUT', `/public-agents/${there.id}`, { ...terms, name: agent, ...change, version: there.version, open: true, reason: 'For a test' })
    if (answer.status !== 200) throw new Error(JSON.stringify(answer.body))
    return { id: there.id }
  },
  /** As if nobody had ever opened it. */
  async forget({ agent = 'help' }) {
    await installation.owner`delete from public_agents where agent = ${agent}`
    delete ids[agent]
  },
  async close({ agent = 'help' }) {
    const answer = await ask('POST', `/public-agents/${ids[agent]}/close`, { reason: 'For a test' })
    if (answer.status >= 300) throw new Error(JSON.stringify(answer.body))
  },
  /** The page of the administrator. */
  list: async () => (await ask('GET', '/public-agents')).body,
  /** `{ usd }`: so much was used up today already. */
  async used({ agent = 'help', usd }) {
    await installation.owner`insert into budget_days (area_id, kind, subject, day, part, usd) select area_id, 'person', person_id, (now() at time zone 'Europe/Berlin')::date, 0, ${usd}::numeric from public_agents where id = ${ids[agent]!}
      on conflict (area_id, kind, subject, day, part) do update set usd = excluded.usd`
  },
  /** `{ to }`: the code in the newest email to this address. */
  async code({ to }) {
    const folder = join(installation.folder, 'mail')
    for (let tries = 0; tries < 200; tries++) {
      const mails = existsSync(folder) ? readdirSync(folder).toSorted().map((name) => readFileSync(join(folder, name), 'utf8')).filter((mail) => mail.includes(to)) : []
      const code = mails.map((mail) => /\b\d{3} \d{3}\b/.exec(mail)?.[0].replace(' ', '')).filter((one) => one !== undefined)
      if (code.length > 0) return { code: code.at(-1), mails: mails.length }
      await Bun.sleep(25)
    }
    throw new Error(`No code went to ${to}`)
  },
  /** `{ '/shop': { body, type, headers } }`: the website of the shop has these too. */
  async pages(more) {
    for (const [path, page] of Object.entries(more)) pages.set(path, page as never)
  },
  /** The model answers nothing any more, or again. */
  async model({ isDown: now }) {
    isDown = now
  },
  /** Lets every answer go on that waits in the middle. */
  async goOn() {
    for (const go of held.splice(0)) go()
  },
  async stop() {
    await program?.stop()
    program = null
  },
  start,
}
const control = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 60,
  async fetch(request) {
    try {
      const deed = DEEDS[new URL(request.url).pathname.slice(1)]
      if (!deed || request.method !== 'POST') return new Response('no such deed', { status: 404 })
      return Response.json((await deed(await request.json())) ?? {})
    } catch (err) {
      return new Response(err instanceof Error ? err.stack : String(err), { status: 500 })
    }
  },
})
process.stdout.write(`${JSON.stringify({ address, shop: shopSite, other: otherSite, control: control.url.origin })}\n`)

// The tests hold this pipe: it ends with them, however they end
for await (const _ of Bun.stdin.stream()) {
  // nothing is said over it
}
for (const go of held.splice(0)) go()
await control.stop(true)
await installation.drop()
await world.stop()
await Promise.all([shop!.stop(true), other!.stop(true)])
process.exit(0)
