/** The common list of tests, against made-up systems that use everything a description can say. */
import { describe } from 'bun:test'
import { appTests } from './app-tests.ts'
import { ODD, ODD_EXAMPLES, ODD_FIELDS, ODD_FUNCTIONS, ODD_PREPARES } from './odd-app.ts'
import { LETTERS, LETTERS_EXAMPLES, LETTERS_FUNCTIONS } from './odd-letters.ts'

describe('a system with everything', () => appTests(ODD, ODD_EXAMPLES, { functions: ODD_FUNCTIONS, prepares: ODD_PREPARES, fieldReaders: ODD_FIELDS }))
describe('one that tells what is new through another service', () => appTests(LETTERS, LETTERS_EXAMPLES, { functions: LETTERS_FUNCTIONS }))
describe('a system with everything that takes a change only with a token of its own', () => appTests({ ...ODD, change_token: { header: 'X-CSRF-Token', ask: 'Fetch', again: 'Required' } }, ODD_EXAMPLES, { functions: ODD_FUNCTIONS, prepares: ODD_PREPARES, fieldReaders: ODD_FIELDS }))
