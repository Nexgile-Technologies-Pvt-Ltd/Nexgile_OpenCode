import { pointsIn, rulesOf } from './abilities.ts'
import type { LawSet } from './law-set.ts'

/** The page of ISO about the standard. Its text is sold there and is not copied here. */
const URL = 'https://www.iso.org/standard/27001'

/** ISO/IEC 27001:2022 with its Amendment 1:2024: the clauses 4 to 10, and the 93 controls of Annex A. The numbers are theirs, the words are ours. */
export const iso27001: LawSet = {
  id: 'iso-27001', edition: 1, asOf: '2026-12-30',
  rules: rulesOf(URL, {
    'second-person': 'A.5.3',
    'duties-apart': 'A.5.3',
    'two-administrators': 'A.5.3 A.8.2',
    inventory: 'A.5.9',
    leaves: 'A.5.14 A.8.12',
    'plain-lines': 'A.5.14 A.8.24',
    areas: 'A.5.15 A.8.3',
    'least-rights': 'A.5.15 A.8.26',
    names: 'A.5.16 A.8.5',
    'no-secrets': 'A.5.17 A.8.12',
    'secrets-kept': 'A.5.17 A.8.24',
    'secret-age': 'A.5.17',
    'roles-recorded': 'A.5.18 A.6.5',
    'roles-reviewed': 'A.5.18 A.8.2',
    'unused-people': 'A.5.18 A.6.5',
    'unused-keys': 'A.5.18',
    'keys-end': 'A.5.18',
    providers: 'A.5.19 A.5.20 A.5.22 A.5.23',
    'signed-releases': 'A.5.21 A.8.19',
    'incident-plan': 'A.5.24 A.5.26',
    watched: 'A.5.25 A.8.16 9.1',
    stops: 'A.5.26',
    'record-sealed': 'A.5.28 A.5.33',
    once: 'A.5.29',
    'restore-tried': 'A.5.30 A.8.13',
    'log-stays': 'A.5.33 A.8.15',
    'record-copies': 'A.5.33 A.8.13 A.8.15',
    personal: 'A.5.34 A.8.11',
    erase: 'A.5.34 A.8.10',
    copy: 'A.5.34',
    'settings-recorded': 'A.5.36 A.8.9 A.8.32',
    'session-hours': 'A.8.5',
    'idle-minutes': 'A.8.5',
    'second-factor': 'A.8.5',
    budgets: 'A.8.6',
    virus: 'A.8.7',
    'up-to-date': 'A.8.8',
    'log-ends': 'A.8.10',
    record: 'A.8.15 7.5.3',
    'record-stream': 'A.8.15 A.8.16',
    alerts: 'A.8.16',
    clock: 'A.8.17',
    'network-limited': 'A.8.20 A.8.23',
    'lines-checked': 'A.8.21',
    'key-age': 'A.8.24',
    releases: 'A.8.25 A.8.29 A.8.32',
    orders: 'A.8.26',
    'inputs-checked': 'A.8.26',
    'tests-apart': 'A.8.31 A.8.33',
    auditors: 'A.8.34',
  }),
  points: {
    edition: '2022, with Amendment 1 of 2024',
    all: pointsIn(`
      4.1 4.2 4.3 4.4 5.1 5.2 5.3 6.1.1 6.1.2 6.1.3 6.2 6.3 7.1 7.2 7.3 7.4 7.5.1 7.5.2 7.5.3 8.1 8.2 8.3 9.1 9.2.1 9.2.2 9.3.1 9.3.2 9.3.3 10.1 10.2
      A.5.1 A.5.2 A.5.3 A.5.4 A.5.5 A.5.6 A.5.7 A.5.8 A.5.9 A.5.10 A.5.11 A.5.12 A.5.13 A.5.14 A.5.15 A.5.16 A.5.17 A.5.18 A.5.19 A.5.20 A.5.21 A.5.22 A.5.23 A.5.24
      A.5.25 A.5.26 A.5.27 A.5.28 A.5.29 A.5.30 A.5.31 A.5.32 A.5.33 A.5.34 A.5.35 A.5.36 A.5.37
      A.6.1 A.6.2 A.6.3 A.6.4 A.6.5 A.6.6 A.6.7 A.6.8
      A.7.1 A.7.2 A.7.3 A.7.4 A.7.5 A.7.6 A.7.7 A.7.8 A.7.9 A.7.10 A.7.11 A.7.12 A.7.13 A.7.14
      A.8.1 A.8.2 A.8.3 A.8.4 A.8.5 A.8.6 A.8.7 A.8.8 A.8.9 A.8.10 A.8.11 A.8.12 A.8.13 A.8.14 A.8.15 A.8.16 A.8.17 A.8.18 A.8.19 A.8.20 A.8.21 A.8.22 A.8.23 A.8.24
      A.8.25 A.8.26 A.8.27 A.8.28 A.8.29 A.8.30 A.8.31 A.8.32 A.8.33 A.8.34`),
    notTouched: new Set(pointsIn('A.5.11 A.7.1 A.7.2 A.7.3 A.7.4 A.7.5 A.7.6 A.7.7 A.7.8 A.7.9 A.7.10 A.7.11 A.7.12 A.7.13 A.7.14 A.8.1')),
  },
}
