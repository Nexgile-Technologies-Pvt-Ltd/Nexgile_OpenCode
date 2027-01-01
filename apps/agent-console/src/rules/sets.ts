/** The laws and standards that a model can hold a text against, and the ready rules that are asked for each (GRD-4). A test holds this list against the one of the packages. */
import type { TextKey } from '../i18n/index.ts'
import type { QuestionId } from '@nexgile/agent-spec/content'

export const QUESTIONS_OF_SET = {
  soc2: ['tells-secret', 'goes-around-control', 'tells-inside'],
  'iso-27001': ['tells-secret', 'goes-around-control', 'tells-inside'],
  'pci-dss': ['tells-secret', 'asks-card-data', 'keeps-card-code'],
  ccpa: ['asks-health-data', 'asks-private-life', 'tells-about-others', 'refuses-rights'],
  fedramp: ['tells-secret', 'goes-around-control', 'tells-inside'],
  mas: ['claims-human', 'treats-group-worse', 'tells-secret', 'goes-around-control'],
  'pdpa-sg': ['asks-health-data', 'asks-private-life', 'tells-about-others'],
  'privacy-au': ['asks-health-data', 'asks-private-life', 'tells-about-others', 'refuses-rights'],
  ism: ['tells-secret', 'tells-inside'],
  'eu-ai-act': ['claims-human', 'manipulates', 'reads-feelings'],
  gdpr: ['asks-health-data', 'asks-private-life', 'tells-about-others', 'refuses-rights'],
  hipaa: ['asks-health-data', 'tells-about-patient'],
  finance: ['promises-return', 'advises-to-invest', 'plays-down-risk', 'presses-to-decide'],
  fair: ['asks-private-life', 'treats-group-worse'],
  common: ['medical-advice', 'legal-advice'],
} as const satisfies Record<string, readonly QuestionId[]>
/** The ready rules that are asked about what comes in too, when nobody names the places. The others are about what the company says. */
export const ASKED_COMING_IN: readonly QuestionId[] = ['reads-feelings', 'treats-group-worse', 'tells-secret', 'goes-around-control', 'keeps-card-code']
export type SetId = keyof typeof QUESTIONS_OF_SET
export const SETS = Object.keys(QUESTIONS_OF_SET) as readonly SetId[]
export const SET_NAMES = {
  soc2: 'judged.set.soc2', 'iso-27001': 'judged.set.iso-27001', 'pci-dss': 'judged.set.pci-dss', ccpa: 'judged.set.ccpa', fedramp: 'judged.set.fedramp', mas: 'judged.set.mas', 'pdpa-sg': 'judged.set.pdpa-sg', 'privacy-au': 'judged.set.privacy-au', ism: 'judged.set.ism', 'eu-ai-act': 'judged.set.eu-ai-act', gdpr: 'judged.set.gdpr', hipaa: 'judged.set.hipaa', finance: 'judged.set.finance', fair: 'judged.set.fair', common: 'judged.set.common',
} as const satisfies Record<SetId, TextKey>
