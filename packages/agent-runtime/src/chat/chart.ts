/**
 * Numbers that a chat program draws itself (USE-4, #2468). Slack has a block for it and Teams an element of a card, so no picture is made, sent or kept, and no right to upload files is needed.
 * What a chart shows stands in the text of its message too: for whoever does not see it, and for a client that does not draw it.
 */
export interface Chart {
  title: string
  /** One time after the other: a line between them says something. */
  isLine: boolean
  labels: readonly string[]
  /** Each has a number for each label. The name of a single one is what is counted. */
  series: ReadonlyArray<{ name: string; values: readonly number[] }>
}

/** What both of them draw: fewer is no picture, and more is not read on a phone. */
export const CHART_LIMITS = { labels: 20, labelChars: 20, series: 6, titleChars: 50 } as const

/** No chat program says whether a sign that calls people, such as `<!here>`, does so in a chart too: so none stands there. */
const short = (text: string, most: number): string => {
  const line = text.replaceAll('<', '‹').replaceAll('>', '›').replace(/\s+/g, ' ').trim()
  return line.length <= most ? line : `${line.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
}

/** The chart as both of them take it, or null when they would not, or it would say something wrong: two names that look the same once they are short, a number that is none. */
export function drawable({ title, isLine, labels, series }: Chart): Chart | null {
  const names = labels.map((label) => short(label, CHART_LIMITS.labelChars))
  const parts = series.map(({ name, values }) => ({ name: short(name, CHART_LIMITS.labelChars), values }))
  const isPlain = (all: readonly string[]): boolean => all.every((one) => one !== '') && new Set(all).size === all.length
  if (names.length < 2 || names.length > CHART_LIMITS.labels || parts.length < 1 || parts.length > CHART_LIMITS.series || !isPlain(names) || !isPlain(parts.map(({ name }) => name))) return null
  if (parts.some(({ values }) => values.length !== names.length || !values.every(Number.isFinite))) return null
  return { title: short(title, CHART_LIMITS.titleChars) || '…', isLine, labels: names, series: parts }
}
