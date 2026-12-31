import { ccpa } from './ccpa.ts'
import { euAiAct } from './eu-ai-act.ts'
import { fair } from './fair.ts'
import { fedramp } from './fedramp.ts'
import { finance } from './finance.ts'
import { gdpr } from './gdpr.ts'
import { hipaa } from './hipaa.ts'
import { iso27001 } from './iso-27001.ts'
import type { LawSet, LawSetId } from './law-set.ts'
import { mas } from './mas.ts'
import { pciDss } from './pci-dss.ts'
import { pdpaSg } from './pdpa-sg.ts'
import { soc2 } from './soc2.ts'

/** In the order of the page. */
export const LAW_SETS: readonly LawSet[] = [soc2, iso27001, pciDss, ccpa, fedramp, mas, pdpaSg, euAiAct, gdpr, hipaa, finance, fair]
export const findLawSet = (id: LawSetId): LawSet => LAW_SETS.find((set) => set.id === id)!
