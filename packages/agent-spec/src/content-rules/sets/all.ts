import { euAiAct } from './eu-ai-act.ts'
import { fair } from './fair.ts'
import { finance } from './finance.ts'
import { gdpr } from './gdpr.ts'
import { hipaa } from './hipaa.ts'
import type { LawSet, LawSetId } from './law-set.ts'

/** In the order of the page. */
export const LAW_SETS: readonly LawSet[] = [euAiAct, gdpr, hipaa, finance, fair]
export const findLawSet = (id: LawSetId): LawSet => LAW_SETS.find((set) => set.id === id)!
