import { pointsIn, rulesOf } from './abilities.ts'
import type { LawSet } from './law-set.ts'

/** The framework on the page of the department, with its guidelines and its standards. */
const URL = 'https://www.protectivesecurity.gov.au/pspf-annual-release'

/**
 * The Protective Security Policy Framework of Australia, Release 2026 of 1 July 2026: 220 requirements in 24 parts. What it asks about information and
 * its classes, about technology and about suppliers stands here with its number. Of each other part one line says how many requirements it has.
 */
export const pspf: LawSet = {
  id: 'pspf', edition: 2, asOf: '2026-12-31', hasNote: true,
  rules: rulesOf(URL, {
    areas: 'PSPF-0071 PSPF-0129',
    'roles-recorded': 'PSPF-0130',
    'least-rights': 'PSPF-0071 PSPF-0102 PSPF-0130',
    releases: 'PSPF-0090',
    inventory: 'PSPF-0089',
    erase: 'PSPF-0073 PSPF-0074',
    'class-lowered': 'PSPF-0058',
    'log-ends': 'PSPF-0073 PSPF-0074',
    'away-people': 'PSPF-0186',
    'network-limited': 'PSPF-0214',
    'class-rules': 'PSPF-0061 PSPF-0062 PSPF-0068 PSPF-0075 PSPF-0131',
    'roles-reviewed': 'PSPF-0058 PSPF-0102',
    'restore-tried': 'PSPF-0106',
    providers: 'PSPF-0040 PSPF-0041 PSPF-0042 PSPF-0043 PSPF-0046 PSPF-0077 PSPF-0109 PSPF-0111',
    'incident-plan': 'PSPF-0026 PSPF-0028',
    'up-to-date': 'PSPF-0099',
    'second-factor': 'PSPF-0101',
    abroad: 'PSPF-0046 PSPF-0079 PSPF-0083',
    'class-marked': 'PSPF-0061 PSPF-0067',
    'class-allowed': 'PSPF-0088',
  }),
  points: {
    edition: 'Release 2026',
    all: pointsIn(`
      Part-1 Part-2 Part-3 PSPF-0026 PSPF-0028 Part-4 Part-5 Part-6 PSPF-0040 PSPF-0041 PSPF-0042 PSPF-0043 PSPF-0046 Part-7 Part-8 PSPF-0058 PSPF-0059 PSPF-0060 PSPF-0061 PSPF-0062 PSPF-0063 PSPF-0064 PSPF-0065
      PSPF-0066 PSPF-0067 PSPF-0068 PSPF-0069 PSPF-0070 PSPF-0071 PSPF-0072 PSPF-0073 PSPF-0074 PSPF-0075 PSPF-0076 PSPF-0077 PSPF-0078 PSPF-0079 PSPF-0080 PSPF-0081 PSPF-0082 PSPF-0083 Part-13 PSPF-0084 PSPF-0085
      PSPF-0086 PSPF-0088 PSPF-0089 PSPF-0090 PSPF-0221 Part-14 PSPF-0099 PSPF-0100 PSPF-0101 PSPF-0102 PSPF-0103 PSPF-0106 Part-15 PSPF-0109 PSPF-0110 PSPF-0111 PSPF-0214 Part-16 Part-17 PSPF-0129 PSPF-0130
      PSPF-0131 Part-18 Part-19 Part-20 Part-21 PSPF-0186 Part-22 Part-23 Part-24`),
    notTouched: new Set(pointsIn('Part-1 Part-16 Part-18 Part-19 Part-20 Part-22 Part-23 Part-24')),
  },
}
