import type { FeatureDesign, SpecNotInDesign } from '@nexgile/platform-client'

let made = 0
export const uid = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
export const AT = '2026-12-28T10:00:00.000Z'

/** The design of a feature of its own; without a word it is up to date. */
export function designOf(over: Partial<FeatureDesign> = {}): FeatureDesign {
  const state = over.state ?? 'up_to_date'
  const design = state === 'none' ? null : { documentId: uid(900), name: 'saved-basket', title: 'Saved basket', changedAt: AT }
  return { featureId: uid(++made), featureName: 'saved-basket', featureTitle: 'Saved basket', design, state, behind: [], behindCount: 0, suggestions: 0, finishedSpecs: 0, ...over }
}

/** A finished spec whose design is not in it. */
export function notIn(title: string, update: Partial<SpecNotInDesign['update']> = {}): SpecNotInDesign {
  return { specId: uid(++made), slug: title.toLowerCase().replaceAll(' ', '-'), title, finishedAt: AT, update: { state: 'none', reason: null, jobId: null, suggestionCount: null, at: null, ...update } }
}

/** An answer of the service that is a refusal. */
export const isFrom = (status: number, code: string, details: Record<string, unknown>) => ({ status, code, details, message: `${code} in English`, requestId: 'req_1' })
