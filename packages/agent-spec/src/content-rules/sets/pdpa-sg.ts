import { pointsIn, rulesOf } from './abilities.ts'
import type { LawSet } from './law-set.ts'

/** The act on the page of the state with all its laws. */
const URL = 'https://sso.agc.gov.sg/Act/PDPA2012'

/**
 * The Personal Data Protection Act 2012 of Singapore. Listed are the sections that ask an organisation for something, with those about calls and messages
 * for advertising. Part 6B about taking one's data along is not in force yet. The laws of Thailand and Malaysia have the same name and ask for other
 * things: docs/agents/rules-for-laws.md says which.
 */
export const pdpaSg: LawSet = {
  id: 'pdpa-sg', edition: 1, asOf: '2026-12-31', hasNote: true,
  rules: rulesOf(URL, {
    accountable: '11 12',
    notice: '14 15A 18 20',
    purpose: '13 18',
    requests: '16 21 22 22A',
    'requests-in-time': '21 22',
    'who-asks': '21',
    copy: '21',
    erase: '16 25',
    'log-ends': '25',
    personal: '18 24',
    leaves: '24 48D',
    'no-secrets': '24',
    areas: '24 48D',
    'secrets-kept': '24',
    'plain-lines': '24',
    orders: '24',
    'inputs-checked': '23',
    record: '48D 48E',
    abroad: '26',
    providers: '24 26',
    'incident-plan': '26C 26D',
  }),
  points: {
    edition: '2020 Revised Edition, with the changes that are in force',
    all: pointsIn('11 12 13 14 15 15A 16 17 18 19 20 21 22 22A 23 24 25 26 26C 26D 26E 43 43A 44 45 46 47 48B 48D 48E 48F'),
    notTouched: new Set(pointsIn('19 26E 43A 45 48B')),
  },
}
