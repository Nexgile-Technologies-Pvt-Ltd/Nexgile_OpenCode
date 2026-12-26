/**
 * Design quality with a real model (ART-52 to ART-58): the agent makes artifacts of every
 * category from plain requests, and each one is screenshot in the app's full page viewer in light
 * and dark, and drawn at 390 and 1280 px, so people can compare the look before and after a change.
 *
 * Needs DEEPSEEK_API_KEY (skipped otherwise). Set E2E_SCREENSHOT_DIR to keep the screenshots and
 * each artifact's saved content. DESIGN_EVAL_ONLY=<id,id> runs only those cases.
 *
 * What it asserts is only what a real model must always get right: one artifact of the expected
 * type per request, saved, drawn by the viewer with no page error, checked by the render check
 * (ART-20) with no finding left on the version it ends on (after the one fix pass), so a page has
 * no overflow at 390 px. These are soft checks: every case still runs and is screenshot, and the
 * test fails at the end. How good it looks is judged from the screenshots: the app's viewer in
 * light and dark, plus the render check's own four pictures (390 and 1280 px, light and dark).
 *
 * To compare before and after a change, run it on both commits with E2E_SCREENSHOT_DIR set.
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { allowPrompts } from './support/live-model'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { CANVAS_THEMES, compileCanvasSpec, measureDesignCanvas } from '@nexgile/ui/canvas/deck-tools'
import {
  currentWorkspace,
  listArtifactsViaRpc,
  openArtifactPage,
  readVersionFromDisk,
  setAppTheme,
  type WorkspaceRef,
} from './support/artifacts'

interface EvalCase {
  id: string
  /** The artifact types the request may reasonably produce. */
  types: string[]
  prompt: string
}

export const DESIGN_EVAL_CASES: EvalCase[] = [
  {
    id: 'saas-dashboard',
    types: ['html', 'data'],
    prompt: 'Make a dashboard artifact of our SaaS metrics for Q3 2026. MRR is $482K (up 12% on Q2), 1,240 paying customers, monthly churn 2.1%, NPS 54. MRR by month Jan to Sep in $K: 310, 328, 345, 360, 382, 401, 425, 451, 482. Plans: Starter 640 customers $38K MRR, Team 430 customers $172K, Business 150 customers $168K, Enterprise 20 customers $104K.',
  },
  {
    id: 'landing-page',
    types: ['html'],
    prompt: 'Make a landing page artifact for Tidewater, a weekend sailing school in Lisbon. Courses: Taster day (EUR 95), Weekend skipper (EUR 340), Night sailing (EUR 120). Boats leave from Doca de Alcantara, groups of at most 6, instructors are RYA certified. Include a hero, the courses, how a weekend runs, FAQs and a booking call to action.',
  },
  {
    id: 'kpi-cards',
    types: ['html', 'data'],
    prompt: 'Make an artifact with KPI cards for our online store Black Friday weekend: revenue $1.84M (+31% vs last year), orders 21,400 (+18%), average order $86 (+11%), conversion 4.6% (+0.8 pts), returning customers 38%, cart abandonment 61% (-4 pts). Show each with its change and a mini trend for Fri, Sat, Sun, Mon (revenue in $K: 610, 480, 390, 360).',
  },
  {
    id: 'pitch-deck',
    types: ['slides'],
    prompt: 'Make a 7-slide deck artifact pitching a 4-day work week pilot to our leadership team. We are a 120-person software company. Pilot: 3 months, 2 teams (Platform and Support), Fridays off, same pay. Evidence: UK 2022 trial of 61 companies, 56 kept it, revenue roughly flat, sick days down 65%. Our risks: support coverage and on-call. Ask: approve the pilot from 1 March.',
  },
  {
    id: 'status-report',
    types: ['html', 'doc'],
    prompt: 'Make a project status report page for the Atlas data-centre migration, week 14 of 20. 62 of 90 services migrated, 3 rollbacks this month, budget $2.4M of $3.1M spent, next milestone: payments cut-over on 12 Dec. Risks: the legacy Oracle licence ends 31 Dec; two engineers on leave in December. Owners: Priya (infra), Marco (payments), Lena (data).',
  },
  {
    id: 'web-header',
    types: ['html', 'design'],
    prompt: 'Make an artifact showing three design options for the header and hero of a website for Northwind Coffee Roasters, a specialty coffee roaster in Portland with a subscription service. Each option should have a different style.',
  },
]

const SHOTS = process.env.E2E_SCREENSHOT_DIR

/**
 * A design's own rules (ART-42: safe area, text size, contrast, fonts, alt text), as the viewer
 * lists them under the canvas. Recorded, not asserted: the agent gets them with one fix pass, and
 * what is left after it is the model's call, reported to the person.
 */
function designRuleFindings(content: string): string[] {
  try {
    const spec = JSON.parse(content)
    const texts = new Set<string>()
    for (const theme of [CANVAS_THEMES.light!, CANVAS_THEMES.dark!]) {
      for (const finding of measureDesignCanvas(compileCanvasSpec(spec, 'design', undefined, { defaultTheme: theme }))) texts.add(finding.text)
    }
    return [...texts]
  } catch {
    return ['the design does not compile']
  }
}

/** The types the render check draws (server-core RENDER_CHECKED_TYPES): every type here but doc. */
const RENDER_CHECKED = new Set(['html', 'svg', 'mermaid', 'slides', 'design', 'data', 'sheet', 'whiteboard'])

async function waitForNewArtifact(window: Page, ws: WorkspaceRef, before: Set<string>, timeout: number) {
  let found: Awaited<ReturnType<typeof listArtifactsViaRpc>>[number] | undefined
  await expect.poll(async () => {
    found = (await listArtifactsViaRpc(window, ws)).find(a => !before.has(a.id))
    return !!found
  }, { timeout, intervals: [3000] }).toBe(true)
  return found!
}

/** Waits until the agent's turn is over (the Stop button is gone), at most `timeout`. */
async function waitForTurnEnd(window: Page, timeout: number): Promise<void> {
  await expect(window.getByRole('button', { name: /^Stop/ })).toHaveCount(0, { timeout }).catch(() => {})
}

test('design eval: a real model makes every category, screenshot in light and dark', async ({ launch }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  const only = process.env.DESIGN_EVAL_ONLY?.split(',').map(s => s.trim()).filter(Boolean)
  const cases = only ? DESIGN_EVAL_CASES.filter(c => only.includes(c.id)) : DESIGN_EVAL_CASES
  test.setTimeout(cases.length * 600_000 + 120_000)
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  const out = SHOTS ? join(SHOTS, 'design-eval') : undefined
  if (out) mkdirSync(out, { recursive: true })
  const summary: Array<Record<string, unknown>> = []
  // A model that builds its page with a script in the temp folder asks first: a person would say Yes
  let done = false
  let allowing: Promise<number> | undefined
  try {
    const { app, window, pageErrors } = await launch()
    await window.setViewportSize({ width: 1440, height: 960 }).catch(() => {})
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
    const ws = await currentWorkspace(window)
    allowing = allowPrompts(window, () => done)
    for (const [index, item] of cases.entries()) {
      if (index > 0) await startNewSession(window)
      const before = new Set((await listArtifactsViaRpc(window, ws)).map(a => a.id))
      const callsBefore = proxy.toolCalls().length
      await sendPrompt(window, item.prompt)
      const artifact = await waitForNewArtifact(window, ws, before, 480_000).catch(() => undefined)
      if (!artifact) {
        // Recorded and the next case runs: one case that makes nothing should not hide the others
        expect.soft(artifact, `${item.id}: no artifact within 8 minutes`).toBeTruthy()
        summary.push({ id: item.id, artifactsMade: 0 })
        await waitForTurnEnd(window, 120_000)
        continue
      }
      await waitForTurnEnd(window, 300_000)
      const latest = (await listArtifactsViaRpc(window, ws)).find(a => a.id === artifact.id)!
      const version = readVersionFromDisk(ws, artifact.id)
      const calls = proxy.toolCalls().slice(callsBefore).map(c => `${c.name.replace(/^mcp__session__/, '')}(${Object.keys(c.arguments ?? {}).join(',')})`)
      const made = (await listArtifactsViaRpc(window, ws)).filter(a => !before.has(a.id))
      const render = version.meta.check?.render
      const findings = render?.findings ?? []
      summary.push({
        id: item.id,
        type: latest.type,
        name: latest.name,
        versions: latest.currentVersion,
        artifactsMade: made.length,
        render: render ? { status: render.status, fixPass: render.fixPass ?? false, findings } : null,
        ...(latest.type === 'design' ? { designRules: designRuleFindings(version.content) } : {}),
        calls,
      })
      console.log(`[design-eval] ${item.id}: ${latest.type} "${latest.name}" v${latest.currentVersion} render=${render?.status ?? 'none'} findings=${JSON.stringify(findings.map(f => f.text))} calls=${calls.join(' → ')}`)
      expect.soft(item.types, `${item.id} made a ${latest.type}`).toContain(latest.type)
      expect.soft(made.map(a => a.name), `${item.id}: one artifact per request`).toHaveLength(1)
      if (RENDER_CHECKED.has(latest.type)) {
        expect.soft(render?.status, `${item.id}: render check of v${latest.currentVersion}`).toBe('checked')
        expect.soft(findings.filter(f => f.kind === 'overflow').map(f => f.text), `${item.id}: overflow at 390 px`).toEqual([])
        expect.soft(findings.map(f => f.text), `${item.id}: render check findings left on v${latest.currentVersion}`).toEqual([])
      }
      if (out) {
        const ext = latest.type === 'html' ? 'html' : latest.type === 'doc' ? 'md' : 'json'
        writeFileSync(join(out, `${item.id}.${ext}`), version.content)
        for (const picture of render?.pictures ?? []) {
          const file = join(version.dir, 'check', picture.file)
          if (existsSync(file)) copyFileSync(file, join(out, `${item.id}-check-${picture.width}-${picture.theme}.jpg`))
        }
      }
      const view = await openArtifactPage(window, artifact.id)
      await window.waitForTimeout(2500)
      for (const theme of ['light', 'dark'] as const) {
        await setAppTheme(app, window, theme)
        await window.waitForTimeout(1200)
        if (out) await view.screenshot({ path: join(out, `${item.id}-app-${theme}.png`) })
      }
      await setAppTheme(app, window, 'light')
    }
    if (out) writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2))
    expect.soft(pageErrors, 'page errors').toEqual([])
  } finally {
    done = true
    await allowing
    await proxy.close()
  }
})
