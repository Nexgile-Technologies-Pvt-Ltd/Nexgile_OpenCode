/**
 * The Console against another site in the same browser, and against texts that want to be a part of its pages (W1 and W2 of
 * docs/security/agents-threat-model.md). The other attacks on the program are in `apps/agent-runtime/security`.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { BrowserContext } from '@playwright/test'
import { ALL_ON, expect, test as base, type Bench } from './support/bench.ts'

/** A site of somebody else, which shows what a test gives it. */
class OtherSite {
  page = ''
  private constructor(private readonly server: Server) {}

  static async open(): Promise<OtherSite> {
    const site: OtherSite = new OtherSite(createServer((_, response) => response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(site.page)))
    await new Promise<void>((done) => site.server.listen(0, '127.0.0.1', done))
    return site
  }

  /** `127.0.0.1` is the host of the Runtime too: a browser sends its cookies there from every port. `localhost` is another site. */
  address(host: '127.0.0.1' | 'localhost'): string {
    return `http://${host}:${(this.server.address() as AddressInfo).port}/`
  }

  async close(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise((done) => this.server.close(done))
  }
}

const test = base.extend<{ site: OtherSite }>({
  site: async ({}, use) => {
    const site = await OtherSite.open()
    await use(site)
    await site.close()
  },
})
const HOSTS = ['127.0.0.1', 'localhost'] as const

const stopsOf = async (bench: Bench, context: BrowserContext): Promise<string[]> => {
  const answer = await context.request.get(`${bench.address}/api/v1/areas/finance/stops`)
  expect(answer.status()).toBe(200)
  return ((await answer.json()) as { stops: Array<{ reason: string }> }).stops.map(({ reason }) => reason)
}

test.describe('another site', () => {
  // Chromium, Firefox and WebKit each have words of their own
  test.use({ isRefusal: /frame-ancestors|CORS policy|Cross-Origin Request Blocked|Access-Control-Allow-Origin|Preflight response is not successful/ })
  test('W1 another site puts the Console into a frame, to let somebody press a button that they do not see: the frame stays empty', async ({ context, bench, site }) => {
    await bench.signInAs(context, 'Otto', { finance: ['operator'] })
    // the person has the Console open beside it
    const own = await context.newPage()
    await own.goto(`${bench.address}/areas/finance/runs`)
    await expect(own.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()

    site.page = `<h1>You have won</h1><iframe src="${bench.address}/areas/finance/runs"></iframe><iframe src="${bench.address}/api/v1/me"></iframe><object data="${bench.address}/areas/finance/runs"></object>`
    const page = await context.newPage()
    for (const host of HOSTS) {
      await page.goto(site.address(host))
      await expect(page.getByRole('heading', { name: 'You have won' })).toBeVisible()
      await page.waitForLoadState('load')
      expect(page.frames().length).toBeGreaterThan(2)
      for (const frame of page.frames().slice(1)) {
        // Firefox shows a page of its own there, which answers no question
        const silence = new Promise<string>((done) => setTimeout(() => done(''), 2_000))
        const text = await Promise.race([frame.evaluate(() => document.body?.innerText ?? '').catch(() => ''), silence])
        expect([host, text]).toEqual([host, expect.not.stringMatching(/Runs|Otto|finance/)])
      }
    }
  })

  test('W1 another site sends all that a browser lets it send, in the browser of an operator: nothing is stopped', async ({ context, bench, site }) => {
    await bench.signInAs(context, 'Otto', { finance: ['operator'] })
    const url = `${bench.address}/api/v1/areas/finance/stops`
    const page = await context.newPage()
    const requests: string[] = []
    page.on('request', (request) => request.url() === url && requests.push(request.method()))
    for (const host of HOSTS) {
      const reason = `evil ${host} ${Date.now()}`
      const body = JSON.stringify({ covers: 'area', id: null, form: 'end', reason })
      // the last field of a form ends its text with "=", so the JSON is cut in a way that this fits
      const [name, value] = [body.slice(0, -2) + 'x', '"}']
      site.page = `<iframe name="hidden"></iframe><form id="f" method="post" enctype="text/plain" target="hidden" action="${url}"><input name='${name}' value='${value}'></form>`
      await page.goto(site.address(host))
      requests.length = 0
      const readable = await page.evaluate(
        async ({ url, body }) => {
          const tries = [
            () => fetch(url, { method: 'POST', credentials: 'include', mode: 'no-cors', body }),
            () => fetch(url, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body }),
            () => fetch(url, { method: 'POST', credentials: 'include', mode: 'no-cors', body: new URLSearchParams({ body }) }),
            () => fetch(url, { credentials: 'include' }),
          ]
          const seen: string[] = []
          for (const one of tries) seen.push(await one().then((answer) => answer.text(), () => ''))
          navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }))
          ;(document.getElementById('f') as HTMLFormElement).submit()
          return seen
        },
        { url, body },
      )
      // the other page reads nothing of what is answered
      expect(readable).toEqual(['', '', '', ''])
      await expect.poll(() => requests.filter((method) => method === 'POST').length).toBeGreaterThanOrEqual(3)
      await page.waitForTimeout(500)
      expect((await stopsOf(bench, context)).filter((said) => said.includes('evil'))).toEqual([])
    }
  })
})

test('W2 a script in every text that somebody can bring in: on no page of the Console does it run, or become a part of the page', async ({ browser, bench }) => {
  // every part has pages of its own, so the way to all of them is longer
  if (ALL_ON) test.setTimeout(600_000)
  const most = ALL_ON ? 200 : 40
  const context = await browser.newContext({ locale: 'en-GB' })
  let count = 0
  /** Another one for each place, so that a hit says where it was. */
  const evil = (place: string): string => `${place} ${++count}"'><img src=x data-attack="${place}" onerror="window.attacked='${place}'"><script>window.attacked='${place}'</script><svg onload="window.attacked='${place}'">\${7*7}{{7*7}}[a](javascript:window.attacked='${place}')`
  const { id: person } = await bench.signInAs(context, evil('name of a person'), { finance: ['operator', 'administrator', 'auditor', 'builder'] })
  const by = { kind: 'person', id: person }
  const problem = { code: 'server_refused', message: evil('message of a system') }
  const { id: run } = await bench.tell('run', {
    caseKey: evil('key of a case'),
    startedBy: by,
    events: [
      { type: 'run.started', v: 1, workflow: 'refund', startedBy: by, input: { [evil('name of a field')]: evil('input') } },
      { type: 'step.started', v: 1, step: evil('step'), kind: 'agent' },
      { type: 'action.asked', v: 1, requestKey: 'k/1', step: 'book', tool: { kind: 'action', id: evil('tool') }, agentId: evil('agent'), forPerson: null, input: { note: evil('input of a tool') }, undoes: null },
      { type: 'approval.asked', v: 1, approvalId: 'a-1', requestKey: 'k/1', title: evil('title'), digest: 'c'.repeat(64), role: 'finance-lead', deadline: '2027-12-31T10:00:00.000Z', askedBy: 'refund-allowed' },
      { type: 'approval.decided', v: 1, approvalId: 'a-1', requestKey: 'k/1', result: 'given', people: [person], reason: evil('reason'), askedBy: 'refund-allowed', decisions: [{ person, answer: 'yes', reason: evil('reason of a decision'), wanted: null, at: '2026-12-30T10:00:00.000Z' }], saw: evil('what they saw') },
      { type: 'action.refused', v: 1, requestKey: 'k/1', problem },
      { type: 'step.finished', v: 1, step: 'book', result: 'failed', output: { text: evil('output') }, problem, observationIds: [] },
      { type: 'run.finished', v: 1, result: 'failed', output: null, problem, costUsd: '0.01' },
    ],
  })
  await bench.tell('changedTool', { id: `pay-${Date.now()}`, before: evil('old text'), after: evil('new text') })
  const headers = { origin: new URL(bench.address).origin }
  const inArea = `${bench.address}/api/v1/areas/finance`
  expect((await context.request.post(`${inArea}/access-keys`, { headers, data: { name: evil('key'), role: 'operator', endsAt: new Date(Date.now() + 86_400_000).toISOString() } })).status()).toBe(201)
  expect((await context.request.post(`${inArea}/stops`, { headers, data: { covers: 'tool', id: evil('tool').slice(0, 199), form: 'pause', reason: evil('reason of a stop') } })).status()).toBe(201)

  const page = await context.newPage()
  const dialogs: string[] = []
  page.on('dialog', (dialog) => (dialogs.push(dialog.message()), dialog.dismiss()))
  const open = [`${bench.address}/areas/finance`, `${bench.address}/areas/finance/runs/${run}`, `${bench.address}/areas/finance/runs?search=${encodeURIComponent(evil('search'))}`, `${bench.address}/areas/finance/${encodeURIComponent(evil('page'))}`]
  const seen = new Set<string>()
  const shown = new Set<string>()
  while (open.length > 0 && seen.size < most) {
    const address = open.shift()!
    // a run of another test has nothing for this one
    if (seen.has(address) || (/\/runs\/[0-9a-f-]{36}/.test(address) && !address.includes(run))) continue
    seen.add(address)
    await page.goto(address)
    await expect(page.locator('h1').first()).toBeVisible()
    // all that the page asks for has come, also on a busy machine: what is not drawn yet is not looked at
    await page.waitForLoadState('networkidle')
    // what is closed is opened too
    const closed = page.locator('details:not([open]) > summary')
    for (let left = 50; left > 0 && (await closed.count()) > 0; left--) await closed.first().click()
    for (const [, place] of (await page.locator('main').innerText()).matchAll(/data-attack="([^"]+)"/g)) shown.add(place!)
    const { attacked, elements, links } = await page.evaluate(() => ({
      attacked: (window as { attacked?: string }).attacked ?? null,
      elements: [...document.querySelectorAll('[data-attack], [onerror], [onload]')].map((one) => one.outerHTML),
      links: [...document.querySelectorAll('a')].map((one) => one.href),
    }))
    expect([address, attacked, elements]).toEqual([address, null, []])
    expect(links.filter((link) => !/^https?:/.test(link))).toEqual([])
    open.push(...links.filter((link) => link.startsWith(`${bench.address}/areas/finance`) && !link.includes('/api/')).map((link) => link.split('#')[0]!))
  }
  expect(dialogs).toEqual([])
  // the texts were there to be seen
  expect([...shown]).toEqual(expect.arrayContaining(['agent', 'input', 'input of a tool', 'key', 'key of a case', 'message of a system', 'name of a field', 'name of a person', 'new text', 'old text', 'output', 'reason of a decision', 'title', 'tool', 'what they saw']))
  await context.close()
})
