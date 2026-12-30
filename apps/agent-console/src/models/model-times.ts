/** How long the models of an area take (SEE-1), as the page of the models shows it: each model with its days. */
import type { Answer } from '../api/client.ts'

export type TimesOfModels = Answer<'models.times'>
export type TimesOfModel = TimesOfModels['models'][number]
/** They change slowly, and are worked out from every call of these days. */
export const EVERY_TIMES_MS = 60_000
export const PARTS_OF_HUNDRED = ['half', 'p95', 'p99'] as const

export const keyOfModel = ({ connection, model }: Pick<TimesOfModel, 'connection' | 'model'>): string => JSON.stringify([connection, model])

export interface ModelWithDays {
  key: string
  all: TimesOfModel
  /** The newest day first. */
  days: TimesOfModel[]
}

/** Each model with its days, in the order of the answer: the one with the most calls first. */
export function withDays({ models }: Pick<TimesOfModels, 'models'>): ModelWithDays[] {
  const days = Map.groupBy(models.filter(({ day }) => day !== null), keyOfModel)
  return models.filter(({ day }) => day === null).map((all) => {
    const key = keyOfModel(all)
    return { key, all, days: (days.get(key) ?? []).toSorted((a, b) => (a.day! < b.day! ? 1 : -1)) }
  })
}
