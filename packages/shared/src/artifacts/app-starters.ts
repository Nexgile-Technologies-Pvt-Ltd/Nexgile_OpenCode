/**
 * The starter apps (ART-72, #314): five finished `app` artifacts the agent starts from, as the designed
 * templates are for `html` pages (`design-templates.ts`). Each is one TSX module in
 * `packages/agent-resources/resources/docs/artifact-templates/<id>.tsx`, synced to `~/.nexgile-opencode/docs/` with the
 * other docs, and listed in `artifact-templates/catalog.json` under `apps`.
 *
 * `create_artifact { type: "app", template: "<id>" }` returns a starter's source; the agent keeps its
 * structure and components and writes the request's own content. The `@style` a starter names is the
 * example it is shown in, not a look to keep: the app takes the style that suits its subject.
 * Every starter builds with the app compiler and passes the render check (server-core
 * `__tests__/app-starters.test.ts`). Browser-safe.
 */

import type { DesignStyleId } from './design-styles.ts'

export interface AppStarter {
  id: string
  /** The name shown in the gallery and the guide. */
  name: string
  /** What it is for, in a few words. */
  useFor: string
  /** What is on the page, in order. */
  layout: string
  /** The style its `@style` comment names: only the example it is shown in. */
  style: DesignStyleId
}

export const APP_STARTERS: readonly AppStarter[] = [
  {
    id: 'tool-calculator',
    name: 'Calculator',
    useFor: 'Inputs that compute results as they change: savings, ROI, pricing, a budget',
    layout: 'sliders, number boxes with checks and a switch beside three result KPIs, a chart of the result over time, assumptions',
    style: 'nordic',
  },
  {
    id: 'tool-tracker',
    name: 'Tracker',
    useFor: 'Items with a status and an owner, added, searched, filtered and changed, kept in rows (`useRows`)',
    layout: 'counts by status, search and status filter, sortable table with status badges and row actions, add dialog with checks, empty state',
    style: 'studio',
  },
  {
    id: 'dashboard-interactive',
    name: 'Interactive dashboard',
    useFor: 'Numbers people slice: filters that change the KPIs, charts and table',
    layout: 'filter bar (region, period, compare), four KPIs, line chart with an optional comparison, bars by product beside a donut by channel, table',
    style: 'midnight',
  },
  {
    id: 'quiz',
    name: 'Quiz',
    useFor: 'A quiz, a self-check or a flashcard round with feedback and a score',
    layout: 'progress, one question at a time with its choices, check and explain, score at the end with a review of every answer, try again',
    style: 'bold',
  },
  {
    id: 'form-wizard',
    name: 'Form in steps',
    useFor: 'A sign-up, request or intake form in steps, checked before each step',
    layout: 'step indicator, one step of fields at a time with errors where they apply, back and continue, review of every answer, confirmation',
    style: 'botanical',
  },
]

/** A starter by id or gallery name (any case). */
export function getAppStarter(name: string): AppStarter | undefined {
  const key = name.trim().toLowerCase()
  return APP_STARTERS.find(starter => starter.id === key || starter.name.toLowerCase() === key)
}

export const appStarterFile = (id: string): string => `artifact-templates/${id}.tsx`

/** The starters as the app guide's quickstart shows them. */
export function appStartersCatalogMarkdown(): string {
  return [
    '| Starter | Use it for | Shown in | Layout |',
    '| --- | --- | --- | --- |',
    ...APP_STARTERS.map(starter => `| \`${starter.id}\` | ${starter.useFor} | \`${starter.style}\` | ${starter.layout} |`),
  ].join('\n')
}
