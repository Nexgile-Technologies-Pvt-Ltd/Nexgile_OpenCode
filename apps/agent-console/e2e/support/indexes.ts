/** What the browser tests about the index of a company (KBS-7, #2000) have in common: a base, an index in a made-up Qdrant, and the form as somebody fills it. */
import { expect, type Locator, type Page } from '@playwright/test'

/** The buttons are pressed in the first, and each test about something that would trouble another one has an area of its own. */
export const [INDEX_AREA, OWN_INDEX_AREA, WAITING_AREA, CROWDED_AREA] = ['herbarium', 'arboretum', 'rosarium', 'fernery'] as const

/** What `bench.tell('index')` answers. */
export interface GivenIndex {
  index: string
  url: string
  key: string
}

const main = (page: Page) => page.getByRole('main')
export const fieldOf = (page: Page, name: string): Locator => main(page).getByLabel(name, { exact: true })
export const KEY = 'Key, never shown again'

/** Opens what stands behind "More, which few need". */
export async function unfold(page: Page, press: (fold: Locator) => Promise<void> = (fold) => fold.click()): Promise<void> {
  const folds = main(page).locator('details:not([open]) > summary')
  while ((await folds.count()) > 0) await press(folds.first())
}

/** A made-up store speaks without encryption, on this machine alone. */
export async function typeIndex(page: Page, { index, url, key }: GivenIndex, { isOurs = false } = {}): Promise<void> {
  await fieldOf(page, 'Address').fill(url)
  await fieldOf(page, KEY).fill(key)
  if (!isOurs) await fieldOf(page, 'Index').fill(index)
  await unfold(page)
  await fieldOf(page, 'Encryption').selectOption({ value: 'off' })
}

/** The test went well, and what it found stands on the page. */
export const testedWell = (page: Page): Promise<void> => expect(main(page).getByText(/^Answered in [\d,]+ ms, |^It answered, and the index is empty|^A small index was made/)).toBeVisible({ timeout: 20_000 })
