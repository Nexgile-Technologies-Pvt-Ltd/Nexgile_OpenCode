/**
 * What a person hears who does not see the pages of Cowork (#2305): what waits in "All work" and its answer, a group, a weakness that somebody
 * answers, an incident and its draft, a question about a pull request and its approval, and a secret of one's own. With the keyboard alone, in
 * Chromium and Firefox, with Orca.
 */
import type { Page } from '@playwright/test'
import { said, saidSince } from '../../../agent-console/e2e/by-ear/said.ts'
import { setFlag } from '../support/admin.ts'
import { allAwake, asking, onlyOf, takesAnswers, tellWork } from '../support/all-work.ts'
import { budgetsOn } from '../support/budgets.ts'
import { connectRepositories, COOKIE, sarifOf, setFindings, SQL, takeIn } from '../support/code-findings.ts'
import { expect, test } from '../support/fixtures.ts'
import { agentOf, incidentWorld, madeUpIncidents, reportOf, setIncidents } from '../support/incidents.ts'
import { GITHUB_ACCOUNTS, unlinkGithub } from '../support/git-accounts.ts'
import { madeUpWorkspaces } from '../support/made-up-workspaces.ts'
import { turnOwnSecretsOn } from '../support/own-secrets.ts'
import { connectShops, fillShop, letPeopleWriteAsThemselves, linkMyGithub, openChange, setPullRequests, shareExplainer } from '../support/pull-requests.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { allowFakeGithubFavicon } from '../support/workspace.ts'
import { open, press } from './support.ts'

/** What Orca says after it, until it is silent, as one text. */
async function heard(what: string, act: () => Promise<unknown>): Promise<string> {
  await saidSince(0)
  const from = said().length
  await act()
  await expect.poll(() => said().length, { message: `Orca says something after: ${what}`, timeout: 10_000 }).toBeGreaterThan(from)
  const all = (await saidSince(from)).join(' | ')
  console.log(`${what}: ${all}`)
  return all
}
const key = (page: Page, name: string) => () => page.keyboard.press(name)

test('what waits for an answer, and the answer', async ({ page: first, org }) => {
  await setFlag('cloud.handoff', '--allow-org', org.slug)
  await onlyOf(first, org)
  const [shop] = await madeUpWorkspaces(org, org.owner.userId, ['shop-demo'])
  await tellWork(org, shop!.id, [
    asking('t1', 'Export in the time zone of the shop', 'Should old exports be made again?', ['No, only new ones', 'Yes']),
    asking('t2', 'Night colours', 'Which colour should the till have at night?'),
  ])
  await allAwake(first, org)
  await takesAnswers(first)
  const page = await open(first, `/o/${org.slug}/agents/work`)
  await takesAnswers(page)
  await expect(page.getByTestId('all-work-chip-waits')).toHaveText(/2$/)

  // the key goes to the next that waits: what is asked is heard together with the first answer
  const question = await heard('the next that waits', key(page, 'Control+j'))
  expect(question).toMatch(/Should old exports be made again\?|Which colour should the till have at night\?/)
  const choice = page.getByTestId('all-work-choice').filter({ hasText: 'No, only new ones' })
  if (!question.includes('old exports')) expect(await heard('the one after it', key(page, 'Control+j'))).toContain('Should old exports be made again?')
  await expect(choice).toBeFocused()
  await press(page, choice, en('allWork.answered.taken'))
  await setFlag('cloud.handoff', '--remove-allow-org', org.slug)
})

test('a group, and who is in it', async ({ page: first, org, addMember }) => {
  const words = (name: string, values?: Record<string, string | number>) => en(`web.groups.${name}`, values)
  await addMember(org, 'member@acme.test', 'editor')
  await budgetsOn(org)
  const page = await open(first, `/o/${org.slug}/settings/groups`)
  const form = page.locator('dialog[data-settings-dialog="group-form"]')
  await expect(page.locator('[data-group-new]')).toBeVisible()
  await page.locator('[data-group-new]').focus()
  expect(await heard('a new group', key(page, 'Enter'))).toContain(words('form.name'))
  // without a name: what is missing is heard at the field that takes the focus
  await form.locator('[data-group-save]').focus()
  expect(await heard('without a name', key(page, 'Enter'))).toContain(words('problem.name'))
  await form.locator('[data-group-name]').fill('Mobile team')
  await press(page, form.locator('[data-group-save]'), words('said.made', { group: 'Mobile team' }))
  const adding = page.locator('dialog[data-settings-dialog="group-add"]')
  await page.locator('[data-group-add]').focus()
  expect(await heard('add people', key(page, 'Enter'))).toContain(words('add.search'))
  await adding.getByRole('searchbox').fill('member@acme')
  await expect(adding.getByRole('checkbox')).toHaveCount(1)
  await adding.getByRole('checkbox').focus()
  expect(await heard('the person is chosen', key(page, 'Space'))).toMatch(/checked/)
  await press(page, adding.locator('[data-group-add-confirm]'), /Mia/)
})

test('a weakness that somebody answers', async ({ page: first, org }) => {
  const words = (name: string, values?: Record<string, string | number>) => en(`web.security.${name}`, values)
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  await setFindings(first.request, org, true)
  const { ids } = await connectRepositories(first.request, org, ['order-service'])
  await takeIn(first.request, org, ids[0]!, sarifOf([SQL, COOKIE]))
  const page = await open(first, `/o/${org.slug}/agents/security`)
  await expect(page.locator('[data-finding]')).toHaveCount(2)
  await press(page, page.locator('[data-step="confirmed"]'), words('say.done_one', { number: 1, state: words('state.confirmed') }))
  const link = page.locator('[data-finding]').filter({ hasText: COOKIE.title }).getByRole('link')
  await link.focus()
  // the place goes to the title of what was opened
  expect(await heard('the next weakness', key(page, 'Enter'))).toContain(COOKIE.title)
  await page.locator('[data-step="not_a_problem"]').focus()
  await heard('it is no problem', key(page, 'Enter'))
  const dialog = page.getByRole('dialog')
  await dialog.locator('[data-save]').focus()
  expect(await heard('without a reason', key(page, 'Enter'))).toContain(words('say.whyMissing'))
  await dialog.locator('[data-reason]').fill('Only our own script reads it.')
  await press(page, dialog.locator('[data-save]'), words('say.done_one', { number: 1, state: words('state.not_a_problem') }))
  await setFindings(first.request, org, false)
  await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
})

test('an incident and its draft', async ({ page: first, org }) => {
  const words = (name: string, values?: Record<string, string | number>) => en(`web.incidents.${name}`, values)
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  await setIncidents(first.request, org, true)
  const world = await incidentWorld(first.request, org)
  const { id: agentId } = await agentOf(first.request, world, { severities: ['critical'] })
  const [id] = await madeUpIncidents(world, agentId, [{ title: 'Checkout answers 500 since 3:02', times: 38, report: reportOf(world), events: [{ kind: 'begun', at: 4 }, { kind: 'report', at: 7 }] }])
  const page = await open(first, `/o/${org.slug}/agents/incidents/${id}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Checkout answers 500 since 3:02')
  await page.locator('[data-make-draft]').focus()
  await heard('a draft', key(page, 'Enter'))
  const draft = page.locator('[data-draft-text]')
  await expect(draft).toHaveValue(/#209/)
  await draft.fill(`${await draft.inputValue()}\nWe raised the limit at 3:20.`)
  await press(page, page.locator('[data-save-draft]'), words('draft.saved'))
  await setIncidents(first.request, org, false)
  await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
})

test('a secret of one\'s own', async ({ page: first, org }) => {
  const words = (name: string, values?: Record<string, string | number>) => en(`web.ownSecrets.${name}`, values)
  await turnOwnSecretsOn(org)
  const page = await open(first, `/account/secrets?org=${org.id}`)
  await expect(page.locator('[data-own-secrets="ready"]')).toBeVisible()
  const dialog = page.locator('dialog[data-settings-dialog="own-secret"]')
  await page.locator('[data-own-secrets-add]').focus()
  await heard('add a secret', key(page, 'Enter'))
  expect(await heard('without a name', key(page, 'Enter'))).toContain(en('web.settings.secrets.nameRequired'))
  await dialog.locator('[data-own-secret-field="name"]').fill('MY_NPM_TOKEN')
  await dialog.locator('[data-own-secret-field="value"]').fill(`made-up-${Date.now()}`)
  await press(page, dialog.locator('[data-own-secret-save]'), words('added', { name: 'MY_NPM_TOKEN' }))
  await turnOwnSecretsOn(org, false)
})

test.describe('a pull request', () => {
  test.use({ hasForItself: GITHUB_ACCOUNTS })

  test('a question about it, and its approval', async ({ page: first, org, fakeGithub, consoleGuard, requestGuard }) => {
    const words = (name: string, values?: Record<string, string | number>) => en(`web.pullRequests.${name}`, values)
    allowFakeGithubFavicon(consoleGuard)
    requestGuard.allow(new URL(stack.fakeGithub).origin)
    await setPullRequests(first.request, org, true)
    await letPeopleWriteAsThemselves(org, first.request)
    await shareExplainer(org)
    const [shop] = await connectShops(org, fakeGithub)
    await fillShop(fakeGithub, shop!)
    const number = await openChange(fakeGithub, shop!, { author: 'acme-editor' })
    await linkMyGithub(first, org, 'acme-owner')
    const page = await open(first, `/o/${org.slug}/agents/pull-requests/${shop!.id}/${number}`)
    await expect(page.locator('[data-decide-note]')).toBeVisible()
    // the answer is heard without a search for it
    await page.locator('[data-ask-field]').fill('Is the invoice rounded in the same way?')
    await saidSince(0)
    const from = said().length
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-answered]')).toHaveCount(1, { timeout: 40_000 })
    const answer = (await saidSince(from)).join(' | ')
    console.log(`the question is answered: ${answer}`)
    const begins = (await page.locator('[data-answered]').innerText()).split('\n')[0]!.replace(/\s+/g, ' ').slice(0, 30)
    expect(answer, `all of the answer, which begins with "${begins}"`).toContain(begins)
    await press(page, page.locator('[data-decision="approve"]'), words('decide.sent.approve', { host: 'GitHub', when: 'now' }))
    await unlinkGithub(first)
    await setFlag('cloud.person_commits', '--remove-allow-org', org.slug)
    await setPullRequests(first.request, org, false)
  })
})
