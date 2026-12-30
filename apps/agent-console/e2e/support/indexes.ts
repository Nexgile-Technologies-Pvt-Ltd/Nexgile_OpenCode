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

/** What `bench.tell('database_index')` answers: an index in a database of the company. */
export interface InDatabase {
  index: string
  url: string
  host: string
  port: string
  database: string
  user: string
  password: string
}
/** Neo4j, SingleStore and ArangoDB: what an index is called there. */
export const IN_DATABASES = { neo4j: ['Neo4j', 'Label of the nodes'], singlestore: ['SingleStore', 'Table or view'], arangodb: ['ArangoDB', 'Collection'] } as const
export type Database = keyof typeof IN_DATABASES

export async function typeDatabase(page: Page, store: Database, { index, url, host, port, database, user, password }: InDatabase, { isOurs = false } = {}): Promise<void> {
  if (store === 'arangodb') await fieldOf(page, 'Address').fill(url)
  else {
    await fieldOf(page, 'Machine').fill(host)
    await fieldOf(page, 'Port').fill(port)
  }
  await fieldOf(page, 'Database').fill(database)
  await fieldOf(page, 'Name of the account').fill(user)
  await fieldOf(page, 'Password, never shown again').fill(password)
  if (!isOurs) await fieldOf(page, IN_DATABASES[store][1]).fill(index)
  await unfold(page)
  await fieldOf(page, 'Encryption').selectOption({ value: 'off' })
}

/** What `bench.tell('google')` answers: the data stores of the company in Vertex AI Search. */
export interface AtGoogle {
  url: string
  project: string
  region: string
  keyFile: string
  stores: { website: string; files: string; table: string; personal: string }
}
/** What `bench.tell('corpora')` answers: the numbers of its corpora in the RAG Engine. */
export interface Corpora extends Omit<AtGoogle, 'stores'> {
  stores: { handbook: string; drive: string }
}
export const KEY_FILE = 'Key file of the service account, never shown again'

/** The made-up Google is on this machine alone, so it is reached at an address of its own and without encryption. */
export async function typeProject(page: Page, { project, region, url, keyFile }: Omit<AtGoogle, 'stores'>): Promise<void> {
  await fieldOf(page, 'Project').fill(project)
  await fieldOf(page, 'Region').selectOption(region)
  await main(page).locator('[data-field="way"] select').selectOption('key')
  await fieldOf(page, KEY_FILE).fill(keyFile)
  await unfold(page)
  await fieldOf(page, 'Address of a private way').fill(url)
  await fieldOf(page, 'Encryption').selectOption({ value: 'off' })
}
