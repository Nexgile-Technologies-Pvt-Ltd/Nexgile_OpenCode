/** DSI-4: the Terms tab without React: the fields, what is wrong with them, the list's rows, a decision, the refusals. */
import { describe, expect, test } from 'bun:test'
import { SPEC_TERM_LIMITS, type SpecTerm, type SpecTermWord } from '@nexgile/platform-client'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import strings from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { canEditTerms } from '../TermsSettings'
import { bodyOf, checkTerm, decisionOf, EMPTY_TERM, sameList, shownTerms, termProblem, valuesOfTerm, wordsOf } from '../terms-model'
import { specTerm } from './fixtures'

const apiError = (status: number, code: string, details?: unknown) => Object.assign(new Error(code), { status, code, ...(details ? { details } : {}) })

describe('a term’s fields', () => {
  test('one word or phrase a line, trimmed, once each; an empty code name is none', () => {
    expect(wordsOf(' client \n\nHTTP client\r\nclient\n')).toEqual(['client', 'HTTP client'])
    // the list shows the words with commas, so people type them so: one "word" with a comma would match nothing
    expect(wordsOf('shadow, digital copy,\nclone')).toEqual(['shadow', 'digital copy', 'clone'])
    expect(wordsOf('客户，用户、买家')).toEqual(['客户', '用户', '买家'])
    expect(bodyOf({ ...EMPTY_TERM, term: 'customer', exceptions: 'dear client, hello' }).exceptions).toEqual(['dear client, hello'])
    const body = bodyOf({ ...EMPTY_TERM, term: ' customer ', avoid: 'client\npatron', codeName: '  ' })
    expect(body).toMatchObject({ term: 'customer', avoid: ['client', 'patron'], codeName: null, state: 'agreed', language: 'en' })
    const term = specTerm({ allowed: ['buyer', 'account holder'], codeName: 'Customer' })
    expect(bodyOf(valuesOfTerm(term))).toMatchObject({ term: 'customer', allowed: ['buyer', 'account holder'], avoid: ['client'], codeName: 'Customer' })
  })

  test('what is wrong is said at its field: empty, only marks, too long, too many, a word both fine and not', () => {
    const at = (values: Partial<typeof EMPTY_TERM>) => Object.fromEntries(Object.entries(checkTerm({ ...EMPTY_TERM, term: 'customer', ...values })).map(([k, v]) => [k, v!.key.split('.').at(-1)]))
    expect(at({})).toEqual({})
    expect(at({ term: '   ' })).toEqual({ term: 'termRequired' })
    expect(at({ term: '!!!' })).toEqual({ term: 'wordRule' })
    expect(at({ term: 'x'.repeat(SPEC_TERM_LIMITS.wordChars + 1) })).toEqual({ term: 'wordRule' })
    expect(at({ meaning: 'x'.repeat(SPEC_TERM_LIMITS.meaningChars + 1) })).toEqual({ meaning: 'tooLong' })
    expect(at({ avoid: Array.from({ length: SPEC_TERM_LIMITS.words + 1 }, (_, i) => `w${i}`).join('\n') })).toEqual({ avoid: 'tooManyWords' })
    expect(at({ avoid: 'Customer' })).toEqual({ avoid: 'bothWays' })
    expect(at({ allowed: 'client', avoid: 'client' })).toEqual({ avoid: 'bothWays' })
    // other scripts are words
    expect(at({ term: '顧客', avoid: 'クライアント' })).toEqual({})
  })
})

describe('the list', () => {
  const org = specTerm({ scope: 'organisation', term: 'Customer', meaning: 'Anyone.' })
  const own = specTerm({ term: 'customer', meaning: 'A company.' })
  const invoice = specTerm({ scope: 'organisation', term: 'invoice', avoid: ['bill'], meaning: 'What we send.' })
  const proposal = specTerm({ term: 'zebra', state: 'proposed', avoid: [], meaning: 'An animal.' })

  test('proposals first; the project’s own word is marked, and the organisation’s it replaces', () => {
    const rows = shownTerms([org, own, invoice, proposal], '')
    expect(rows.map((row) => [row.term.term, row.replaced, row.overrides])).toEqual([
      ['zebra', false, false],
      ['Customer', true, false],
      ['customer', false, true],
      ['invoice', false, false],
    ])
    // a proposal replaces nothing before it is agreed
    expect(shownTerms([org, { ...own, state: 'proposed' }], '').some((row) => row.replaced)).toBe(false)
  })

  test('a list read again is the same until a term came, went or was changed', () => {
    const list = (items: SpecTerm[], enabled = true) => ({ enabled, items })
    expect(sameList(list([own, invoice]), list([{ ...own }, { ...invoice }]))).toBe(true)
    expect(sameList(list([own]), list([own, proposal]))).toBe(false)
    expect(sameList(list([own, proposal]), list([own]))).toBe(false)
    expect(sameList(list([own]), list([{ ...own, revision: own.revision + 1 }]))).toBe(false)
    expect(sameList(list([own]), list([own], false))).toBe(false)
  })

  test('finding looks at the word, its meaning, its other words and the name in the code, in any case', () => {
    const found = (query: string) => shownTerms([org, own, invoice, proposal], query).map((row) => row.term.id)
    expect(found('BILL')).toEqual([invoice.id])
    expect(found('animal')).toEqual([proposal.id])
    expect(found('no such word')).toEqual([])
  })
})

describe('Use this meaning', () => {
  const word = (termId: string | null): SpecTermWord => ({ word: 'Account', termId, differs: true, meanings: [] })
  test('a new word, the project’s own term, and the organisation’s copied into the project', () => {
    expect(decisionOf(word(null), 'A login.', [], 'en')).toEqual({ create: { ...EMPTY_TERM, term: 'Account', meaning: 'A login.' } })
    const own = specTerm({ term: 'account', state: 'proposed', meaning: 'Old.' })
    expect(decisionOf(word(own.id), 'A login.', [own], 'en')).toEqual({ update: own, values: { ...valuesOfTerm(own), meaning: 'A login.', state: 'agreed' } })
    const base = specTerm({ scope: 'organisation', term: 'account', meaning: 'Old.', ownerUserId: 'x', avoid: ['login'] })
    expect(decisionOf(word(base.id), 'A login.', [base], 'en')).toEqual({ create: { ...valuesOfTerm(base), meaning: 'A login.', state: 'agreed', ownerUserId: null } })
  })

  test('a new word is in the language of its meaning, and in the project’s where that does not show', () => {
    const languageOf = (meaning: string, project: 'en' | 'de') => {
      const decision = decisionOf(word(null), meaning, [], project)
      return 'create' in decision ? decision.create.language : null
    }
    expect(languageOf('Das Geld, das eine Käuferin zurückbekommt.', 'en')).toBe('de')
    expect(languageOf('A company that buys from us and pays the invoice.', 'de')).toBe('en')
    expect(languageOf('Konto', 'de')).toBe('de')
  })

  test('a meaning longer than a term holds is cut, so it can be saved', () => {
    const decision = decisionOf(word(null), 'x'.repeat(4000), [], 'en')
    expect('create' in decision && checkTerm(decision.create)).toEqual({})
  })
})

describe('refusals', () => {
  test('each has its own words, at its field when it is about one', () => {
    expect(termProblem(apiError(409, 'name_taken'))).toEqual({ key: 'specs.terms.errors.taken', term: 'term' })
    expect(termProblem(apiError(409, 'stale_revision'))).toEqual({ key: 'specs.terms.errors.stale', stale: true })
    expect(termProblem(apiError(422, 'limit_reached'))).toMatchObject({ key: 'specs.terms.errors.full' })
    expect(termProblem(apiError(400, 'validation_failed', [{ path: 'ownerUserId', code: 'custom' }]))).toEqual({ key: 'specs.terms.errors.owner', term: 'ownerUserId' })
    expect(termProblem(apiError(400, 'validation_failed', [{ path: 'body.avoid.3', code: 'custom' }]))).toEqual({ key: 'specs.terms.errors.invalid', term: 'avoid' })
    expect(termProblem(apiError(403, 'forbidden'))).toMatchObject({ notAllowed: true })
    expect(termProblem(apiError(404, 'not_found'))).toMatchObject({ gone: true })
  })

  test('who changes which list', () => {
    const project = (allowed: string[]) => ({ allowed }) as never
    expect(canEditTerms('project', { role: 'viewer' }, project(['document.edit']))).toBe(true)
    expect(canEditTerms('project', { role: 'owner' }, project(['project.view', 'document.suggest']))).toBe(false)
    expect(canEditTerms('organisation', { role: 'admin' }, project([]))).toBe(true)
    expect(canEditTerms('organisation', { role: 'editor' }, project(['document.edit', 'project.manage']))).toBe(false)
  })

  test('every string the module names is written, and none is left over', () => {
    const words = strings as Record<string, string>
    const dir = join(import.meta.dir, '..')
    const sources = [...readdirSync(dir).filter((f) => /\.tsx?$/.test(f)).map((f) => join(dir, f)), join(dir, '../checks/ChecksPanel.tsx'), join(dir, '../../../../../packages/spec-model/src/checks.ts')]
    const named = new Set(sources.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/'(specs\.terms\.[A-Za-z.]+)'/g)].map((m) => m[1]!)))
    const has = (key: string) => Object.hasOwn(words, key) || Object.hasOwn(words, `${key}_other`)
    // (names of routes and of the server's query names look alike; only the client's calls are left out)
    const calls = new Set(['specs.terms.list', 'specs.terms.create', 'specs.terms.update', 'specs.terms.delete', 'specs.terms.meanings', 'specs.terms.onMap'])
    expect([...named].filter((key) => !has(key) && !calls.has(key))).toEqual([])
    const written = Object.keys(words).filter((key) => key.startsWith('specs.terms.')).map((key) => key.replace(/_(one|other|personalSpace|noAi)$/, ''))
    expect([...new Set(written)].filter((key) => !named.has(key))).toEqual([])
  })
})
