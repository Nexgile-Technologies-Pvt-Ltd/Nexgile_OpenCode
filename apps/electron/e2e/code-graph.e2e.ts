/**
 * The code graph tools (docs/cloud/code-graph.md) in the real app, with the real engine: the agent asks what uses a
 * function in a project it was never asked about before, the app builds the graph with its own Electron as Node, and
 * the answer reaches the model with the callers and without files the agent may not see. Turned off in Settings, the
 * tools are no longer offered.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { expect, test } from './support/fixtures'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

function writeProject(root: string) {
  const write = (rel: string, content: string) => {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), content)
  }
  write('src/discount.ts', 'export function applyDiscount(total: number, code: string): number {\n  return code ? total * 0.9 : total\n}\n')
  write('src/checkout.ts', "import { applyDiscount } from './discount'\n\nexport function checkoutTotal(total: number) {\n  return applyDiscount(total, 'WELCOME10')\n}\n")
  write('src/orders.ts', "import { checkoutTotal } from './checkout'\n\nexport function placeOrder(total: number) {\n  return { paid: checkoutTotal(total) }\n}\n")
  write('private/partners.ts', "import { applyDiscount } from '../src/discount'\n\nexport function partnerRebate(total: number) {\n  return applyDiscount(total, 'PARTNER')\n}\n")
  write('.nexgileignore', 'private/\n')
}

test('the agent asks what uses a function, and gets it from a graph the app built', async ({ launch, profile }) => {
  const project = join(profile.home, 'shop')
  writeProject(project)
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /nxgraph_callers$/, arguments: { symbol: 'applyDiscount' } },
      { toolPattern: /nxgraph_impact$/, arguments: { symbol: 'applyDiscount' } },
      { reply: 'checkoutTotal uses it.' },
    ],
    finalReply: 'Nothing else to do.',
  })
  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
  }, project)
  await window.getByRole('button', { name: 'Work in Folder' }).click()
  await window.getByRole('button', { name: 'Choose Folder...' }).click()
  await expect(window.getByRole('button', { name: 'shop' })).toBeVisible()

  await sendMessage(window, 'Tell me what uses applyDiscount')
  await expect(window.getByText('checkoutTotal uses it.').first()).toBeVisible({ timeout: 90_000 })
  const callers = llm.toolResult(0)
  expect(callers).toContain('checkoutTotal')
  expect(callers).toContain('src/checkout.ts')
  // The agent may not see this file, so it does not learn what is in it
  expect(callers).not.toContain('partner')
  expect(llm.toolResult(1)).toContain('placeOrder')
  // Built beside the app's settings; the project's folder is as it was
  expect(readdirSync(join(profile.configDir, 'code-graph'))).toHaveLength(1)
  expect(existsSync(join(project, '.nxgraph-nexgile'))).toBe(false)

  await openSettingsPage(window, 'App')
  const setting = window.getByRole('switch', { name: 'Look code up in a code graph' })
  await expect(setting).toBeChecked()
  await setting.click()
  await expect(setting).not.toBeChecked()
  await expect.poll(() => readdirSync(join(profile.configDir, 'code-graph'))).toEqual([])
  await closeSettings(window)

  await sendMessage(window, 'And now?')
  // The request of this message's turn: the final reply's text may already be on screen, as the chat's title
  const offered = () => llm!.chatRequests
    .filter(request => JSON.stringify(request.messages).includes('And now?'))
    .flatMap(request => (request.tools ?? []) as Array<{ function: { name: string } }>)
    .map(tool => tool.function.name)
  await expect.poll(() => offered().length, { timeout: 60_000 }).toBeGreaterThan(0)
  expect(offered().filter(name => name.includes('nxgraph_'))).toEqual([])
  expect(pageErrors).toEqual([])
})
