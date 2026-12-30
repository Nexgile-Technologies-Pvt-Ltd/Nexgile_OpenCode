import { pointsIn, rulesOf } from './abilities.ts'
import type { LawSet } from './law-set.ts'

/** The page of the AICPA from which everybody can load the criteria. */
const URL = 'https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022'

/**
 * The Trust Services Criteria of 2017, by which a SOC 2 report is written, with the points of focus of 2022: the common criteria, and those for
 * availability, confidentiality, processing integrity and privacy. The numbers are theirs, the words are ours.
 */
export const soc2: LawSet = {
  id: 'soc2', edition: 1, asOf: '2026-12-30',
  rules: rulesOf(URL, {
    areas: 'CC6.1 CC6.3',
    names: 'CC6.1 CC6.2',
    'session-hours': 'CC6.1',
    'idle-minutes': 'CC6.1',
    'secrets-kept': 'CC6.1',
    'key-age': 'CC6.1',
    'roles-recorded': 'CC6.2 CC6.3',
    'unused-people': 'CC6.2 CC6.3',
    'unused-keys': 'CC6.2 CC6.3',
    'least-rights': 'CC6.3 CC5.2',
    'duties-apart': 'CC6.3 CC5.1',
    'roles-reviewed': 'CC6.2 CC6.3',
    orders: 'CC6.6 CC7.2',
    'network-limited': 'CC6.6',
    'lines-checked': 'CC6.6 CC6.7',
    'plain-lines': 'CC6.7',
    leaves: 'CC6.7 PI1.4 P6.1',
    virus: 'CC6.8',
    'signed-releases': 'CC6.8 CC8.1',
    'settings-recorded': 'CC7.1 CC8.1 CC5.3',
    'up-to-date': 'CC7.1',
    alerts: 'CC7.2 CC4.2',
    watched: 'CC7.2 CC7.3 CC4.1',
    'record-stream': 'CC7.2 CC7.3',
    stops: 'CC7.4',
    'incident-plan': 'CC7.4 CC7.5 P6.6',
    'restore-tried': 'CC7.5 A1.3',
    releases: 'CC8.1 CC5.2 PI1.3',
    'second-person': 'CC5.1 CC8.1 PI1.4',
    providers: 'CC9.2 P6.4 P6.5',
    record: 'CC2.1 CC4.1 PI1.5 P6.2',
    'record-sealed': 'PI1.5 CC7.3',
    'log-stays': 'PI1.5 CC7.3',
    budgets: 'A1.1',
    'record-copies': 'A1.2',
    'no-secrets': 'C1.1 CC6.1',
    personal: 'C1.1 P4.1',
    'log-ends': 'C1.2 P4.2 P4.3',
    erase: 'C1.2 P4.3',
    'inputs-checked': 'PI1.1 PI1.2',
    once: 'PI1.3',
    copy: 'P5.1 P6.7',
  }),
  points: {
    edition: '2017, with the points of focus of 2022',
    all: pointsIn(`
      CC1.1 CC1.2 CC1.3 CC1.4 CC1.5 CC2.1 CC2.2 CC2.3 CC3.1 CC3.2 CC3.3 CC3.4 CC4.1 CC4.2 CC5.1 CC5.2 CC5.3 CC6.1 CC6.2 CC6.3 CC6.4 CC6.5 CC6.6 CC6.7 CC6.8
      CC7.1 CC7.2 CC7.3 CC7.4 CC7.5 CC8.1 CC9.1 CC9.2 A1.1 A1.2 A1.3 C1.1 C1.2 PI1.1 PI1.2 PI1.3 PI1.4 PI1.5
      P1.1 P2.1 P3.1 P3.2 P4.1 P4.2 P4.3 P5.1 P5.2 P6.1 P6.2 P6.3 P6.4 P6.5 P6.6 P6.7 P7.1 P8.1`),
    notTouched: new Set(pointsIn('CC1.2 CC6.4 CC6.5')),
  },
}
