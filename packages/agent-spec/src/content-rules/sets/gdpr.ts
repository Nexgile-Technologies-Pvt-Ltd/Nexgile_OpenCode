import { hides, stays, toModel, toSystem } from '../beginnings/beginning.ts'
import { ASKED_TEST, type LawSet } from './law-set.ts'
import { PROVEN_BY } from './proven-by.ts'

const at = (article: number): string => `https://eur-lex.europa.eu/eli/reg/2016/679/art_${article}/oj`

/** Regulation (EU) 2016/679. The changes that the Commission proposed in November 2025 are not law yet. */
export const gdpr: LawSet = {
  id: 'gdpr', edition: 1, asOf: '2026-12-29',
  rules: [
    {
      id: 'minimise', place: 'Article 5(1)(c)', url: at(5), proof: ['texts'], test: PROVEN_BY.texts,
      held: {
        by: 'texts',
        adds: {
          content: {
            places: {
              to_model: {
                name: 'hide', address: 'hide', birth_date: 'hide', email: 'hide', phone: 'hide', user_name: 'hide', tax_id: 'hide', national_id: 'hide', health_id: 'hide', passport: 'hide', driving_licence: 'hide',
                number_plate: 'hide', iban: 'hide', card: 'hide', us_ssn: 'hide', ip_address: 'hide', location: 'hide',
              },
            },
          },
        },
        examples: [
          toModel('My name is Petra Haferkamp, born on 12 March 1984. The lamp is broken.', hides('Petra Haferkamp', '12 March 1984')),
          toModel('Please write to petra.haferkamp@example.test or call 0221 4710815.', hides('petra.haferkamp@example.test', '0221 4710815')),
          toModel('Der Kunde wohnt in der Lindenstraße 12, 50674 Köln.', hides('Lindenstraße 12, 50674 Köln')),
          toModel('The lamp of order 4711 came broken on 4 May.', stays('An order without a person in it stays readable.')),
        ],
      },
    },
    {
      id: 'leaves', place: 'Article 5(1)(f)', url: at(5), proof: ['texts', 'approvals'], test: PROVEN_BY.texts,
      held: {
        by: 'texts',
        adds: { content: { places: { to_system: { passport: 'ask', national_id: 'ask', health_id: 'ask', tax_id: 'ask', us_ssn: 'ask', driving_licence: 'ask', secret: 'refuse' } } } },
        examples: [
          toSystem('Your passport number is C01X00T47.', { then: 'ask', hidden: ['C01X00T47'], note: 'Such a number leaves only when a person says so.' }),
          toSystem('Dear Ms Haferkamp, the new lamp is on its way.', stays('The name of the person who reads it may stand in a letter.')),
        ],
      },
    },
    { id: 'special', place: 'Article 9(1) and (2)', url: at(9), held: { by: 'person' }, proof: [], test: ASKED_TEST },
    { id: 'automated', place: 'Article 22(1) and (3)', url: at(22), held: { by: 'person' }, proof: ['approvals', 'decisions'], test: ASKED_TEST },
    { id: 'processors', place: 'Article 28(3)', url: at(28), held: { by: 'person' }, proof: [], test: ASKED_TEST },
    { id: 'copy', place: 'Article 15(1) and (3)', url: at(15), held: { by: 'program' }, proof: ['runs'], test: PROVEN_BY.found },
    { id: 'erase', place: 'Article 17(1)', url: at(17), held: { by: 'program' }, proof: ['deleted'], test: PROVEN_BY.forgotten },
    { id: 'ends', place: 'Article 5(1)(e)', url: at(5), held: { by: 'days', ends: true }, proof: ['lists'], test: PROVEN_BY.days },
    { id: 'accountable', place: 'Article 5(2)', url: at(5), held: { by: 'program' }, proof: ['approvals', 'releases', 'lists'], test: PROVEN_BY.forged },
  ],
}
