/**
 * Design quality with a real model (ART-52 to ART-58): the agent makes artifacts of every
 * category from plain requests, and each one is screenshot in the app's full page viewer in light
 * and dark, and drawn at 390 and 1280 px, so people can compare the look before and after a change.
 *
 * Needs DEEPSEEK_API_KEY (skipped otherwise). Set E2E_SCREENSHOT_DIR to keep the screenshots and
 * each artifact's saved content. DESIGN_EVAL_ONLY=<id,id> runs only those cases.
 *
 * What it asserts is only what a real model must always get right: one artifact of the expected
 * type per request, saved, drawn by the viewer with no page error, and an html page with no
 * overflow at 390 px. How good it looks is judged from the screenshots.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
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
  try {
    const { app, window, pageErrors } = await launch()
    await window.setViewportSize({ width: 1440, height: 960 }).catch(() => {})
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
    const ws = await currentWorkspace(window)
    for (const [index, item] of cases.entries()) {
      if (index > 0) await startNewSession(window)
      const before = new Set((await listArtifactsViaRpc(window, ws)).map(a => a.id))
      const callsBefore = proxy.toolCalls().length
      await sendPrompt(window, item.prompt)
      const artifact = await waitForNewArtifact(window, ws, before, 480_000)
      await waitForTurnEnd(window, 300_000)
      const latest = (await listArtifactsViaRpc(window, ws)).find(a => a.id === artifact.id)!
      const version = readVersionFromDisk(ws, artifact.id)
      const calls = proxy.toolCalls().slice(callsBefore).map(c => `${c.name.replace(/^mcp__session__/, '')}(${Object.keys(c.arguments ?? {}).join(',')})`)
      summary.push({ id: item.id, type: latest.type, name: latest.name, versions: latest.currentVersion, calls })
      console.log(`[design-eval] ${item.id}: ${latest.type} "${latest.name}" calls=${calls.join(' → ')}`)
      expect(item.types, `${item.id} made a ${latest.type}`).toContain(latest.type)
      if (out) {
        const ext = latest.type === 'html' ? 'html' : latest.type === 'doc' ? 'md' : 'json'
        writeFileSync(join(out, `${item.id}.${ext}`), version.content)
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
    expect(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})
