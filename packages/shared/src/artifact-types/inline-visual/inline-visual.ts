/**
 * Visuals inside a reply (ART-48, #281), ported from the Coding Agent's
 * `packages/types/src/inline-visual.ts` (AR-14, Nexgile-CodingAgent#1105, branch `feat/artifacts`):
 * a short chart, table or timeline drawn in the message itself, sized to the message, and kept
 * with **Save as artifact** (chart → data artifact, table → sheet, timeline → doc). One not
 * saved stays only in the message.
 *
 * The model asks for one with a fenced block whose language names the kind and whose body is
 * one JSON object (`INLINE_VISUALS_GUIDANCE`). Data only: no HTML, no link, no image and no
 * address. A block that is not valid JSON in this form shows the designed error with its source.
 *
 * Pure and browser-safe (the renderer and the system prompt both read it).
 */

import { z } from 'zod'
import type { ChartSpec } from '../../artifacts/chart-spec.ts'

export const INLINE_VISUAL_KINDS = ['chart', 'table', 'timeline'] as const
export type InlineVisualKind = (typeof INLINE_VISUAL_KINDS)[number]

/** A short visual: a longer block shows the error with its source. */
export const INLINE_VISUAL_MAX_SOURCE = 16_000

export const INLINE_CHART_TYPES = ['bar', 'line', 'pie', 'doughnut'] as const
export type InlineChartType = (typeof INLINE_CHART_TYPES)[number]

/** The kit's semantic colours (`data-tone`), for a timeline's events. */
export const INLINE_VISUAL_TONES = ['good', 'warn', 'bad', 'info'] as const

/** A pie or a doughnut: one colour per slice rather than per dataset. */
const isRound = (type: InlineChartType) => type === 'pie' || type === 'doughnut'

/**
 * A chart's series colours, in a fixed order and never cycled (a dataset, or
 * a slice, past the sixth is refused): the chat sets them from the app's
 * chart tokens (ART-12), in light and dark.
 * Not the kit's good, warn and bad, which say a state, not a series.
 */
export const INLINE_CHART_SERIES_TOKENS = [
  '--chart-series-1',
  '--chart-series-2',
  '--chart-series-3',
  '--chart-series-4',
  '--chart-series-5',
  '--chart-series-6',
] as const

const title = z.string().max(120).optional()
/** A label, a column or a time: a number is written as it is. */
const word = (max: number) => z.union([z.string().max(max), z.number().finite()]).transform(String)

const inlineChartSchema = z
  .object({
    type: z.enum(INLINE_CHART_TYPES).default('bar'),
    title,
    /** Bars along the side, for long labels. */
    horizontal: z.boolean().optional(),
    labels: z.array(word(80)).min(1).max(40),
    datasets: z
      .array(
        z.object({
          label: z.string().max(80).optional(),
          /** One value per label; `null` leaves a gap. */
          data: z.array(z.number().finite().nullable()).min(1).max(40),
        }),
      )
      .min(1)
      .max(6),
  })
  .refine((chart) => chart.datasets.every((set) => set.data.length === chart.labels.length), {
    message: 'one value per label in every dataset',
  })
  .refine((chart) => !isRound(chart.type) || chart.labels.length <= INLINE_CHART_SERIES_TOKENS.length, {
    message: 'a pie or doughnut has at most one slice per series colour',
  })
export type InlineChart = z.output<typeof inlineChartSchema>

const inlineTableSchema = z
  .object({
    title,
    columns: z.array(word(80)).min(1).max(12),
    rows: z
      .array(z.array(z.union([z.string().max(300), z.number().finite(), z.boolean(), z.null()])).max(12))
      .min(1)
      .max(100),
  })
  .refine((table) => table.rows.every((row) => row.length <= table.columns.length), {
    message: 'no row longer than the columns',
  })
export type InlineTable = z.output<typeof inlineTableSchema>

const inlineTimelineSchema = z.object({
  title,
  items: z
    .array(
      z.object({
        time: word(60).optional(),
        title: z.string().min(1).max(160),
        text: z.string().max(400).optional(),
        tone: z.enum(INLINE_VISUAL_TONES).optional(),
      }),
    )
    .min(1)
    .max(30),
})
export type InlineTimeline = z.output<typeof inlineTimelineSchema>

export type InlineVisual =
  | { kind: 'chart'; chart: InlineChart }
  | { kind: 'table'; table: InlineTable }
  | { kind: 'timeline'; timeline: InlineTimeline }

export function isInlineVisualKind(value: unknown): value is InlineVisualKind {
  return typeof value === 'string' && (INLINE_VISUAL_KINDS as readonly string[]).includes(value)
}

/**
 * The visual a fenced block of language `kind` draws, or undefined when it is
 * not one: another language, a body over `INLINE_VISUAL_MAX_SOURCE`, text that
 * is not JSON, or JSON not in the kind's form.
 */
export function parseInlineVisual(kind: unknown, source: unknown): InlineVisual | undefined {
  if (!isInlineVisualKind(kind) || typeof source !== 'string' || source.length > INLINE_VISUAL_MAX_SOURCE) {
    return undefined
  }

  let data: unknown

  try {
    data = JSON.parse(source)
  } catch {
    return undefined
  }

  switch (kind) {
    case 'chart': {
      const parsed = inlineChartSchema.safeParse(data)
      return parsed.success ? { kind, chart: parsed.data } : undefined
    }
    case 'table': {
      const parsed = inlineTableSchema.safeParse(data)
      return parsed.success ? { kind, table: parsed.data } : undefined
    }
    case 'timeline': {
      const parsed = inlineTimelineSchema.safeParse(data)
      return parsed.success ? { kind, timeline: parsed.data } : undefined
    }
  }
}

export type InlineVisualParse = { ok: true; visual: InlineVisual } | { ok: false; error: string }

/**
 * Like `parseInlineVisual`, with the reason a block is not a visual, for the designed error the
 * chat shows over the block's source.
 */
export function parseInlineVisualResult(kind: InlineVisualKind, source: string): InlineVisualParse {
  if (source.length > INLINE_VISUAL_MAX_SOURCE) return { ok: false, error: `longer than ${INLINE_VISUAL_MAX_SOURCE} characters` }
  let data: unknown
  try {
    data = JSON.parse(source)
  } catch (e) {
    return { ok: false, error: `not JSON: ${(e as Error).message}` }
  }
  const schema = kind === 'chart' ? inlineChartSchema : kind === 'table' ? inlineTableSchema : inlineTimelineSchema
  const parsed = schema.safeParse(data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    return { ok: false, error: `${issue.path.join('.') || kind}: ${issue.message}` }
  }
  const visual = parseInlineVisual(kind, source)
  return visual ? { ok: true, visual } : { ok: false, error: 'not in the form of this kind' }
}

/** The title the visual gives itself, trimmed, if any. */
export function inlineVisualTitle(visual: InlineVisual): string | undefined {
  const given =
    visual.kind === 'chart'
      ? visual.chart.title
      : visual.kind === 'table'
        ? visual.table.title
        : visual.timeline.title
  return given?.trim() || undefined
}

/** The visual's data in one canonical form: the same visual written with other spacing is the same text. */
export function canonicalInlineVisual(visual: InlineVisual): string {
  return JSON.stringify(visual)
}

/**
 * **Save as artifact** (`saveVisualArtifact`, on every surface's own
 * protocol): the block's language and text as the reply has them, and the
 * key the page knows it by, which the answer (`visualArtifact`) carries back.
 * The extension parses the text again; nothing drawn is sent.
 */
export const inlineVisualSaveSchema = z.object({
  kind: z.enum(INLINE_VISUAL_KINDS),
  source: z.string().min(1).max(INLINE_VISUAL_MAX_SOURCE),
  key: z.string().min(1).max(100),
})
export type InlineVisualSave = z.infer<typeof inlineVisualSaveSchema>

/** The answer to a save: the artifact's id, or none when it could not be saved (the page lets the person try again). */
export const visualArtifactReplySchema = z.object({
  key: z.string().min(1).max(100),
  id: z.string().min(1).max(64).optional(),
})
export type VisualArtifactReply = z.infer<typeof visualArtifactReplySchema>

/** The most characters of a line of a label beside a horizontal bar chart's bars. */
export const INLINE_CHART_SIDE_LABEL_LINE = 24

/**
 * A label beside a horizontal bar chart's bars, as the lines it is drawn on
 * (#1144): Chart.js gives that axis at most half the chart's width and draws
 * a longer label past the canvas's edge, cut off. Words are kept whole and
 * put on lines of at most `INLINE_CHART_SIDE_LABEL_LINE` characters; a single
 * longer word is a line of its own. A label that fits is one line.
 */
export function inlineChartLabelLines(label: string, max = INLINE_CHART_SIDE_LABEL_LINE): string[] {
  const lines: string[] = []
  for (const word of label.trim().split(/\s+/)) {
    const last = lines[lines.length - 1]
    if (last !== undefined && last.length + 1 + word.length <= max) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  return lines.length > 0 ? lines : [label]
}

/**
 * The height, in CSS pixels, a horizontal bar chart's plot needs for all its
 * labels (its bands and its value axis, without a legend) (#1190): Chart.js
 * gives every label the same band, as tall as the tallest label's lines, and
 * leaves labels out where the bands are shorter. So every band holds the
 * tallest label's lines (16 px a line, 6 px between bands) or its bars (12 px
 * a dataset, 12 px between bands), whichever is more, and the chart grows
 * with its labels, all of them shown.
 */
export function inlineChartSidewaysHeight(chart: InlineChart): number {
  const lines = Math.max(1, ...chart.labels.map((label) => inlineChartLabelLines(label).length))
  return 48 + chart.labels.length * Math.max(12 + 12 * chart.datasets.length, 6 + 16 * lines)
}

/**
 * What the model is told (model-facing, in English): the three kinds, their
 * exact form, and when a fence helps rather than an artifact. Every example
 * below parses (`inline-visual.test.ts`). The system prompt's `## Inline
 * visuals` section (`prompts/system.ts`) is this text.
 */
export const INLINE_VISUALS_GUIDANCE = `## Inline visuals

For a short, one-off look at a few numbers, rows or dated events, draw a visual in your reply: a fenced block whose language is chart, table or timeline and whose body is one JSON object and nothing else (anything else shows the person an error with your source).

\`\`\`chart
{"type": "bar", "title": "Test time (s)", "labels": ["api", "ui"], "datasets": [{"label": "seconds", "data": [12.5, 3.1]}]}
\`\`\`
type is bar, line, pie or doughnut; up to 40 labels (6 for pie and doughnut) and 6 datasets, one number per label.
\`\`\`table
{"title": "Failing tests", "columns": ["File", "Failures"], "rows": [["api.spec.ts", 2]]}
\`\`\`
Up to 12 columns and 100 rows.
\`\`\`timeline
{"items": [{"time": "Mon 09:00", "title": "Build passed", "tone": "good"}, {"title": "Deploy failed", "text": "DB timeout", "tone": "bad"}]}
\`\`\`
Up to 30 items; time, text and tone (good, warn, bad, info) are optional.

Finished work someone will keep (a report, dashboard, budget, plan) is an artifact, not a fence; rows to sort or filter go in a datatable. The person keeps a fence with Save as artifact, so do not offer to save it. Say in words what it shows.`

/**
 * A `chart` fence in the form of the shared chart renderer's spec (ART-34, `ChartSpec` in
 * `@nexgile/ui` charts): a doughnut is its `donut`, a dataset its series. Structural, so this
 * package does not depend on the renderer.
 */
/**
 * A chart fence as the shared chart renderer's spec (ART-34): doughnut is `donut`; each dataset is
 * a series named by its label, else the title (one dataset), else "Series N". The renderer draws
 * bars upright and has no gaps, so `horizontal` is read but not drawn and a `null` counts as 0
 * (as `parseChartSpec` reads a missing value).
 */
export function inlineChartToChartSpec(chart: InlineChart): ChartSpec {
  return {
    kind: chart.type === 'doughnut' ? 'donut' : chart.type,
    ...(chart.title?.trim() ? { title: chart.title.trim() } : {}),
    labels: chart.labels,
    series: chart.datasets.map((set, i) => ({
      name: set.label?.trim() || (chart.datasets.length === 1 ? chart.title?.trim() || 'Values' : `Series ${i + 1}`),
      values: set.data.map(v => v ?? 0),
    })),
  }
}
