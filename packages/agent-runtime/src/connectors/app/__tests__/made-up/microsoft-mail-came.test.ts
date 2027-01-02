/**
 * A start on a new mail of Microsoft 365 at its made-up copy (CNX-4, #2012): which mails it means, and how Microsoft is asked to tell it at once. The copy
 * really asks our address whether somebody is there, and really sends its events to it.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { EventFound, JsonObject, WaitingStart } from '../../../../contracts/index.ts'
import { AppEvents } from '../../index.ts'
import { ADAM, APP, DESK, EDDIE, INVOICES, microsoftWorld, MIA, OTTO } from './microsoft-world.ts'

const w = microsoftWorld()
const MINUTE = 60_000
const SECRET = 'made-up-secret-for-events-0123456789'

/** Asks for what came in the last minutes. */
const asked = (chosen: JsonObject = {}, { minutes = 10, renew }: { minutes?: number; renew?: true } = {}) =>
  w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start: 'mail-came', version: '1', since: new Date(w.now().getTime() - minutes * MINUTE), until: w.now(), chosen, ...(renew && { renew }) })
const entries = async (chosen?: JsonObject, more?: Parameters<typeof asked>[1]): Promise<any[]> => {
  const found = await asked(chosen, more)
  if (!found.ok) throw new Error(`${found.code}: ${found.message}`)
  return found.entries.map(({ output }) => output)
}
const subjects = async (chosen?: JsonObject) => (await entries(chosen)).map(({ subject }) => subject)
const comes = (subject: string, more: JsonObject = {}) => w.tell('mail', { to: 'mia', from: OTTO, subject, text: 'Two more, please.', ...more })

describe('which mails it means', () => {
  test('each that came into the inbox in this time, the oldest first, with its text and the names of its files', async () => {
    await comes('Before', { received: '2027-03-22T08:40:00Z' })
    await comes('Second', { received: '2027-03-22T08:55:00Z', name: 'Otto <b>Outside</b> 🚚', html: '<p>Größe <b>4</b></p><script>alert(1)</script>', files: [{ name: 'order.pdf', text: 'x' }, { name: 'Größe 4 & <b>.txt', text: 'y' }] })
    await comes('First', { received: '2027-03-22T08:52:00Z', cc: ['eddie'] })
    const all = await entries()
    expect(all).toMatchObject([
      { subject: 'First', from: OTTO, to: [MIA], cc: [EDDIE], at: '2027-03-22T08:52:00Z', text: 'Two more, please.', files: [], hasFiles: false, isUnread: true, isDraft: false },
      { subject: 'Second', fromName: 'Otto <b>Outside</b> 🚚', at: '2027-03-22T08:55:00Z', text: 'Größe 4', files: ['order.pdf', 'Größe 4 & <b>.txt'], hasFiles: true },
    ])
    // the number is one with which the next step reads it
    expect(await w.out('read-mail', { mail: all[1].mail, withFiles: false })).toMatchObject({ subject: 'Second' })
  })

  test('one that a program has written says so, and one of a customer that came through a group does not', async () => {
    await comes('Away', { headers: { 'X-Auto-Response-Suppress': 'All', 'Auto-Submitted': 'auto-generated' } })
    await comes('Through a group', { headers: { 'List-Id': '<support.fabrikam.test>', Precedence: 'list' } })
    const found = async (version: string) => {
      const answer = await w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start: 'mail-came', version, since: new Date(w.now().getTime() - 10 * MINUTE), until: w.now(), chosen: {} })
      if (!answer.ok) throw new Error(answer.message)
      return answer.entries.map(({ output }) => output)
    }
    expect(new Map((await found('2')).map((mail) => [mail.subject, mail.isAutomatic]))).toEqual(new Map([['Away', true], ['Through a group', false]]))
    // a release that was made before this was known gets what it was tested with
    expect((await found('1')).map((mail) => 'isAutomatic' in mail)).toEqual([false, false])
  })

  test('each says whether the mailbox stands only in the copy, and such a one stays where it is when the workflow wants that', async () => {
    await comes('To Mia', { cc: ['eddie'] })
    await comes('To Eddie', { written_to: 'eddie', cc: ['mia'] })
    const found = async (chosen: JsonObject = {}, version = '5'): Promise<unknown[]> => {
      const answer = await w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start: 'mail-came', version, since: new Date(w.now().getTime() - 10 * MINUTE), until: w.now(), chosen })
      if (!answer.ok) throw new Error(answer.message)
      return answer.entries.map(({ output }) => [output.subject, output.inCopy]).sort()
    }
    expect(await found()).toEqual([['To Eddie', true], ['To Mia', false]])
    expect(await found({ onlyToUs: true })).toEqual([['To Mia', false]])
    expect(await found({}, '4')).toEqual([['To Eddie', undefined], ['To Mia', undefined]])
  })

  test('each says whether its sender is proven and where an answer is wanted, and only those of a proven one come when the workflow wants that', async () => {
    await comes('Good')
    await comes('Open', { proof: 'none', reply_to: 'otto.northwind@mail.test' })
    await comes('Bad', { proof: 'bad' })
    await comes('A colleague', { from: 'eddie' })
    await comes('As if from a colleague', { from: 'eddie', proof: 'bad' })
    const found = async (chosen: JsonObject = {}, version = '3') => {
      const answer = await w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start: 'mail-came', version, since: new Date(w.now().getTime() - 10 * MINUTE), until: w.now(), chosen })
      if (!answer.ok) throw new Error(answer.message)
      return answer.entries.map(({ output }) => [output.subject, output.sender, output.answersTo]).sort()
    }
    expect(await found()).toEqual([['A colleague', 'proven', []], ['As if from a colleague', 'failed', []], ['Bad', 'failed', []], ['Good', 'proven', []], ['Open', 'not_proven', ['otto.northwind@mail.test']]])
    expect((await found({ onlyProven: true })).map(([subject]) => subject)).toEqual(['A colleague', 'Good'])
    expect((await found({ onlyProven: true, from: 'northwind.test' })).map(([subject]) => subject)).toEqual(['Good'])
    expect((await found({}, '2')).map(([, sender, answers]) => [sender, answers])).toEqual(Array(5).fill([undefined, undefined]))
  })

  test('nothing new is no trouble, and a draft, a mail that was sent and one in another folder are none', async () => {
    expect(await entries()).toEqual([])
    await w.done('draft-mail', { to: [OTTO], subject: 'A draft', text: 'Hello' })
    await w.done('send-mail', { to: [EDDIE], subject: 'Sent', text: 'Hello' })
    expect(await entries()).toEqual([])
  })

  test('only from an address or a domain, only with these words, only with files', async () => {
    await comes('Invoice 4711', { files: [{ name: 'a.pdf', text: 'x' }] })
    await comes('Lunch  and an INVOICE', { from: 'eddie' })
    await comes('Hello', { from: 'somebody@sales.northwind.test' })
    await comes('Not ours', { from: 'otto@eastwind.test' })
    for (const [chosen, wanted] of [
      [{ from: OTTO.toUpperCase() }, ['Invoice 4711']],
      // one below it is another domain, and so is one that only ends in the same letters
      [{ from: 'northwind.test' }, ['Invoice 4711']], [{ from: ' @Northwind.test ' }, ['Invoice 4711']], [{ from: 'sales.northwind.test' }, ['Hello']], [{ from: 'wind.test' }, []],
      [{ subject: 'invoice' }, ['Invoice 4711', 'Lunch  and an INVOICE']], [{ subject: 'an  invoice' }, ['Lunch  and an INVOICE']], [{ subject: "'; DROP" }, []],
      [{ hasFile: true }, ['Invoice 4711']], [{ hasFile: false }, ['Invoice 4711', 'Lunch  and an INVOICE', 'Hello', 'Not ours']], [{ hasFile: true, from: EDDIE }, []],
    ] as Array<[JsonObject, string[]]>) expect([chosen, (await subjects(chosen)).sort()]).toEqual([chosen, [...wanted].sort()])
    for (const from of ['otto', 'a b@c.test', '@', 'otto@', "x' or 1 eq 1"]) expect([from, await asked({ from })]).toMatchObject([from, { ok: false, code: 'bad_input', message: expect.stringContaining('no mail address and no domain') }])
  })

  test('in another folder, by its name in every language, and with one that is not there it says which there are', async () => {
    const { id } = await comes('Old order')
    await w.tell('mark', { mailbox: 'mia', id, folder: 'archive' })
    await comes('New order')
    expect([await subjects(), await subjects({ folder: 'Archive' }), await subjects({ folder: 'archive', subject: 'new' })]).toEqual([['New order'], ['Old order'], []])
    expect(await asked({ folder: 'Nowhere' })).toMatchObject({ ok: false, code: 'bad_input', message: expect.stringContaining('no folder "Nowhere"') })
  })

  test('in a listed mailbox, and in no other', async () => {
    await comes('To Mia')
    await comes('To all', { to: INVOICES })
    expect([await subjects(), await subjects({ mailbox: INVOICES })]).toEqual([['To Mia'], ['To all']])
    expect(await asked({ mailbox: DESK })).toMatchObject({ ok: false, code: 'value_not_allowed' })
    // a program has no mailbox of its own, so it is the first of its list
    await w.asProgram([INVOICES, DESK], 'Mail.Read')
    expect([await subjects(), await subjects({ mailbox: DESK })]).toEqual([['To all'], []])
    await w.asProgram([INVOICES], 'Calendars.Read')
    expect(await asked()).toMatchObject({ ok: false, code: 'not_allowed', message: expect.stringContaining('Mail.Read') })
  })

  test('a signed one with the text in it, a sealed one without, and a very long one cut', async () => {
    await comes('Signed', { sealed: 'signed', files: [{ name: 'a.pdf', text: 'x' }] })
    await comes('Sealed', { sealed: 'encrypted' })
    await comes('Long', { html: `<p>${'Größe 4 😀 '.repeat(200_000)}</p>` })
    const all = Object.fromEntries((await entries()).map((one) => [one.subject, one]))
    expect(all.Signed).toMatchObject({ text: 'Two more, please.', files: ['a.pdf'] })
    expect(all.Sealed).toMatchObject({ text: '' })
    expect(all.Long.text.length).toBeLessThanOrEqual(20_000)
    expect(all.Long.text.isWellFormed()).toBeTrue()
  })

  test('one that somebody deletes in this moment starts nothing, and holds up no other', async () => {
    const { id } = await comes('Gone')
    await comes('There')
    w.onTheWay(async ([method, url], send) => {
      if (method === 'GET' && url.searchParams.get('$select')?.includes(',body') && decodeURIComponent(url.pathname).includes('/messages/')) {
        const answer = await send()
        const { subject } = (await answer.clone().json()) as { subject: string }
        return subject === 'Gone' ? Response.json({ error: { code: 'ErrorItemNotFound', message: 'The specified object was not found in the store.' } }, { status: 404 }) : answer
      }
      return send()
    })
    expect(id).toEqual(expect.any(String))
    expect(await subjects()).toEqual(['There'])
  })

  test('with more than 200 at once it asks for a shorter time, and leaves none out', async () => {
    for (let at = 0; at < 230; at++) await comes(`Mail ${at}`, { received: new Date(w.now().getTime() - (at + 1) * 2_000).toISOString() })
    expect(await asked()).toMatchObject({ ok: true, more: true, hasUntil: true })
    expect(await asked({}, { minutes: 5 })).toMatchObject({ more: false })
    expect(await entries({}, { minutes: 5 })).toHaveLength(150)
    // of so many, the ones that nobody wants cost no place
    expect(await subjects({ subject: 'Mail 229' })).toEqual(['Mail 229'])
  }, 60_000)

  test('a busy Microsoft is asked again, and a mailbox that is away is a trouble and no empty list', async () => {
    await comes('Order')
    await w.apps.fault({ fault: 'limit_429', service: 'microsoft', times: 1 } as never)
    expect(await subjects()).toEqual(['Order'])
    w.onTheWay(async () => Response.json({ error: { code: 'ErrorServerBusy', message: 'Busy.' } }, { status: 503 }))
    expect(await asked()).toMatchObject({ ok: false })
  }, 30_000)
})

describe('Microsoft tells it by itself', () => {
  const servers: Array<{ stop(now: boolean): unknown }> = []
  afterEach(() => { for (const one of servers.splice(0)) one.stop(true) })
  /** Our address, as the Runtime answers there. */
  function door(secret: () => string = () => SECRET, port = 0) {
    const found: EventFound[] = []
    const questions: Array<string | null> = []
    const waiting: WaitingStart[] = [{ trigger: 'p.w.mail', connection: 'desk', app: APP, start: 'mail-came', version: '1', chosen: {} }]
    const events = new AppEvents({
      now: w.now, secretOf: () => Promise.reject(new Error('Not asked for')), eventSecretsOf: () => [() => Promise.resolve([secret()])], accountOf: () => Promise.reject(new Error('Not asked for')), fetch,
      connectionsIn: async () => [{ name: 'desk', settings: w.allSettings(), secret: 'desk' }],
    })
    const server = Bun.serve({
      port,
      async fetch(request) {
        const { searchParams } = new URL(request.url)
        if (searchParams.has('validationToken')) {
          const answer = await events.answerTo('office', 'desk', Object.fromEntries(searchParams))
          questions.push(answer)
          return answer === null ? new Response('No', { status: 401 }) : new Response(answer, { headers: { 'content-type': 'text/plain; charset=utf-8' } })
        }
        const result = await events.read('office', 'desk', { headerOf: (name) => request.headers.get(name), body: new Uint8Array(await request.arrayBuffer()), address }, waiting)
        found.push(result)
        return result.kind === 'proven' ? Response.json({ runs: 0 }) : new Response('No', { status: 401 })
      },
    })
    servers.push(server)
    const address = `http://127.0.0.1:${server.port}/api/v1/connection-events/office.desk`
    w.eventsGoTo({ address, secret: secret() })
    return { address, found, questions, server, until: async (count: number) => { for (let at = 0; at < 150 && found.length < count; at++) await Bun.sleep(20); return found } }
  }
  const told = async (chosen?: JsonObject, more?: Parameters<typeof asked>[1]) => {
    const found = await asked(chosen, more)
    if (!found.ok) throw new Error(found.message)
    return found.toldByItself
  }
  const there = (): any[] => w.state().subscriptions
  const toSubscriptions = () => w.asked.filter((one) => one.includes('/subscriptions')).map((one) => one.replace(/ .*\/v1\.0/, ' ').replace(/[0-9a-f-]{36}/, '{id}'))

  test('it is asked for that once, answers its question, and brings an event for the next mail', async () => {
    const { address, found, questions, until } = door()
    expect(await told()).toBeNull()
    expect(there()).toMatchObject([{ resource: "me/mailFolders('inbox')/messages", change_type: 'created', person: 'mia', goes_to: expect.stringMatching(new RegExp(`^${address}\\?mark=[0-9a-f]{8}$`)), until: '2027-03-25T09:00:00.000Z' }])
    expect(questions).toEqual([expect.stringContaining('Validation')])
    expect(toSubscriptions()).toEqual(['GET /subscriptions', 'POST /subscriptions'])
    await comes('Order')
    expect(await until(1)).toEqual([{ kind: 'proven', found: [{ trigger: 'p.w.mail', entry: null }] }])
    // one that is only read or moved is no new one
    const [{ mail }] = await entries()
    await w.done('mark-mail', { mail, isRead: true })
    await Bun.sleep(100)
    expect(found).toHaveLength(1)
  })

  test('without a secret nobody asks for it, and everything else goes on', async () => {
    await comes('Order')
    expect(await told()).toBeUndefined()
    expect([await subjects(), there(), toSubscriptions()]).toEqual([['Order'], [], []])
  })

  test('it goes on: each hour it lasts longer, and a program that begins anew finds the one that is there', async () => {
    door()
    await told()
    const [{ id }] = there()
    w.later(59 * MINUTE)
    // the token of the made-up sign-in lasts for an hour
    await w.signIn('mia', [INVOICES])
    expect(await told()).toBeNull()
    expect(there()).toMatchObject([{ id, until: '2027-03-25T09:59:00.000Z' }])
    expect(await told()).toBeUndefined()
    w.later(61 * MINUTE)
    await w.signIn('mia', [INVOICES])
    await told()
    expect(there()).toMatchObject([{ id, until: '2027-03-25T11:00:00.000Z' }])
    // nobody asked for days, so it is gone
    w.later(4 * 24 * 60 * MINUTE)
    await w.signIn('mia', [INVOICES])
    expect(there()).toEqual([])
    expect(await told()).toBeNull()
    expect(there()).toHaveLength(1)
    expect(there()[0].id).not.toBe(id)
  })

  test('one that ends while it is asked for gets a new one at once', async () => {
    door()
    await told()
    w.onTheWay(async ([method], send) => {
      if (method === 'PATCH') await w.tell('lifecycle', { event: 'subscriptionRemoved' })
      return send()
    })
    expect(await told({}, { renew: true })).toBeNull()
    expect(there()).toHaveLength(1)
  })

  test('with a new secret the old one goes, and the events bring the new secret', async () => {
    let secret = SECRET
    const { until } = door(() => secret)
    await told()
    const [{ id, goes_to }] = there()
    secret = 'another-secret-for-events-0123456789'
    w.eventsGoTo({ address: goes_to.split('?')[0], secret })
    const asked = w.asked.length
    expect(await told()).toBeNull()
    expect(there()).toHaveLength(1)
    expect([there()[0].id, there()[0].goes_to]).not.toEqual([id, goes_to])
    // the old one goes first, so nobody is refused a second one
    expect(w.asked.slice(asked).filter((one) => one.includes('/subscriptions') && !one.startsWith('GET')).map((one) => one.split(' ')[0])).toEqual(['DELETE', 'POST'])
    await comes('Order')
    expect(await until(1)).toEqual([{ kind: 'proven', found: [{ trigger: 'p.w.mail', entry: null }] }])
  })

  test('each folder and each mailbox has its own, and one start does not end that of another', async () => {
    door()
    await w.asProgram([INVOICES, DESK], 'Mail.Read')
    const each: JsonObject[] = [{}, { mailbox: DESK }, { folder: 'Archive' }]
    for (const chosen of [...each, { folder: 'Archive', from: OTTO }]) await told(chosen)
    expect(there().map(({ resource }) => resource).sort()).toEqual([`users/${INVOICES}/mailFolders('archive')/messages`, `users/${INVOICES}/mailFolders('inbox')/messages`, `users/${DESK}/mailFolders('inbox')/messages`].sort())
    for (const chosen of each) expect(await told(chosen, { renew: true })).toBeNull()
    expect(there()).toHaveLength(3)
  })

  test('two copies of the Runtime that ask at the same time leave one', async () => {
    door()
    const first = w.connector
    await w.signIn('mia', [INVOICES])
    const second = w.connector
    const by = (connector: typeof first) => connector.happened({ areaId: 'office', connection: 'desk', app: APP, start: 'mail-came', version: '1', since: new Date(w.now().getTime() - MINUTE), until: w.now(), chosen: {} })
    const asked = w.asked.length
    expect(await Promise.all([by(first), by(second)])).toMatchObject([{ ok: true, toldByItself: null }, { ok: true, toldByItself: null }])
    expect(there()).toHaveLength(1)
    // whoever was later leaves the one that is there
    expect(w.asked.slice(asked).filter((one) => one.startsWith('DELETE'))).toEqual([])
  })

  test('where another address hears already of the folder, it says so, and leaves the other alone', async () => {
    const other = door()
    await told()
    const mine = door()
    expect(mine.address).not.toBe(other.address)
    expect(await told()).toContain('something else hears already of this folder')
    expect(there()).toMatchObject([{ goes_to: expect.stringContaining(other.address) }])
    // the mails come all the same
    await comes('Order')
    expect(await subjects()).toEqual(['Order'])
  })

  test('an account hears nothing of the mailbox of others, and a program does', async () => {
    door()
    expect(await told({ mailbox: INVOICES })).toContain('only what comes into its own mailbox')
    await w.asProgram([INVOICES], 'Mail.Read')
    expect(await told({ mailbox: INVOICES })).toBeNull()
  })

  test('an address that nobody reaches is told with the words of Microsoft, and tried again after ten minutes', async () => {
    const { server } = door()
    const port = server.port!
    await server.stop(true)
    await comes('Order')
    const why = await told()
    expect(why).toContain('Subscription validation request failed')
    expect(why).not.toContain(SECRET)
    const count = toSubscriptions().length
    expect([await told(), toSubscriptions().length]).toEqual([why, count])
    door(undefined, port)
    w.later(9 * MINUTE)
    expect([await subjects(), await told()]).toEqual([['Order'], why])
    w.later(2 * MINUTE)
    expect(await told()).toBeNull()
  })

  test('a secret that is too long or too short is told before anybody hears it', async () => {
    const { address } = door()
    for (const [secret, words] of [['x'.repeat(129), 'at most 128 signs'], ['short', 'fewer than 24 bytes']] as const) {
      w.eventsGoTo({ address, secret })
      expect(await told()).toContain(words)
    }
    expect(there()).toEqual([])
  })

  test('an event without the secret starts nothing, and one that says that the telling ends asks for it again', async () => {
    const { until, found } = door()
    await told()
    await w.apps.fault({ fault: 'wrong_signature', service: 'microsoft', times: 1 } as never)
    await comes('Order')
    expect((await until(1))[0]).toEqual({ kind: 'not_proven', reason: 'wrong_secret' })
    found.length = 0
    await w.tell('lifecycle', { event: 'reauthorizationRequired' })
    expect((await until(1))[0]).toEqual({ kind: 'proven', found: [{ trigger: 'p.w.mail', entry: null, renew: true }] })
    expect(there()).toMatchObject([{ waits_for_a_yes: expect.any(Number) }])
    found.length = 0
    await comes('Held back')
    expect(await told({}, { renew: true })).toBeNull()
    expect(there()).toMatchObject([{ waits_for_a_yes: null }])
    // what waited comes now
    expect((await until(1))[0]).toMatchObject({ kind: 'proven' })
  })

  test('without the right to read mails nobody asks for anything', async () => {
    door()
    await w.signIn('mia', [], 'Calendars.Read')
    expect(await asked()).toMatchObject({ ok: false, code: 'right_missing' })
    expect(there()).toEqual([])
    await w.signIn('adam', [], 'Mail.Read')
    expect(await told()).toBeNull()
    expect(there()).toMatchObject([{ person: 'adam' }])
    expect(ADAM).toContain('@')
  })
})
