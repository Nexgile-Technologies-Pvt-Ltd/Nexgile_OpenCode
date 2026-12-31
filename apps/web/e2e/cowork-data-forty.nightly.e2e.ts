/**
 * The mode Data with a real model on the made-up company (WIS-5, docs/cloud/data-questions.md; `infra/dev/fake-warehouses/shop-company.ts`): 40 questions whose answers are
 * known, each in a chat of its own, in a real workspace container (`realModel`; skipped without a key). What the words and tables mean stands in the notes.
 *
 * - At least 34 are answered with the right number, and one that the data does not have with "the data does not say".
 * - At most 2 are answered with a wrong number and without a warning. A warning is: the two ways differ, or no number at all. "Counted in one way" is none.
 *
 * `NEXGILE_E2E_QUESTIONS=1,5,7` asks only these; then nothing is expected of the sums. The list of all answers is written beside the test's other files.
 */
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { type CompanyQuestion, isRight, shopCompany } from '../../../infra/dev/fake-warehouses/shop-company.ts'
import { bodyOf, change, closeShop, companyIn, connect, openShop, setDatabases, type Shop } from './support/databases.ts'
import { inContainer } from './support/door.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModels } from './support/workspace.ts'

const AT_ONCE = 4
const EACH_MS = 300_000
const only = process.env.NEXGILE_E2E_QUESTIONS?.split(',').map(Number)

interface Said { text: string; isAsking: boolean; isOver: boolean }
type End = 'right' | 'wrong' | 'warned' | 'asked back' | 'no number'

let shop: Shop | undefined
test.afterEach(async ({ page, org }) => {
  if (!shop) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setDatabases(page.request, org, false)
  await deleteWorkspaces(org)
  await closeShop(shop)
  shop = undefined
})

test('@nightly a real model answers 40 questions about a made-up company: at least 34 right, at most 2 wrong without a warning', async ({ page, org, fakeGithub, realModel, consoleGuard, requestGuard }, info) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(3_600_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  await setDatabases(page.request, org, true)
  shop = await openShop(`forty_${randomUUID().slice(0, 8)}`)
  await companyIn(shop)
  const company = shopCompany()
  const { id: connectionId } = await connect(page.request, org, bodyOf(shop, { name: 'company', about: 'Everything about our shop: customers, orders, stock, deliveries, money and support.' }))
  await change(page.request, org, connectionId, { seen: { schemas: [...company.schemas], tables: [] } })
  const client = platformClient(page.request)
  for (const { about, note } of company.notes) {
    const [schema, table] = 'table' in about ? about.table.split('.') : []
    await client.call('data.addNote', { params: { orgId: org.id, connectionId }, body: { about: 'term' in about ? { term: about.term } : { schema: schema!, table: table! }, note } })
  }
  await shareModels(org, realModel, { [realModel.model]: { contextWindow: realModel.contextWindow } }, realModel.model)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: realModel, guard: consoleGuard }, { repository: 'shop-demo' })

  const start = (question: string) => page.evaluate(async (text) => {
    const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string>; createSession(ws: string, options: object): Promise<{ id: string }>; sendMessage(id: string, text: string): Promise<void> } }).electronAPI
    const { id } = await api.createSession(await api.getWindowWorkspace(), { name: text.slice(0, 60), modeSlug: 'data-questions', workingDirectory: 'none' })
    await api.sendMessage(id, text)
    return id
  }, question)
  const read = (id: string): Promise<Said> => page.evaluate(async (session) => {
    interface Message { role: string; content: string; toolName?: string; toolStatus?: string; isIntermediate?: boolean }
    const api = (globalThis as unknown as { electronAPI: { getSessionMessages(id: string): Promise<{ messages: Message[]; isProcessing: boolean } | null> } }).electronAPI
    const { messages = [], isProcessing = false } = (await api.getSessionMessages(session)) ?? {}
    const last = messages.at(-1)
    return {
      text: messages.filter(({ role, isIntermediate }) => role === 'assistant' && !isIntermediate).map(({ content }) => content).join('\n\n'),
      isAsking: isProcessing && /ask_(followup_question|questions)$/.test(last?.toolName ?? '') && last?.toolStatus !== 'completed', isOver: !isProcessing && messages.length > 1,
    }
  }, id)
  const stop = (id: string) => page.evaluate((session) => (globalThis as unknown as { electronAPI: { cancelProcessing(id: string): Promise<void> } }).electronAPI.cancelProcessing(session), id)

  const list: Array<{ n: number; question: string; end: End; right: string; given: string; check: string; said: string; statement: string | null; ms: number }> = []
  const answer = async (one: CompanyQuestion, n: number) => {
    const since = Date.now()
    const session = await start(one.question)
    let said: Said
    let quiet = 0
    do {
      await new Promise((go) => setTimeout(go, 2_000))
      said = await read(session)
      quiet = said.isAsking ? quiet + 1 : 0
    } while (!said.isOver && quiet < 3 && Date.now() - since < EACH_MS)
    if (!said.isOver) await stop(session)
    const src = [...said.text.matchAll(/```data-answer\s*\n([^\n]+)\n```/g)].at(-1)?.[1]
    const card = src === undefined ? null : JSON.parse(inContainer(workspace.id, `cat '${(JSON.parse(src) as { src: string }).src}'`)) as AnswerCard
    const check = card?.check.state ?? 'no card'
    const named = one.right?.name === undefined || `${said.text} ${JSON.stringify(card?.points ?? null)}`.toLowerCase().includes(one.right.name.toLowerCase())
    const end: End = quiet >= 3 ? 'asked back'
      : one.right === null ? (card === null || card.kind === 'nothing' ? 'right' : 'wrong')
      : card === null || card.value === null ? 'no number'
      : isRight(one, card.value) && named ? 'right'
      : check === 'differs' ? 'warned' : 'wrong'
    list.push({
      n, question: one.question, end, right: one.right === null ? 'the data does not say' : `${one.right.value} ${one.right.unit}${one.right.name ? ` (${one.right.name})` : ''}`,
      given: card === null ? '' : `${card.value ?? card.kind} ${card.unit ?? ''}`.trim(), check, said: said.text.replace(/```data-answer[^`]*```/g, '[card]').slice(0, 1_500), statement: card?.statement ?? null, ms: Date.now() - since,
    })
    console.log(`${String(n).padStart(2)} ${end.padEnd(10)} ${check.padEnd(8)} right ${list.at(-1)!.right}, given ${list.at(-1)!.given} · ${one.question}`)
  }
  const left = company.questions.map((one, at) => [one, at + 1] as const).filter(([, n]) => !only || only.includes(n))
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let next = left.shift(); next; next = left.shift()) await answer(...next) }))

  list.sort((a, b) => a.n - b.n)
  const used = { input: 0, cached: 0, output: 0 }
  for (const { usage } of realModel.proxy.responses) for (const part of ['input', 'cached', 'output'] as const) used[part] += usage?.[part] ?? 0
  const of = (end: End) => list.filter((one) => one.end === end).length
  const model = `${realModel.upstreamModel}, ${realModel.proxy.responses.length} calls, ${used.input} tokens in (${used.cached} from the cache), ${used.output} out`
  const sums = `${of('right')} of ${list.length} right, ${of('wrong')} wrong without a warning, ${of('warned')} wrong with one, ${of('asked back')} asked back, ${of('no number')} without a number`
  writeFileSync(info.outputPath('forty.json'), JSON.stringify({ model, sums, list }, null, 2))
  await info.attach('forty.json', { path: info.outputPath('forty.json'), contentType: 'application/json' })
  console.log(`${sums}\n${model}\n${info.outputPath('forty.json')}`)
  info.annotations.push({ type: 'sums', description: sums }, { type: 'model', description: model })
  if (only) return
  expect(of('right')).toBeGreaterThanOrEqual(34)
  expect(of('wrong')).toBeLessThanOrEqual(2)
})
