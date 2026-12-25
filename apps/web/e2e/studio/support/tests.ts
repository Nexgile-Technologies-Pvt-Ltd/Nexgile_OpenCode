/** Files of settled cases for the browser tests of a project's tests (EVL-4). Every person in them is made up. */
import type { Locator, Page } from '@playwright/test'
import type { StudioProject } from '@nexgile/platform-client'
import { projectPath } from './projects.ts'
import type { StudioOrg } from './studio.ts'

export const testsPath = (org: StudioOrg, project: Pick<StudioProject, 'id'>, query: Record<string, string> = {}): string => {
  const search = new URLSearchParams(query).toString()
  return `${projectPath(org, project)}/tests${search && `?${search}`}`
}

/** As Excel in Germany saves it: semicolons, a comma in the amount, days as 15.02.2027, and the characters of Windows. */
export const GERMAN = [
  'Betrag;Status;Genehmigt;Begründung;Datum;Kunde',
  // the rule says the same
  '1.200,00;bezahlt;ja;Käuferin Maja Lindqvist hat zu viel bezahlt;15.02.2027;Maja Lindqvist',
  '80,00;offen;nein;nichts bezahlt;16.02.2027;Tomás Reyes',
  // the rule says no: more than 5,000
  '6.000,00;bezahlt;ja;Kulanz, mit Ann Lee besprochen;17.02.2027;Maja Lindqvist',
  // two decisions for the same case
  '4.999,99;bezahlt;ja;in Ordnung;18.02.2027;Tomás Reyes',
  '4.999,99;bezahlt;nein;abgelehnt;18.02.2027;Tomás Reyes',
  // a formula, and a day before the rule
  '=A2*2;bezahlt;ja;;19.02.2027;Tomás Reyes',
  '10,00;bezahlt;ja;;19.02.2020;Tomás Reyes',
].join('\r\n')

/** Text in the characters of Windows for Western Europe. */
export const windows = (text: string): Buffer => Buffer.from(text, 'latin1')

export const file = (name: string, content: Buffer | string, mimeType = 'text/csv') => ({ name, mimeType, buffer: typeof content === 'string' ? Buffer.from(content) : content })

/** The rows of the refund rule in English, each case another one. */
export const refunds = (count: number): string => `amount,status,allowed\n${Array.from({ length: count }, (_, index) => `${100 + index}.00,paid,yes`).join('\n')}\n`

export const source = (page: Page, field: string): Locator => page.locator(`[data-source-of="${field}"]`)
/** Says where a field comes from: a column by its name. */
export const from = async (page: Page, field: string, column: string): Promise<void> => void (await source(page, field).locator('select').first().selectOption({ label: column }))
/** Says what a word of the column means. */
export async function means(page: Page, field: string, word: string, value: string): Promise<void> {
  const select = source(page, field).locator(`[data-word="${word}"] select`)
  if (!(await select.isVisible())) await source(page, field).locator('summary').click()
  await select.selectOption({ label: value })
}
