/**
 * The agent picks the template from the request (ART-54 and ART-58), with a real model (DeepSeek).
 *
 * The person never picks a template: a plain request ("a pricing page for…") is enough. Each case
 * below is a plain request for one of the eighteen designed templates. Its subjects and figures
 * differ from the templates' own example content. For each request the test checks four things:
 *
 * - The model read a template before writing (`create_artifact { type: "html", template }`, or the
 *   template's file under docs/artifact-templates/, which the guide also allows), and it
 *   was one that fits the request. The first template listed is the best fit; the others listed
 *   are also reasonable. For a dashboard or KPI request, a `data` dashboard in a named design
 *   style (ART-56) fits too. For a page people use (a tracker, a calculator), an `app` from the
 *   starter of that name fits too: the guide makes such a page an app since ART-72 (#314, #552).
 * - One artifact was made, an html page (or that styled dashboard, or that app).
 * - The request's own facts are on the page: each listed figure or name appears.
 * - None of the template's example sentences is left on the page. A sentence of 28 characters or
 *   more from the template's text (an app's starter: its JSX text and strings) that turns up
 *   verbatim counts as leaked example content.
 *
 * Needs DEEPSEEK_API_KEY (skipped otherwise). TEMPLATE_CHOICE_ONLY=<id,id> runs only those cases.
 * Each case is its own test, so `--workers=3` runs three at once. E2E_SCREENSHOT_DIR keeps a
 * screenshot, the saved page and a summary line per case.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { DESIGN_STYLE_IDS } from '@nexgile/shared/artifacts/design-styles'
import { getDesignTemplate } from '@nexgile/shared/artifacts/design-templates'
import { getAppStarter } from '@nexgile/shared/artifacts/app-starters'
import { currentWorkspace, listArtifactsViaRpc, openArtifactPage, readVersionFromDisk } from './support/artifacts'
import { turnEnds } from './support/live-model'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const TEMPLATES = join(AGENT_RESOURCES_ROOT, 'resources', 'docs', 'artifact-templates')
const SHOTS = process.env.E2E_SCREENSHOT_DIR

interface ChoiceCase {
  id: string
  /** Templates that fit, best first. */
  fits: string[]
  prompt: string
  /** Figures and names from the request that must be on the page. */
  facts: string[]
  /** A styled dashboard (`data` with a design style) also fits: a dashboard or KPI request. */
  dataOk?: boolean
  /** A tool people use: the test adds an entry through its form and checks it is still there when the page opens again. */
  use?: boolean
  /** A page people use: an `app` from the starter that fits is what the guide asks for (ART-72, #552); the html template fits too. */
  appOk?: boolean
}

export const TEMPLATE_CHOICE_CASES: ChoiceCase[] = [
  {
    id: 'analytics',
    dataOk: true,
    fits: ['dashboard-analytics', 'kpi-cards'],
    prompt: 'Make a dashboard artifact of our mobile app usage for October 2026: 84,300 monthly active users (up 9%), 21,700 daily active users, average session 6.4 minutes, 30-day retention 41%. Weekly active users for the last 6 weeks in thousands: 52, 55, 54, 58, 61, 63. Users by platform: iOS 46%, Android 49%, web 5%.',
    facts: ['84,300', '41%', '6.4'],
  },
  {
    id: 'executive',
    dataOk: true,
    fits: ['dashboard-executive', 'kpi-cards', 'dashboard-analytics'],
    prompt: 'Make a one-page artifact summarising the half year for our board: revenue $18.6M against a plan of $17.9M, gross margin 64% (plan 62%), cash $9.1M, headcount 212. Revenue by region against plan in $M: EMEA 7.2 vs 6.8, Americas 8.9 vs 8.6, APAC 2.5 vs 2.5. Three decisions for the board: approve the Singapore office, the price rise in March, and the new CFO hire.',
    facts: ['18.6', '17.9', 'Singapore'],
  },
  {
    id: 'operations',
    dataOk: true,
    fits: ['dashboard-operations'],
    prompt: 'Make an on-call service health page for our platform this week: 7 services, 6 healthy, the search service degraded. Availability 99.92% against an SLO of 99.9%. Two incidents: INC-481 search latency (ongoing, owner Dana), INC-477 login errors (resolved Tuesday, owner Omar). p95 latency per day in ms: 210, 230, 260, 480, 390.',
    facts: ['99.92', 'INC-481', 'Dana'],
  },
  {
    id: 'kpis',
    dataOk: true,
    fits: ['kpi-cards', 'dashboard-analytics'],
    prompt: 'Make an artifact of KPI cards for our charity\'s spring appeal: raised £412,000 (+22% on last spring), 6,850 donors, average gift £60, 1,140 new monthly givers, cost per £1 raised 18p. Daily totals for the last week in £K: 31, 38, 44, 52, 47, 58, 63.',
    facts: ['412', '6,850', '1,140'],
  },
  {
    id: 'product-landing',
    fits: ['landing-product'],
    prompt: 'Make a landing page artifact for Ledgerly, an app that does bookkeeping for freelancers by reading their bank feed. Features: automatic categories, quarterly tax estimates, invoice reminders. Plans: Solo $9 a month, Studio $24 a month. Include a hero, features, how it works, pricing, a customer quote and FAQs.',
    facts: ['Ledgerly', '$9', '$24'],
  },
  {
    id: 'event-landing',
    fits: ['landing-event'],
    prompt: 'Make a web page artifact for Fieldwork 2027, a two-day conference for UX researchers in Copenhagen on 14 and 15 May 2027. 24 talks, 8 workshops, 600 attendees. Tickets: Early bird DKK 2,400, Standard DKK 3,100. Include the programme for both days, speakers and tickets.',
    facts: ['Fieldwork', 'Copenhagen', '2,400'],
  },
  {
    id: 'service-landing',
    fits: ['landing-service'],
    prompt: 'Make a website page artifact for Hartley & Sons, a family plumbing business in Leeds since 1987. Services: boiler servicing (£85), emergency call-outs 24/7, bathroom fitting. Gas Safe registered. Include services, how a visit works, two customer reviews, prices and a way to book.',
    facts: ['Hartley', 'Leeds', '£85'],
  },
  {
    id: 'headers',
    fits: ['headers-showcase'],
    prompt: 'Make an artifact showing four different header and hero options for the website of Tallow, a candle maker in Edinburgh that sells online and runs candle-making workshops. Each option a different layout.',
    facts: ['Tallow', 'Edinburgh'],
  },
  {
    id: 'findings',
    fits: ['report-findings'],
    prompt: 'Make a report artifact of our user research on why trial users do not upgrade. We interviewed 18 trial users and analysed 4,200 trials: only 7.5% upgrade. Findings: the import step fails for CSV files over 10 MB (31% of trials try it), pricing is not visible until day 13, and teams of 1 never invite anyone. Recommend actions with owners.',
    facts: ['7.5%', '4,200', '18'],
  },
  {
    id: 'status',
    fits: ['report-status', 'report-findings'],
    prompt: 'Make a status report page for the Harbour app rewrite, sprint 9 of 12. 47 of 60 screens rebuilt, crash-free sessions 99.4%, spent €610K of an €800K budget. Next milestone: beta to 500 testers on 9 January. Risks: the payments SDK upgrade, and the designer leaving in December. Owners: Ana (mobile), Tom (backend).',
    facts: ['47', '€610K', '9 Jan'],
  },
  {
    id: 'proposal',
    fits: ['brief-proposal'],
    prompt: 'Make a proposal page asking our COO to approve moving customer support to a follow-the-sun rota across Manila and Lisbon from April. Cost $340K a year, saves $510K in overtime, cuts first response time from 9 hours to 1. Phases: hire in January, train in February and March, switch over in April. Risks: hiring speed, and keeping quality the same.',
    facts: ['$340K', 'Manila', 'Lisbon'],
  },
  {
    id: 'case-study',
    fits: ['case-study'],
    prompt: 'Make a customer case study page: Brightway, a 40-store pharmacy chain, used our stock forecasting to cut expired stock by 37% and out-of-stocks by 22% in six months. Before they ordered by hand every Monday. Their head of operations, Ruth Okafor, said the forecasts paid for themselves in the first quarter.',
    facts: ['Brightway', '37%', 'Ruth Okafor'],
  },
  {
    id: 'comparison',
    fits: ['comparison-options'],
    prompt: 'Make an artifact comparing three CRMs for our 20-person sales team and recommend one: HubSpot ($90 per seat a month, best email tools), Pipedrive ($49 per seat, simplest pipeline), Salesforce ($165 per seat, most custom). We need Gmail sync and a mobile app.',
    facts: ['HubSpot', 'Pipedrive', 'Salesforce'],
  },
  {
    id: 'pricing',
    fits: ['pricing-tiers'],
    prompt: 'Make a pricing page artifact for Snapform, a form builder. Plans: Free (3 forms, 100 responses a month), Pro $19 a month (unlimited forms, 5,000 responses, file uploads), Business $59 a month (everything in Pro, SSO, 50,000 responses). Yearly billing saves 20%. Include a feature table and a billing FAQ.',
    facts: ['Snapform', '$19', '$59'],
  },
  {
    id: 'tracker',
    use: true,
    appOk: true,
    fits: ['tool-tracker'],
    prompt: 'Make a page we can use to track the candidates in our hiring pipeline: name, role, stage (applied, screen, interview, offer, hired), owner and next step. Start with these: Priya Nair (backend engineer, interview, owner Sam), Jonas Berg (designer, screen, owner Mia), Leila Haddad (data analyst, offer, owner Sam). We need to filter by stage and add new candidates.',
    facts: ['Priya Nair', 'Jonas Berg', 'Leila Haddad'],
  },
  {
    id: 'calculator',
    appOk: true,
    fits: ['tool-calculator'],
    prompt: 'Make an interactive page that works out the monthly repayment on a car loan: the person enters the price, the deposit, the interest rate and the term in months, and sees the monthly payment, the total interest and the total cost. Start with a price of $32,000, a $4,000 deposit, 6.9% interest over 60 months.',
    facts: ['32,000', '6.9'],
  },
  {
    id: 'roadmap',
    fits: ['plan-roadmap'],
    prompt: 'Make a roadmap page for our data platform in 2027: Q1 move the warehouse to Iceberg, Q2 self-serve dashboards for every team, Q3 real-time events for product analytics, Q4 retire the old Hadoop cluster. Show what ships when, who owns each theme (Kenji, Sara, Luis) and what we are not doing this year.',
    facts: ['Iceberg', 'Hadoop', 'Kenji'],
  },
  // Asked as an app or a page in a plain chat: an artifact, not files and a local server
  {
    id: 'habit-app',
    use: true,
    appOk: true,
    fits: ['tool-tracker', 'tool-calculator'],
    prompt: 'Build me a habit tracker app where I can add habits and tick them off each day of the week. Start with: Read 20 pages, Walk 8,000 steps, No phone after 22:00.',
    facts: ['Read 20 pages', 'No phone after 22:00'],
  },
  {
    id: 'studio-page',
    fits: ['landing-service', 'landing-product', 'landing-event'],
    prompt: 'Make a landing page for my yoga studio, Still Water Yoga, with classes, prices and how to book. Classes: Morning flow (Mon, Wed, Fri 7:00), Yin (Tue 19:30), Beginners (Sat 10:00). Drop-in £14, 10-class pass £120, unlimited monthly £85.',
    facts: ['Still Water', '£14', '£120'],
  },
  {
    id: 'explainer',
    fits: ['article-explainer'],
    prompt: 'Make an explainer page for new hires on how our deploy pipeline gets a change from a pull request to production: review, CI tests (about 14 minutes), a staging deploy, a 10% canary for 30 minutes, then everyone. Explain why each step exists and what happens when one fails.',
    facts: ['14', '10%', 'canary'],
  },
]

/** The template's own sentences: text of 28 characters or more, which must not be left on a page made from it. */
function exampleSentences(template: string): string[] {
  const html = readFileSync(join(TEMPLATES, `${template}.html`), 'utf8')
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;/g, "'")
  return [...new Set(text.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s.length >= 28))]
}

/** A starter's notices for the app's own states (saving off, a read-only copy, a value out of range): an app keeps them. */
const STARTER_STATE_NOTICES = ['Saving is off:', 'This copy is read-only.', 'What you add is kept with', 'Left empty, it is Unassigned.', 'The results show again once']

/**
 * An app starter's own sentences (artifact-templates/<id>.tsx): its JSX text and string literals
 * of 28 characters or more, without class names, comments, anything that reads as code, and
 * its notices for the app's own states.
 */
function starterSentences(starter: string): string[] {
  const file = join(TEMPLATES, `${starter}.tsx`)
  if (!existsSync(file)) return []
  const source = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ' ')
    .replace(/className=(["'])[^"']*\1/g, ' ')
  const words = [...source.matchAll(/>([^<>]+)<|(["'`])((?:(?!\2)[^\\\n]|\\.)+)\2/g)].map(m => m[1] ?? m[3] ?? '')
  return [...new Set(words.flatMap(s => s.split(/\$?\{[^}]*\}|\n/)).map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s.length >= 28 && !/[(){}=;<>[\]]/.test(s) && !STARTER_STATE_NOTICES.some(n => s.startsWith(n))))]
}

/**
 * The template or starter a page or an app was made from: of those the model read, the one with the most lines of its
 * own in the result. A model may read a second one to see how it does one part, such as the prices of a landing page.
 */
function followedTemplate(source: string, read: string[], ending: 'html' | 'tsx'): string | undefined {
  const codeLines = (code: string) => new Set(code.split('\n').map(line => line.trim()).filter(line => line.length >= 12 && !line.startsWith('import ')))
  const made = codeLines(source)
  const linesOf = new Map([...new Set(read)].map(name => {
    const file = join(TEMPLATES, `${name}.${ending}`)
    return [name, existsSync(file) ? codeLines(readFileSync(file, 'utf8')) : new Set<string>()] as const
  }))
  // A line that another one of them has too says nothing about which was followed
  const own = (name: string) => [...linesOf.get(name)!].filter(line => made.has(line) && ![...linesOf].some(([other, lines]) => other !== name && lines.has(line))).length
  return [...linesOf.keys()].map(name => ({ name, lines: own(name) })).sort((x, y) => y.lines - x.lines)[0]?.name
}

/** The page's text, for the facts and the leak check. */
function pageText(html: string): string {
  // A form's starting values are on the page too
  const values = [...html.matchAll(/\bvalue="([^"]*)"/g)].map(m => m[1]).join(' ')
  return `${html} ${values}`
    .replace(/<script[\s\S]*?<\/script>/gi, m => ` ${m.replace(/<[^>]+>/g, ' ')} `)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;/g, "'")
    .replace(/\s+/g, ' ')
}

/** Clicks Allow on a permission prompt while the turn runs (a scratch file outside the project asks). */
/** Times a page asked to save rows while nobody had touched it: a page that writes as it loads. */
let askedToSave = 0

async function allowPrompts(window: Page, until: () => boolean): Promise<number> {
  let allowed = 0
  askedToSave = 0
  while (!until()) {
    const save = window.getByTestId('artifact-capability-question')
    if (await save.isVisible().catch(() => false)) {
      askedToSave++
      await save.getByTestId('artifact-capability-allow').click().catch(() => {})
    }
    const allow = window.getByRole('button', { name: 'Yes', exact: true })
    if (await allow.isVisible().catch(() => false)) {
      await allow.click().catch(() => {})
      allowed++
    }
    await window.waitForTimeout(2000)
  }
  return allowed
}

/** Fields a person types an entry's words into. */
const TEXT_FIELDS = 'input:not([type]), input[type="text"], textarea'
/** A value for an empty field of another kind, filled only when its form requires it. */
const REQUIRED_VALUES: Record<string, string> = { number: '1', date: '2026-12-01', time: '09:00', email: 'zed.quinn@example.com', tel: '020 7946 0000', url: 'https://example.com' }
/** The button that adds what an add form holds. */
const SUBMIT = /^\+?\s*(?:add|save|create|submit)\b/i

/**
 * Fills an add form's empty fields as a person would: the first text field gets the entry's
 * name, the other text fields "E2E n", and a required field of another kind a plain value.
 */
async function fillAddForm(scope: Locator, mark: string): Promise<void> {
  const fields = scope.locator('input:visible, textarea:visible')
  let texts = 0
  for (let i = 0, n = await fields.count(); i < n; i++) {
    const field = fields.nth(i)
    const { type, empty, required, locked } = await field.evaluate(el => {
      const input = el as HTMLInputElement | HTMLTextAreaElement
      return { type: input instanceof HTMLTextAreaElement ? 'text' : input.type, empty: input.value === '', required: input.required || input.getAttribute('aria-required') === 'true', locked: input.readOnly || input.disabled }
    })
    if (!empty || locked) continue
    const value = type === 'text' ? (texts++ === 0 ? mark : `E2E ${texts - 1}`) : required ? REQUIRED_VALUES[type] : undefined
    if (value !== undefined) await field.fill(value)
  }
}

/**
 * The add form a click on the page's Add button opened: a form that expands, or a dialog (#551).
 * It is the one with an empty text field that was not on screen before the click (those carry
 * `data-e2e-shown`); its own add button is marked `data-e2e-submit`. Null when the click added
 * the entry, or opened nothing within 5 s.
 */
async function openedAddForm(body: Locator, mark: string): Promise<Locator | null> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const found = await body.evaluate((root, { fields, submit, mark }) => {
      if (root.textContent?.includes(mark)) return 'added'
      const shown = (el: Element) => (el as HTMLElement).checkVisibility()
      const field = [...root.querySelectorAll<HTMLInputElement>(fields)].find(f => !f.hasAttribute('data-e2e-shown') && shown(f) && f.value === '')
      if (!field) return null
      const adds = new RegExp(submit, 'i')
      const label = (b: Element) => (b instanceof HTMLInputElement ? b.value : b.getAttribute('aria-label') || b.textContent || '').trim()
      // Its own button: in its dialog, else in its form, else in the nearest box around it that has one
      for (let box: Element | null = field.closest('dialog, [role="dialog"]') ?? field.closest('form') ?? field.parentElement; box; box = box.parentElement) {
        const buttons = [...box.querySelectorAll('button, input[type="submit"]')].filter(shown)
        const others = buttons.filter(b => !b.hasAttribute('data-e2e-add'))
        const button = others.filter(b => adds.test(label(b))).at(-1) ?? others.find(b => b.getAttribute('type') === 'submit') ?? buttons.find(b => b.hasAttribute('data-e2e-add'))
        if (!button) continue
        box.setAttribute('data-e2e-opened', '')
        button.setAttribute('data-e2e-submit', '')
        return 'opened'
      }
      return null
    }, { fields: TEXT_FIELDS, submit: SUBMIT.source, mark })
    if (found === 'added') return null
    if (found === 'opened') return body.locator('[data-e2e-opened]')
    await body.page().waitForTimeout(250)
  }
  return null
}

/** Allows the page's first save: it asks once, a moment after the person's click (isVisible does not wait). */
async function allowFirstSave(window: Page): Promise<void> {
  const question = window.getByTestId('artifact-capability-question')
  if (await question.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false)) await question.getByTestId('artifact-capability-allow').click()
  await expect(question).toHaveCount(0)
}

/**
 * Uses a tool as a person would: fills its add form, adds the entry (allowing the page to save
 * when it asks, now that the person acted) and checks the entry is still there after the page
 * is opened again, so it was saved, not only drawn. The add form is on the page (the
 * tool-tracker template), or the first Add button opens it (#551): a form that expands, or a
 * dialog, which is then filled and added with its own button.
 */
async function useTool(window: Page, id: string): Promise<void> {
  const MARK = 'Zed Quinn'
  const frame = () => window.frameLocator('[data-testid="artifact-view"] [data-artifact-html] iframe')
  await openArtifactPage(window, id)
  const body = frame().locator('body')
  const add = frame().getByRole('button', { name: /^\+?\s*add\b/i }).first()
  await expect(add).toBeVisible({ timeout: 20_000 })
  // What is on screen before the click, so a form the click opens can be told apart
  await body.evaluate((root, fields) => root.querySelectorAll(fields).forEach(f => (f as HTMLElement).checkVisibility() && f.setAttribute('data-e2e-shown', '')), TEXT_FIELDS)
  await add.evaluate(el => el.setAttribute('data-e2e-add', ''))
  const own = add.locator('xpath=ancestor::form[1]')
  await fillAddForm((await own.count()) ? own : body, MARK)
  await add.click()
  await allowFirstSave(window)
  const opened = await openedAddForm(body, MARK)
  if (opened) {
    await fillAddForm(opened, MARK)
    await opened.locator('[data-e2e-submit]').click()
    await allowFirstSave(window)
  }
  await expect(body, 'the added entry shows').toContainText(MARK, { timeout: 15_000 })
  await navigateAway(window)
  await openArtifactPage(window, id)
  await expect(frame().locator('body'), 'the added entry is still there when the page opens again').toContainText(MARK, { timeout: 20_000 })
}

async function navigateAway(window: Page): Promise<void> {
  await window.evaluate(() => globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: 'artifacts' }, bubbles: true })))
  await window.waitForTimeout(1000)
}

/** Whether a model served its own page, or opened it in the browser, before making the artifact. A page of the web that it reads for its facts is not its own. */
const checksItself = (call: { name: string; args: unknown }): boolean => {
  if (/^(?:mcp__\w+__)?dev_server$/.test(call.name)) return true
  if (!/^(?:mcp__\w+__)?browser_tool$/.test(call.name)) return false
  const elsewhere = /https?:\/\/(?!localhost|127\.|0\.0\.0\.0|\[::1\])[^\s"'\\]+/g
  return /localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|file:|\.html?\b/.test(JSON.stringify(call.args).replace(elsewhere, ''))
}

const only = process.env.TEMPLATE_CHOICE_ONLY?.split(',').map(s => s.trim()).filter(Boolean)

for (const item of TEMPLATE_CHOICE_CASES.filter(c => !only || only.includes(c.id))) {
  test(`template choice: ${item.id} → ${item.fits[0]}`, async ({ launch }) => {
    const apiKey = process.env.DEEPSEEK_API_KEY
    test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
    test.setTimeout(720_000)
    const proxy = await startRealModelProxy({ apiKey: apiKey! })
    let done = false
    try {
      const { window, pageErrors } = await launch()
      await window.setViewportSize({ width: 1440, height: 960 }).catch(() => {})
      await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
      const ws = await currentWorkspace(window)
      await sendPrompt(window, item.prompt)
      const allowing = allowPrompts(window, () => done)

      // One artifact, and the turn ends
      await expect.poll(async () => (await listArtifactsViaRpc(window, ws)).length, { timeout: 600_000, intervals: [3000] }).toBeGreaterThan(0)
      await turnEnds(window, 300_000).catch(() => {})
      done = true
      const allowed = await allowing
      const artifacts = await listArtifactsViaRpc(window, ws)
      const calls = proxy.toolCalls().map(c => ({ name: c.name.replace(/^mcp__session__/, ''), args: c.arguments ?? {} }))
      // A template is read with create_artifact { template } (an earlier name such as "report" counts as its
      // template), or as its file under docs/artifact-templates/ with a file read or a shell command, as the guide allows.
      // An app's starter is read the same ways (`create_artifact { type: "app", template }`, or its .tsx file).
      // A file of the kit (`kit:app/nexgile-ui.d.ts`), read there too, is no template
      const read = calls.flatMap(c => {
        if (c.name === 'create_artifact' && typeof c.args.template === 'string') return c.args.template.startsWith('kit:') ? [] : [getDesignTemplate(c.args.template)?.id ?? (c.args.template as string)]
        if (c.name === 'create_artifact' || c.name === 'write' || c.name === 'edit') return []
        return [...JSON.stringify(c.args).matchAll(/artifact-templates[\\/]+([a-z-]+)\.(?:html|tsx)/g)].map(m => m[1]!).filter(t => getDesignTemplate(t) || getAppStarter(t))
      })
      const artifact = artifacts[0]!
      const version = readVersionFromDisk(ws, artifact.id)
      // A tool's starting rows are the page's too: the guide has them written with write_rows, not in the HTML
      const rowsFile = join(ws.rootPath, 'artifacts', artifact.id, 'db.json')
      const rows = existsSync(rowsFile) ? readFileSync(rowsFile, 'utf8') : ''
      // An app's version is its TSX module: its words and figures are in the source
      const app = artifact.type === 'app'
      const text = (app ? version.content : pageText(version.content)) + ' ' + rows
      // The result's own code says which one it was made from, not the order in which the model read them
      const chosen = followedTemplate(version.content, read, app ? 'tsx' : 'html')
      const leaked = [...new Set(read)].flatMap(t => app ? starterSentences(t) : getDesignTemplate(t) ? exampleSentences(t) : []).filter(s => text.includes(s))
      // A figure may be written 84300 (32_000 in code), or stored as a number with its unit apart (a dashboard's "value": 41, "unit": "%")
      const plain = text.replace(/(\d)[,_](\d)/g, '$1$2')
      const bare = (f: string) => f.replace(/(\d),(\d)/g, '$1$2').replace(/^[$£€]|%$/g, '')
      const missing = item.facts.filter(f => !text.includes(f) && !plain.includes(bare(f)))
      const dataStyle = artifact.type === 'data' ? (() => { try { return JSON.parse(version.content).style as string | undefined } catch { return undefined } })() : undefined
      const line = { id: item.id, best: item.fits[0], read, chosen, type: artifact.type, dataStyle, count: artifacts.length, missing, leaked, allowed, askedToSave, versions: artifact.currentVersion, calls: calls.map(c => c.name) }
      console.log(`[template-choice] ${JSON.stringify(line)}`)
      if (process.env.TEMPLATE_DUMP) console.log(`[template-choice-args] ${JSON.stringify(calls.map(c => ({ name: c.name, args: Object.fromEntries(Object.entries(c.args).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 160) : v])) })))}`)
      if (SHOTS) {
        const out = join(SHOTS, 'template-choice')
        mkdirSync(out, { recursive: true })
        writeFileSync(join(out, `${item.id}.html`), version.content)
        appendFileSync(join(out, 'summary.jsonl'), `${JSON.stringify(line)}\n`)
        const view = await openArtifactPage(window, artifact.id)
        await window.waitForTimeout(2500)
        await view.screenshot({ path: join(out, `${item.id}.png`) })
      }

      if (item.use) await useTool(window, artifact.id)
      expect(artifacts, `${item.id}: one artifact`).toHaveLength(1)
      if (artifact.type === 'data' && item.dataOk) {
        expect(DESIGN_STYLE_IDS as readonly string[], `${item.id}: a dashboard in a design style`).toContain(dataStyle)
      } else {
        expect(artifact.type, `${item.id}: an html page${item.appOk ? ' or an app' : ''}`).toBe(app && item.appOk ? 'app' : 'html')
        expect(read, `${item.id}: the model read no template before writing`).not.toHaveLength(0)
        expect(item.fits, `${item.id}: read ${read.join(', ')}`).toContain(chosen)
      }
      expect(missing, `${item.id}: facts from the request missing on the page`).toEqual([])
      expect(askedToSave, `${item.id}: the page asked to save rows before anyone used it`).toBe(0)
      // The render check looks at the page: the model never serves or opens it itself
      expect(calls.filter(checksItself), `${item.id}: served or opened its own page`).toEqual([])
      expect(leaked, `${item.id}: the template's example text left on the page`).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      done = true
      await proxy.close()
    }
  })
}

/** A diagram asked for in chat is a diagram artifact, not a Mermaid block in the reply. (Left to look for the app's code, the model asks where it is.) */
test('a diagram request makes a diagram artifact', async ({ launch }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.skip(!!only && !only.includes('diagram'), 'not in TEMPLATE_CHOICE_ONLY')
  test.setTimeout(600_000)
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  let done = false
  try {
    const { window, pageErrors } = await launch()
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
    const ws = await currentWorkspace(window)
    await sendPrompt(window, 'Draw how a chat message flows through our app: the composer sends it to the main process, the session manager queues it, the agent calls the model, tool calls go through the permission check, and the reply streams back to the chat view. Go by this description, there is no code to read here.')
    const allowing = allowPrompts(window, () => done)
    await turnEnds(window)
    done = true
    await allowing
    const artifacts = await listArtifactsViaRpc(window, ws)
    const calls = proxy.toolCalls().map(c => c.name.replace(/^mcp__session__/, ''))
    console.log(`[template-choice] ${JSON.stringify({ id: 'diagram', types: artifacts.map(a => a.type), calls })}`)
    expect(artifacts.map(a => a.type), 'one diagram artifact').toEqual([expect.stringMatching(/^(?:mermaid|svg)$/)])
    // "Session manager" and "SessionManager" are both a name for it
    const content = readVersionFromDisk(ws, artifacts[0]!.id).content.toLowerCase().replace(/\s+/g, '')
    for (const part of ['composer', 'sessionmanager', 'permission']) expect(content, `the diagram names the ${part}`).toContain(part)
    if (SHOTS) {
      const out = join(SHOTS, 'template-choice')
      mkdirSync(out, { recursive: true })
      const view = await openArtifactPage(window, artifacts[0]!.id)
      await window.waitForTimeout(2500)
      await view.screenshot({ path: join(out, 'diagram.png') })
    }
    expect(pageErrors).toEqual([])
  } finally {
    done = true
    await proxy.close()
  }
})
