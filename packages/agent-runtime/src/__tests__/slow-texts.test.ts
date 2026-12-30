/**
 * No line of a text stops the Runtime. One program serves every area in one thread, and what it reads comes from people whom nobody knows: messages, documents,
 * the answers of systems, and what a model writes, which may begin to repeat one sign and never stop. How such a line is made, and what to write instead of an
 * expression that is slow, stands in `packages/agent-spec/src/testing/slow-texts.ts`.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { slowOn } from '@nexgile/agent-spec/testing'
import { pointsIn, valuesIn } from '../agent-step/older-messages.ts'
import { numbersIn, passwordsIn, phonesIn } from '../case-tests/numbers.ts'
import { nameInMailbox } from '../case-tests/names.ts'
import { partsOfAddress } from '../case-tests/made-up.ts'
import { isNew, isStop } from '../channels/words.ts'
import { nameAt } from '../connectors/mcp/texts.ts'
import { namedCellsIn } from '../content-checks/cells.ts'
import { MORE_SHAPES } from '../content-checks/find-more.ts'
import { findInText } from '../content-checks/find.ts'
import { plainWordsOf } from '../content-checks/harm/plain-words.ts'
import { sentencesOf, stretchesOf } from '../content-checks/harm/sentences.ts'
import { respelled } from '../content-checks/meaning/respelled.ts'
import { titleOf } from '../conversations/title.ts'
import { namedSheets } from '../documents/whole/table.ts'
import { placeOf } from '../http/addresses.ts'
import { looksLikeData } from '../improve/safe-text.ts'
import { questionIn } from '../knowledge-bases/measurer.ts'
import { readDrafted } from '../knowledge-facts/drafted.ts'
import { keyOf, looseOf, phrasesIn } from '../knowledge-facts/names.ts'
import { whyNoQuote } from '../knowledge/statements.ts'
import { withoutMasked, withoutSecrets } from '../secrets/without.ts'

setDefaultTimeout(120_000)

test('messages and what a model writes are read in a time that grows with their length', () => {
  expect(slowOn({
    isNew, isStop, titleOf, questionIn, keyOf, looseOf, phrasesIn, nameInMailbox, partsOfAddress, nameAt, placeOf,
    points: (text) => pointsIn(text, new Map([[1, '2027-03-01T08:00:00Z']]), '2027-03-01T08:00:00Z'),
    drafted: (text) => readDrafted({ kinds: [], links: [] }, [text], text),
    quote: (text) => whyNoQuote('a sentence that stands nowhere', [text]),
    inQuote: (text) => whyNoQuote(text.slice(0, 1_000), [text]),
  })).toEqual([])
})

test('what is looked for in a text is found in a time that grows with its length', () => {
  const secrets = ['a-made-up-value-0001', 'another-made-up-value']
  expect(slowOn({
    findInText, valuesIn, passwordsIn, phonesIn, numbersIn, namedCellsIn, namedSheets, plainWordsOf, respelled, looksLikeData,
    findMore: (text) => findInText(text, new Set(MORE_SHAPES)),
    sentences: (text) => [...sentencesOf(text)],
    stretches: (text) => [...stretchesOf(text)],
    masked: (text) => withoutMasked(text, secrets),
    secret: (text) => withoutSecrets(text, secrets),
  })).toEqual([])
})
