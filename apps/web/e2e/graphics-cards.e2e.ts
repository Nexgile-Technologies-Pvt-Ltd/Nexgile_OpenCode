/**
 * MCH-10's size with a graphics card (docs/cloud/own-machines.md, "Graphics cards") in the browser.
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`; skips without them) this computer is a machine with a made-up card (apps/own-machine/test/made-up-card.ts): the
 * page says of each card whether workspaces get it, a new workspace of that size goes there by itself, its terminal finds the card and the driver's library, a second one
 * is refused while the first runs, and may come once that one is stopped. The size has 80 GB of disk, so this needs as much free. On any stack, with the platform's answers put in: where the
 * size is offered and what it says, what stands in the way, and axe at 1440 and 390 px.
 */
import { execFileSync } from 'node:child_process'
import { statfsSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { RESOURCE_CLASS_SIZES, type GraphicsCardKind, type WorkspacePlaces } from '@nexgile/platform-client'
import { CARD_ANSWERS, CARD_KIND, CARD_PROGRAM, CARD_SAYS, MadeUpCards } from '../../own-machine/test/made-up-card.ts'
import { GPU, id, withCards } from '../src/settings/__tests__/machines-fixtures'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { OwnMachine } from './support/machine.ts'
import { ago, answerWith, FLAG, m, machinesPage, picture, place, placesAre, placeSelect, row } from './support/machines-page.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { openTerminal } from './support/terminal.ts'
import { asOwner, createSettledWorkspace, deleteWorkspaces, trustRepositories } from './support/workspace.ts'

const CLOUD_FLAG = 'cloud.gpu_size'
const { diskGiB } = RESOURCE_CLASS_SIZES.gpu
const GIB = 1024 ** 3
const sizeSelect = (page: Page) => page.getByLabel(en('cloud.workspace.size.label'), { exact: true })
/** The line of the size in the list, "" where it is not offered. */
const offered = (page: Page) => sizeSelect(page).locator('option[value="gpu"]')
const says = (card: string, disk = true) => `With a graphics card: 4 CPUs, 12 GB of memory, ${disk ? `${diskGiB} GB of disk, ` : ''}${card}`

function freeGiB(): number {
  const folder = execFileSync('docker', ['info', '--format', '{{.DockerRootDir}}'], { encoding: 'utf8' }).trim()
  const { bavail, bsize } = statfsSync(folder)
  return (bavail * bsize) / GIB
}

test.describe('with a real machine', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)

  test('a workspace gets the card of the machine, its terminal finds the driver, and the next one has to wait for it', async ({ page, org, fakeGithub, consoleGuard }) => {
    test.skip(freeGiB() < diskGiB + 5, `the size with a graphics card needs ${diskGiB} GB of free disk`)
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await setFlag(FLAG, '--allow-org', org.slug)
    const cards = new MadeUpCards(process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev')
    const machine = await OwnMachine.make({
      server: stack.web, name: 'gpu-lab',
      graphics: { devices: [{ device: `${CARD_KIND}=open`, name: 'Card for tests', memoryGiB: 24 }, `${CARD_KIND}=root`], libraries: { image: cards.librariesImage, folder: cards.librariesFolder } },
    })
    const create = async () => {
      await page.goto(`/o/${org.slug}/agents/new`)
      await page.getByRole('checkbox', { name: repositories[0]!.fullName }).check({ timeout: 20_000 })
      await expect(offered(page)).toHaveText(says('Card for tests (24 GB)'))
      await sizeSelect(page).selectOption('gpu')
      // our cloud has none: the place follows the size
      await expect(placeSelect(page)).toHaveValue('own_machines')
    }
    try {
      const why = await cards.make()
      test.skip(why !== null, why ?? '')
      const { key } = await asOwner(org, client => client.call('machines.keys.create', { params: { orgId: org.id }, body: {} }))
      expect(await machine.type('pair', key, '--no-service')).toContain('2 graphics cards')
      machine.start()

      // 1. The page of the machine
      await page.goto(machinesPage(org))
      await expect(row(page, 'gpu-lab').locator('[data-machine-state]')).toHaveText(m('state.works'), { timeout: 60_000 })
      await row(page, 'gpu-lab').locator('[data-machine-open]').click()
      await expect(page.locator('[data-machine-card="ready"]')).toHaveText(['Card for tests (24 GB)'], { timeout: 60_000 })
      await expect(page.locator('[data-machine-card="problem"]')).toContainText('Only root of this machine may open /dev/nvidia2')
      await expectNoSeriousViolations(page)
      await picture(page, 'cards-machine', true)

      // 2. A new workspace with the card
      await create()
      await expect(page.getByRole('button', { name: en('cloud.newWorkspace.create') })).toBeEnabled()
      await sizeSelect(page).scrollIntoViewIfNeeded()
      await picture(page, 'cards-new-workspace')
      await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
      await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
      const workspaceId = page.url().split('/').at(-1)!
      await expect(page.locator('[data-runs-on="works"]')).toContainText('gpu-lab')
      await loadUntilShown(page, async () => {}, page.getByRole('button', { name: en('cloud.ai.skipForNow') }), { guard: consoleGuard, timeout: 240_000 })
      await page.getByRole('button', { name: en('cloud.ai.skipForNow') }).click()
      await trustRepositories(page)

      // 3. Its terminal has the card, the program of the driver, and the libraries
      const terminal = await openTerminal(page)
      await terminal.run('clear; ls /dev/nvidia*; cardtest-smi', CARD_SAYS)
      await terminal.run(`clear; ${CARD_PROGRAM}`, new RegExp(`^${CARD_ANSWERS}$`, 'm'))
      await picture(page, 'cards-terminal')

      // 4. The card is taken
      consoleGuard.allow(/status of 409/)
      await create()
      await expect(page.getByText(place('problem.full'))).toBeVisible()
      await expect(page.getByRole('button', { name: en('cloud.newWorkspace.create') })).toBeDisabled()

      // 5. It stops: the card is free again
      await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId } }))
      await create()
      await expect(page.getByRole('button', { name: en('cloud.newWorkspace.create') })).toBeEnabled({ timeout: 60_000 })
    } finally {
      await deleteWorkspaces(org).catch(() => {})
      await machine.remove()
      await cards.remove()
      await setFlag(FLAG, '--remove-allow-org', org.slug)
    }
  })
})

test.describe('with the answers put in', () => {
  const [large, small]: [GraphicsCardKind, GraphicsCardKind] = [{ name: 'NVIDIA RTX PRO 6000', memoryMiB: 98_304 }, { name: 'NVIDIA T4', memoryMiB: 16_384 }]
  type Place = WorkspacePlaces['items'][number]
  const cloudWith = (cards: GraphicsCardKind[], over: Partial<Place> = {}): Place => ({ kind: 'cloud', problem: null, isUsual: true, cards, ...over })
  const own = (cards: GraphicsCardKind[], over: Partial<Place> = {}): Place => ({ kind: 'own_machines', problem: null, isUsual: false, cards, ...over })
  const answer = (...items: Place[]): WorkspacePlaces => ({ items, rule: null, conflict: null })
  const newWorkspace = async (page: Page, org: TestOrg, repository: string) => {
    await page.goto(`/o/${org.slug}/agents/new`)
    await page.getByRole('checkbox', { name: repository }).check({ timeout: 20_000 })
  }

  test('the page of a machine says of each card why no workspace gets it, on a computer and on a phone', async ({ page, org }) => {
    await setFlag(FLAG, '--allow-org', org.slug)
    const problem = 'Docker does not know this card yet. It needs Docker 28.3 and the NVIDIA Container Toolkit 1.18, or later ones: https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/cdi-support.html'
    const cards = [{ ...GPU, problem: null }, { ...GPU, name: 'Card with a name that is as long as the maker of it liked, and then some more of it', problem }]
    await answerWith(page, org, { items: [withCards(cards, { id: id(2), name: 'gpu-lab', lastSeenAt: ago(0) })] })
    await page.goto(machinesPage(org))
    await row(page, 'gpu-lab').locator('[data-machine-open]').click()
    await expect(page.locator('[data-machine-card="ready"]')).toHaveText('RTX 6000 (48 GB)')
    await expect(page.locator('[data-machine-card="problem"]')).toContainText(`${m('fact.cardProblem')}${problem}`)
    await expectNoSeriousViolations(page)
    await picture(page, 'cards-problem', true)
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await sideways(page), `${width} px`).toEqual([])
    }
    await expectNoSeriousViolations(page)
    await picture(page, 'cards-problem-phone', true)
  })

  test('a new workspace: the size says which card there is, the place follows it, and what cannot be had is said before anybody presses', async ({ page, org, fakeGithub, consoleGuard }) => {
    consoleGuard.allow(/status of 40[29]/)
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await setFlag(FLAG, '--allow-org', org.slug)
    await page.setViewportSize({ width: 1440, height: 1200 })
    const forSize: Record<string, WorkspacePlaces> = {
      small: answer(cloudWith([]), own([large, small])),
      gpu: answer(cloudWith([], { problem: 'no_card', isUsual: false }), own([large, small], { isUsual: true })),
    }
    const asked = await placesAre(page, org, query => forSize[query.get('size') ?? '']!, route => route.fulfill({ status: 402, json: { error: { code: 'quota_exceeded', message: 'x', requestId: 'r', details: { limitKey: 'runner.resource_classes', limit: ['small'], used: 0, resetsAt: null } } } }))
    await newWorkspace(page, org, repositories[0]!.fullName)
    const create = page.getByRole('button', { name: en('cloud.newWorkspace.create') })
    await expect(placeSelect(page)).toHaveValue('cloud')
    // our cloud has none, so the line says what the other places have
    await expect(offered(page)).toHaveText(says('NVIDIA RTX PRO 6000 (96 GB) or NVIDIA T4 (16 GB)'))
    await sizeSelect(page).selectOption('gpu')
    await expect(placeSelect(page)).toHaveValue('own_machines')
    await expect(create).toBeEnabled()
    await expectNoSeriousViolations(page)
    await picture(page, 'cards-new-workspace-answers', true)

    // somebody who wants it in our cloud all the same
    await placeSelect(page).selectOption('cloud')
    await expect(page.getByText(place('problem.noCard'))).toBeVisible()
    await expect(placeSelect(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(create).toBeDisabled()
    await sizeSelect(page).selectOption('small')
    await expect(create).toBeEnabled()

    // the plan has not the size: it says so, and choosing another one takes the words away
    forSize.gpu = answer(cloudWith([small]))
    await sizeSelect(page).selectOption('gpu')
    await expect(placeSelect(page)).toHaveCount(0)
    await expect(offered(page)).toHaveText(says('NVIDIA T4 (16 GB)'))
    await create.click()
    await expect(page.getByText(en('cloud.agents.quota.size'))).toBeVisible()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ resourceClass: 'gpu' })

    // the last card goes while the form is open
    forSize.gpu = answer(cloudWith([], { problem: 'no_card' }))
    await sizeSelect(page).selectOption('small')
    await sizeSelect(page).selectOption('gpu')
    await expect(page.getByText(en('cloud.workspace.size.noCard'))).toBeVisible()
    await expect(sizeSelect(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(create).toBeDisabled()
    await expectNoSeriousViolations(page)

    // nobody has a card: nothing says that there could be one
    forSize.small = answer(cloudWith([]))
    await page.reload()
    await page.getByRole('checkbox', { name: repositories[0]!.fullName }).check({ timeout: 20_000 })
    await expect(sizeSelect(page).locator('option')).toHaveCount(3)
  })

  test('cards in our cloud alone, on a phone, by keyboard; the settings of a workspace offer what its own place has', async ({ page, org, fakeGithub }) => {
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await setFlag(CLOUD_FLAG, '--allow-org', org.slug)
    try {
      const workspace = await createSettledWorkspace(org, { name: 'Settled', repositoryIds: [repositories[0]!.id] })
      let ofWorkspace = answer(cloudWith([large]))
      const queries: string[] = []
      await placesAre(page, org, (query) => {
        queries.push(query.toString())
        return query.has('workspaceId') ? ofWorkspace : answer(cloudWith([large]))
      })
      await page.setViewportSize({ width: 390, height: 844 })
      await newWorkspace(page, org, repositories[0]!.fullName)
      await expect(offered(page)).toHaveText(says('NVIDIA RTX PRO 6000 (96 GB)'))
      await sizeSelect(page).focus()
      await page.keyboard.press('W')
      await expect(sizeSelect(page)).toHaveValue('gpu')
      await expect(placeSelect(page)).toHaveCount(0)
      expect(await sideways(page)).toEqual([])
      await expectNoSeriousViolations(page)
      await picture(page, 'cards-phone', true)

      const open = async () => {
        await page.goto(`/o/${org.slug}/agents`)
        await page.locator(`[data-workspace-id="${workspace.id}"]`).getByRole('button', { name: en('cloud.agents.action.settings') }).click()
        await expect(page.getByRole('dialog')).toBeVisible()
      }
      await open()
      await expect(offered(page)).toHaveText(says('NVIDIA RTX PRO 6000 (96 GB)', false))
      expect(queries.at(-1)).toContain(`workspaceId=${workspace.id}`)
      expect(await sideways(page)).toEqual([])
      await expectNoSeriousViolations(page)
      await picture(page, 'cards-settings-phone')
      ofWorkspace = answer(own([], { isUsual: true }))
      await open()
      await expect(sizeSelect(page).locator('option')).toHaveCount(3)
    } finally {
      await setFlag(CLOUD_FLAG, '--remove-allow-org', org.slug)
      await deleteWorkspaces(org)
    }
  })
})
