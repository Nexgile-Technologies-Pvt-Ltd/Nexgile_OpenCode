/**
 * The designed templates (ART-53, #290): eighteen finished pages in twelve categories, each built on
 * a design style (`design-styles.ts`) and the kit's components (`kit:ui.css`). The files live in
 * `packages/agent-resources/resources/docs/artifact-templates/<id>.html` and are synced to
 * `~/.nexgile-opencode/docs/artifact-templates/` with the other docs.
 *
 * The agent gets a template's source from `create_artifact { type: "html", template: "<id>" }` and
 * re-does its content (and, when it fits the subject better, its style). The gallery's template
 * picker lists the same catalog. Browser-safe.
 */

import type { DesignStyleId } from './design-styles.ts'
import { APP_STARTERS, appStarterFile } from './app-starters.ts'

export type DesignTemplateCategory =
  | 'dashboard'
  | 'landing'
  | 'header'
  | 'kpi'
  | 'report'
  | 'brief'
  | 'story'
  | 'comparison'
  | 'pricing'
  | 'tool'
  | 'plan'
  | 'article'

/** Categories in the order the gallery and the guide show them, with their label. */
export const DESIGN_TEMPLATE_CATEGORIES: ReadonlyArray<{ id: DesignTemplateCategory; label: string }> = [
  { id: 'dashboard', label: 'Dashboards' },
  { id: 'kpi', label: 'KPI cards' },
  { id: 'landing', label: 'Landing pages' },
  { id: 'header', label: 'Headers and heroes' },
  { id: 'report', label: 'Reports' },
  { id: 'brief', label: 'Proposals and briefs' },
  { id: 'story', label: 'Case studies' },
  { id: 'comparison', label: 'Comparisons' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'tool', label: 'Tools' },
  { id: 'plan', label: 'Roadmaps and plans' },
  { id: 'article', label: 'Articles and explainers' },
]

export interface DesignTemplate {
  id: string
  /** The name shown in the gallery. */
  name: string
  category: DesignTemplateCategory
  /**
   * The style the file is shown in (`kit:styles/<style>.css`). Only an example: the page takes the style
   * that suits its own subject, and any of the twelve works with the same markup.
   */
  style: DesignStyleId
  /** What it is for, in a few words. */
  useFor: string
  /** What is on the page, in order. */
  layout: string
  /** Has a script that does something (filters, inputs) beyond drawing charts. */
  interactive?: boolean
}

export const DESIGN_TEMPLATES: readonly DesignTemplate[] = [
  { id: 'dashboard-analytics', name: 'Analytics dashboard', category: 'dashboard', style: 'studio', useFor: 'SaaS or product metrics: KPIs, a trend and a breakdown', layout: 'header band, four KPI cards (sparkline, progress, delta, accent), area chart beside a donut, table' },
  { id: 'dashboard-executive', name: 'Executive dashboard', category: 'dashboard', style: 'midnight', useFor: 'A board or leadership summary against plan', layout: 'hero headline with a stat band, bars against plan beside regional progress bars, three decisions' },
  { id: 'dashboard-operations', name: 'Operations dashboard', category: 'dashboard', style: 'terminal', useFor: 'Service health, incidents, SLOs and on-call', layout: 'status strip, ring KPIs, line chart with a dashed target beside an incident timeline, service table' },
  { id: 'kpi-cards', name: 'KPI cards', category: 'kpi', style: 'executive', useFor: 'A set of headline figures with changes and mini trends', layout: 'hero KPI with a sparkline and a day split, stacked KPI and accent KPI, ring, progress, bar and tinted KPIs, stat band' },
  { id: 'landing-product', name: 'Product landing page', category: 'landing', style: 'aurora', useFor: 'A software product or app', layout: 'floating nav, centred hero with a product shot, logos, features, steps, pricing, quote, FAQ, closing banner' },
  { id: 'landing-event', name: 'Event page', category: 'landing', style: 'sunset', useFor: 'A conference, festival, course or meetup', layout: 'bar nav, split hero with a date card and stats, two-day programme, speakers, tickets, banner' },
  { id: 'landing-service', name: 'Service business page', category: 'landing', style: 'botanical', useFor: 'A studio, agency, school or local business', layout: 'nav, split hero with an illustration, services, process steps, two quotes, prices beside FAQ, booking banner' },
  { id: 'headers-showcase', name: 'Header options', category: 'header', style: 'studio', useFor: 'Several header and hero designs to choose from', layout: 'four framed options: classic split, centred with a glow, dark banner, editorial' },
  { id: 'report-findings', name: 'Findings report', category: 'report', style: 'paper', useFor: 'Research, an audit, an analysis or a post-mortem', layout: 'title block, answer callout, stat band, numbered findings with a chart and a table, ordered actions' },
  { id: 'report-status', name: 'Status report', category: 'report', style: 'nordic', useFor: 'A project or programme status update', layout: 'title with the overall rating, ring, budget and count KPIs, milestones timeline beside risks, owners' },
  { id: 'brief-proposal', name: 'Proposal one-pager', category: 'brief', style: 'executive', useFor: 'A proposal, a brief or a decision request', layout: 'the ask in a banner, argument with a stat band, three-phase roadmap and risks beside an at-a-glance box, decision bar' },
  { id: 'case-study', name: 'Case study', category: 'story', style: 'bold', useFor: 'A customer story or case study (also one about our own product, never a landing page), or a project write-up with results', layout: 'loud title band with three results, problem, approach and a before/after table, quote, closing line' },
  { id: 'comparison-options', name: 'Options comparison', category: 'comparison', style: 'mono', useFor: 'Two to four options compared, with a recommendation', layout: 'recommendation callout, one card per option with a score, pros and cons, side-by-side table' },
  { id: 'pricing-tiers', name: 'Pricing page', category: 'pricing', style: 'midnight', useFor: 'Plans and prices with a feature table', layout: 'centred head with a monthly/yearly switch, three plan cards, comparison table, billing FAQ', interactive: true },
  { id: 'tool-tracker', name: 'Tracker', category: 'tool', style: 'studio', useFor: 'Items with status and owner, filtered and searched', layout: 'counts by status, filter toggle and search, sortable table with status badges, empty state, add form', interactive: true },
  { id: 'tool-calculator', name: 'Calculator', category: 'tool', style: 'nordic', useFor: 'Inputs that compute results live (ROI, savings, pricing)', layout: 'sliders, a price field and a switch beside three result cards and a chart, assumptions', interactive: true },
  { id: 'plan-roadmap', name: 'Roadmap', category: 'plan', style: 'aurora', useFor: 'A roadmap or plan by quarter or phase', layout: 'hero with a theme, four quarter columns of items with status, milestone strip, open bets' },
  { id: 'article-explainer', name: 'Explainer article', category: 'article', style: 'editorial', useFor: 'A long read that explains how something works', layout: 'centred masthead, drop cap, inline diagram, pull quote, chart, key-facts box' },
]

/** The starter templates' earlier names (ART-15), still accepted. */
export const DESIGN_TEMPLATE_ALIASES: Readonly<Record<string, string>> = {
  report: 'report-findings',
  'one-pager': 'brief-proposal',
  dashboard: 'dashboard-analytics',
  comparison: 'comparison-options',
  tracker: 'tool-tracker',
}

/** A template by id, an earlier name, or its gallery name (any case). */
export function getDesignTemplate(name: string): DesignTemplate | undefined {
  const key = name.trim().toLowerCase()
  const id = DESIGN_TEMPLATE_ALIASES[key] ?? key
  return DESIGN_TEMPLATES.find(t => t.id === id || t.name.toLowerCase() === key)
}

export const designTemplateFile = (id: string): string => `artifact-templates/${id}.html`

/** The catalog as the guide and the design brief show it. */
export function designTemplatesCatalogMarkdown(): string {
  const rows = DESIGN_TEMPLATE_CATEGORIES.flatMap(category =>
    DESIGN_TEMPLATES.filter(t => t.category === category.id).map(
      t => `| ${category.label} | \`${t.id}\` | ${t.useFor} | \`${t.style}\` | ${t.layout} |`,
    ),
  )
  return ['| Category | Template | Use it for | Shown in | Layout |', '| --- | --- | --- | --- | --- |', ...rows].join('\n')
}

/**
 * The catalog as the html design brief lists it: no category (the id says it) and no style it is shown in
 * (the style is chosen for the subject; the template call names its example style), so the brief has room
 * for its palette and figures rules under `PAGE_QUICKSTART_MAX_BYTES`.
 */
export function designTemplatesBriefMarkdown(): string {
  const rows = DESIGN_TEMPLATE_CATEGORIES.flatMap(category =>
    DESIGN_TEMPLATES.filter(t => t.category === category.id).map(t => `| \`${t.id}\` | ${t.useFor} | ${t.layout} |`),
  )
  return ['| Template | Use it for | Layout |', '| --- | --- | --- |', ...rows].join('\n')
}

/** Where the catalog file lives beside the templates (`~/.nexgile-opencode/docs/artifact-templates/catalog.json`). */
export const DESIGN_TEMPLATES_CATALOG_FILE = 'artifact-templates/catalog.json'

/**
 * The catalog as a file (ART-53): for each template its category, style, what it is for, its layout and
 * its file, plus the categories in gallery order and the earlier names. `bun run artifacts:design-kit`
 * writes it to `packages/agent-resources/resources/docs/artifact-templates/catalog.json`; a unit test fails when the
 * file is behind this list.
 */
export function designTemplatesCatalogJson(): string {
  const label = (id: DesignTemplateCategory) => DESIGN_TEMPLATE_CATEGORIES.find(c => c.id === id)!.label
  const catalog = {
    $comment: 'Written from packages/shared/src/artifacts/design-templates.ts by bun run artifacts:design-kit. Do not edit by hand.',
    categories: DESIGN_TEMPLATE_CATEGORIES.map(c => ({ id: c.id, label: c.label })),
    templates: DESIGN_TEMPLATES.map(t => ({
      id: t.id,
      name: t.name,
      category: t.category,
      categoryLabel: label(t.category),
      style: t.style,
      useFor: t.useFor,
      layout: t.layout,
      interactive: t.interactive === true,
      file: designTemplateFile(t.id),
    })),
    aliases: DESIGN_TEMPLATE_ALIASES,
    // ART-72: the starter apps, TSX modules for `app` artifacts (`create_artifact { type: "app", template }`)
    apps: APP_STARTERS.map(starter => ({
      id: starter.id,
      name: starter.name,
      type: 'app',
      style: starter.style,
      useFor: starter.useFor,
      layout: starter.layout,
      file: appStarterFile(starter.id),
    })),
  }
  return `${JSON.stringify(catalog, null, 2)}\n`
}
