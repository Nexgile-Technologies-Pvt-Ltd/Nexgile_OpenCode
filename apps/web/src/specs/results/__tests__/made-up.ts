/** Made-up answers of the routes of Results, for its unit tests. */
import { RESULT_LIMITS, type OrgResultsProject, type ProjectResults, type ResultNumber, type ResultNumberName, type ResultState } from '@nexgile/platform-client'

const NO_TREND = Array.from({ length: RESULT_LIMITS.points }, () => null)

export const counted = (value: number): ResultNumber => ({ state: 'counted', value, from: 8, part: null, leftOut: 0, totalUsd: null, before: null, trend: NO_TREND })
export const none = (state: Exclude<ResultState, 'counted'>): ResultNumber => ({ ...counted(0), state, value: null, from: 0 })

type Numbers = ProjectResults['numbers']
export const numbersOf = (some: Partial<Record<ResultNumberName, ResultNumber>>): Numbers => ({ agreed: none('few'), merged: none('few'), sentBack: none('few'), tested: none('no_release'), differences: none('none_found'), cost: none('few'), ...some })

const cell = ({ state, value, from, part, leftOut, totalUsd }: ResultNumber) => ({ state, value, from, part, leftOut, totalUsd })
export function project(name: string, some: Partial<Record<ResultNumberName, ResultNumber>>): OrgResultsProject {
  const { agreed, merged, sentBack, tested, differences, cost } = numbersOf(some)
  const id = `00000000-0000-4000-8000-${[...name].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 1e12, 7).toString().padStart(12, '0')}`
  return { id, key: name.replace(/[^a-z0-9]/gi, '').slice(0, 6).toUpperCase(), name, numbers: { agreed: cell(agreed), merged: cell(merged), sentBack: cell(sentBack), tested: cell(tested), differences: cell(differences), cost: cell(cost) } }
}

export const results = (numbers: Numbers): ProjectResults => ({
  period: { kind: 'quarter', from: '2026-10-01', to: '2026-12-31', beforeFrom: '2026-07-01', beforeTo: '2026-09-30', running: true },
  madeAt: '2026-12-28T12:00:00.000Z',
  since: '2026-05-04',
  numbers,
})
