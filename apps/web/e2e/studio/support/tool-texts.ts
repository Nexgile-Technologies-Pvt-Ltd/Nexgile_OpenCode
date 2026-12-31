/**
 * The page "Better texts" (TOL-3) for the browser tests: the 46 calls of a made-up shop in the map of a project, and a made-up model. The stack starts no
 * workspace, so `play` stands in for it: the platform begins the round and waits for a workspace, and the answers come the way of the real ones
 * (`apps/platform-api/test/helpers/play-tool-texts.ts`).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { draftFromOpenApi } from '@nexgile/agent-ontology/from-openapi'
import type { StudioProject, StudioToolTextsSource } from '@nexgile/platform-client'
import { platformScript } from '../../support/admin.ts'
import { REPO_ROOT } from '../../support/people.ts'
import { mapPath, sendDrafts, type Draft } from './map.ts'
import type { StudioOrg } from './studio.ts'

export const SHOP: StudioToolTextsSource = { kind: 'service', ref: 'shop-api.yaml' }
const SHOP_API = () => readFileSync(join(REPO_ROOT, 'packages/agent-ontology/src/better-texts/__tests__/shop-api.yaml'), 'utf8')

/** Every call that a file describes, as drafts of the map. */
export async function takeInCalls(request: APIRequestContext, org: StudioOrg, project: StudioProject, { text = SHOP_API(), ref = SHOP.ref }: { text?: string; ref?: string } = {}): Promise<void> {
  const drafts = await draftFromOpenApi({ text, ref, connection: 'shop', readAt: '2027-01-04T08:00:00.000Z', choose: 'all' })
  if (!drafts.ok) throw new Error(drafts.message)
  await sendDrafts(request, org, project, drafts.finds as Draft[])
}

export const textsPath = (org: StudioOrg, project: { id: string }, query: Record<string, string> = {}): string => mapPath(org, project, { page: 'texts', ...query })
export async function openTexts(page: Page, org: StudioOrg, project: { id: string }, query: Record<string, string> = {}): Promise<void> {
  await page.goto(textsPath(org, project, query))
  await expect(call(page)).toBeVisible()
}

export interface Plays {
  /** Somebody has just begun the round, or gone on with it. */
  pressed?: boolean
  answers?: number
  ends: 'streaming' | 'done' | 'failed' | 'canceled'
  error?: string
  measure?: readonly [number, number]
}
/** The made-up model answers. How many calls it had an answer for. */
export const play = async (org: StudioOrg, project: { id: string }, how: Plays, source = SHOP): Promise<number> =>
  Number(await platformScript(['test/helpers/play-tool-texts.ts', JSON.stringify({ org: org.id, project: project.id, source, ...how })]))

export const call = (page: Page) => page.locator('[data-texts-call]')
/** What stands in a row of the open call: the text of now, and the proposed one. */
export const row = (page: Page, place: string) => call(page).locator(`[data-texts-row="${place}"] td`)
export const did = (page: Page) => page.locator('[data-texts-did]')
export const name = (page: Page) => page.locator('[data-texts-name]')
export const press = (page: Page, what: 'take' | 'take-all' | 'leave' | 'open' | 'change' | 'ask' | 'ask-chosen' | 'propose' | 'round-start' | 'stop' | 'go-on' | 'measure-now' | 'form-take' | 'form-close') => page.locator(`[data-texts-${what}]`)

/** From the button to a round at work, whose first answers the made-up model gives. */
export async function begin(page: Page, org: StudioOrg, project: { id: string }, how: Omit<Plays, 'pressed'>, { calls }: { calls?: 'weak' | 'all' } = {}): Promise<number> {
  await press(page, 'propose').click()
  if (calls) await page.locator(`[data-texts-for="${calls}"]`).check()
  await press(page, 'round-start').click()
  await expect(page.locator('[data-texts-before]')).toHaveCount(0)
  return play(org, project, { pressed: true, ...how })
}
