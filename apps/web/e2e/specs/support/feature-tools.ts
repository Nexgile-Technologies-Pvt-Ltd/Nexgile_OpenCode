/**
 * The way to a page about all features of a project, such as Places, Measurements or Forks. It stands below the list of the features;
 * where Specs is in full depth it is one of All tools (EAS-1, `FEATURE_TOOLS` in `project-places.ts`).
 */
import type { Locator, Page } from '@playwright/test'
import type { FeatureTool } from '../../../src/specs/components/project-places.ts'
import { expect, isInDepth, openShown, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

type Tool = FeatureTool | 'parity'

/** The link to it, on whichever of the two pages it stands. */
export const toolLink = (page: Page, id: Tool): Locator =>
  page.locator(`[data-${id.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}-link], [data-tool="${id}"] a`)

const pageOf = async (team: SpecsTeam, projectKey: string) => `${specsPaths.project(team.orgSlug, projectKey)}/${(await isInDepth(team)) ? 'tools' : 'features'}`

/** Opens the page on which the link stands, waits for it and answers it. */
export async function openToolLink(page: Page, team: SpecsTeam, projectKey: string, id: Tool): Promise<Locator> {
  const link = toolLink(page, id)
  await openShown(page, team, await pageOf(team, projectKey), link)
  return link
}

/** Opens the page on which the link would stand: the others are there, and this one is not. */
export async function expectNoToolLink(page: Page, team: SpecsTeam, projectKey: string, ...ids: Tool[]): Promise<void> {
  await openToolLink(page, team, projectKey, 'parity')
  for (const id of ids) await expect(toolLink(page, id), id).toHaveCount(0)
}
