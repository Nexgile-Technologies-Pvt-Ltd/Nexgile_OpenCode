import { pointsIn, rulesOf } from './abilities.ts'
import type { LawSet } from './law-set.ts'

/** The page of the agency of California that has the law and its regulations as they hold now. */
const URL = 'https://cppa.ca.gov/regulations/'

/**
 * The California Consumer Privacy Act (Civil Code from 1798.100 on) with all its later changes, and the regulations of the California Privacy Protection
 * Agency (11 CCR 7000 and on) as they hold since 1 January 2026, with their articles about audits, risk assessments and automated decisions. Listed are
 * the sections that ask a business for something: definitions, exemptions, and what the agency itself does are not among them.
 */
export const ccpa: LawSet = {
  id: 'ccpa', edition: 1, asOf: '2026-12-31', hasNote: true,
  rules: rulesOf(URL, {
    notice: '1798.100(a) 1798.100(b) 1798.121(a) 1798.130(a)(5) 7010 7012',
    purpose: '1798.100(c) 7002',
    'log-ends': '1798.100(c)',
    requests: '1798.105(c) 1798.106(c) 1798.110(b) 1798.115(b) 7022 7023 7024 7101',
    'requests-in-time': '1798.130(a)(2) 1798.145(h) 7021',
    'who-asks': '1798.130(a)(7) 7060 7062 7063',
    erase: '1798.105(c) 7022',
    copy: '1798.110(b) 1798.130(a)(3) 7024',
    'no-sale': '1798.120(b) 1798.120(d) 1798.135(a) 1798.135(c) 1798.135(f) 7013 7025 7026',
    personal: '1798.121(b) 7027',
    leaves: '1798.121(b) 1798.150(a) 7027',
    'no-secrets': '1798.150(a)',
    providers: '1798.100(d) 7050 7051 7053',
    areas: '1798.100(e)',
    'secrets-kept': '1798.100(e)',
    'plain-lines': '1798.100(e)',
    'incident-plan': '1798.150(a)',
    'told-of-ai': '7220',
    'person-decides': '7221',
    explained: '7222',
    record: '7222',
    groups: '7152',
  }),
  points: {
    edition: 'with the regulations that hold since 1 January 2026',
    all: pointsIn(`
      1798.100(a) 1798.100(b) 1798.100(c) 1798.100(d) 1798.100(e) 1798.105(b) 1798.105(c) 1798.106(b) 1798.106(c) 1798.110(b) 1798.110(c) 1798.115(b) 1798.115(c) 1798.115(d)
      1798.120(b) 1798.120(c) 1798.120(d) 1798.121(a) 1798.121(b) 1798.125(a) 1798.125(b)
      1798.130(a)(1) 1798.130(a)(2) 1798.130(a)(3) 1798.130(a)(4) 1798.130(a)(5) 1798.130(a)(6) 1798.130(a)(7) 1798.135(a) 1798.135(b) 1798.135(c) 1798.135(e) 1798.135(f) 1798.136
      1798.140(m) 1798.145(h) 1798.148 1798.150(a)
      7002 7003 7004 7010 7011 7012 7013 7014 7015 7016 7020 7021 7022 7023 7024 7025 7026 7027 7028 7050 7051 7052 7053 7060 7061 7062 7063 7070 7071 7072 7080 7081
      7100 7101 7102 7120 7121 7122 7123 7124 7150 7151 7152 7153 7154 7155 7156 7157 7200 7220 7221 7222 7271 7304`),
    notTouched: new Set(pointsIn('1798.136 1798.148 7271')),
  },
}
