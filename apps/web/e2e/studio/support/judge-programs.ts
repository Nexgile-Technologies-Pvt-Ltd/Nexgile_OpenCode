/** Judges that are programs (EVA-5) for the browser tests: a project that reads bills, what its agents wrote in ten tests, and a made-up box that adds up as the program of the page would. */
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import type { StudioProject } from '@nexgile/platform-client'
import { TEST_AREA } from '../../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { platformClient } from '../../support/platform.ts'
import { type JudgeOrder, JudgeRuntime } from './judges.ts'
import { example, makeProject, type TextFile } from './projects.ts'
import { filesOf, reportOf } from './releases.ts'
import type { StudioOrg } from './studio.ts'

type Project = Pick<StudioProject, 'id'>
const isOfJudge = ({ path }: TextFile): boolean => path.startsWith('judges/') || path.startsWith('scripts/')
/** An agent that reads bills and gives number, dates, lines and total, without a judge. */
export const BILLS = example('bills').filter((file) => !isOfJudge(file)).map((file) => (file.path.startsWith('tests/') ? { ...file, content: file.content.replace(/\n {2}judges:[\s\S]*$/, '\n') } : file))
export const billsProject = (request: APIRequestContext, org: StudioOrg, title = 'Read the bills', files = BILLS): Promise<StudioProject> => makeProject(request, org, title, files)

interface Bill {
  lines: Array<{ text: string; amount: string }>
  total: string
}
/** Bills 3 and 7 have a wrong total: by 10.00, and by 0.03. Bill 9 has no total. */
export const bill = (n: number): Partial<Bill> => {
  const [one, two] = [100 + n, 4.5]
  const total = one + two + (n === 3 ? 10 : n === 7 ? 0.03 : 0)
  return { lines: [{ text: 'Lamp', amount: one.toFixed(2) }, { text: 'Büroklammern', amount: two.toFixed(2) }], ...(n !== 9 && { total: total.toFixed(2) }) }
}

/** A box that is made up: it does what the program "Sums are right" does, and trips over a field that no line has. */
export function boxSays(order: JudgeOrder): Array<{ id: string; said: object[] }> {
  const { program = '', judge } = order as JudgeOrder & { program?: string; judge: { code?: { values?: { tolerance?: string } } } }
  const lineOf = (text: string): number => program.split('\n').findIndex((line) => line.includes(text)) + 1
  return order.answers.map((asked) => {
    const { output: { lines = [], total } } = (asked as unknown as { data: { output: Partial<Bill> } }).data
    const says = (result: number | null, reason: string, line: number | null = null) => ({ id: asked.id, said: [{ result, reason, ran: { line, printed: result === null ? 'looking at the bill\n' : '', ms: 24, aroundMs: 160 } }] })
    const mistake = (field: string, line: number) => says(null, `The program has a mistake in line ${line}: “${field}” is not there.`, line)
    if (program.includes('"price"')) return mistake('price', lineOf('"price"'))
    if (total === undefined) return mistake('total', lineOf('["total"]'))
    const summed = lines.reduce((sum, { amount }) => sum + Number(amount), 0).toFixed(2)
    return Math.abs(Number(summed) - Number(total)) > Number(judge.code?.values?.tolerance ?? 0) + 1e-9 ? says(0, `total: ${total} is not ${summed}`) : says(1, `${lines.length} lines make ${summed}`)
  })
}

export class BoxRuntime extends JudgeRuntime {
  /** One whose area for tests has a sealed box in which somebody allowed code. */
  static withBox(request: APIRequestContext, org: StudioOrg, name: string, over: Parameters<typeof JudgeRuntime.connect>[3] = {}): Promise<BoxRuntime> {
    return BoxRuntime.connect(request, org, name, { link: 15, takes: ['releases', 'tests', 'try'], areas: [{ ...TEST_AREA, code: 'on', models: [{ role: 'main', model: 'careful-1' }] }], ...over })
  }

  /** The tests of the newest version run, and what the agents wrote comes with the report: the bills with these numbers. */
  async testsOf(request: APIRequestContext, org: StudioOrg, project: Project, bills: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]): Promise<void> {
    const { version, files } = await filesOf(request, org, project)
    await platformClient(request).call('studio.releases.runTests', { params: { orgId: org.id, projectId: project.id }, body: { version, runtimeId: this.id, area: TEST_AREA.id } })
    const order = (await this.news()).orders.find((one) => one.do === 'tests')!
    const runs = bills.map((n) => ({
      test: `bill-${n}`, title: `Bill ${n}`,
      run: { answer: bill(n), output: bill(n), steps: {}, named: [], input: { bill: `The bill ${n}` }, instructions: 'Read the bill.', sources: [], work: {} },
    }))
    expect((await this.answer(order.id, { result: { report: (await reportOf(files)).toString('utf8'), judged: { runs, leftOut: 0 } } })).status).toBe(200)
  }

  /** Takes the order of "Try it" and runs the program that stands in it. */
  async runsProgram(): Promise<JudgeOrder> {
    let order: JudgeOrder | undefined
    await expect(async () => {
      order = (await this.news()).orders.find((one): one is JudgeOrder => one.do === 'judge')
      expect(order).toBeDefined()
    }).toPass({ timeout: 10_000 })
    expect((await this.answer(order!.id, { result: { model: null, cost_usd: '0', answers: boxSays(order!) } })).status).toBe(200)
    return order!
  }
}

export const programPage = (page: Page): Locator => page.locator('[data-program-page]')
export const row = (page: Page, title: string): Locator => page.locator('[data-tried]').filter({ has: page.getByRole('rowheader', { name: title, exact: true }) })
/** Writes one line of the program with the keyboard, in place of the one that stands there. */
export async function writeLine(page: Page, line: number, text: string): Promise<void> {
  await programPage(page).locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  for (let at = 1; at < line; at++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  // the first press stops at the first letter, the second one at the edge
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.type(text)
}
export async function tryIt(page: Page, runtime: BoxRuntime): Promise<void> {
  await page.locator('[data-try-judge]').click()
  await runtime.runsProgram()
  await expect(page.locator('[data-judge-tried="done"]')).toBeVisible({ timeout: 15_000 })
}
