import { pointsIn, rulesOf } from './abilities.ts'
import type { LawSet } from './law-set.ts'

/** The page of the authority with all its guidelines. */
const URL = 'https://www.mas.gov.sg/regulation/guidelines'

/**
 * What the Monetary Authority of Singapore expects of banks, insurers and other financial institutions when they work with agents: the Technology Risk
 * Management Guidelines of 18 January 2021 (TRM), the Guidelines on Outsourcing for banks that hold since 11 December 2024 (OUT), the fourteen
 * principles of fairness, ethics, accountability and transparency of 2018 (FEAT), and the Guidelines on Artificial Intelligence Risk Management of
 * 7 October 2026 (AI). Of each document every section or paragraph that expects something. The words are ours.
 */
export const mas: LawSet = {
  id: 'mas', edition: 1, asOf: '2026-12-31', hasNote: true,
  rules: rulesOf(URL, {
    inventory: 'TRM-3.3 TRM-7.2 AI-4.2 AI-4.5 AI-4.7',
    providers: 'TRM-3.4 OUT-3.3 OUT-3.4 OUT-3.5 AI-5.10 AI-5.11 FEAT-8',
    abroad: 'OUT-3.10 OUT-A2',
    'can-leave': 'OUT-3.7 AI-5.11',
    'tests-apart': 'TRM-5.7 TRM-6.1',
    'least-rights': 'TRM-6.4 TRM-9.1 AI-5.15',
    'up-to-date': 'TRM-7.4 TRM-7.3',
    'settings-recorded': 'TRM-7.5 TRM-9.2',
    releases: 'TRM-7.5 TRM-7.6 AI-5.14 AI-5.18 AI-5.25 FEAT-7',
    'signed-releases': 'TRM-7.6',
    alerts: 'TRM-7.7 TRM-12.2 AI-5.23',
    watched: 'TRM-7.8 TRM-12.2 AI-5.23 FEAT-4',
    'incident-plan': 'TRM-7.7 TRM-12.3 OUT-2.2',
    once: 'TRM-8.1',
    'restore-tried': 'TRM-8.3 TRM-8.4',
    'record-copies': 'TRM-8.4',
    areas: 'TRM-9.1 OUT-3.6',
    names: 'TRM-9.1',
    'roles-recorded': 'TRM-9.1',
    'roles-reviewed': 'TRM-9.1',
    'unused-people': 'TRM-9.1',
    'duties-apart': 'TRM-9.1',
    'two-administrators': 'TRM-9.2',
    'second-factor': 'TRM-9.2 TRM-9.3',
    'session-hours': 'TRM-9.3',
    'secrets-kept': 'TRM-10.2 TRM-11.1',
    'key-age': 'TRM-10.2',
    'plain-lines': 'TRM-10.1 TRM-11.1',
    'lines-checked': 'TRM-11.2',
    'network-limited': 'TRM-11.2',
    personal: 'TRM-11.1 OUT-3.6 AI-5.4',
    leaves: 'TRM-11.1',
    virus: 'TRM-11.3',
    orders: 'TRM-12.2 AI-5.15 AI-5.16',
    'record-stream': 'TRM-12.2',
    'record-sealed': 'TRM-12.2',
    'log-stays': 'TRM-12.2 AI-5.17',
    record: 'AI-5.17 FEAT-13',
    auditors: 'TRM-15.1 OUT-3.9',
    groups: 'FEAT-1 FEAT-2 FEAT-3 AI-5.7 AI-5.8',
    'person-decides': 'FEAT-10 FEAT-11 AI-5.9',
    'told-of-ai': 'FEAT-12 AI-5.6',
    explained: 'FEAT-13 FEAT-14 AI-5.5',
    'second-person': 'AI-5.9 TRM-14.2',
    stops: 'AI-5.3 AI-5.23',
    budgets: 'AI-6.3 TRM-8.1',
  }),
  points: {
    edition: 'TRM 2021, OUT 2024, FEAT 2018 and AI 2026',
    all: pointsIn(`
      TRM-3.1 TRM-3.2 TRM-3.3 TRM-3.4 TRM-3.5 TRM-3.6 TRM-4.1 TRM-4.2 TRM-4.3 TRM-4.4 TRM-4.5 TRM-5.1 TRM-5.2 TRM-5.3 TRM-5.4 TRM-5.5 TRM-5.6 TRM-5.7 TRM-5.8 TRM-6.1 TRM-6.2 TRM-6.3 TRM-6.4 TRM-6.5
      TRM-7.1 TRM-7.2 TRM-7.3 TRM-7.4 TRM-7.5 TRM-7.6 TRM-7.7 TRM-7.8 TRM-8.1 TRM-8.2 TRM-8.3 TRM-8.4 TRM-8.5 TRM-9.1 TRM-9.2 TRM-9.3 TRM-10.1 TRM-10.2 TRM-11.1 TRM-11.2 TRM-11.3 TRM-11.4 TRM-11.5
      TRM-12.1 TRM-12.2 TRM-12.3 TRM-13.1 TRM-13.2 TRM-13.3 TRM-13.4 TRM-13.5 TRM-13.6 TRM-14.1 TRM-14.2 TRM-14.3 TRM-14.4 TRM-15.1 TRM-A TRM-B TRM-C
      OUT-2.1 OUT-2.2 OUT-3.1 OUT-3.2 OUT-3.3 OUT-3.4 OUT-3.5 OUT-3.6 OUT-3.7 OUT-3.8 OUT-3.9 OUT-3.10 OUT-3.11 OUT-3.12 OUT-A2
      FEAT-1 FEAT-2 FEAT-3 FEAT-4 FEAT-5 FEAT-6 FEAT-7 FEAT-8 FEAT-9 FEAT-10 FEAT-11 FEAT-12 FEAT-13 FEAT-14
      AI-1.7 AI-2.5 AI-3.1 AI-3.2 AI-3.3 AI-3.4 AI-3.5 AI-3.6 AI-4.1 AI-4.2 AI-4.3 AI-4.4 AI-4.5 AI-4.6 AI-4.7 AI-4.8 AI-4.9 AI-4.10 AI-4.11 AI-4.12 AI-4.13
      AI-5.1 AI-5.2 AI-5.3 AI-5.4 AI-5.5 AI-5.6 AI-5.7 AI-5.8 AI-5.9 AI-5.10 AI-5.11 AI-5.12 AI-5.13 AI-5.14 AI-5.15 AI-5.16 AI-5.17 AI-5.18 AI-5.19 AI-5.20 AI-5.21 AI-5.22 AI-5.23 AI-5.24 AI-5.25 AI-5.26
      AI-6.1 AI-6.2 AI-6.3`),
    notTouched: new Set(pointsIn('TRM-8.5 TRM-11.4 TRM-11.5 TRM-B TRM-C OUT-3.12')),
  },
}
