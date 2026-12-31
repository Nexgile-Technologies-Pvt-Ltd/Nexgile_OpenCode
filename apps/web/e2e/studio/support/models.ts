/** The model that Studio proposes for an agent, for the browser tests (BLD-2): a help desk, a Runtime whose area says what its models cost and can, and the reports of its tests. Everything is made up. */
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { readPackage } from '@nexgile/agent-spec/files'
import { digestPackage, unpackPackage } from '@nexgile/agent-spec/release'
import type { StudioLinkModelFacts, StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { makeReport, writeReport } from '@nexgile/agent-spec/test-report'
import type { StudioProject } from '@nexgile/platform-client'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import { answers } from './improve.ts'
import { projectPath, type TextFile } from './projects.ts'
import type { StudioOrg } from './studio.ts'

type Project = Pick<StudioProject, 'id'>
export const AGENT = 'help-desk'
export const modelPath = (org: StudioOrg, project: Project, agent = AGENT, query: Record<string, string> = {}): string => `${projectPath(org, project)}?${new URLSearchParams({ model: agent, ...query })}`

/** A help desk that answers from three tools, with so many tests. */
export function desk(tests = 4, title = 'Help desk'): TextFile[] {
  const some = answers().filter(({ path }) => !path.startsWith('tests/')).map((file) => (file.path === 'agents/help-desk.yaml' ? { ...file, content: file.content.replace(/^title: .*$/m, () => `title: ${JSON.stringify(title)}`) } : file))
  return [...some, ...Array.from({ length: tests }, (_, at): TextFile => ({ path: `tests/question-${at + 1}.yaml`, content: `id: question-${at + 1}\ntitle: Question ${at + 1}\nagent: help-desk\ninput: {}\nexpect: { state: done }\n` }))]
}

interface OfferedHere {
  role: string
  model: string
  writes?: boolean
  facts?: StudioLinkModelFacts
}
export const factsOf = (input: string, output: string, more: Partial<StudioLinkModelFacts> = {}): StudioLinkModelFacts => ({ price: { input, output }, reads: 200_000, answers: 16_000, tools: true, pictures: true, labels: ['eu'], line: 0, ...more })
/** A small, a middle and a large one, one that cannot call tools, and one for the search. */
export const MODELS: OfferedHere[] = [
  { role: 'embedding', model: 'made-up-vectors', writes: false, facts: factsOf('0.02', '0') },
  { role: 'small', model: 'made-up-small', facts: factsOf('0.2', '0.8', { firstWordMs: 500 }) },
  { role: 'main', model: 'made-up-middle', facts: factsOf('1', '4', { firstWordMs: 900 }) },
  { role: 'large', model: 'made-up-large', facts: factsOf('5', '20', { firstWordMs: 2_600, line: 1 }) },
  { role: 'plain', model: 'made-up-plain', facts: factsOf('0.1', '0.4', { tools: false }) },
]

export class ModelRuntime extends MadeUpRuntime {
  static async connect(request: APIRequestContext, org: StudioOrg, models: readonly OfferedHere[] = MODELS, { name = 'Help desk machine', takes = ['releases', 'tests'] }: { name?: string; takes?: string[] } = {}): Promise<ModelRuntime> {
    const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
    const runtime = new ModelRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    Object.assign(runtime, { link: 14, takes, areas: [REAL_AREA, { ...TEST_AREA, models }] })
    expect((await runtime.pair(pairing.code)).status).toBe(200)
    await runtime.news()
    return runtime
  }

  async offers(models: readonly OfferedHere[]): Promise<void> {
    this.areas = [REAL_AREA, { ...TEST_AREA, models }]
    await this.news()
  }

  async take(count: number): Promise<StudioLinkOrder[]> {
    const orders: StudioLinkOrder[] = []
    await expect(async () => {
      orders.push(...(await this.news()).orders.filter(({ id }) => !orders.some((one) => one.id === id)))
      expect(orders).toHaveLength(count)
    }).toPass({ timeout: 10_000 })
    return orders
  }

  /** The model that the package of this order gives the agent. */
  async roleIn(order: StudioLinkOrder, agent = AGENT): Promise<string> {
    return (await this.read(order)).pkg.agents[agent]!.model
  }
  private async read(order: StudioLinkOrder) {
    const sent = await this.package(order.id)
    expect(sent.status).toBe(200)
    const unpacked = unpackPackage(sent.bytes)
    const [read, digest] = unpacked.ok ? [readPackage(unpacked.files), await digestPackage(unpacked.files)] : [null, null]
    if (!read?.ok || !digest?.ok) throw new Error('nobody can read the package of this order')
    return { pkg: read.package.model, digest: digest.digest }
  }

  /** The tests ran with the model of this order: so many went wrong, and a run cost this much. */
  async tested(order: StudioLinkOrder, { wrong = 0, costUsd, ms = 1_200, agent = AGENT, models = MODELS }: { wrong?: number; costUsd: string; ms?: number; agent?: string; models?: readonly OfferedHere[] }): Promise<void> {
    const { pkg, digest } = await this.read(order)
    const { model: role } = pkg.agents[agent]!
    const at = new Date()
    const results = Object.keys(pkg.tests).flatMap((test, index) => [1, 2, 3].map((run) => {
      const isBad = index < wrong && run === 2
      return { test, result: isBad ? 'failed' as const : 'passed' as const, failures: isBad ? [{ check: 'result', forbidden: false, step: null, message: 'It took the wrong tool.' }] : [], problem: null, costUsd, ms }
    }))
    const part = { models: { [role]: { name: models.find((one) => one.role === role)!.model, version: null } }, firstRunAt: at, lastRunAt: at, results, before: null }
    const report = await writeReport(await makeReport({ package: pkg, digest, parts: [part], madeAt: at, madeBy: 'program:studio', program: { name: 'nexgile-agents', version: '0.1.0' } }))
    expect((await this.answer(order.id, { result: { report: new TextDecoder().decode(report) } })).status).toBe(200)
  }

  /** The model that was asked has said one of the three levels. */
  async said(order: StudioLinkOrder, result: 1 | 2 | 3, reason: string, model = 'made-up-middle'): Promise<void> {
    expect((await this.answer(order.id, { result: { model, cost_usd: '0.0004', answers: [{ id: 'work', said: [{ result, reason }] }] } })).status).toBe(200)
  }
}

export const card = (page: Page, role: string): Locator => page.locator(`[data-picked][data-role="${role}"]`)
export const rowOf = (page: Page, role: string, name: 'tests' | 'cost' | 'first-word' | 'run'): Locator => card(page, role).locator(`[data-row="${name}"] dd`)
export const press = (page: Page, name: string): Locator => page.locator(`[data-${name}]`)
export const picked = (page: Page): Promise<string[]> => page.locator('[data-picked]').evaluateAll((cards) => cards.map((one) => `${one.getAttribute('data-picked')} ${one.getAttribute('data-role')}`))
export const isShown = (page: Page): Promise<void> => expect(page.locator('[data-model-page][data-ready]')).toBeVisible()
