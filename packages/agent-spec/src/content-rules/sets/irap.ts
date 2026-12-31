import { pointsIn, rulesOf } from './abilities.ts'
import type { LawSet } from './law-set.ts'

/** The papers of the program: its framework for assessments, the form of the report, and the guide for whoever orders one. */
const URL = 'https://www.cyber.gov.au/irap'

/**
 * What an assessor of the Infosec Registered Assessors Program asks for, after the papers of the program of August 2026: the four stages of an
 * assessment, the papers that they read, and the parts of their report. The program has no numbers of its own, so these are ours. **Nexgile itself has no
 * such assessment.**
 */
export const irap: LawSet = {
  id: 'irap', edition: 2, asOf: '2026-12-31', hasNote: true,
  rules: rulesOf(URL, {
    record: 'Controls.5 Controls.14',
    'record-sealed': 'Controls.5',
    names: 'Controls.1',
    areas: 'Controls.9',
    'roles-recorded': 'Controls.1',
    'least-rights': 'Controls.1 Controls.16',
    auditors: 'Plan.5',
    'second-person': 'Papers.15 Controls.16',
    'settings-recorded': 'Papers.5 Papers.14',
    releases: 'Papers.5 Papers.11',
    'signed-releases': 'Papers.15 Controls.12',
    'tests-apart': 'Boundary.8',
    inventory: 'Boundary.1',
    stops: 'Controls.18',
    'secrets-kept': 'Controls.4',
    erase: 'Controls.15',
    orders: 'Controls.16',
    'log-stays': 'Controls.5',
    'log-ends': 'Controls.15',
    'record-copies': 'Controls.11',
    'record-stream': 'Controls.5',
    'plain-lines': 'Controls.10',
    'key-age': 'Controls.4',
    'secret-age': 'Controls.4',
    'two-administrators': 'Controls.3',
    'duties-apart': 'Controls.3',
    alerts: 'Controls.6',
    budgets: 'Controls.16',
    virus: 'Controls.14',
    'class-rules': 'Boundary.6',
    watched: 'Papers.6',
    'roles-reviewed': 'Controls.3',
    'restore-tried': 'Papers.12',
    providers: 'Boundary.5 Controls.12',
    'incident-plan': 'Papers.4 Controls.18',
    'up-to-date': 'Controls.7',
    'second-factor': 'Controls.2',
    abroad: 'Boundary.4',
    'class-allowed': 'Plan.4 Boundary.6',
  }),
  points: {
    edition: 'the papers of August 2026',
    all: pointsIn(`
      Plan.1 Plan.2 Plan.3 Plan.4 Plan.5 Plan.6 Boundary.1 Boundary.2 Boundary.3 Boundary.4 Boundary.5 Boundary.6 Boundary.7 Boundary.8 Papers.1 Papers.2 Papers.3 Papers.4 Papers.5 Papers.6 Papers.7 Papers.8
      Papers.9 Papers.10 Papers.11 Papers.12 Papers.13 Papers.14 Papers.15 Papers.16 Papers.17 Controls.1 Controls.2 Controls.3 Controls.4 Controls.5 Controls.6 Controls.7 Controls.8 Controls.9 Controls.10
      Controls.11 Controls.12 Controls.13 Controls.14 Controls.15 Controls.16 Controls.17 Controls.18 Controls.19 Controls.20 Report.1 Report.2 Report.3 Report.4 Report.5 Report.6 Report.7`),
    notTouched: new Set(pointsIn('')),
  },
}
