/** The four kinds of real work on the page Quality (EVA-3): runs, single answers, whole conversations and calls of tools, and how each of them is called in a sentence. */
import { WORK_KINDS, type WorkKind } from '@nexgile/agent-spec/work-kinds'
import type { Texts } from '../i18n/index.ts'
import type { AgentScore } from './words.ts'

export { WORK_KINDS, type WorkKind }
export type Sample = AgentScore['samples'][number]

/** `?kind=call`. Undefined: nobody has chosen one. */
export const kindIn = (query: URLSearchParams): WorkKind | undefined => WORK_KINDS.find((one) => one === query.get('kind'))

/** The words for so many of them, in the cases that a sentence needs: German says `4 Aufrufe` and `von 4 Aufrufen`. */
export function nounsOf({ t, language }: Pick<Texts, 't' | 'language'>, kind: WorkKind, count = 2): { works: string; Works: string; ofWorks: string; no: string } {
  const works = t(`quality.noun.${kind}`, { count })
  return { works, Works: works.slice(0, 1).toLocaleUpperCase(language) + works.slice(1), ofWorks: t(`quality.nounOf.${kind}`, { count }), no: t(`quality.no.${kind}`) }
}

/** Those that have something to do with this kind: what it does, and what it did when its release was another one. */
export const isOfKind = ({ does, runs, judged, setting }: Pick<AgentScore, 'does' | 'runs' | 'judged' | 'setting'>, kind: WorkKind): boolean => does.includes(kind) || runs + judged > 0 || (does.length === 0 && setting !== null)

export interface SampleRow {
  kind: WorkKind
  /** Runs and answers are chosen together, and the agent does both. */
  isBoth: boolean
  /** Null: of this kind nothing is judged. */
  sample: Sample | null
}
/** What is judged of an agent, and which of its work is not. */
export function sampleRows({ does, samples }: Pick<AgentScore, 'does' | 'samples'>): SampleRow[] {
  const rows: SampleRow[] = []
  for (const kind of WORK_KINDS) {
    const sample = samples.find(({ covers }) => covers.includes(kind)) ?? null
    const doesIt = does.includes(kind)
    if (!doesIt && (sample === null || (sample.covers.length > 1 && does.length > 0) || sample.kind !== kind)) continue
    if (sample !== null && rows.some((row) => row.sample === sample)) continue
    rows.push({ kind, isBoth: sample !== null && sample.covers.length > 1 && (does.length === 0 || sample.covers.every((one) => does.includes(one))), sample })
  }
  return rows
}

/** `5 %, at least 20`, `each tool, 5 or more` */
export function shareText({ t, language }: Pick<Texts, 't' | 'language'>, { kind, percent, atLeast }: Pick<Sample, 'kind' | 'percent' | 'atLeast'>): string {
  const [share, least] = [new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 2 }).format(percent / 100), atLeast.toLocaleString(language)]
  if (percent === 0 && atLeast === 0) return t('quality.samples.onlyMarked')
  if (kind === 'call') return percent === 0 ? t('quality.samples.eachToolLeast', { least }) : atLeast === 0 ? t('quality.samples.eachToolShare', { share }) : t('quality.samples.eachTool', { share, least })
  return percent === 0 ? t('quality.samples.onlyLeast', { least }) : atLeast === 0 ? share : t('quality.samples.least', { share, least })
}

/** Which calls the page is about, as `?only=` says it. */
export const ONLY = ['changes', 'failed'] as const
export type Only = (typeof ONLY)[number]
export const onlyIn = (query: URLSearchParams): Only | undefined => ONLY.find((one) => one === query.get('only'))
