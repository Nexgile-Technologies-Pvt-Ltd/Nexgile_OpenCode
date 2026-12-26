/**
 * ART-54 (#291): the design brief, end to end.
 *
 * - Fake model: `create_artifact { type: "html" }` returns the page quickstart whole (under 25 KB, the
 *   design brief first, every style and template named, never the large-response summary), and
 *   `create_artifact { type: "html", template: "dashboard-analytics" }` returns that template's source
 *   exactly as its file has it. Neither call makes an artifact.
 * - DeepSeek (needs DEEPSEEK_API_KEY, skipped otherwise): asked for a page in plain words (a landing
 *   page, a status report, KPI cards), the model reads a template (`create_artifact` with `template`)
 *   before it writes its page.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { allMessagesText, lastMessageRole, messageText, startFakeLlmServer, type FakeLlmServer, type FakeResponder } from './support/fake-llm-server'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { currentWorkspace, listArtifactsViaRpc, sessionTool } from './support/artifacts'
import { DESIGN_STYLE_IDS } from '@nexgile/shared/artifacts/design-styles'
import { DESIGN_TEMPLATES } from '@nexgile/shared/artifacts/design-templates'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const MARKER = 'BRIEF_E2E'
const REPLY = 'I have the brief and the template.'
const TEMPLATE_FILE = readFileSync(join(AGENT_RESOURCES_ROOT, 'resources', 'docs', 'artifact-templates', 'dashboard-analytics.html'), 'utf-8')

/** The guide, then the template, then a reply. */
const responder: FakeResponder = body => {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  if (!allMessagesText(body).includes(MARKER)) return undefined
  const messages: any[] = Array.isArray(body.messages) ? body.messages : []
  const results = messages.filter(m => m?.role === 'tool').length
  const role = lastMessageRole(body)
  if (role === 'user' && results === 0) return { toolCalls: [{ name: sessionTool('create_artifact'), arguments: { type: 'html' } }] }
  if (role === 'tool' && results === 1) return { toolCalls: [{ name: sessionTool('create_artifact'), arguments: { type: 'html', template: 'dashboard-analytics' } }] }
  return { content: REPLY }
}

/** The tool results the model got, in order, read from the last request of the marked chat. */
function toolResults(llm: FakeLlmServer): string[] {
  const requests = llm.requests.filter(r => r.method === 'POST' && Array.isArray(r.body?.tools) && allMessagesText(r.body).includes(MARKER))
  const messages: any[] = Array.isArray(requests.at(-1)?.body?.messages) ? requests.at(-1)!.body.messages : []
  return messages.filter(m => m?.role === 'tool').map(m => messageText(m))
}

test('ART-54: the html quickstart reaches the model whole, and a template comes back as source with nothing made (fake model)', async ({ launch }, testInfo) => {
  test.setTimeout(180_000)
  const llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
  try {
    const { window, pageErrors } = await launch()
    await setUpFakeModel(window, llm)
    const ws = await currentWorkspace(window)
    const before = await listArtifactsViaRpc(window, ws)

    await sendPrompt(window, `An analytics dashboard for our product ${MARKER}`)
    await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 60_000 })

    const [guide, template] = toolResults(llm)
    expect(guide, 'the quickstart result').toBeDefined()
    expect(template, 'the template result').toBeDefined()
    await testInfo.attach('html-quickstart.txt', { body: guide!, contentType: 'text/plain' })

    // The guide: whole, under 25 KB, brief first, every style and template named, the contract kept
    expect(guide).not.toContain('Large response')
    expect(guide).not.toContain('summarized')
    expect(Buffer.byteLength(guide!, 'utf8')).toBeLessThan(25 * 1024)
    expect(guide).toContain('GUIDE FOR A HTML ARTIFACT (type "html")')
    expect(guide!.indexOf('DESIGN BRIEF')).toBeLessThan(guide!.indexOf('# HTML artifacts'))
    for (const id of DESIGN_STYLE_IDS) expect(guide).toContain(`\`${id}\``)
    for (const t of DESIGN_TEMPLATES) expect(guide).toContain(`\`${t.id}\``)
    expect(guide).toContain('## The page contract')
    expect(guide).toContain('~/.nexgile-opencode/docs/artifacts.md')

    // The template: its source exactly as the file has it
    expect(template).toContain('TEMPLATE dashboard-analytics (Analytics dashboard, style studio). Nothing is made yet.')
    expect(template).toContain(TEMPLATE_FILE)

    // Nothing was made
    const after = await listArtifactsViaRpc(window, ws)
    expect(after.map(a => a.id)).toEqual(before.map(a => a.id))
    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})

/** Requests for a page in plain words; `BRIEF_CASES=<id,id>` runs only those. */
const REAL_MODEL_CASES = [
  { id: 'landing-page', prompt: 'Make a landing page artifact for Tidewater, a weekend sailing school in Lisbon. Courses: Taster day (EUR 95), Weekend skipper (EUR 340), Night sailing (EUR 120). Boats leave from Doca de Alcantara, groups of at most 6, instructors are RYA certified.' },
  { id: 'status-report', prompt: 'Make a project status report page for the Atlas data-centre migration, week 14 of 20. 62 of 90 services migrated, 3 rollbacks this month, budget $2.4M of $3.1M spent, next milestone: payments cut-over on 12 Dec. Owners: Priya (infra), Marco (payments), Lena (data).' },
  { id: 'kpi-page', prompt: 'Make a page with KPI cards for our online store Black Friday weekend: revenue $1.84M (+31% vs last year), orders 21,400 (+18%), average order $86 (+11%), conversion 4.6% (+0.8 pts).' },
]
const onlyCases = process.env.BRIEF_CASES?.split(',').map(s => s.trim()).filter(Boolean)

for (const item of REAL_MODEL_CASES.filter(c => !onlyCases || onlyCases.includes(c.id))) {
  test(`ART-54: a real model reads a template before it writes its page: ${item.id} (DeepSeek)`, async ({ launch }) => {
    const apiKey = process.env.DEEPSEEK_API_KEY
    test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
    test.setTimeout(720_000)
    const proxy = await startRealModelProxy({ apiKey: apiKey! })
    try {
      const { window, pageErrors } = await launch()
      await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
      const ws = await currentWorkspace(window)
      await sendPrompt(window, item.prompt)

      let made: Awaited<ReturnType<typeof listArtifactsViaRpc>>[number] | undefined
      await expect.poll(async () => {
        made = (await listArtifactsViaRpc(window, ws))[0]
        return !!made
      }, { timeout: 600_000, intervals: [3000] }).toBe(true)

      // A call shows in the proxy once the request after it arrives: wait for the turn to go on or end
      const createCalls = () => proxy.toolCalls()
        .filter(c => c.name.replace(/^mcp__session__/, '') === 'create_artifact')
        .map(c => c.arguments ?? {})
      // The page is in the call (`content`) or in a file the model wrote before (`src`)
      const writesPage = (a: Record<string, unknown>) => [a.content, a.src].some(v => typeof v === 'string' && v.length > 0)
      await expect.poll(() => createCalls().some(writesPage), { timeout: 180_000, intervals: [2000] }).toBe(true)
      const calls = createCalls()
      console.log(`[design-brief] ${item.id}: ${calls.map(a => JSON.stringify({ type: a.type, template: a.template, style: a.style, content: a.content ? `${String(a.content).length} chars` : undefined, src: a.src ? 'a file' : undefined })).join(' → ')}`)
      expect(made!.type, `${item.id} made a page`).toBe('html')
      const readTemplate = calls.findIndex(a => typeof a.template === 'string' && !writesPage(a))
      const wrotePage = calls.findIndex(writesPage)
      expect(readTemplate, 'the model read a template').toBeGreaterThanOrEqual(0)
      expect(wrotePage, 'the model wrote a page').toBeGreaterThanOrEqual(0)
      expect(readTemplate, 'the template was read before the page was written').toBeLessThan(wrotePage)
      expect(pageErrors).toEqual([])
    } finally {
      await proxy.close()
    }
  })
}
