/**
 * CTL-13 (#2393): what the page "Message rules" says, checks and sends, with the English sentences. The page with the real API: `apps/web/e2e/message-rules.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import {
  CreateMessageRuleBody, MESSAGE_FOUND_KINDS, MESSAGE_PERSONAL_KINDS, MESSAGE_RULE_KINDS, MESSAGE_RULE_LIMITS as L, type MessageRule, MessageRule as MessageRuleSchema, type MessageRuleKind, type MessageRuleWhat,
  PlatformApiError,
} from '@nexgile/platform-client'
import { formatList } from '../../format'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import {
  faultsOf, formOf, foundWords, linesOf, matching, PERSONAL_GROUPS, personalWords, type RuleForm, usualName, whatOf, whatWords, wordsFault,
} from '../pages/message-rules/model'
import { HiddenText, ThenPill } from '../pages/message-rules/parts'
import { faultsSaid, isChangedMeanwhile, ruleProblem } from '../pages/message-rules/problems'

const t = en as never
const AT = '2026-12-31T09:00:00.000Z'
const id = (n: number) => `0198c0de-0000-7000-8000-${String(n).padStart(12, '0')}`
const rule = (n: number, name: string, what: MessageRuleWhat, over: Partial<MessageRule> = {}): MessageRule =>
  MessageRuleSchema.parse({
    id: id(n), name, what, then: what.kind === 'service' ? null : 'hide', on: true, set: null, week: 0, service: what.kind === 'service' ? { calls: 0, failed: 0, averageMs: null, secretEnds: 'aB1=' } : null,
    version: 1, createdBy: null, createdAt: AT, updatedBy: null, updatedAt: AT, ...over,
  })
const WHATS: Record<MessageRuleKind, MessageRuleWhat> = {
  keys: { kind: 'keys' },
  personal: { kind: 'personal', kinds: ['name', 'birth_date', 'iban'] },
  words: { kind: 'words', words: ['Project Heron'] },
  pattern: { kind: 'pattern', pattern: 'K-[0-9]{6}' },
  subject: { kind: 'subject', about: 'Plans to buy a company', everywhere: false },
  files: { kind: 'files', names: ['*.pem', 'customers*.csv'] },
  service: { kind: 'service', url: 'https://checks.example.com/ask', seconds: 5, away: 'stop', everywhere: true },
}
const list = (words: string[]) => formatList(words, { locale: 'en', style: 'narrow' })
const said = (what: MessageRuleWhat) => {
  const { text, parts, more } = whatWords(what, t, list)
  return [text, parts.join(', '), more || ''].filter((one) => one !== '').join(' | ')
}
const form = (over: Partial<RuleForm>): RuleForm => ({ ...formOf(null), ...over })
const faults = (over: Partial<RuleForm>, name = 'A rule', others: MessageRule[] = []) => faultsOf(form(over), name, others, t)

describe('what a rule looks for, in words', () => {
  test('as the target writes it', () => {
    expect(Object.values(WHATS).map(said)).toEqual([
      'Keys and passwords', 'Personal data: names, dates of birth, bank accounts', 'Own word “Project Heron”', 'Own pattern | K-[0-9]{6}', 'Subject: Plans to buy a company', 'Files | *.pem, customers*.csv', 'Your own checking service',
    ])
  })

  test('of many, three are named and the rest is counted; every kind at once is one word', () => {
    expect(said({ kind: 'words', words: ['Heron', 'Falcon', 'Osprey', 'Kestrel', 'Merlin'] })).toBe('Own words “Heron”, “Falcon”, “Osprey” | 2')
    expect(said({ kind: 'files', names: ['a.pem', 'b.pem', 'c.pem', 'd.pem'] })).toBe('Files | a.pem, b.pem, c.pem | 1')
    expect(said({ kind: 'personal', kinds: [...MESSAGE_PERSONAL_KINDS] })).toBe('Personal data of every kind')
    expect(said({ kind: 'personal', kinds: MESSAGE_PERSONAL_KINDS.slice(1) })).toEndWith(' | 16')
  })

  test('every kind has its words, for a rule and for a sign, and stands in one group', () => {
    const personal = MESSAGE_PERSONAL_KINDS.map((kind) => personalWords(kind, t))
    const found = MESSAGE_FOUND_KINDS.map((kind) => foundWords(kind, t))
    for (const words of [personal, found]) {
      expect(new Set(words).size).toBe(words.length)
      for (const one of words) expect(one).not.toMatch(/web\.|chat\./)
    }
    expect(PERSONAL_GROUPS.flatMap(({ kinds }) => [...kinds]).sort()).toEqual([...MESSAGE_PERSONAL_KINDS].sort())
  })

  test('the search finds a rule by its name, by what it looks for, by a word that is not shown, and by its set', () => {
    const rules = [
      rule(1, 'Keys', WHATS.keys), rule(2, 'Birds', { kind: 'words', words: ['Heron', 'Falcon', 'Osprey', 'Kestrel'] }, { then: 'refuse' }), rule(3, 'Payroll', WHATS.files, { set: { id: id(90), name: 'Strict' } }),
      rule(4, 'Ours', WHATS.service),
    ]
    const names = (text: string) => matching(rules, text, t, 'en').map(({ name }) => name)
    expect(names('')).toHaveLength(4)
    expect([names('KEYS'), names('kestrel'), names('customers'), names('strict'), names('refuse'), names('checks.example.com'), names('nothing like it')]).toEqual([['Keys'], ['Birds'], ['Payroll'], ['Payroll'], ['Birds'], ['Ours'], []])
  })
})

describe('the form of a rule', () => {
  test('a rule comes back out of its form as it went in, and the platform takes it', () => {
    for (const kind of MESSAGE_RULE_KINDS) {
      const one = rule(1, `Rule ${kind}`, WHATS[kind])
      const back = formOf(one)
      expect(whatOf(back)).toEqual(WHATS[kind])
      const body = { name: back.name!, what: whatOf(back), then: kind === 'service' ? null : back.then, on: back.on, setId: back.setId }
      expect(CreateMessageRuleBody.parse(body)).toEqual(body)
      expect(faultsOf(back, one.name, [], t)).toEqual({})
    }
  })

  test('a new one looks for keys, and hides them; what can be checked by its digits is chosen among personal data, names are not', () => {
    expect([formOf(null).kind, formOf(null).then, formOf(null).away]).toEqual(['keys', 'hide', 'stop'])
    const kinds = (whatOf(form({ kind: 'personal' })) as { kinds: string[] }).kinds
    expect(kinds).toContain('iban')
    expect(kinds).not.toContain('name')
  })

  test('one to a line: the same twice is one, empty lines and spaces around are nothing', () => {
    expect(linesOf(' Heron \r\n\r\nFalcon\nHeron\n   ')).toEqual(['Heron', 'Falcon'])
  })

  test('each fault stands at its field', () => {
    expect(faults({ kind: 'personal', personal: [] })).toEqual({ personal: 'Choose at least one kind.' })
    expect(faults({ kind: 'words' })).toEqual({ words: 'Write at least one word.' })
    expect(faults({ kind: 'words', words: 'Heron\nx' }).words).toContain('“x” is too short')
    expect(faults({ kind: 'words', words: 'x'.repeat(L.word + 1) }).words).toContain('is too long: at most 200')
    expect(faults({ kind: 'words', words: Array.from({ length: L.words + 1 }, (_, i) => `word ${i}`).join('\n') }).words).toContain('These are 501. A rule takes at most 500')
    expect(faults({ kind: 'pattern' })).toEqual({ pattern: 'Write a pattern.' })
    expect(faults({ kind: 'pattern', pattern: 'K-[0-9' }).pattern).toStartWith('This pattern does not work: ')
    expect(faults({ kind: 'pattern', pattern: '.*' }).pattern).toStartWith('This pattern does not work: ')
    expect(faults({ kind: 'subject', about: '  ' })).toEqual({ about: 'Say what the text must not be about.' })
    expect(faults({ kind: 'files' })).toEqual({ files: 'Write at least one name.' })
    expect(faults({ kind: 'files', files: '*.pem\n**' }).files).toContain('“**” is no name of a file')
    for (const url of ['', 'checks', 'ftp://checks.example.com', 'https://']) expect(faults({ kind: 'service', url })).toEqual({ url: 'Write an address that starts with https://.' })
    expect(faults({}, '  ')).toEqual({ name: 'Give the rule a name.' })
    expect(faults({}, ' KEYS ', [rule(1, 'Keys', WHATS.keys)])).toEqual({ name: 'There is a rule with this name already.' })
    // what was typed for another kind is no fault of this one
    expect(faults({ kind: 'keys', words: 'x', url: 'nonsense' })).toEqual({})
  })

  test('a single letter of another script counts as people count it', () => {
    expect(wordsFault(['𝒳𝒴'], 5, t)).toBeNull()
    expect(wordsFault(['𝒳'], 5, t)).toContain('too short')
  })

  test('the usual name says the kind, never a word, and is there once', () => {
    expect(usualName('words', [], t)).toBe('Own words')
    expect(usualName('words', ['own words', 'Own words 2'], t)).toBe('Own words 3')
    expect(new Set(MESSAGE_RULE_KINDS.map((kind) => usualName(kind, [], t))).size).toBe(MESSAGE_RULE_KINDS.length)
  })
})

describe('what the platform says', () => {
  const refused = (code: string, details: unknown, status = 409) => new PlatformApiError({ status, code, message: 'no', details } as never)

  test('somebody else was faster, a name that is taken, a set that is gone and a full list are told apart', () => {
    expect(isChangedMeanwhile(refused('conflict', { reason: 'version_conflict', currentVersion: 4 }))).toBe(true)
    const words = (error: unknown) => { const { key, values } = ruleProblem(error); return en(key, values as never) }
    expect(words(refused('conflict', { reason: 'version_conflict', currentVersion: 4 }))).toStartWith('Somebody else changed this meanwhile.')
    expect(words(refused('not_found', { reason: 'set_not_found' }, 404))).toStartWith('This rule set is gone.')
    expect(words(refused('limit_reached', { limit: 'message_rules', max: 200 }))).toBe('There can be at most 200 rules. Delete one that nobody needs.')
    expect(faultsSaid(refused('conflict', { reason: 'name_taken' }), t)).toEqual({ name: 'There is a rule with this name already.' })
  })

  test('a fault that only the platform sees stands at its field, for a new rule and for one that is changed', () => {
    const why = 'must be an https address that everybody on the internet reaches'
    for (const path of ['body.what.url', 'body.looks.what.url']) expect(faultsSaid(refused('validation_failed', [{ path, message: why }], 400), t)).toEqual({ url: `It was not taken: ${why}` })
    expect(faultsSaid(refused('validation_failed', [{ path: 'body.what.names.3', message: '' }, { path: 'body.setId', message: 'x' }], 400), t)).toEqual({ files: en('web.settings.invalid') })
    expect(faultsSaid(refused('rate_limited', null, 429), t)).toEqual({})
  })
})

describe('what stands in the page', () => {
  const words = (pieces: Parameters<typeof HiddenText>[0]['pieces']) => textOf(render(<p><HiddenText pieces={pieces} /></p>)).replaceAll(/\s+/g, ' ').trim()

  test('a text with signs: one of a kind needs no number, two have theirs, and the same one twice is one', () => {
    expect(words(['Mail to ', { kind: 'name', number: '1' }, ', account ', { kind: 'iban', number: '1' }])).toContain('[hidden: bank account]')
    const two = words([{ kind: 'name', number: '1' }, ' and ', { kind: 'name', number: '2' }, ', ', { kind: 'email', number: '1' }, ' ', { kind: 'email', number: '1' }])
    for (const sign of ['[hidden: name 1]', '[hidden: name 2]', '[hidden: email address]']) expect(two).toContain(sign)
  })

  test('what somebody wrote is text, whatever it looks like', () => {
    expect(render(<p><HiddenText pieces={['<img src=x onerror=alert(1)>']} /></p>)).toContain('&lt;img')
  })

  test('what follows, and a rule that is off', () => {
    expect([textOf(render(<ThenPill then="ask" />)), textOf(render(<ThenPill then={null} />)), textOf(render(<ThenPill then="refuse" isOff />))].map((one) => one.trim())).toEqual(['Ask the person', 'It decides', 'Off'])
  })
})
