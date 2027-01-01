import { pointsIn, rulesOf } from './abilities.ts'
import type { LawSet } from './law-set.ts'

/** The manual on the page of the authority, with every chapter of this edition. */
const URL = 'https://www.cyber.gov.au/ism'

/**
 * The Information Security Manual of the Australian Signals Directorate, in its edition of December 2026: 1,179 controls in 23 chapters. Those that
 * touch agents, and the platform that they run on, stand here with their numbers. Of each chapter one line says how many others there are. A new
 * edition comes each quarter: docs/agents/rules-for-laws.md says how to look at a new one.
 */
export const ism: LawSet = {
  id: 'ism', edition: 2, asOf: '2026-12-31', hasNote: true,
  rules: rulesOf(URL, {
    record: 'ISM-1566 ISM-2133 ISM-0585 ISM-1959 ISM-1910 ISM-2159 ISM-1586',
    'record-sealed': 'ISM-1815',
    names: 'ISM-0414 ISM-0415 ISM-1546 ISM-1817 ISM-1818 ISM-0661',
    areas: 'ISM-2093 ISM-1268',
    'roles-recorded': 'ISM-0407 ISM-0405 ISM-1507 ISM-1650',
    'least-rights': 'ISM-1852 ISM-1508 ISM-1817 ISM-1818 ISM-2092 ISM-2156 ISM-1255',
    auditors: 'ISM-1985',
    'second-person': 'ISM-2113 ISM-2222 ISM-2224',
    'settings-recorded': 'ISM-0912 ISM-1509',
    releases: 'ISM-0912 ISM-1419',
    'signed-releases': 'ISM-2027',
    'tests-apart': 'ISM-2143 ISM-0400 ISM-1420 ISM-1274',
    inventory: 'ISM-2168 ISM-2133 ISM-2134 ISM-2135',
    stops: 'ISM-0133 ISM-1591',
    'inputs-checked': 'ISM-1240 ISM-1276 ISM-2016',
    'secrets-kept': 'ISM-1402 ISM-2142',
    erase: 'ISM-2021 ISM-2123',
    'no-secrets': 'ISM-2094',
    personal: 'ISM-2094',
    leaves: 'ISM-2094',
    orders: 'ISM-1924 ISM-2158',
    'log-stays': 'ISM-1988',
    'log-ends': 'ISM-2021 ISM-2123',
    'record-copies': 'ISM-1815',
    'record-stream': 'ISM-1978 ISM-1979 ISM-1566 ISM-1509 ISM-1650 ISM-1405 ISM-1983 ISM-1910 ISM-1911 ISM-2159',
    'session-hours': 'ISM-0428 ISM-0853',
    'idle-minutes': 'ISM-0428',
    'plain-lines': 'ISM-1984 ISM-1781',
    'key-age': 'ISM-0507',
    'unused-keys': 'ISM-2146',
    'away-people': 'ISM-0430 ISM-1404 ISM-1648 ISM-2145',
    alerts: 'ISM-2114 ISM-1228 ISM-2089',
    budgets: 'ISM-2090 ISM-2091',
    virus: 'ISM-2059 ISM-0651 ISM-0659 ISM-0657',
    'network-limited': 'ISM-2112 ISM-1182',
    clock: 'ISM-0988',
    'class-rules': 'ISM-0393 ISM-2112',
    watched: 'ISM-1526 ISM-2114 ISM-1228 ISM-1907 ISM-2089',
    'roles-reviewed': 'ISM-1647',
    'restore-tried': 'ISM-1515',
    providers: 'ISM-0072 ISM-0141 ISM-1395 ISM-1570 ISM-1571 ISM-1573 ISM-1575 ISM-1637 ISM-1793 ISM-2168',
    'incident-plan': 'ISM-0123 ISM-0125 ISM-0133 ISM-0140 ISM-0576 ISM-1880 ISM-0043',
    'up-to-date': 'ISM-2172 ISM-2183 ISM-2185 ISM-2187 ISM-2188 ISM-2190',
    'second-factor': 'ISM-0974 ISM-1173 ISM-1504 ISM-1682',
    'no-training': 'ISM-2169 ISM-2103',
    abroad: 'ISM-1572',
    'can-leave': 'ISM-1574 ISM-1575',
    'class-marked': 'ISM-0270',
    'person-decides': 'ISM-2113',
  }, { 'idle-minutes': { by: 'fact', fact: 'idle_minutes', most: 15, own: true } }),
  points: {
    edition: 'December 2026',
    all: pointsIn(`
      Chapter-1 ISM-0027 ISM-1968 ISM-1203 ISM-1526 ISM-2021 Chapter-2 ISM-0123 ISM-0125 ISM-0133 ISM-0140 ISM-0576 ISM-1880 Chapter-3 ISM-0072 ISM-0141 ISM-1395 ISM-1529 ISM-1570 ISM-1571 ISM-1572 ISM-1573
      ISM-1574 ISM-1575 ISM-1637 ISM-1793 ISM-2168 Chapter-4 ISM-0041 ISM-0043 ISM-0912 ISM-1163 ISM-1563 ISM-1564 Chapter-5 Chapter-6 ISM-0252 ISM-2074 Chapter-7 Chapter-8 Chapter-9 Chapter-10 Chapter-11
      Chapter-12 Chapter-13 ISM-2112 ISM-2113 ISM-2114 ISM-2169 ISM-1978 ISM-1979 Chapter-14 ISM-0407 ISM-0414 ISM-0415 ISM-0405 ISM-1852 ISM-1566 ISM-1507 ISM-1508 ISM-1509 ISM-1650 ISM-2133 ISM-2134 ISM-2135
      ISM-0430 ISM-1591 ISM-1404 ISM-1648 ISM-1647 ISM-1546 ISM-0974 ISM-1173 ISM-1504 ISM-1682 ISM-0428 ISM-0853 ISM-1402 ISM-1590 ISM-2141 ISM-2142 ISM-2143 ISM-2144 ISM-2145 ISM-2146 Chapter-15 ISM-1511 ISM-1515
      ISM-2151 ISM-2172 ISM-2183 ISM-2185 ISM-2187 ISM-2188 ISM-2190 Chapter-16 ISM-0585 ISM-0988 ISM-1228 ISM-1405 ISM-1815 ISM-1907 ISM-1959 ISM-1983 ISM-1984 ISM-1985 ISM-1988 Chapter-17 ISM-0400 ISM-0402
      ISM-1240 ISM-1276 ISM-1419 ISM-1420 ISM-1817 ISM-1818 ISM-1910 ISM-1911 ISM-1924 ISM-2016 ISM-2027 ISM-2059 ISM-2084 ISM-2085 ISM-2086 ISM-2089 ISM-2090 ISM-2091 ISM-2092 ISM-2093 ISM-2094 ISM-2103 ISM-2123
      ISM-2156 ISM-2157 ISM-2158 ISM-2159 ISM-2222 ISM-2224 Chapter-18 ISM-0393 ISM-1255 ISM-1268 ISM-1274 Chapter-19 ISM-0270 Chapter-20 ISM-1181 ISM-1182 ISM-1781 Chapter-21 ISM-0507 ISM-1139 ISM-1553 Chapter-22 ISM-0651 ISM-0659
      ISM-1288 Chapter-23 ISM-0657 ISM-0661 ISM-0664 ISM-1586`),
    notTouched: new Set(pointsIn('Chapter-5 Chapter-7 Chapter-8 Chapter-9 Chapter-10 Chapter-11 Chapter-12')),
  },
}
