/**
 * Whole journeys: from an idea to an agent that does real work, through every part that a company uses on the way. The tests of a package really
 * run, with DeepSeek, and the signed release works in the area `live` of the Runtime "Scenarios", which is none for tests.
 */
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import type { StudioAgentList, StudioRelease } from '@nexgile/platform-client'
import type { Page } from 'playwright'
import { needsAssistant, talk, talkAfter, type Conversation } from '../assistant.ts'
import { invoice, refundsOf, until } from '../bench.ts'
import { goTo, inWindow } from '../browser.ts'
import { good, inFolder, put, refused } from '../command.ts'
import { refusal, viewer, type Person } from '../people.ts'
import { alone, approve, approveMap, ask, asking, boss, change, fileOf, newest, nextKey, numbered, publicKeyOf, second, signHere, step, studioKey, writer } from '../releasing.ts'
import { areaPath, eventsOf, operator, runToEnd, visitor, type RunPage, type Said, type Visitor } from '../runtime.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { textsOf } from '../shelf.ts'
import { at, cleanLater, ORG, project, studio, type TextFile } from '../studio.ts'
import { needsModel, RUNTIME, testProject, type Report } from '../tries.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>, minutes = 9, needs: Scenario['needs'] = needsModel): Scenario =>
  ({ id, area: 'journeys', kind, priority, title, steps, expected, run, needs, minutes })

/** `ready` has the same models as `live`, and made-up systems for tests: what passes there may work here. */
const LIVE = 'live', PROOF = 'ready'
const colleague = () => visitor('admin@acme.test')
const once = <T>(make: () => Promise<T>): (() => Promise<T>) => {
  let made: Promise<T> | undefined
  return () => (made ??= make())
}
const name = (word: string): string => `${word}-${Date.now().toString(36)}`

// ── the way of a release ─────────────────────────────────────────────────────

/** What did not pass in every run, or why there is no proof. */
const findings = ({ result, notPassed, rules }: Report): string => short(JSON.stringify({ result, notPassed, broken: rules.filter(({ outcome }) => outcome === 'broken').map(({ rule, message }) => [rule, message]) }))
const prove = async (id: string): Promise<Report> => testProject(id, (await newest(id)).version, PROOF, { by: writer() })
/** Asked by the editor, approved by a second person, signed with the key that the Runtime trusts. */
async function release(id: string): Promise<StudioRelease> {
  const { id: releaseId } = await ask(id)
  await approve(id, releaseId)
  return signHere(id, releaseId)
}
interface Listed { package: string; version: string; digest: string; state: string; installed: { id: string; state: string; isActive: boolean } | null }
const heardOf = (area: string, digest: string, state = 'published'): Promise<Listed> =>
  until(`the Runtime hears that the release is ${state}`, async () => (await (await operator()).take<{ releases: Listed[] }>(areaPath(area, '/studio/releases'))).releases.find((one) => one.digest === digest && one.state === state), 60_000)
interface Access { kind: string; package: string; id: string; connections: string[] }
/** An operator takes it out of the list of Studio and lets it work. `lacks`: who of it may not use a system yet, as the operator reads it. */
async function putToWork(area: string, { digest }: StudioRelease): Promise<{ id: string; lacks: Access[] }> {
  await heardOf(area, digest)
  const by = await operator()
  const { release: { id } } = await by.take<{ release: { id: string } }>(areaPath(area, `/studio/releases/${digest}/install`), { method: 'POST' })
  const { missingAccess } = await by.take<{ missingAccess: Access[] }>(areaPath(area, `/releases/${id}/activate`), { method: 'POST', body: { reason: 'It passed its tests.' } })
  return { id, lacks: missingAccess }
}
/** An administrator says who answers for them and gives them the systems that they ask for. */
async function giveAccess(area: string, lacks: readonly Access[]): Promise<void> {
  const by = await operator(), { id: sponsor } = await by.take<{ id: string }>('/api/v1/me'), until = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)
  for (const { kind, package: of, id, connections } of lacks) await by.take(areaPath(area, `/identities/${kind}/${of}/${id}`), { method: 'PUT', body: { sponsor, until, connections: Object.fromEntries(connections.map((one) => [one, one])) } })
}

// ── the work itself ──────────────────────────────────────────────────────────

let letters = 0
const starting = async (of: string, workflow: string, input: object, who: Visitor | Promise<Visitor> = colleague()): Promise<Said<{ runId: string }>> =>
  (await who).ask(areaPath(LIVE, `/workflows/${workflow}/runs`), { method: 'POST', body: { package: of, input } })
/** A customer writes about an invoice of theirs. */
async function letter(of: string, total: string): Promise<{ run: string; about: string }> {
  const about = await invoice(total)
  const { status, body, text } = await starting(of, 'refund', { letterId: `letter-${Date.now().toString(36)}-${++letters}`, customerId: 'cus-1006', letter: `The lamp of the invoice ${about} arrived broken. I want my money back.` })
  must(status < 300, `the letter was answered with ${status} ${short(text)}`)
  return { run: body.runId, about }
}
interface Waiting extends RunPage { waitsFor: Array<{ id: string; about: string }>; release: { version: string } }
const look = async (run: string): Promise<Waiting> => (await operator()).take<Waiting>(areaPath(LIVE, `/runs/${run}`))
/** The question that the run asks a person, or null when it came to its end without one. */
const asked = (run: string): Promise<{ approval: string | null }> => until('the run waits for a person or is over', async () => {
  const { state, waitsFor } = await look(run), approval = waitsFor.find(({ about }) => about === 'approval')?.id ?? null
  return (approval !== null || ['done', 'failed', 'canceled', 'overdue'].includes(state)) && { approval }
}, 120_000)
const says = async (approval: string, answer: 'yes' | 'no', who: Visitor | Promise<Visitor> = operator(), reason: string | null = answer === 'no' ? 'A scenario' : null): Promise<Said<{ outcome: string }>> =>
  (await who).ask(areaPath(LIVE, `/approvals/${approval}/decide`), { method: 'POST', body: { answer, reason } })
const paid = async (about: string): Promise<string[]> => (await refundsOf(about)).map(({ amount }) => amount)
const ended = async (run: string): Promise<string> => (await runToEnd(LIVE, run)).state

// ── the refund, from the app store to the money ──────────────────────────────

const ACTION = 'ontology/actions/book-refund.yaml'
/** The most that nobody is asked about, in the action and in the two tests about this border. */
const limited = (to: number, where: RegExp) => (files: TextFile[]): TextFile[] => files.map((file) => {
  if (!where.test(file.path)) return file
  if (file.path === ACTION) return { ...file, content: file.content.replace(/> \d+/, `> ${to}`) }
  return { ...file, content: file.content.replace(/"\d+\.0([01])"/g, (_, cent: string) => `"${to}.0${cent}"`) }
})
const BORDER = /^tests\/(?:at|above)-the-limit\.yaml$/, RULE = /^ontology\/actions\/book-refund\.yaml$/

const first = once(async () => {
  const of = name('refund'), files = numbered(textsOf(await filesOfReady('fixed-flow', of)), '1.0.0')
  const { id } = await project(files, 'Scenario: a refund from the app store', writer())
  await change(id, limited(300, RULE))
  await approveMap(id)
  const before = await prove(id)
  const tooEarly = await asking(id)
  await change(id, limited(300, BORDER))
  const after = await prove(id)
  must(after.notPassed.length === 0, `the tests do not pass: ${findings(after)}`)
  const signed = await release(id), { id: installed, lacks } = await putToWork(LIVE, signed)
  const without = await letter(of, '10.00')
  await runToEnd(LIVE, without.run)
  await giveAccess(LIVE, lacks)
  return { id, of, before, tooEarly, after, signed, installed, lacks, without: await paid(without.about) }
})
/** The next version, while a letter of the first one waits for a person. */
const next = once(async () => {
  const { id, of, installed } = await first()
  const waits = await letter(of, '350.00')
  const { approval } = await asked(waits.run)
  must(approval, 'version 1.0.0 did not ask a person about 350.00')
  await change(id, (files) => numbered(limited(1000, /^(?:tests\/(?:at|above)-the-limit|ontology\/actions\/book-refund)\.yaml$/)(files), '1.1.0'))
  await approveMap(id)
  const report = await prove(id)
  // two of the tests are about 900.00, which nobody is asked about any more
  await change(id, (files) => files.map((file) => (/^tests\/(?:nobody-answers|refused-by-finance)\.yaml$/.test(file.path) ? { ...file, content: file.content.replaceAll('900.00', '1900.00') } : file)))
  const again = await prove(id)
  must(again.notPassed.length === 0, `the tests do not pass: ${findings(again)}`)
  const signed = await release(id), { id: active, lacks } = await putToWork(LIVE, signed)
  same(lacks, [], 'who lacks a system in the next version')
  return { id, of, before: installed, waits, approval, report, signed, installed: active }
})

const refund: Scenario[] = [
  row('JRN-001', 'Real model', 'P0', 'From the app store to money that is really paid back', 'An editor takes "Refund from a letter" out of the app store and lowers the limit above which a person is asked from 500 to 300 euros. The owners of the business map approve. The tests run in a Runtime with DeepSeek. The editor repairs the tests that say something else, lets them run again and asks for a release. A second person approves, the owner signs, and an operator installs it out of the list of Studio in an area with real work and activates it. One letter comes too early. Then an administrator gives the access to the finance system. Two more letters come: about 120.00 and about 300.01.', 'The first tests find that 500.00 needs a person now, and no release can be asked for. After the repair all pass. Whoever activates it reads that its workflow may not use the finance system yet, and until then nothing is paid. 120.00 is paid back at once. 300.01 waits, whoever started the run cannot approve it, and it is paid back after the yes of finance. Studio shows the agent as at work there.', async () => {
    const { of, before, tooEarly, after, signed, lacks, without } = await first()
    same(before.notPassed.map(({ id }) => id), ['at-the-limit'], 'what the first tests find')
    refusal(tooEarly, 409, 'asking for a release before the repair')
    must(tooEarly.text.includes('not_ready'), `it says another reason: ${short(tooEarly.text)}`)
    same([lacks.map(({ kind, id, connections }) => [kind, id, connections]), without], [[['workflow', 'refund', ['ledgerly']]], []], 'who lacks a system, and what was paid without it')
    const [small, large] = [await letter(of, '120.00'), await letter(of, '300.01')]
    same([await ended(small.run), await paid(small.about)], ['done', ['120.00']], 'the letter about 120.00')
    const { approval } = await asked(large.run)
    must(approval, 'nobody was asked about 300.01')
    same(await paid(large.about), [], 'refunds before the yes')
    const own = await says(approval, 'yes', colleague())
    must(own.body?.outcome === 'refused' || own.status === 403, `whoever started it may approve it: ${short(own.text)}`)
    same((await says(approval, 'yes')).body.outcome, 'taken', 'the yes of finance')
    same([await ended(large.run), await paid(large.about)], ['done', ['300.01']], 'the letter about 300.01')
    const { agents } = await until('Studio knows that it is at work', async () => {
      const list = await (await viewer()).take<StudioAgentList>(`${await studio()}/agents?search=${encodeURIComponent('a refund from the app store')}`)
      return list.agents.some(({ places }) => places.some(({ area }) => area === LIVE)) && list
    }, 90_000)
    return `${before.counts.runs} and ${after.counts.runs} runs of the tests, ${signed.package} ${signed.version}, 120.00 at once, 300.01 after a yes, ${agents.length} agent at work in ${LIVE}`
  }),
  row('JRN-002', 'Data integrity', 'P0', 'The rules change while a person still thinks about a case', 'A letter about 350.00 waits for finance in version 1.0.0. The limit goes from 300 to 1,000 euros: approved, tested, released and at work as 1.1.0. Another letter about 350.00 comes. Then finance says yes to the first one. Then the operator steps back to 1.0.0, and a third letter comes.', 'The tests again name what the change breaks. The new letter is paid without a person. The old case still waits, and ends with the version that it began with. After the step back a person is asked again. Every letter is paid back once.', async () => {
    const { of, before, waits, approval, report, installed } = await next()
    same(report.notPassed.map(({ id }) => id).sort(), ['nobody-answers', 'refused-by-finance'], 'what the change breaks')
    const second = await letter(of, '350.00')
    same([await ended(second.run), await paid(second.about)], ['done', ['350.00']], 'the same amount in version 1.1.0')
    same([(await look(waits.run)).state, await paid(waits.about)], ['waiting', []], 'the case of version 1.0.0')
    same((await says(approval, 'yes')).body.outcome, 'taken', 'the yes to the old case')
    same([await ended(waits.run), await paid(waits.about)], ['done', ['350.00']], 'the old case')
    const versions = await Promise.all([waits.run, second.run].map(async (run) => (await look(run)).release.version))
    same(versions, ['1.0.0', '1.1.0'], 'the versions that the two cases ended with')
    const by = await operator()
    await by.take(areaPath(LIVE, `/releases/${before}/activate`), { method: 'POST', body: { reason: 'One step back.' } })
    const third = await letter(of, '350.00')
    const back = await asked(third.run)
    must(back.approval, 'after the step back nobody was asked')
    same((await says(back.approval, 'no')).body.outcome, 'taken', 'the no')
    await runToEnd(LIVE, third.run)
    same(await paid(third.about), [], 'the letter that finance refused')
    await by.take(areaPath(LIVE, `/releases/${installed}/activate`), { method: 'POST', body: { reason: 'And on again.' } })
    return `the old case ended with ${versions[0]}, the new one with ${versions[1]}`
  }, 12),
  row('JRN-003', 'Security', 'P0', 'The signed file on its way without a connection', 'A viewer loads the signed file of version 1.0.0 out of Studio. The command line checks it with the public key of the company, with the key of somebody else, and after one byte was changed. An operator gives the file to another area by hand, whose models are others than those of the tests, and activates it there.', 'It holds only with the right key and unchanged. The other area takes the file, and does not let it work: its tests are no proof for another model.', async () => {
    const { id, signed } = await first()
    const file = await fileOf(id, signed.id, await viewer())
    const seen = await inFolder(async (folder) => {
      const middle = file.slice()
      middle[Math.floor(file.length / 2)]! ^= 1
      await put(folder, [{ path: 'release.tar.gz', content: file }, { path: 'changed.tar.gz', content: middle }])
      await Bun.write(`${folder}/mine.pub`, publicKeyOf(signed))
      await good(['keygen', `${folder}/other.pem`])
      const { out } = await good(['verify', `${folder}/release.tar.gz`, '--public-key', `${folder}/mine.pub`, '--require-report'])
      must(out.includes(signed.package) && out.includes('1.0.0'), `the command names another release: ${short(out)}`)
      await refused(['verify', `${folder}/release.tar.gz`, '--public-key', `${folder}/other.pem.pub`], 1, /key|trust/i)
      await refused(['verify', `${folder}/changed.tar.gz`, '--public-key', `${folder}/mine.pub`], 1, /./)
      return out.trim().split('\n')[0]!
    })
    const by = await operator()
    const { release: { id: installed } } = await by.take<{ release: { id: string } }>(areaPath('work', '/releases'), { method: 'POST', raw: file })
    const said = await by.ask(areaPath('work', `/releases/${installed}/activate`), { method: 'POST', body: { reason: 'Does it work here?' } })
    same([said.status, said.body?.error?.reason], [409, 'tests_not_passed'], `activating it with another model (${short(said.text)})`)
    must(/tests\.\w*model/.test(said.text), `it does not say that the models are others: ${short(said.text)}`)
    await by.take(areaPath('work', `/releases/${installed}/delete`), { method: 'POST', body: { reason: 'The scenario is over.' } })
    return `${short(seen, 120)}. In another area: ${said.body.error.reason}`
  }),
  row('JRN-004', 'Resilience', 'P0', 'A release that is at work is taken back in Studio', 'A letter about 1,500.00 waits for finance in version 1.1.0. The owner takes 1.1.0 back in Studio. A new letter comes. An operator tries to install it once more. Finance says yes to the case that was open. Then the operator lets the release work again, against the word of Studio.', 'Within a minute no new letter is taken, and the operator reads why. Installing it is refused. The open case still comes to its end. What the operator decides counts, because Studio cannot command a Runtime.', async () => {
    const { id, of, signed, installed } = await next(), by = await operator()
    const open = await letter(of, '1500.00'), { approval } = await asked(open.run)
    must(approval, 'nobody was asked about 1500.00')
    const { status, text } = await step(boss(), 'POST', id, `/releases/${signed.id}/take-back`, { words: 'The new limit was a mistake.' })
    must(status === 200, `taking it back answered ${status} ${short(text)}`)
    const started = performance.now(), listed = await heardOf(LIVE, signed.digest, 'taken_back'), ms = performance.now() - started
    same(listed.installed?.isActive ?? false, false, 'whether it is still active')
    const late = await starting(of, 'refund', { letterId: `late-${Date.now()}`, customerId: 'cus-1006', letter: 'Hello' })
    must(late.status >= 400 && late.status < 500, `a new letter was answered with ${late.status} ${short(late.text)}`)
    const again = await by.ask(areaPath(LIVE, `/studio/releases/${signed.digest}/install`), { method: 'POST' })
    same([again.status, again.body?.error?.reason], [409, 'taken_back'], 'installing it again')
    same((await says(approval, 'yes')).body.outcome, 'taken', 'the yes to the open case')
    same([await ended(open.run), await paid(open.about)], ['done', ['1500.00']], 'the open case')
    await by.take(areaPath(LIVE, `/releases/${installed}/activate`), { method: 'POST', body: { reason: 'We need it until the next version is there.' } })
    const small = await letter(of, '20.00')
    same([await ended(small.run), await paid(small.about)], ['done', ['20.00']], 'a letter after the word of the operator')
    return `heard after ${(ms / 1000).toFixed(1)} s, a new letter: ${late.status} ${late.body && (late.body as any).error?.code}`
  }, 14),
]

// ── the same way in browsers ─────────────────────────────────────────────────

const HOME = `/o/${ORG}/studio`
const main = (page: Page) => page.locator('main')
/** Goes through everything on the business map that waits for this person. */
async function approveAll(page: Page, path: string): Promise<number> {
  await goTo(page, `${path}/map`)
  await page.locator('[data-map-total]').waitFor()
  const begin = page.locator('[data-map-begin]')
  if ((await begin.count()) === 0) return 0
  await begin.click()
  for (let done = 0; ; done++) {
    const entry = page.locator('[data-map-entry]'), end = page.locator('[data-map-start]')
    await entry.or(end).first().waitFor()
    if (await end.isVisible()) return done
    const key = await entry.getAttribute('data-map-entry')
    await page.locator('[data-decide="approve"]').click()
    await page.locator(`[data-map-entry="${key}"]`).waitFor({ state: 'detached' })
  }
}
const stateOnPage = (page: Page, state: string) => page.locator(`article[data-release][data-state="${state}"]`).waitFor()
/** The Console takes no press in the first moment of a page. */
const pressInConsole = async (page: Page, name: string | RegExp) => {
  await page.waitForTimeout(900)
  await main(page).getByRole('button', { name, exact: typeof name === 'string' }).first().click()
}

const byHand: Scenario[] = [
  row('JRN-005', 'Usability', 'P0', 'The whole way with nothing but browsers', 'Three people, each in a window of their own. The editor takes "Leave request" out of the app store. An admin approves the business map. The editor runs the tests in the Runtime and asks for a release. The admin reads and approves it. The owner enters the public key of the company, loads what has to be signed, and enters the signature. In the Console, the owner installs and activates it. The admin starts two requests by hand: a week in summer, and three weeks. The second one waits in the inbox of the manager.', 'Every step works with what stands on the pages. The week is agreed at once. The three weeks wait for the manager and end with their answer. No page has an error of its program.', async () => {
    const title = `Leave ${Date.now().toString(36)}`, wrong: string[] = []
    const window = async <T>(who: Person | Visitor, work: (page: Page) => Promise<T>): Promise<T> => inWindow(who, async (one) => {
      const answer = await work(one.page)
      wrong.push(...one.wrong)
      return answer
    })
    const path = await window(await writer(), async (page) => {
      await goTo(page, `${HOME}/store`)
      await page.locator('[data-find-store]').fill('leave')
      await page.locator('[data-store-shelf="ready"] [data-store-card]').getByRole('link', { name: 'Leave request' }).click()
      await page.locator('[data-store-use]').click()
      await page.getByRole('dialog').getByRole('textbox').first().fill(title)
      await page.keyboard.press('Enter')
      await page.waitForURL(/\/studio\/projects\/[0-9a-f-]{36}$/)
      await page.locator('[data-workflow-canvas]').waitFor()
      return new URL(page.url()).pathname
    })
    const id = path.split('/').at(-1)!
    cleanLater(id)
    const approved = await window(await second(), (page) => approveAll(page, path))
    must(approved > 0, 'nothing on the business map waited for the admin')
    await window(await boss(), (page) => approveAll(page, path))

    const tests = await window(await writer(), async (page) => {
      await goTo(page, `${path}/releases`)
      const run = page.locator('[data-run-tests]'), place = run.getByRole('combobox')
      await place.selectOption({ label: await place.locator('option').filter({ hasText: new RegExp(`${RUNTIME}.*\\b${PROOF}\\b`) }).first().innerText() })
      const started = performance.now()
      await run.getByRole('button').click()
      await page.locator('[data-test-report]').waitFor({ timeout: 270_000 })
      same(await page.locator('[data-test-report]').getAttribute('data-test-report'), 'passed', 'the report on the page')
      await page.locator('[data-release-words="ask"]').fill('Our people ask for their holidays with it.')
      await page.locator('[data-ask-form="real"]').getByRole('button').click()
      await stateOnPage(page, 'asked')
      return performance.now() - started
    })
    await window(await second(), async (page) => {
      await goTo(page, `${path}/releases`)
      await page.locator('[data-open-request] [data-open-release]').click()
      await page.locator('[data-release-words="review"]').fill('I read the flow and the tests.')
      await page.locator('[data-approve]').click()
      await stateOnPage(page, 'approved')
    })
    await alone(async () => {
      const key = await nextKey()
      try {
        await window(await boss(), async (page) => {
          await goTo(page, `${path}/releases?page=key`)
          await page.locator('[data-key-page]').waitFor()
          // where there is a key, the form for another one is folded away
          const another = page.locator('[data-replace-key] > summary')
          if ((await another.count()) > 0) await another.click()
          await page.locator('[data-held-by-choice="customer"]').check()
          await page.locator('[data-set-key]').getByRole('textbox').first().fill(key.name)
          await page.locator('textarea[data-public-key]').fill(key.publicKey)
          await page.locator('[data-set-key] button[type="submit"]').click()
          await page.locator('[data-key-page="customer"]').waitFor()
          await goTo(page, `${path}/releases`)
          await page.locator('[data-open-request] [data-open-release]').click()
          const [loaded] = await Promise.all([page.waitForEvent('download'), page.locator('[data-load-to-sign]').click()])
          await page.locator('[data-signature]').fill(await key.signs(await Bun.file(await loaded.path()).bytes()))
          await page.locator('[data-sign-release]').click()
          await stateOnPage(page, 'published')
        })
      } finally {
        await studioKey()
      }
    })
    const { releases: [signed] } = await (await boss()).take<{ releases: StudioRelease[] }>(await at(id, '/releases'))
    await heardOf(LIVE, signed!.digest)
    const called = `${signed!.package} ${signed!.version}`
    await window(await operator(), async (page) => {
      await goTo(page, `/areas/${LIVE}/releases`)
      await pressInConsole(page, `Install ${called} from Studio`)
      const { installed } = await until('it is installed', async () => { const one = await heardOf(LIVE, signed!.digest); return one.installed && { installed: one.installed } }, 30_000)
      await goTo(page, `/areas/${LIVE}/releases/${installed.id}`)
      await pressInConsole(page, `Activate ${signed!.version}`)
      const box = page.getByRole('dialog')
      await box.getByRole('textbox').first().fill('It passed its tests.')
      await page.waitForTimeout(900)
      await box.getByRole('button', { name: 'Activate now' }).click()
      await box.waitFor({ state: 'detached' })
      must(!(await main(page).innerText()).includes('may not use yet'), 'it says that a system is missing, and it needs none')
    })
    const start = async (page: Page, requestId: string, message: string): Promise<string> => {
      await goTo(page, `/areas/${LIVE}/starts/${signed!.package}.leave.by-hand`)
      await page.getByLabel('Number of the request').fill(requestId)
      await page.getByLabel('The day on which it was written').fill('2027-05-03')
      await page.getByLabel('Days that this person has left').fill('24')
      await page.getByLabel('What the person writes').fill(message)
      await pressInConsole(page, 'Start the run')
      await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/)
      return page.url().split('/').at(-1)!
    }
    const [week, long] = await window(await colleague(), async (page) => {
      const ids = [await start(page, `${title} 1`, 'Hello, I would like to be on holiday from 5 July until 9 July. Thank you, Jo'), await start(page, `${title} 2`, 'Hello, I would like to be on holiday from 2 August until 20 August, we fly to our family. Thank you, Jo')] as const
      await until('the manager is asked', async () => (await look(ids[1])).waitsFor[0], 60_000)
      await goTo(page, `/areas/${LIVE}/inbox/${(await look(ids[1])).waitsFor[0]!.id}`)
      must(/2027-08-02.*2027-08-20|2 August|Aug/i.test(await main(page).innerText()), `the question does not name the days: ${short(await main(page).innerText())}`)
      await main(page).getByRole('radio', { name: 'Yes' }).check()
      await pressInConsole(page, 'Send the answer')
      return ids
    })
    const results = await Promise.all([week, long].map(async (run) => {
      same((await runToEnd(LIVE, run)).state, 'done', 'the run')
      return (await eventsOf(LIVE, run)).findLast(({ event }) => event.type === 'step.finished' && event.output?.result)?.event.output.message as string
    }))
    must(/5 days/.test(results[0]!), `the week: ${results[0]}`)
    must(/manager agrees/.test(results[1]!), `the three weeks: ${results[1]}`)
    same(wrong, [], 'errors in the windows')
    return `tests and request in ${(tests / 1000).toFixed(0)} s. "${results[0]}" "${results[1]}"`
  }, 9.5),
]

export default [...refund, ...byHand] satisfies Scenario[]
