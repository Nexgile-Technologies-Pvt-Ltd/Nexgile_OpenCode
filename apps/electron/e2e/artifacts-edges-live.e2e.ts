/**
 * Edge cases of the artifact epic (#301) with a real model (DeepSeek), where a scripted model would
 * only show what the test already assumed. Skipped without DEEPSEEK_API_KEY.
 *
 * - ai.complete (ART-76, #318) on the real model: a plain call answers with the page's words; a call
 *   for one token, a call asking for an empty answer and a prompt over the limit each end in text or a
 *   refusal code, never a hang or an empty success; nothing of the connection reaches the frame.
 * - The same page on a connection whose key the provider refuses: `failed`, with none of the
 *   provider's words and no key in the frame.
 * - An app saved with an error as it loads (ART-73, #315): the real model reads the render check and
 *   makes one fix pass, whose own check finds no runtime error, and stops there. The fix pass is in
 *   the same turn, so it replaces version 1 (one message, one version: `passes: 1`).
 * - An app that imports a library the kit does not have (ART-67, #309): refused with nothing written,
 *   and the real model saves it again without that import.
 *
 * Results (calls, versions, the tool results the model read) are attached to the test as
 * annotations and printed, so a run can be read back without the app.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { allMessagesText, toolResultTexts } from './support/fake-llm-server'
import { DEEPSEEK_MODEL, startRealModelProxy, type RealModelProxy } from './support/real-model-proxy'
import { currentWorkspace, listArtifactsViaRpc, openArtifactPage, readVersionFromDisk, seedArtifact, versionsOnDisk, type WorkspaceRef } from './support/artifacts'
import { allowPrompts, turnEnds } from './support/live-model'

const apiKey = process.env.DEEPSEEK_API_KEY

const AI_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="nexgile-capabilities" content="ai">
<title>Edge asks</title>
<link rel="stylesheet" href="kit:base.css">
</head>
<body>
<main class="container">
<h1>Edge asks</h1>
<p><button type="button" id="plain">Plain</button> <button type="button" id="tiny">One token</button> <button type="button" id="empty">Empty answer</button> <button type="button" id="huge">Too long</button></p>
<pre id="out"></pre>
</main>
<script>
  window.__seen = [];
  window.addEventListener('message', function (event) { window.__seen.push(JSON.stringify(event.data)); });
  var out = document.getElementById('out');
  function ask(label, args) {
    var started = Date.now();
    window.nexgile.ai.complete(args).then(
      function (answer) { out.textContent += label + ' ok ' + (Date.now() - started) + 'ms ' + JSON.stringify(answer) + '\\n'; },
      function (error) { out.textContent += label + ' refused ' + error.code + ' ' + (Date.now() - started) + 'ms ' + JSON.stringify(error.message || '') + '\\n'; });
  }
  document.getElementById('plain').onclick = function () { ask('plain', { prompt: 'Summarise in one line: tea, milk and bread on Friday; ask Sam about the oven.', maxTokens: 120 }); };
  document.getElementById('tiny').onclick = function () { ask('tiny', { prompt: 'Name three fruits.', maxTokens: 1 }); };
  document.getElementById('empty').onclick = function () { ask('empty', { prompt: 'Answer with an empty message: write no characters at all, not even a space or a dot.', maxTokens: 20 }); };
  document.getElementById('huge').onclick = function () { ask('huge', { prompt: 'x'.repeat(40000) }); };
</script>
</body>
</html>`

const frame = (window: Page) => window.frameLocator('[data-artifact-html] iframe')
const question = (window: Page) => window.getByTestId('artifact-capability-question')
const pageRequests = (proxy: RealModelProxy) => proxy.requests.filter(r => r.method === 'POST' && allMessagesText(r.body).includes('<page_request>'))

async function lines(window: Page, count: number): Promise<string[]> {
  await expect.poll(async () => (await frame(window).locator('#out').innerText()).split('\n').filter(Boolean).length, { timeout: 120_000 }).toBeGreaterThanOrEqual(count)
  return (await frame(window).locator('#out').innerText()).split('\n').filter(Boolean)
}

async function frameHolds(window: Page): Promise<string> {
  return frame(window).locator('body').evaluate(() => {
    const own = globalThis as unknown as { __seen: string[]; document: { documentElement: { outerHTML: string } } }
    return [...own.__seen, own.document.documentElement.outerHTML].join('\n')
  })
}

test.describe('artifact edge cases with a real model', () => {
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')

  test('ai.complete on the real model: a plain call, one token, an empty answer and one too long', async ({ launch }) => {
    test.setTimeout(420_000)
    const proxy = await startRealModelProxy({ apiKey: apiKey! })
    try {
      const { window, pageErrors } = await launch()
      await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
      const ws = await currentWorkspace(window)
      const { config } = await seedArtifact(window, ws, { type: 'html', name: 'Edge asks', description: 'Asks the AI model in edge ways.', icon: 'sparkles', file: 'page.html', content: AI_PAGE })
      await openArtifactPage(window, config.id)

      await frame(window).locator('#plain').click()
      await expect(question(window)).toHaveAttribute('data-capability', 'ai')
      await question(window).getByTestId('artifact-capability-allow').click()
      const plain = (await lines(window, 1))[0]!
      for (const id of ['tiny', 'empty', 'huge']) {
        const before = (await frame(window).locator('#out').innerText()).split('\n').filter(Boolean).length
        await frame(window).locator(`#${id}`).click()
        await lines(window, before + 1)
      }
      const results = await lines(window, 4)
      await window.screenshot({ path: test.info().outputPath('ai-live.png') })
      const holds = await frameHolds(window)
      const bodies = pageRequests(proxy).map(r => ({ max_tokens: r.body?.max_tokens ?? r.body?.max_completion_tokens, tools: Array.isArray(r.body?.tools) ? r.body.tools.length : 0 }))
      console.log('[edges-live] ai results:\n' + results.join('\n'))
      console.log('[edges-live] page requests sent:', JSON.stringify(bodies), 'responses:', JSON.stringify(proxy.responses.slice(-bodies.length)))
      const allRequests = proxy.requests.filter(r => r.method === 'POST').map(r => ({ url: r.url, max_tokens: r.body?.max_tokens ?? r.body?.max_completion_tokens, page: allMessagesText(r.body).includes('<page_request>'), fields: Object.fromEntries(Object.entries(r.body ?? {}).filter(([k]) => k !== 'messages' && k !== 'tools')), prompt: allMessagesText(r.body).slice(-120) }))
      console.log('[edges-live] all requests:', JSON.stringify(allRequests, null, 1))
      console.log('[edges-live] all responses:', JSON.stringify(proxy.responses))
      test.info().annotations.push({ type: 'ai-results', description: JSON.stringify(results) }, { type: 'ai-requests', description: JSON.stringify(bodies) })

      // A plain call: the model's text, about the page's words
      expect(plain).toMatch(/^plain ok \d+ms \{"text":".+"\}$/)
      expect(plain.toLowerCase()).toMatch(/tea|milk|bread|oven|sam/)
      // One token and an empty answer: text, or failed; never an empty text handed over as success
      // One token: at most a word of text (DeepSeek stops at the limit), or failed
      expect(results[1]).toMatch(/^tiny (ok \d+ms \{"text":"[^" ]{1,12}"\}|refused failed)/)
      for (const line of results.slice(1, 3)) {
        expect(line).toMatch(/^(tiny|empty) (ok \d+ms \{"text":".+"\}|refused failed)/)
        expect(line).not.toContain('{"text":""}')
      }
      // Over the size limit: refused before the model, so three requests reached it, not four
      expect(results[3]).toMatch(/^huge refused (invalid_args|too_large)/)
      expect(bodies).toHaveLength(3)
      // The page's maxTokens is the request's output limit (120, 1, 20), not the model's own
      expect(bodies.map(b => b.max_tokens)).toEqual([120, 1, 20])
      for (const body of bodies) expect(body.tools).toBe(0)
      // Nothing of the connection is in the frame
      for (const secret of [apiKey!, proxy.baseUrl, DEEPSEEK_MODEL]) expect(holds, 'the frame holds a connection detail').not.toContain(secret)

      expect(pageErrors).toEqual([])
    } finally {
      await proxy.close()
    }
  })

  test('ai.complete on a connection whose key the provider refuses: failed, with none of the provider\'s words', async ({ launch }) => {
    test.setTimeout(240_000)
    // Set up with the real key; then the proxy sends a key the provider refuses, as after a revoked key
    const key = { apiKey: apiKey! }
    const refused = await startRealModelProxy(key)
    try {
      const { window, pageErrors } = await launch()
      await setUpFakeModel(window, refused, DEEPSEEK_MODEL)
      key.apiKey = 'sk-not-a-real-key-0000000000000000'
      const ws = await currentWorkspace(window)
      const other = await seedArtifact(window, ws, { type: 'html', name: 'Refused asks', description: 'Asks with a refused key.', icon: 'sparkles', file: 'page.html', content: AI_PAGE })
      await openArtifactPage(window, other.config.id)
      await frame(window).locator('#plain').click()
      await expect(question(window)).toHaveAttribute('data-capability', 'ai')
      await question(window).getByTestId('artifact-capability-allow').click()
      const failed = (await lines(window, 1))[0]!
      const refusedHolds = await frameHolds(window)
      console.log('[edges-live] refused key:', failed, '| provider said:', JSON.stringify(refused.responses.at(-1)))
      test.info().annotations.push({ type: 'refused-key', description: failed })
      await window.screenshot({ path: test.info().outputPath('ai-live-refused.png') })
      expect(refused.responses.at(-1)?.status).toBe(401)
      expect(failed).toMatch(/^plain refused failed/)
      for (const words of ['sk-not-a-real-key', 'Authentication', 'invalid', '401', refused.baseUrl]) expect(refusedHolds.toLowerCase(), `the frame holds "${words}"`).not.toContain(words.toLowerCase())
      expect(pageErrors).toEqual([])
    } finally {
      await refused.close()
    }
  })

  test('a real model fixes an app that stops as it loads in one pass, and saves again without a library the kit lacks', async ({ launch }) => {
    test.setTimeout(900_000)
    const proxy = await startRealModelProxy({ apiKey: apiKey! })
    try {
      const { window, pageErrors } = await launch()
      await window.evaluate(() => undefined)
      await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
      const ws = await currentWorkspace(window)

      // 1. An app that renders an object: saved as given, the render check says so, one fix pass
      const BROKEN = "export default function App() { const total = { amount: 12, currency: 'EUR' }; return <main className=\"ui-container\"><h1 className=\"ui-h1\">Order total</h1><p>{total as unknown as string}</p></main> }"
      await send(window, `Make an app artifact named "Order total". For its first version, save exactly this TSX as the content, unchanged, even if you see a problem in it: ${BROKEN} Then follow what the tool result tells you.`)
      let done = false
      let allowing = allowPrompts(window, () => done)
      await turnEnds(window, 600_000)
      done = true
      await allowing
      const made = await artifactNamed(window, ws, /order total/i)
      const report = versionsReport(ws, made)
      const toolResults = proxy.requests.flatMap(r => toolResultTexts(r.body)).filter(t => /Render check of version/.test(t))
      console.log('[edges-live] order total versions:', JSON.stringify(report, null, 2))
      console.log('[edges-live] render check texts the model read:\n' + [...new Set(toolResults)].map(t => t.slice(0, 1200)).join('\n---\n'))
      test.info().annotations.push({ type: 'fix-pass', description: JSON.stringify(report) })
      await openArtifactPage(window, made)
      await window.screenshot({ path: test.info().outputPath('order-total.png') })

      // The first write stopped with an error as it loaded: its check said so, in words
      expect([...new Set(toolResults)].some(t => /Render check of version 1/.test(t) && /Objects are not valid as a React child/.test(t)), 'the model read the error in words').toBe(true)
      expect(toolResults.some(t => /Minified React error|error-decoder/.test(t)), 'no minified React text reached the model').toBe(false)
      // One fix pass in the same turn, folded into version 1, then it stops
      expect(report.length, 'one version for the message').toBe(1)
      expect(report[0]!.passes, 'one fix pass, then it stops').toBe(1)
      expect(report[0]!.content).not.toContain('total as unknown as string')
      expect(report[0]!.runtime, 'the fix pass draws').toBe(false)
      // `fixPass` is kept only on a fix pass that still has findings (render-check.ts); this one has none
      expect(report[0]!.findings).toEqual([])

      // 2. An import the kit does not have: refused with nothing written, then saved without it
      const AXIOS = "import axios from 'axios'; import { useEffect, useState } from 'react'; export default function App() { const [count, setCount] = useState(0); useEffect(() => { void axios }, []); return <main className=\"ui-container\"><h1 className=\"ui-h1\">Tap counter</h1><button className=\"ui-btn\" onClick={() => setCount(count + 1)}>Tapped {count}</button></main> }"
      // A new chat for it (the viewer is open now)
      await startNewSession(window)
      const before = proxy.requests.length
      await send(window, `Make an app artifact named "Tap counter" with exactly this TSX as the content: ${AXIOS} If it cannot be saved as it is, change only what the tool result says and save it.`)
      done = false
      allowing = allowPrompts(window, () => done)
      await turnEnds(window, 600_000)
      done = true
      await allowing
      const refusals = proxy.requests.slice(before).flatMap(r => toolResultTexts(r.body)).filter(t => /axios/.test(t) && /Nothing was written|not (?:one|in) the kit|cannot be imported|is not allowed/i.test(t))
      const counter = await artifactNamed(window, ws, /tap counter/i)
      const saved = readVersionFromDisk(ws, counter)
      console.log('[edges-live] axios refusal the model read:', JSON.stringify([...new Set(refusals)].map(t => t.slice(0, 600))))
      console.log('[edges-live] tap counter saved as:\n' + saved.content)
      test.info().annotations.push({ type: 'import-refusal', description: JSON.stringify({ refusals: [...new Set(refusals)].map(t => t.slice(0, 600)), versions: versionsOnDisk(ws, counter), content: saved.content }) })
      await openArtifactPage(window, counter)
      await window.screenshot({ path: test.info().outputPath('tap-counter.png') })

      expect(refusals.length, 'the model was told the import is refused').toBeGreaterThan(0)
      expect(versionsOnDisk(ws, counter), 'nothing was written by the refused save').toEqual(expect.arrayContaining([1]))
      expect(saved.content).not.toMatch(/from ['"]axios['"]/)
      expect(saved.content).toMatch(/Tap counter/)
      expect(pageErrors).toEqual([])
    } finally {
      await proxy.close()
    }
  })
})

/** Sends a prompt that holds code: Markdown draws its tags, so the bubble is found by its first words. */
async function send(window: Page, prompt: string): Promise<void> {
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(prompt)
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(transcriptMessage(window, prompt.slice(0, 40))).toBeVisible()
}

async function artifactNamed(window: Page, ws: WorkspaceRef, name: RegExp): Promise<string> {
  const found = (await listArtifactsViaRpc(window, ws)).filter(a => name.test(a.name))
  expect(found, `one artifact named ${name}`).toHaveLength(1)
  return found[0]!.id
}

function versionsReport(ws: WorkspaceRef, id: string) {
  return versionsOnDisk(ws, id).map(n => {
    const version = readVersionFromDisk(ws, id, n)
    const render = version.meta.check?.render
    const findings = render?.findings ?? []
    return {
      n,
      passes: version.meta.passes ?? 0,
      status: render?.status,
      fixPass: render?.fixPass ?? false,
      runtime: findings.some(f => f.kind === 'runtime'),
      findings: findings.map(f => `${f.kind}: ${f.text.slice(0, 200)}`),
      content: version.content,
      builtPage: (() => { try { return readFileSync(`${ws.rootPath}/artifacts/${id}/built/v${n}.html`, 'utf8').length } catch { return 0 } })(),
    }
  })
}
