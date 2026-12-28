/**
 * What asks an agent of another platform (OPN-3) goes through every place of a project where a file is changed, on the local stack with the
 * made-up GitHub: the canvas, the text, the comparison of two versions, and the folder in Git and back. The comments of the file stay.
 */
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { ByHand } from './support/by-hand.ts'
import { bar, codePath, cursorBehind, filesOf, saved, text } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { leaveStudio, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const READ = 'ontology/reads/get-shipment.yaml'
/** A push has a minute; two on a machine with other tests beside it. */
const A_WHILE = { timeout: 60_000 }

test('who answers a question back, what is asked and which skill it was: canvas, text, comparison, Git and back', async ({ page, org, fakeGithub }) => {
  test.slow()
  const files = example('parcels')
  const project = await makeProject(page.request, org, 'Parcels', files)
  const before = files.find(({ path }) => path === READ)!.content
  const now = async () => (await filesOf(page, org, project)).files.get(READ)!
  const answers = page.locator('[data-field="call.asks_back"] select')
  const change = (field: string) => page.locator(`[data-change="${field}.changed"]`)

  // The canvas
  await page.goto(projectPath(org, project))
  const hand = new ByHand(page, new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)])))
  await hand.open('reads', 'get-shipment')
  await expect(answers).toHaveValue('nobody')
  await answers.selectOption('person')
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
  const inCanvas = before.replace('asks_back: nobody', 'asks_back: person')
  expect(await now(), 'the comment beside it stays').toBe(inCanvas)

  // The text
  const second = (await filesOf(page, org, project)).version
  await page.goto(codePath(org, project, READ))
  await expect(text(page, READ)).toContainText('asks_back: person')
  await cursorBehind(page, READ, 'title:')
  await page.keyboard.type(' today')
  await bar(page).getByRole('button').first().click()
  await saved(page, second + 1)

  // Another digest comes from Git, beside the folder that Studio wrote
  const { repositories: [repository] } = await fakeGithub.installApp(org)
  const params = { orgId: org.id, projectId: project.id }
  const folder = 'agents/parcels'
  await platformClient(page.request).call('studio.git.connect', { params, body: { repositoryId: repository!.id, folder } })
  const inGit = async () => (await fakeGithub.readFiles(repository!.fullName, 'main'))[`${folder}/${READ}`]
  await expect.poll(inGit, A_WHILE).toBe(await now())
  const digest = `sha256:${'0123456789abcdef'.repeat(4)}`
  const pushed = (await now()).replace(/digest: sha256:[0-9a-f]{64}/, `digest: ${digest}`)
  expect(pushed).not.toBe(await now())
  await fakeGithub.pushCommit(repository!.fullName, { [`${folder}/${READ}`]: pushed }, 'Look at the skill again')
  await fakeGithub.sendWebhook('push', undefined, { repo: repository!.fullName })
  await expect.poll(async () => await now(), A_WHILE).toBe(pushed)

  // The comparison says all three, and the canvas has what came back
  const { version } = await filesOf(page, org, project)
  await page.goto(`${projectPath(org, project)}/versions?${new URLSearchParams({ from: '1', to: String(version) })}`)
  await expect(change('agent_call.asks_back')).toContainText('a person')
  await expect(change('agent_call.digest')).toContainText('The card of the other agent says something else than before')
  await expect(page.locator('[data-sentence]')).toHaveCount(3)
  await page.goto(projectPath(org, project))
  await hand.open('reads', 'get-shipment')
  await expect(answers).toHaveValue('person')
  await expect(page.locator('[data-field="call.digest"] :is(input, textarea)').first()).toHaveValue(digest)
})
