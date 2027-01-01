import { pointsIn, rulesOf } from './abilities.ts'
import type { LawSet } from './law-set.ts'

/** The act in the register of the laws of Australia, as it holds now. */
const URL = 'https://www.legislation.gov.au/C2004A03712/latest/text'

/**
 * The Privacy Act 1988 of Australia: its thirteen principles (APP), the duty to tell about a loss of data (Part IIIC), and the rule on tax file numbers.
 * Since 10 December 2026 a privacy policy also says which decisions about people a program makes (1.7 to 1.9). Where the act has one sentence for an
 * office and one for a company, it is one point here.
 */
export const privacyAu: LawSet = {
  id: 'privacy-au', edition: 1, asOf: '2026-12-31', hasNote: true,
  rules: rulesOf(URL, {
    record: 'APP-6.5 APP-11.1',
    areas: 'APP-6.1 APP-11.1',
    'least-rights': 'APP-11.1',
    stops: 's26WH',
    'inputs-checked': 'APP-10.1 APP-10.2',
    'secrets-kept': 'APP-11.1',
    erase: 'APP-4.3 APP-11.2',
    copy: 'APP-12.1',
    explained: 'APP-10.2',
    requests: 'APP-7.6 APP-12.1 APP-12.9 APP-13.1 APP-13.2 APP-13.4',
    'who-asks': 'APP-12.1',
    'no-secrets': 'APP-11.1',
    personal: 'APP-9.1 APP-9.2 s17',
    leaves: 'APP-6.1 APP-9.2 s17',
    orders: 'APP-11.1',
    'log-ends': 'APP-11.2',
    'plain-lines': 'APP-11.1',
    'requests-in-time': 'APP-12.4 APP-13.5',
    providers: 'APP-8.1',
    'incident-plan': 's26WH s26WK s26WL s26WR',
    accountable: 'APP-1.2',
    notice: 'APP-1.3 APP-1.5 APP-5.1',
    purpose: 'APP-3.1 APP-3.3 APP-6.1',
    abroad: 'APP-8.1 s16C',
    'told-of-ai': 'APP-5.1',
    'decisions-told': 'APP-1.7 APP-1.8',
  }),
  points: {
    edition: 'with the changes that hold since 10 December 2026',
    all: pointsIn(`
      APP-1.2 APP-1.3 APP-1.5 APP-1.7 APP-1.8 APP-2.1 APP-3.1 APP-3.3 APP-3.5 APP-3.6 APP-4.1 APP-4.3 APP-5.1 APP-6.1 APP-6.5 APP-7.1 APP-7.6 APP-8.1 s16C APP-9.1 APP-9.2 APP-10.1 APP-10.2 APP-11.1 APP-11.2
      APP-12.1 APP-12.4 APP-12.9 APP-13.1 APP-13.2 APP-13.4 APP-13.5 s17 s26WH s26WK s26WL s26WR`),
    notTouched: new Set(pointsIn('')),
  },
}
