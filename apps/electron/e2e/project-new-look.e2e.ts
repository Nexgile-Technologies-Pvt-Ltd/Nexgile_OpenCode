/**
 * New projects tell apart at a glance: each project made after another starts with an icon no other
 * project shows and a bright colour no other project has (not grey), both saved with it (PRJ-11;
 * Project settings change them). The Projects page and the sidebar's Pinned rows show the same.
 */
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { useExistingFolder } from './support/new-project'

const NAMES = ['Alpha', 'Beta', 'Gamma', 'Delta']
const GREY = 'rgb(100, 116, 139)'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

async function newProject(app: ElectronApplication, window: Page, home: string, name: string): Promise<void> {
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(home, name))
  await window.getByPlaceholder('Workstream name').fill(name)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name })).toBeVisible()
}

/** Each named project's icon and its colour, from `rows` (cards or pinned rows). */
async function looks(window: Page, testId: string): Promise<Record<string, { icon: string; color: string }>> {
  return window.evaluate(({ testId, names }) => {
    const out: Record<string, { icon: string; color: string }> = {}
    for (const row of Array.from(document.querySelectorAll(`[data-testid="${testId}"]`))) {
      const name = names.find(n => row.textContent?.includes(n))
      const icon = row.querySelector<SVGElement>('[data-project-icon]')
      if (name && icon) out[name] = { icon: icon.getAttribute('data-project-icon')!, color: getComputedStyle(icon).color }
    }
    return out
  }, { testId, names: NAMES })
}

test('each new project starts with its own icon and its own bright colour', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  for (const name of NAMES) await newProject(app, window, profile.home, name)

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await expect(window.getByTestId('project-card')).toHaveCount(NAMES.length)
  const cards = await looks(window, 'project-card')
  expect(Object.keys(cards).sort()).toEqual([...NAMES].sort())
  const icons = NAMES.map(n => cards[n]!.icon)
  const colors = NAMES.map(n => cards[n]!.color)
  expect(new Set(icons).size).toBe(NAMES.length)
  expect(icons).not.toContain('default')
  expect(new Set(colors).size).toBe(NAMES.length)
  expect(colors).not.toContain(GREY)

  // The sidebar's Pinned rows show the same
  await expect(window.getByTestId('pinned-project-row')).toHaveCount(NAMES.length)
  expect(await looks(window, 'pinned-project-row')).toEqual(cards)
  console.log('LOOKS', JSON.stringify(cards))
  await window.screenshot({ path: test.info().outputPath('new-projects.png') })
  expect(pageErrors).toEqual([])
})
