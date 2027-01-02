/** People outside the company over HTTP (FLW-9): the page behind a link and a code, what the area allows, and what the people of the area see of it. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Program } from '../program.ts'
import { allowDomain, askedOutside, DOMAIN, inviteOutside, invitedTo, JONAS, openedBy, type Invited } from './asked-outside.ts'
import { addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { askApproval, askQuestion, comesLater, openRun } from './inbox-things.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { withoutIds } from './without-ids.ts'

let t: TestInstallation
let program: Program
let own: { origin: string }

beforeAll(async () => {
  t = await createInstallation(withFeatures('flows'))
  program = await t.start()
  own = { origin: program.runtime.settings.address.origin }
  await allowDomain(program)
})
afterAll(() => t?.drop())

const person = (name: string, ...roles: string[]) => addPerson(program, name, { finance: roles })
async function mailWith(words: RegExp): Promise<string> {
  const folder = join(t.folder, 'mail')
  for (let tries = 0; tries < 400; tries++) {
    const mails = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.txt')).map((name) => readFileSync(join(folder, name), 'utf8')) : []
    const found = mails.find((mail) => words.test(mail))
    if (found) return found
    await Bun.sleep(25)
  }
  throw new Error(`Nobody got an email with ${words}`)
}
const ofLink = (path: string, deed: string, body: unknown, headers: Record<string, string> = own) => call(program, NOBODY, 'POST', `${path}/${deed}`, body, headers)

test('from the email to the answer: the link says nothing of the case, the code opens the page in one browser, and the answer counts once', async () => {
  const questionId = await askQuestion(program, { outside: askedOutside(JONAS) })
  const mail = await mailWith(/^To: jonas@weber\.test\n/)
  expect(mail).toContain('Dear Jonas Weber,')
  const [, address, id, number, secret] = /(https:\/\/\S+\/answer\/finance)#([\w-]+)\.(\d+)\.([\w-]+)/.exec(mail)!
  expect(address).toBe('https://tools.example.com/agents/answer/finance')
  const path = `/api/v1/outside/finance/${id}`
  const link = { number: Number(number), secret }

  const door = await ofLink(path, 'look', link)
  expect(door).toMatchObject({ status: 200, body: { standing: 'open', language: 'en', area: { name: 'Finance', timeZone: 'Europe/Berlin' }, address: 'j…@weber.test', isOpen: false } })
  expect(withoutIds(door.body)).not.toMatch(/4711|Jonas|offer/i)
  expect((await call(program, NOBODY, 'GET', path)).body.error).toMatchObject({ code: 'not_signed_in' })

  expect((await ofLink(path, 'code', link)).body).toEqual({ outcome: 'sent', until: expect.any(String) })
  expect((await ofLink(path, 'code', link)).body).toEqual({ outcome: 'wait', until: expect.any(String) })
  const code = /(\d{3}) (\d{3})/.exec(await mailWith(/^Subject: .*\bcode\b/im))!.slice(1).join(' ')
  expect((await ofLink(path, 'open', { ...link, code: '12' })).body).toEqual({ outcome: 'wrong', left: 9, until: null })
  const opened = await ofLink(path, 'open', { ...link, code })
  expect(opened.body).toEqual({ outcome: 'opened', left: null, until: expect.any(String) })
  const cookie = opened.headers.get('set-cookie')!
  expect(cookie).toMatch(new RegExp(`^__Secure-nexgile-agents-outside=[\\w-]{43}; Path=/agents${path}; Max-Age=3(?:600|59\\d); HttpOnly; SameSite=Strict; Secure$`))
  const browser: TestCaller = { id: '', headers: { ...own, cookie: cookie.split(';')[0]! } }
  // the code is used up, and another browser has nothing
  expect((await ofLink(path, 'open', { ...link, code })).body.outcome).toBe('no_code')
  expect((await ofLink(path, 'look', link)).body.isOpen).toBe(false)
  expect((await call(program, browser, 'POST', `${path}/look`, link)).body.isOpen).toBe(true)

  const page = (await call(program, browser, 'GET', path)).body
  expect(page).toMatchObject({ standing: 'open', about: 'question', name: 'Jonas Weber', from: 'Offers', text: 'Is our offer 4711 right for you?', files: [], given: [], answered: null, form: { words: {} } })
  expect(Object.keys(page.form.form.properties)).toEqual(['address', 'from', 'letter'])

  const wrong = await call(program, browser, 'POST', `${path}/answer`, { form: { address: 'elsewhere' } })
  expect(wrong.body).toMatchObject({ outcome: 'refused', problem: { code: 'answer_refused', fields: [{ field: 'address', code: expect.any(String) }] }, page: { standing: 'open' } })
  const added = await call(program, browser, 'POST', `${path}/files?field=letter&name=letter.txt&type=text/plain`, new Blob(['Dear all'], { type: 'application/octet-stream' }))
  expect(added.body).toMatchObject({ outcome: 'taken', file: { name: 'letter.txt', size: 8 } })
  const given = await call(program, browser, 'GET', `${path}/files/${added.body.file.id}/content`)
  expect(given).toMatchObject({ status: 200, body: 'Dear all' })
  expect(given.headers.get('content-disposition')).toStartWith('attachment;')
  expect((await call(program, browser, 'GET', path)).body.given).toEqual([{ id: added.body.file.id, field: 'letter', name: 'letter.txt', type: 'text/plain', size: 8, addedAt: expect.any(String) }])

  const answer = { form: { address: 'new', letter: added.body.file.id } }
  expect((await call(program, browser, 'POST', `${path}/answer`, answer)).body).toMatchObject({ outcome: 'taken', page: { standing: 'answered', text: '', form: null, answered: { answer: null } } })
  expect((await call(program, browser, 'POST', `${path}/answer`, answer)).body.outcome).toBe('late')

  // the people of the area see who it was, how far each step came, and the file; and the story of the run says the name
  const ada = await person('Olga', 'operator')
  const view = (await call(program, ada, 'GET', `/api/v1/areas/finance/questions/${questionId}`)).body
  expect(view).toMatchObject({ state: 'answered', answeredBy: 'Jonas Weber', files: [{ name: 'letter.txt' }], answer: { address: 'new' } })
  expect(view.outside).toEqual([
    expect.objectContaining({ id, name: 'Jonas Weber', address: JONAS.email, language: 'en', state: 'answered', why: null, link: 1, subject: JONAS.subject, text: JONAS.text, page: JONAS.page, openedAt: expect.any(String), endedAt: expect.any(String), mails: [expect.objectContaining({ kind: 'asked', result: 'sent' })], mayRenew: false, mayTakeBack: false }),
  ])
  const story = (await call(program, ada, 'GET', `/api/v1/areas/finance/runs/${view.run.id}/events`)).body
  expect(story.people[`outside:${id}`]).toBe('Jonas Weber')
  expect(story.events.map(({ event }: { event: { type: string } }) => event.type)).toEqual(expect.arrayContaining(['outside.asked', 'outside.sent', 'outside.opened', 'question.answered']))

  // neither the link nor the code nor the address stands in the log
  const log = JSON.stringify(t.lines)
  for (const word of [secret!, code.replace(' ', ''), JONAS.email]) expect(log).not.toContain(word)
})

test('the story of the run says the name of somebody who was asked and has done nothing yet, and only to those who may see what the case says', async () => {
  const { id, aboutId } = await inviteOutside(program, 'question')
  const [olga, bea] = [await person('Olga', 'operator'), await person('Bea', 'builder')]
  const { run } = (await call(program, olga, 'GET', `/api/v1/areas/finance/questions/${aboutId}`)).body
  const story = async (who: typeof olga) => (await call(program, who, 'GET', `/api/v1/areas/finance/runs/${run.id}/events`)).body
  const [seen, hidden] = [await story(olga), await story(bea)]
  expect(seen.events.some(({ event }: { event: { type: string } }) => event.type === 'outside.opened')).toBe(false)
  expect(seen.people[`outside:${id}`]).toBe('Jonas Weber')
  expect(hidden.events.map(({ event }: { event: { type: string } }) => event.type)).toContain('outside.asked')
  expect(JSON.stringify(hidden)).not.toContain('Weber')
})

test('an approval: a no without a reason is refused for the page, and a yes stands with the name in the approval', async () => {
  const invited = await inviteOutside(program, 'approval')
  const browser = await openedBy(program, invited)
  const answer = (body: unknown) => call(program, browser, 'POST', `${invited.path}/answer`, body)
  expect((await answer({ answer: 'no' })).body).toMatchObject({ outcome: 'refused', problem: { code: 'reason_missing' }, page: { standing: 'open', about: 'approval', form: null } })
  expect((await answer({ form: { address: 'new' } })).body.outcome).toBe('late')
  expect((await answer({ answer: 'yes', reason: 'We take it.' })).body).toMatchObject({ outcome: 'taken', page: { standing: 'answered', answered: { answer: 'yes', reason: 'We take it.' } } })
  const mia = await person('Mia', 'approver')
  const view = (await call(program, mia, 'GET', `/api/v1/areas/finance/approvals/${invited.aboutId}`)).body
  // the action cannot be undone, so somebody of the area says yes too
  expect(view).toMatchObject({ state: 'open', decisions: [{ person: 'Jonas Weber', isMine: false, answer: 'yes', reason: 'We take it.' }], outside: [{ state: 'answered', mayRenew: false }], you: { may: true } })
})

test('something else came for the case: whoever is asked outside hears when, and nothing of what it says; a yes that has not seen it is refused, and a no counts', async () => {
  const run = await openRun(program)
  const invited = await invitedTo(program, 'approval', await askApproval(program, { run, outside: askedOutside(JONAS) }))
  const browser = await openedBy(program, invited)
  const page = async () => (await call(program, browser, 'GET', invited.path)).body
  const answer = (body: object) => call(program, browser, 'POST', `${invited.path}/answer`, body)
  expect((await page()).cameAgain).toBeNull()
  await comesLater(program, run, { customer: 'Ada Example', note: 'Our margin is 40 %' })
  const late = await answer({ answer: 'yes' })
  expect(late.body).toMatchObject({ outcome: 'refused', problem: { code: 'came_again' }, page: { standing: 'open', cameAgain: { came: 1, at: expect.any(String) } } })
  expect(Object.keys(late.body.page.cameAgain).toSorted()).toEqual(['at', 'came'])
  await comesLater(program, run, { customer: 'Ada Example', note: 'Our margin is 30 %' })
  // the page shows the first one only, and one more than there are is not what anybody has seen
  for (const cameAgain of [1, 0]) expect((await answer({ answer: 'yes', cameAgain })).body).toMatchObject({ outcome: 'refused', page: { cameAgain: { came: 2 } } })
  for (const cameAgain of [-1, 1.5, '2', null]) expect([cameAgain, (await answer({ answer: 'yes', cameAgain })).status]).toEqual([cameAgain, 400])
  expect(JSON.stringify([late.body, await page()])).not.toMatch(/margin|note/)
  expect((await answer({ answer: 'yes', cameAgain: 2 })).body).toMatchObject({ outcome: 'taken', page: { standing: 'answered' } })

  const other = await openRun(program)
  const second = await invitedTo(program, 'approval', await askApproval(program, { run: other, outside: askedOutside(JONAS) }))
  await comesLater(program, other, { customer: 'Somebody Else' })
  const said = await call(program, await openedBy(program, second), 'POST', `${second.path}/answer`, { answer: 'no', reason: 'Not any more.' })
  expect(said.body).toMatchObject({ outcome: 'taken', page: { standing: 'answered' } })
})

test('a question: nothing waits for a yes, so the page says nothing of what came, and the answer counts', async () => {
  const run = await openRun(program)
  const invited = await invitedTo(program, 'question', await askQuestion(program, { run, outside: askedOutside(JONAS) }))
  const browser = await openedBy(program, invited)
  await comesLater(program, run, { customer: 'Somebody Else' })
  expect((await call(program, browser, 'GET', invited.path)).body).toMatchObject({ standing: 'open', cameAgain: null })
  expect((await call(program, browser, 'POST', `${invited.path}/answer`, { form: { address: 'new' } })).body).toMatchObject({ outcome: 'taken' })
})

test('a stranger hears the same of every link that nobody has made, and no other site can send anything', async () => {
  const { path, link, id } = await inviteOutside(program)
  const wrong = [
    [path, { ...link, secret: 'made-up' }], ['/api/v1/outside/finance/nobody', link], [`/api/v1/outside/sales/${id}`, link], [`/api/v1/outside/nowhere/${id}`, link], [`/api/v1/outside/finance/${id}`, { ...link, number: 7 }],
  ] as const
  const answers = await Promise.all(wrong.flatMap(([at, body]) => ['look', 'code', 'open'].map(async (deed) => await ofLink(at, deed, deed === 'open' ? { ...body, code: '123456' } : body))))
  for (const { status, body } of answers) expect({ status, message: body.error.message }).toEqual({ status: 404, message: 'There is no such link, or it is not complete.' })
  for (const headers of [{}, { origin: 'https://elsewhere.example.com' }, { 'sec-fetch-site': 'cross-site' }] as Array<Record<string, string>>) {
    for (const [deed, body] of [['look', link], ['code', link], ['open', { ...link, code: '123456' }], ['answer', { form: {} }]] as const) expect((await ofLink(path, deed, body, headers)).status).toBe(403)
  }
  const browser = await openedBy(program, { id, link } as Invited)
  // a cookie of one page is none for another one, and the file of another case is not there
  const other = await inviteOutside(program)
  expect((await call(program, browser, 'GET', other.path)).status).toBe(401)
  expect((await call(program, browser, 'GET', `${path}/files/somewhere/content`)).status).toBe(404)
  // a person of the area who is signed in is nobody here
  expect((await call(program, await person('Ina', 'administrator'), 'GET', path)).status).toBe(401)
})

test('what the area allows: with a reason, once, and nobody overwrites what they have not seen', async () => {
  const [ada, otto] = [await person('Ada', 'administrator'), await person('Otto', 'operator')]
  const at = '/api/v1/areas/finance/outside'
  const put = (domain: string, body: object, by = ada) => call(program, by, 'PUT', `${at}/domains/${domain}`, { packages: null, seen: null, reason: 'Our auditors.', ...body })
  expect((await put('Auditor.TEST', { packages: ['offer', 'offer'] })).body).toMatchObject({ outcome: 'done', rules: { sends: true } })
  const rules = async () => (await call(program, otto, 'GET', at)).body
  const line = async () => (await rules()).domains.find(({ domain }: { domain: string }) => domain === 'auditor.test')
  expect(await line()).toEqual({ domain: 'auditor.test', packages: ['offer'], reason: 'Our auditors.', addedBy: 'Ada', addedAt: expect.any(String) })
  expect((await put('auditor.test', {})).body.outcome).toBe('changed')
  const seen = (await line()).addedAt
  expect((await put('auditor.test', { packages: ['offer'], seen })).body.outcome).toBe('same')
  expect((await put('auditor.test', { seen })).body.outcome).toBe('done')
  expect((await line()).packages).toBeNull()
  for (const domain of ['nothing', 'a..test', '*.test', 'a@b.test', 'a%20b.test']) expect((await put(domain, {})).body.error).toMatchObject({ code: 'bad_request', reason: 'no_domain' })
  expect((await put('x.test', { reason: ' ' })).body.error.fields).toEqual([{ field: 'reason', message: 'says nothing: write why, for the record' }])
  expect((await put('x.test', {}, otto)).status).toBe(403)

  const kinds = (body: object) => call(program, ada, 'PUT', `${at}/kinds`, { kinds: [], seen: null, reason: 'They know the price.', ...body })
  expect((await kinds({ kinds: ['text', 'amount'] })).body).toMatchObject({ outcome: 'done', rules: { kinds: { kinds: ['amount', 'text'], setBy: 'Ada', reason: 'They know the price.' } } })
  expect((await kinds({ kinds: ['person'] })).body.outcome).toBe('changed')
  expect((await kinds({ kinds: ['password'] })).status).toBe(400)

  const forbid = () => call(program, ada, 'POST', `${at}/domains/auditor.test/forbid`, { reason: 'Another company now.' })
  expect((await forbid()).body.outcome).toBe('done')
  expect((await forbid()).body.outcome).toBe('same')
  expect(await line()).toBeUndefined()
})

test('a new link ends the one before, and a link that is taken back opens nothing; only who decides, or an operator, may do it', async () => {
  const invited = await inviteOutside(program)
  const [otto, ira, mia] = [await person('Otto', 'operator'), await person('Ira', 'auditor'), await person('Mia', 'approver')]
  const deed = (by: TestCaller, what: string, link = 1) => call(program, by, 'POST', `/api/v1/areas/finance/outside/people/${invited.id}/${what}`, { link })
  const seenBy = async (by: TestCaller) => (await call(program, by, 'GET', `/api/v1/areas/finance/questions/${invited.aboutId}`)).body.outside[0]
  expect(await seenBy(ira)).toMatchObject({ mayAct: false, mayRenew: false, mayTakeBack: false })
  expect((await deed(ira, 'renew')).status).toBe(404)
  expect(await seenBy(mia)).toMatchObject({ mayAct: true, mayRenew: true, mayTakeBack: true, link: 1 })
  expect((await deed(mia, 'renew')).body).toEqual({ outcome: 'done', why: null })
  // two who press at the same time send one email
  expect((await deed(otto, 'renew')).body).toEqual({ outcome: 'late', why: null })
  expect((await ofLink(invited.path, 'look', invited.link)).body).toMatchObject({ standing: 'replaced', address: null, until: null })
  expect((await deed(otto, 'take-back', 2)).body).toEqual({ outcome: 'done' })
  expect((await deed(otto, 'take-back', 2)).body).toEqual({ outcome: 'late' })
  expect(await seenBy(otto)).toMatchObject({ state: 'taken_back', endedBy: 'Otto', link: 2, mayRenew: true, mayTakeBack: false })
  // the domain is forbidden meanwhile: a new link says why it does not go
  const ada = await person('Ada', 'administrator')
  await call(program, ada, 'POST', `/api/v1/areas/finance/outside/domains/${DOMAIN}/forbid`, { reason: 'For a test.' })
  expect((await deed(otto, 'renew', 2)).body).toEqual({ outcome: 'not_asked', why: 'domain' })
  await allowDomain(program)
  expect((await deed(otto, 'renew', 2)).body).toEqual({ outcome: 'done', why: null })
  expect((await deed({ ...NOBODY, headers: own }, 'renew')).status).toBe(401)
})

test('who does not see the values of an approval sees nobody outside either', async () => {
  const id = await askApproval(program, { outside: askedOutside(JONAS), standIn: 'finance-head' })
  const head = await person('Hanna', 'finance-head')
  expect((await call(program, head, 'GET', `/api/v1/areas/finance/approvals/${id}`)).body).toMatchObject({ values: 'not_yet', outside: [] })
})

test('with the part switched off, nothing of it is there: no page, no rules, and only people of the area are asked', async () => {
  const before = await inviteOutside(program)
  const browser = await openedBy(program, before)
  await program.stop()
  const settings = t.settings()
  program = await t.start({}, { ...settings, areas: settings.areas.map((area) => ({ ...area, features: [] })) })
  const ada = await person('Ada', 'administrator', 'approver')
  for (const [method, path, body] of [['GET', ''], ['PUT', '/kinds', { kinds: [], seen: null, reason: 'x' }], ['POST', `/people/${before.id}/renew`, { link: 1 }]] as const) expect((await call(program, ada, method, `/api/v1/areas/finance/outside${path}`, body)).status).toBe(404)
  expect((await ofLink(before.path, 'look', before.link)).status).toBe(404)
  expect((await call(program, browser, 'GET', before.path)).status).toBe(401)
  const questionOf = async (id: string) => (await call(program, ada, 'GET', `/api/v1/areas/finance/questions/${id}`)).body
  // who was asked before stands there, and nobody can do anything with it
  expect(await questionOf(before.aboutId)).toMatchObject({ outside: [{ state: 'asked', mayAct: false, mayRenew: false, mayTakeBack: false }], you: { may: true } })
  expect(await questionOf(await askQuestion(program, { outside: askedOutside(JONAS) }))).toMatchObject({ outside: [], you: { may: true } })
})
