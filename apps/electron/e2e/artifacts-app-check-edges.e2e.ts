/**
 * The render check of misbehaving apps (ART-73, #315), through the real tool loop with a scripted model:
 * what the agent is told when an app loops forever as it loads, calls browser dialogs, exports something
 * that is not a component, or renders an object as text. The check must finish (one step timeout, never
 * a hung turn), say what is wrong in words the model can act on, and the app window must stay usable.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'

const T = (name: string) => `mcp__session__${name}`

const APPS: Record<string, { name: string; content: string }> = {
  AC_LOOP: { name: 'Looping app check', content: `export default function App() {\n  const started = Date.now()\n  while (Date.now() - started < 1e12) {}\n  return <p>never</p>\n}\n` },
  AC_DIALOG: { name: 'Dialog app check', content: `export default function App() {\n  return <main className="ui-container"><h1 className="ui-h1">Dialogs</h1><button className="ui-btn" onClick={() => alert('Saved')}>Save</button></main>\n}\n` },
  AC_NOTCOMPONENT: { name: 'Number export check', content: `export default 42 as unknown as () => null\n` },
  AC_OBJECT: { name: 'Object child check', content: `export default function App() {\n  const total = { amount: 12, currency: 'EUR' }\n  return <main className="ui-container"><h1 className="ui-h1">Total</h1><p>{total as unknown as string}</p></main>\n}\n` },
}

let llm: FakeLlmServer
const toolResults: Record<string, string> = {}

function textOf(message: any): string {
  if (typeof message?.content === 'string') return message.content
  if (Array.isArray(message?.content)) return message.content.map((p: any) => p?.text ?? '').join('')
  return ''
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const lastTool = messages.map(m => m?.role).lastIndexOf('tool')
  const lastPrompt = messages.map(m => m?.role === 'user' && /AC_[A-Z]+/.test(textOf(m))).lastIndexOf(true)
  const marker = /AC_[A-Z]+/.exec(textOf(messages[lastPrompt]))?.[0] ?? ''
  if (lastTool > lastPrompt) {
    toolResults[marker] = textOf(messages[lastTool])
    return { content: `Checked ${marker}.` }
  }
  if (lastPrompt !== messages.length - 1) return undefined
  const app = APPS[marker]
  if (!app) return undefined
  return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'app', name: app.name, description: 'Made for the app check edge test.', icon: 'app', content: app.content } }] }
}

test.beforeEach(async () => {
  for (const key of Object.keys(toolResults)) delete toolResults[key]
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})
test.afterEach(async () => {
  await llm.close()
})

async function made(window: Page, marker: string): Promise<{ text: string; ms: number }> {
  const started = Date.now()
  await sendPrompt(window, `Make the app ${marker}`)
  await expect(transcriptMessage(window, `Checked ${marker}.`)).toBeVisible({ timeout: 120_000 })
  return { text: toolResults[marker] ?? '', ms: Date.now() - started }
}

test('the render check of a looping, dialog, non-component and object-child app finishes and says what is wrong', async ({ launch }) => {
  test.setTimeout(480_000)
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const out: Record<string, { ms: number; check: string }> = {}
  for (const marker of Object.keys(APPS)) {
    const { text, ms } = await made(window, marker)
    const check = /Render check[\s\S]*$/.exec(text)?.[0] ?? text.slice(-1500)
    out[marker] = { ms, check: check.slice(0, 1500) }
    console.log(`[app-check-edges] ${marker} (${ms} ms):\n${check.slice(0, 1500)}\n`)
    // The app window answers after each one
    const started = Date.now()
    await window.evaluate(() => 1 + 1)
    expect(Date.now() - started).toBeLessThan(2_000)
  }
  test.info().annotations.push({ type: 'results', description: JSON.stringify(out) })
  // A looping app: the check finishes within its step timeouts and says it could not finish or the app did not respond
  expect(out.AC_LOOP!.ms).toBeLessThan(110_000)
  expect(out.AC_LOOP!.check).toMatch(/did not|could not|timed out|not finish|took longer|respond/i)
  // Not a component and an object child: words the model can act on, not only a minified React code
  for (const marker of ['AC_NOTCOMPONENT', 'AC_OBJECT']) {
    expect(out[marker]!.check, marker).toMatch(/runtime|stopped with an error/i)
    expect(out[marker]!.check, `${marker}: says what is wrong in words`).toMatch(/not a React component|Objects are not valid as a React child/)
    // Said once, in words: React's minified log of the same error is not repeated, and the error panel fits a phone
    expect(out[marker]!.check, `${marker}: no minified React text`).not.toMatch(/Minified React error|error-decoder/)
    expect(out[marker]!.check, `${marker}: no overflow from the error panel`).not.toMatch(/Overflow|wider than/i)
  }
  // An app that calls a browser dialog is refused before it is saved, naming the call
  expect(out.AC_DIALOG!.check).toMatch(/alert\(\) on line 2/)
  await window.screenshot({ path: test.info().outputPath('chat.png') })
  expect(pageErrors.filter(error => !/Minified React error|Objects are not valid|React component/.test(String(error)))).toEqual([])
})
