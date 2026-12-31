/** NXT-2: three made-up answers to the question of the drawing, and what is made of them. */
import type { SeveralAnswer, SeveralAnswers, SeveralAnswersLine, SeveralAnswersOffer } from '@nexgile/platform-client'

export const ID = '01a2273d-97a2-7000-9e62-00000000a001'
export const PLACE = { orgSlug: 'acme', projectKey: 'IAP' }

export const line = (over: Partial<SeveralAnswersLine> = {}): SeveralAnswersLine => ({
  id: ID, state: 'done', reason: null, step: 'joining', models: 3, answered: 3, failed: 0, judged: 3, namedUsd: 0.7, costUsd: 0.65, startedAt: '2026-12-30T10:00:00.000Z', endedAt: '2026-12-30T10:02:00.000Z', ...over,
})

type Place = SeveralAnswer['places'][number]
const by = (judge: Place['judge'], place: number | null, isOwn = false): Place => ({ judge, place, isOwn })
const answer = (over: Partial<SeveralAnswer> & Pick<SeveralAnswer, 'key'>): SeveralAnswer => ({
  state: 'done', reason: null, headline: '', line: '', text: '', costUsd: 0.1, judgementUsd: 0.02, place: null, places: [], sum: 0, model: `model-${over.key}`, connectionName: 'House', ...over,
})
export const A = answer({ key: 'A', headline: 'In a table with a history, changed on a page by two people', line: 'agree on 4 of 5 points', text: 'Keep them **in a table**.', costUsd: 0.27, judgementUsd: 0.04, place: 1, places: [by('A', null, true), by('B', 1), by('C', 1)], sum: 2, model: 'strong-one' })
export const B = answer({ key: 'B', headline: 'In a file of the repository, changed by a pull request', line: 'finance cannot change it alone', text: 'Keep them in a file.', costUsd: 0.1, judgementUsd: 0.02, place: 3, places: [by('A', 3), by('B', null, true), by('C', 3)], sum: 6, model: 'fast-one' })
export const C = answer({ key: 'C', headline: 'In the ledger, read once an hour', line: 'no answer when the ledger is away', text: 'Read the ledger.', costUsd: 0.18, judgementUsd: 0.04, place: 2, places: [by('A', 2), by('B', 2), by('C', null, true)], sum: 4, model: 'other-one', connectionName: 'Second house' })

export const several = (over: Partial<SeveralAnswers> = {}): SeveralAnswers => ({
  line: line(), projectId: '01a2273d-97a2-7000-9e62-0000000000b1', chatId: '01a2273d-97a2-7000-9e62-0000000000c1', messageId: '01a2273d-97a2-7000-9e62-0000000000d1',
  question: 'Where shall the limits for an approval be kept, so that finance can change them without a release?', askedAt: '2026-12-30T10:00:00.000Z', document: null,
  answers: [A, B, C],
  judgements: [
    { judge: 'A', failed: false, why: 'The second one ends with the release.', wrong: [{ answer: 'B', what: 'Finance cannot change a file.' }], nobody: [] },
    { judge: 'B', failed: false, why: 'The first one keeps a history.', wrong: [{ answer: 'A', what: 'It does not say who may read it.' }, { answer: 'C', what: 'The ledger is away at night.' }], nobody: ['How many limits there are.'] },
    { judge: 'C', failed: true, why: '', wrong: [], nobody: [] },
  ],
  result: {
    recommendation: 'Keep the limits in a table with the day from which each one holds.', agree: ['The old value stays readable.', 'A limit is never in the code.'], nobody: ['How many limits there are.'], risks: ['Two people press at the same moment.'],
    differ: [{ about: 'Who confirms a change', says: [{ key: 'A', what: 'two people' }, { key: 'B', what: 'one person is enough' }], why: 'Your handbook says two (page 6).' }], costUsd: 0.02,
  },
  citations: [], sources: ['Approval of invoices', 'Handbook of finance'], sourcesLeftOut: 1, mostUsd: 2, mayAskAgain: true, ...over,
})

export const offer = (over: Partial<SeveralAnswersOffer> = {}): SeveralAnswersOffer => ({
  hindrance: null,
  models: ['one', 'two', 'three', 'four', 'five'].map((model, i) => ({ connection: 'house', model, connectionName: 'House', isAsked: i < 3, costUsd: 0.2 })),
  costUsd: 0.65, oneUsd: 0.13, mostUsd: 2, ...over,
})
