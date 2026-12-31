/**
 * WLK-3 (#2285), with runner containers: the year of a finished product (`specs-journey-change-meeting.e2e.ts`) with an agent in it. The agent
 * is a scripted model: it sorts the places of a changed value, compares requirements that a person changed with their design, changes the
 * documents after a merge, and reads the product a second time after twenty commits. People decide each of these.
 */
import type { Page } from '@playwright/test'
import { answers, askedOf, makesTree, SHOP, TOPICS } from '../../../platform-api/src/specs/recovery/__tests__/shop.ts'
import { saidIn } from '../../../platform-api/test/helpers/branch-prompt.ts'
import { setFlag } from '../support/admin.ts'
import { offeredToolName, type FakeResponder } from '../../../electron/e2e/support/fake-llm-server.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { shareConnection, systemSql } from './support/chat-turns.ts'
import { found } from './support/differences.ts'
import { pageTurn } from './support/design-page-agent.ts'
import { act, places, ticked, valuePanel } from './support/invoice-pages.ts'
import { ARCHIVE, archiveCode, invoiceYear, nothingOld, saysOld, statementOf, YEAR_MEETING, type InvoiceYear } from './support/invoice-year.ts'
import { open, pending, shot, soon, takeOver, valueOf } from './support/invoice-year-steps.ts'
import { promptOf, stepOf, type Body } from './support/scripted-prompt.ts'
import { selectText, storedMarkdown } from './support/spec-editor.ts'
import { clientOf, createProject, expect, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

const EDDIE = 'editor@acme.test'
const byAgent = { timeout: 300_000 }
const fenced = (tag: string, value: unknown) => ({ content: `Done.\n\n\`\`\`${tag}\n${JSON.stringify(value)}\n\`\`\`` })

/** Which places mean the same: rows of an import and suppliers are no money. */
function sameValue(body: Body) {
  const prompt = promptOf(body, '# Specs agent job: is it the same thing?')
  if (prompt === null) return undefined
  const asked = [...prompt.matchAll(/<untrusted_place place="(P\d+)"[^>]*>([\s\S]*?)<\/untrusted_place>/g)]
  return fenced('same-value', { places: asked.map(([, place, sentence]) => (/rows|suppliers/.test(sentence!) ? { place, same: false, why: 'it counts something else' } : { place, same: true, why: 'the same limit' })) })
}
/** The check of the written pages: each rule says what the code does. A check that gets no answer is made again only after two minutes. */
function rulesAgree(body: Body) {
  const prompt = promptOf(body, '# Specs agent job: does each rule say what the code does?')
  if (prompt === null) return undefined
  return fenced('rule-verdicts', { rules: [...prompt.matchAll(/<untrusted_rule rule="(R\d+)"/g)].map(([, rule]) => ({ rule, code_says: 'It does so.', verdict: 'agrees', why: '', needs: null })) })
}
/** Every place it was given that says ten years says seven. */
function sevenYears(body: Body) {
  const prompt = promptOf(body, '# Specs agent job:')
  if (!prompt?.includes('difference-changes')) return undefined
  const given = [...prompt.matchAll(/\[place (\d+)\][^\n]*\n([\s\S]*?)\n\[end of place \1\]/g)]
  return fenced('difference-changes', { places: given.flatMap(([, place, text]) => (/10 years/.test(text!) ? [{ place: Number(place), text: text!.replaceAll('10 years', '7 years') }] : /one email, and nothing else/.test(text!) ? [{ place: Number(place), text: text!.replace('one email, and nothing else', 'an email and a message in the app') }] : [])), left: [] })
}

const home = (page: Page) => page.getByRole('heading', { level: 1, name: 'Home' })

test('a year with an agent: it sorts the places, finds the design that is behind and changes the documents, and nothing changes without a person', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(900_000)
  let year: InvoiceYear | null = null
  /** The line “Requirements and design in step”: it reports what the two say differently. */
  const inStep = (body: Body) => {
    if (!year || promptOf(body, 'Check whether the requirements and the design of the document') === null) return undefined
    const report = offeredToolName(body, /report_difference$/)
    if (stepOf(body) > 0 || !report) return { content: 'One difference. The other requirements are in step.' }
    const documents = [
      { document: year.documents.remind, quote: 'WHEN an invoice waits for 3 days, THE SYSTEM SHALL remind the approver by email and in the app.', place: '1.1' },
      { document: year.documents.remindDesign, quote: 'It sends the approver one email, and nothing else.' },
    ]
    return { toolCalls: [{ name: report, arguments: { project: year.key, question: 'How is an approver reminded?', documents, opinion: { side: 'unsure', reason: 'The requirement was changed after the design was written.' } } }] }
  }
  const answer: FakeResponder = (body) => sameValue(body as Body) ?? sevenYears(body as Body) ?? inStep(body as Body)
  const model = await scriptedModel(answer, { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  for (const person of [team.owner, ...Object.values(team.people)]) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  await shareConnection(team, model)
  year = await invoiceYear(team, fakeGithub, { [EDDIE]: 'admin' })
  const { page } = team.people[EDDIE]!
  await page.setViewportSize({ width: 1440, height: 900 })
  page.setDefaultTimeout(20_000)

  await test.step('a meeting raises the limit: the agent has sorted the places, and one press changes those that mean the same', async () => {
    await takeOver(year!, page, YEAR_MEETING, statementOf)
    await open(page, year!, 'approve')
    await page.getByRole('button', { name: 'Accept all' }).click()
    await valueOf(page, '5,000 euros is now 10,000 euros')
    await expect(valuePanel(page).locator('[data-value-places]')).toHaveAttribute('aria-busy', 'false', byAgent)
    await expect(places(page).filter({ hasText: 'At most 5,000 rows' })).toHaveAttribute('data-means', 'other', byAgent)
    await shot(page, 'agent-places')
    await expect(ticked(page)).toHaveCount(7)
    await act(page, 'change').click()
    await expect.poll(() => year!.text('limits'), soon).toContain('EUR 10.000')
    await nothingOld(year!, ['5,000', '5.000', 'five thousand'])
  })

  await test.step('a person changes a rule: the home offers to compare it with its design, tried once', async () => {
    await open(page, year!, 'remind')
    await selectText(page, 'by email')
    await page.keyboard.type('by email and in the app')
    await expect.poll(() => year!.text('remind'), soon).toContain('by email and in the app')
    const url = specsPaths.project(team.orgSlug, year!.key)
    // the server knows that the person was there: their first ten minutes begin with it
    const known = page.waitForResponse((r) => r.url().endsWith('/automation-offers') && (r.ok() || r.status() === 304))
    await openShown(page, team, url, home(page))
    await known
    await systemSql([`update automation_offer_views set since = since - interval '25 hours', offered_at = offered_at - interval '25 hours' where org_id = '${team.orgId}'`])
    await reloadShown(page, team, page.locator('[data-offer="design"]'))
    await shot(page, 'agent-offer')
    await page.locator('[data-offer="design"] [data-offer-press="try"]').click()
    await expect(page.locator('[data-offer-outcome="design"]')).toHaveAttribute('data-offer-state', 'done', byAgent)
    await shot(page, 'agent-offer-done')
  })

  await test.step('a person says that the requirement is right, and the agent suggests the change of the design', async () => {
    await openShown(page, team, `/o/${team.orgSlug}/specs/${year!.key}/differences/1`, page.locator('[data-difference-press]').first())
    await shot(page, 'agent-difference')
    await page.locator('[data-difference-press]').first().click()
    await expect(page.locator('[data-difference-changes="written"]')).toBeVisible(byAgent)
    await shot(page, 'agent-difference-changes')
    expect(await year!.text('remindDesign')).toContain('one email, and nothing else')
    await open(page, year!, 'remindDesign')
    await page.getByRole('button', { name: /^Accept/ }).first().click()
    await expect.poll(() => year!.text('remindDesign'), soon).toContain('an email and a message in the app')
    // what was said about it stays, as a comment that is done
    expect((await saysOld(year!, 'one email')).filter((hit) => hit.tab !== 'comments')).toEqual([])
  })

  await test.step('a merge changes the code, the code is right, and the agent suggests it in both documents', async () => {
    await year!.push({ [ARCHIVE]: archiveCode(7) }, 'Smaller archive')
    await found(year!, [
      { question: 'How long is an invoice kept?', passages: [{ documentId: year!.documents.keep, anchor: '1.1', says: 'THE SYSTEM SHALL keep an invoice for 10 years.', value: '10 years' }, { documentId: year!.documents.keepDesign, anchor: 'Archive job', says: 'The archive job deletes an invoice after 10 years.', value: '10 years' }], code: [{ path: ARCHIVE, text: archiveCode(7), line: 'export const KEEP_YEARS = 7', value: '7 years' }] },
    ], { number: 32, title: 'Smaller archive', author: 'eddie-editor' })
    await openShown(page, team, `/o/${team.orgSlug}/specs/${year!.key}/differences/2`, page.locator('[data-difference-press]').first())
    await page.locator('[data-difference-press="text_wrong"]').first().click()
    await expect(page.locator('[data-difference-changes="written"]')).toBeVisible(byAgent)
    for (const name of ['keep', 'keepDesign'] as const) {
      expect(await year!.text(name)).toContain('10 years')
      expect(await pending(year!, name)).toHaveLength(1)
      await open(page, year!, name)
      await page.getByRole('button', { name: /^Accept/ }).first().click()
      await expect.poll(() => year!.text(name), soon).toContain('7 years')
    }
    await expect.poll(async () => (await clientOf(team).call('specs.differences.get', { params: { ...year!.params, number: 2 } })).state, { timeout: 60_000 }).toBe('gone')
    expect((await saysOld(year!, '10 years')).filter((hit) => hit.tab !== 'comments')).toEqual([])
  })
})

const SERVICE = SHOP['octo-org/shop-service']
const REVIEWS = 'src/catalogue/reviews.ts'
const NEW = 'Reviews of a product'
const PAYING = 'Paying an order'
const BEFORE = ['Finding a product', 'Ordering', PAYING, 'Returning an order']
/** The code that a page of the shop is written from. */
const filesOf = (title: string) => Object.entries(SERVICE).filter(([path]) => !path.includes('.test.') && TOPICS.find((t) => t.name === title)?.file.test(path))

test('a second run after twenty commits writes what is new, and leaves alone what is there', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(900_000)
  /** The titles of the pages that an agent was asked to write, for each answer. */
  const asked: string[][] = []
  const project = { key: 'AGN' }
  let isSecond = false
  /** Proposes the page and the design of each feature that its prompt names. */
  const branch = (body: Body) => {
    const prompt = promptOf(body, '## This answer writes one branch of the tree of a long run')
    if (prompt === null) return undefined
    const [skill, propose] = [offeredToolName(body, /read_skill$/), offeredToolName(body, /propose_document$/)]
    const left = saidIn(prompt).left.filter((p) => p.kind === 'feature')
    if (stepOf(body) > 1 || !skill || !propose) return { content: 'Written.' }
    if (stepOf(body) === 0) {
      asked.push(left.map((p) => p.title))
      return { toolCalls: [{ name: skill, arguments: { project: project.key, skill: 'requirements-writing-rules' } }] }
    }
    return {
      toolCalls: left.map((p) => ({
        name: propose,
        arguments: {
          type: 'feature',
          title: p.title,
          summary: `What a customer does: ${p.title}`,
          markdown: `## Overview\n\nCustomers do this: ${p.title}.\n\n## Requirements\n\n- REQ-${p.code}-001: The shop does what a customer asks for in "${p.title}".\n`,
          states: [{ rule: `REQ-${p.code}-001`, state: 'concluded', reason: 'The code does it.' }],
          evidence: filesOf(p.title).map(([path, text]) => ({ rule: `REQ-${p.code}-001`, path, lineFrom: 2, quote: text.split('\n')[1] })),
        },
      })),
    }
  }
  /** The second time it cuts the payments otherwise, and does not see that a page tells of them. */
  const cutsAnew = (prompt: string): string | null => {
    const step = askedOf(prompt)
    return isSecond && step.step === 'tree' ? makesTree({ ...step, pages: step.pages.filter((p) => p.name !== PAYING) }, { 'ORD-PAY': { name: 'Charging a card' } }) : null
  }
  const reader = (body: Body) => {
    const prompt = promptOf(body, '# Specs agent job: ')
    const content = prompt === null ? '' : (cutsAnew(prompt) ?? answers({ prompt }, 0))
    return content === '' ? undefined : { content }
  }
  const model = await scriptedModel((raw) => {
    const body = raw as Body
    if (JSON.stringify(body.messages ?? []).includes('This answer completes the map of the system')) return { content: 'Looked.\n\n```json\n{ "parts": [] }\n```' }
    return branch(body) ?? pageTurn(body, project.key) ?? rulesAgree(body) ?? reader(body)
  }, { reply: 'ok' })
  const team = await specsTeam(browser, [])
  team.owner.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  await shareConnection(team, model)
  const { id: projectId } = await createProject(team, { key: project.key, name: 'Shop' })
  const params = { orgId: team.orgId, projectId }
  const client = clientOf(team)
  const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
  const { [REVIEWS]: reviews, ...before } = SERVICE
  await fakeGithub.pushCommit(repository!.fullName, before, 'The shop', { replace: true })
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository!.id } })
  const { page } = team.owner
  await page.setViewportSize({ width: 1440, height: 900 })
  const home = `${specsPaths.project(team.orgSlug, project.key)}/recovery`

  /** A run from its start to its end, approved by a person who looks at its tree. */
  const run = async (name: string, look: (built: number) => Promise<void>) => {
    isSecond = name === 'second'
    const { id } = await client.call('specs.recovery.create', { params, body: { filesPerArea: 200, budgetUsd: 50 } })
    await expect.poll(async () => (await client.call('specs.recovery.get', { params: { ...params, runId: id } })).state, { timeout: 300_000, message: 'the product is read' }).toBe('planned')
    await openShown(page, team, `${home}?run=${id}`, page.locator('[data-tree-approve]'))
    await shot(page, `${name}-tree`)
    await look(await page.locator('[data-tree-built]').count())
    await page.locator('[data-tree-approve]').press('Enter')
    await expect.poll(async () => (await client.call('specs.recovery.get', { params: { ...params, runId: id } })).state, { timeout: 480_000, message: 'the run is over' }).toBe('done')
    await reloadShown(page, team, page.locator(`[data-recovery-run="${id}"]`))
    await shot(page, `${name}-done`)
    return id
  }
  const allPages = async () => (await Promise.all((['feature', 'system_design'] as const).map(async (kind) => (await client.call('specs.projectDocs.list', { params, query: { kind } })).items))).flat()
  const texts = async () => Object.fromEntries(await Promise.all((await allPages()).map(async (d) => [d.title, await storedMarkdown(team, d.id)] as const)))
  /** What a run wrote, as the page says it to who takes it over: the titles, one after another, each accepted. */
  const accept = async (runId: string): Promise<string[]> => {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/take-over?run=${runId}`, page.locator('[data-take-over-list]'))
    await page.locator('[data-take-over-read]').click()
    const titles: string[] = []
    for (;;) {
      const here = page.locator('[data-page-open][data-page-state="waits"]')
      if (await here.waitFor({ timeout: 10_000 }).then(() => false, () => true)) return titles
      titles.push(await here.locator('> header h2').innerText())
      const key = await here.getAttribute('data-page-open')
      await page.locator('[data-page-accept]').click()
      await expect(page.locator(`[data-page-open="${key}"][data-page-state="waits"]`)).toHaveCount(0, { timeout: 60_000 })
    }
  }

  await test.step('the first run writes all of the product, and a person takes it over', async () => {
    const id = await run('first', async (built) => expect(built).toBe(0))
    expect(asked.flat().toSorted()).toEqual(BEFORE)
    const taken = await accept(id)
    expect(taken).toEqual(expect.arrayContaining(BEFORE.flatMap((title) => [title, `${title} design`])))
  })
  const written = await texts()
  expect(Object.keys(written)).toEqual(expect.arrayContaining(BEFORE.flatMap((title) => [title, `${title} design`])))

  await test.step('twenty commits later', async () => {
    for (let n = 1; n < 20; n++) await fakeGithub.pushCommit(repository!.fullName, { 'src/catalogue/search.ts': `${before['src/catalogue/search.ts']}// change ${n}\n` }, `Search, step ${n}`)
    await fakeGithub.pushCommit(repository!.fullName, { [REVIEWS]: reviews }, 'Customers write a review')
  })

  await test.step('the second run finds one feature that no page describes, and writes this one only', async () => {
    asked.length = 0
    const second = await run('second', async (built) => {
      expect(built).toBeGreaterThan(0)
      // the reader cut the payments anew: the program saw that a page tells of this code already
      const left = page.locator('[data-tree-left]')
      await expect(left).toHaveCount(1)
      await expect(left).toContainText(`Charging a card: written already. Its code did not change since the last run, and these pages tell of it: ${PAYING}.`)
      await expect(left.locator('[data-tree-take-back]')).toBeVisible()
    })
    expect(asked).toEqual([[NEW]])
    expect(await texts()).toEqual(written)
    expect(await accept(second)).toEqual([NEW, `${NEW} design`])
    const now = await texts()
    expect(Object.keys(now).filter((title) => !(title in written)).toSorted()).toEqual([NEW, `${NEW} design`])
    expect(now).toMatchObject(written)
  })
})
