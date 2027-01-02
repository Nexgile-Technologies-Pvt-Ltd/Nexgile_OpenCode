/** What the page about the content rules says (SAF-1). */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode, STUDIO_CONTENT_RULES_REACH, STUDIO_CONTENT_RULES_REFUSALS, STUDIO_CONTENT_RULES_STATES, STUDIO_FACT_CHANGES, STUDIO_PERIOD_VERDICTS, STUDIO_POINT_LISTS, STUDIO_RULES_PERIOD_FORMATS, type StudioContentRulesRuntime } from '@nexgile/platform-client'
import { AWAY_RULES, CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, FOUND_RULES, HARM_CHOICES, HARM_LEVELS, HARM_RULES, MARK_RULES, ORDER_MARKS, FILE_EXTRA_RULES, FILE_EXTRAS, OUTSIDE_FAILS, TOPIC_RULES } from '@nexgile/agent-spec/content'
import { answerOfPoint, changesOfWritten, FIT_AWAY, FIT_RULES, findLawSet, LAW_SETS, type OrganizationRules, pointsOfSet, PROOFS, RULES_PARTS, type RulesChange, SET_ANSWERS, SET_RULE_REASONS, SET_RULE_STATES, SEVERAL_TOPICS, SURENESS, switchedOff, switchedOn, wordsAsked, wordsOfPoint, wordsOfRule, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import en from '@nexgile/shared/i18n/locales/en.json'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { CLOUDS, KIND_CHOICES } from '../rules'
import { roleWord, rolesWith } from '../severity-words'
import { QUICK_TIMES } from '../time'
import { checkName, checkWords, type Difference, differenceLines, everywhereWords, happensWord, isWell, kindsInWords, levelsWord, momentWord, notHeldWords, placesWord, reachWords, rulesProblem, summaryOf, titleOf } from '../words'

setupI18n()
const t = i18n.t.bind(i18n)
const words = en as Record<string, string>
const said = (key: string) => words[`studio.contentRules.${key}`]

test('every word that the page puts together has its text', () => {
  const groups: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['at', ['all', ...CONTENT_PLACES]], ['kinds.choice', [...Object.keys(KIND_CHOICES), 'places']], ['harm', CONTENT_HARMS], ['harm.level', HARM_LEVELS], ['harm.rule', HARM_RULES], ['harm.choice', [...Object.keys(HARM_CHOICES), 'byLevel', 'byPlace']],
    ...CONTENT_HARMS.map((harm) => [`harm.${harm}`, HARM_LEVELS] as const), ['harm.away', ['wait', 'go_on']], ['harm.role', ['operator', 'approver', 'administrator', 'builder', 'auditor']], ['harm.says', ['self_harm', 'refused', 'short', 'long']],
    ['checks.away', AWAY_RULES], ['checks.found', FOUND_RULES], ['marks', ORDER_MARKS], ['marks.then', MARK_RULES], ['outside', OUTSIDE_FAILS], ['filesOutside', ['title', 'about', ...FILE_EXTRAS]], ['filesOutside.then', FILE_EXTRA_RULES], ['topics.then', TOPIC_RULES], ['fit.sure', SURENESS], ['fit.several', SEVERAL_TOPICS], ['fit.then', FIT_RULES], ['fit.away', FIT_AWAY], ['title', STUDIO_CONTENT_RULES_STATES],
    ['reach', STUDIO_CONTENT_RULES_REACH.filter((reach) => reach !== 'holds' && reach !== 'refused')], ['review.not', ['role', 'other_unit', 'edited_by_you', 'asked_by_you', 'personal_space']],
    ['sets.state', SET_RULE_STATES], ['sets.why', SET_RULE_REASONS], ['sets.says', SET_ANSWERS], ['sets.proof', Object.keys(PROOFS)], ['sets.proofState', ['there', 'list', 'none', 'deleted', 'kept_back', 'not_told']],
    ...['on', 'off', 'newer'].map((mode) => [`sets.turn.${mode}`, ['title', 'about', 'press']] as const),
    ...LAW_SETS.map(({ id }) => [`sets.of.${id}`, ['title', 'law', 'about']] as const),
    ['sets.period.verdict', STUDIO_PERIOD_VERDICTS], ['sets.period.list', STUDIO_POINT_LISTS], ['sets.period.how', STUDIO_FACT_CHANGES], ['sets.time.save', STUDIO_RULES_PERIOD_FORMATS], ['sets.time', QUICK_TIMES], ['sets.time.wrong', ['missing', 'before', 'toCome', 'long', 'old']],
    ['sets.laws.by', ['texts', 'program', 'groups']], ['sets.laws.tab', ['missing', 'rules', 'points']], ['sets.time.tab', ['open', 'rules', 'points']],
    ['sets.repair', ['newer', 'setOff', 'notTaken', 'noArea', 'areaNotTold', 'ends', 'noProject', 'different']],
  ]
  for (const [group, list] of groups) for (const one of list) expect(said(`${group}.${one}`), `${group}.${one}`).toBeTruthy()
})
test('each rule and each point of each set has its words', () => {
  for (const { id, points: standard, rules } of LAW_SETS) {
    const keys = [...rules.flatMap((rule) => [wordsOfRule(id, rule, 'title'), wordsOfRule(id, rule, 'here'), ...wordsAsked(id, rule), ...(rule.held.by === 'person' || rule.held.by === 'groups' ? [wordsOfRule(id, rule, 'ask')] : []), ...('own' in rule.held && rule.held.own ? [wordsOfRule(id, rule, 'own')] : [])]), ...(standard ? pointsOfSet(findLawSet(id)).map((point) => wordsOfPoint(id, point.id)) : [])]
    for (const key of keys) expect(words[key], key).toBeTruthy()
  }
})

/** Every line of the difference between two versions, as the table shows it. */
const lines = (before: WrittenRules, after: WrittenRules) => differenceLines(t, changesOfWritten(before, after)).map(({ what, before: was, after: is }) => [what, was, is])
const summary = (before: WrittenRules, after: WrittenRules, more = 0) => summaryOf(t, changesOfWritten(before, after), more)

const BEFORE: OrganizationRules = {
  content: {
    places: { input: { birth_date: 'note' }, to_model: { birth_date: 'note' } }, marks: { invisible_characters: 'note' }, harm: { places: { input: { hate: { medium: 'refuse' } } } },
    own: [{ name: 'Projects', words: ['Bluebird', 'Kingfisher'] }, { name: 'Old', words: ['Magpie'], then: 'refuse' }], topics: [{ name: 'Prices', about: 'Prices that are not public.' }], readable: ['Example Corp'], outsideCheckFails: 'note', filesToOutside: { comments: 'approval' },
    classes: { scheme: 'pspf', rules: [{ from: 'protected', models: { connections: ['own-au'], labels: ['australia'] }, systems: [], roles: ['case-officer'] }] },
  },
  checks: { http: { away: 'stop' } }, models: { names: ['claude-*'], labels: ['eu'] }, memory: { services: [] }, outside: { places: [] }, clouds: { services: [] },
}
const AFTER: OrganizationRules = {
  content: {
    places: { input: { birth_date: 'hide' }, to_model: { birth_date: 'hide' } }, harm: { places: { input: { hate: { low: 'ask', high: 'refuse' } } }, away: 'go_on', says: { refused: { any: 'We cannot take this text in at all.' } }, tell: ['approver'] },
    own: [{ name: 'Projects', words: ['Bluebird', 'Heron', 'Stork'], pattern: 'P-[0-9]{4}', then: 'refuse' }], topics: [{ name: 'Prices', about: 'Prices and discounts.', then: 'note' }, { name: 'Plans', about: 'Plans that are not public.' }],
    readable: ['Example Corp', 'Example GmbH'], shownToPeople: ['email'], notKept: ['card'], hiddenAs: { date: 'moved', link: 'person' }, outsideCheckFails: 'refuse', filesToOutside: { comments: 'refuse', hidden: 'approval' }, sources: { least: '0.95', below: 'try_again' }, whatWasDone: { below: 'try_again' }, everyQuestion: { below: 'say_so' }, messagesToOne: { most: 5, over: 'refuse', except: ['example.com'] }, belowEmails: { text: 'Example GmbH, HRB 12345', except: ['acme.test'] },
    onlyTopics: { topics: [{ name: 'Computers', about: 'Laptops and screens.' }, { name: 'Network', about: 'WLAN and VPN.', examples: ['VPN asks again'] }], sure: 'strict', several: 'refuse', then: 'refuse', away: 'wait', says: { any: 'I help with computers.' } },
    sense: { least: '0.9', then: 'say', says: { any: 'What did you mean?' } },
    severity: { then: { medium: 'ask', critical: 'refuse' }, asks: 'auditor', of: { iban: 'critical', speaks_to_model: 'critical', 'claims-human': 'critical' } },
    judged: { sets: { gdpr: ['asks-health-data'], common: ['legal-advice'] }, own: [{ name: 'Discounts', rule: 'No discount above 10 percent is promised.', severity: 'high' }], places: ['input'], away: 'go_on', most: { usd: '0.02', seconds: 8 } },
    classes: { scheme: 'pspf', unmarked: 'official', rules: [{ from: 'protected', models: { connections: ['own-au', 'own-nz'] }, systems: ['registry'], roles: ['case-officer', 'approver'] }] },
  },
  checks: { http: { away: 'ask', places: ['input'] }, 'model-armor': { places: ['input'], found: 'refuse' } }, models: { names: ['gpt-*'], labels: ['eu', 'no-training'], notFrom: ['groq', 'azure'], notIn: ['china', 'unknown'] }, memory: { services: ['agentcore', 'house'] }, outside: { places: ['e2b', 'house'] }, clouds: { services: ['azure-ai-language', 'house'] },
}
const GDPR = switchedOn({}, findLawSet('gdpr'))
const ANSWERED: WrittenRules = { sets: { gdpr: { ...GDPR.sets!.gdpr!, edition: 2, answers: { special: { says: 'no', words: 'Not yet.' } }, lawyer: { name: 'Nora Notary', on: '2026-12-01' } } } }
const SOC2 = switchedOn({}, findLawSet('soc2'))
const HOLDS: WrittenRules = { sets: { soc2: { ...SOC2.sets!.soc2!, answers: { 'session-hours': { says: 'yes', value: 8 }, 'roles-reviewed': { says: 'yes', on: '2026-12-01' } } } } }

describe('what is different', () => {
  test('each part of the rules has its line, and no line has a bare name of the program in it', () => {
    const all = [...changesOfWritten(BEFORE, AFTER), ...changesOfWritten({}, AFTER), ...changesOfWritten(BEFORE, {}), ...changesOfWritten({}, { content: { harm: {} } }), ...changesOfWritten({}, GDPR), ...changesOfWritten(GDPR, ANSWERED), ...changesOfWritten(ANSWERED, {}), ...changesOfWritten(SOC2, HOLDS), ...changesOfWritten(HOLDS, SOC2), ...changesOfWritten({}, switchedOn({}, findLawSet('pci-dss')))]
    expect(new Set(all.map(({ part }) => part))).toEqual(new Set(RULES_PARTS))
    for (const change of all) {
      const [{ what, before, after }, ...others] = differenceLines(t, [change]) as [Difference, ...Difference[]]
      expect(others).toEqual([])
      expect(`${what}|${before}|${after}`, JSON.stringify(change)).not.toMatch(/studio\.|undefined|\{\{|birth_date|self_harm|to_model|from_outside|invisible_|go_on/)
      expect([what, after].every(Boolean), JSON.stringify(change)).toBe(true)
    }
  })
  test('what is left to read of a hidden date and link, and what is never kept (GRD-7)', () => {
    const content = (more: object): WrittenRules => ({ content: more as WrittenRules['content'] })
    const is = content({ hiddenAs: { date: 'moved', link: 'person' }, notKept: ['age'] })
    expect(lines({}, is)).toEqual([
      ['Ages', 'Kept as the areas decide', 'Never kept, not encrypted either'],
      ['What a model still reads of a hidden date', 'Nothing', 'Another day, the same number of days off for a whole case'],
      ['What a model still reads of a hidden link', 'Nothing', 'All but the part that names a person'],
    ])
    expect(lines(is, content({ hiddenAs: { date: 'year', link: 'whole' }, notKept: ['age'] }))).toEqual([
      ['What a model still reads of a hidden date', 'Another day, the same number of days off for a whole case', 'Its year'],
      ['What a model still reads of a hidden link', 'All but the part that names a person', 'Nothing'],
    ])
    expect(summary({}, is)).toBe('what is never kept changed and what a model still reads of hidden dates and links changed')
  })
  test('which models read a class, where it goes, and who sees it (GRD-3)', () => {
    const rules = (classes: object): WrittenRules => ({ content: { classes } as WrittenRules['content'] })
    const old = rules({ scheme: 'pspf', rules: [{ from: 'protected', models: { connections: ['own-au'] }, systems: [], roles: ['case-officer'] }] })
    const now = rules({ scheme: 'pspf', unmarked: 'official', rules: [{ from: 'official-sensitive', models: { labels: ['australia'] } }, { from: 'protected', models: { connections: ['own-au'] }, systems: ['registry'], roles: ['approver'] }] })
    expect(lines(old, now)).toEqual([
      ['Class of a case in which nothing names one', 'No class', 'OFFICIAL'],
      ['Models that may read OFFICIAL: Sensitive: with the label “australia”', 'Not named', 'Named'],
      ['PROTECTED goes to no other system', 'Named', 'Not named'],
      ['Systems to which PROTECTED may go: “registry”', 'Not named', 'Named'],
      ['Who sees PROTECTED: case-officer', 'Named', 'Not named'],
      ['Who sees PROTECTED: Approvers', 'Not named', 'Named'],
    ])
    expect(summary(old, now)).toBe('the rules for classes of information changed')
  })
  test('how bad a find is, what follows from it, and what a model looks for (GRD-4)', () => {
    const content = (more: object): WrittenRules => ({ content: more as WrittenRules['content'] })
    const old = content({ own: [{ name: 'Projects', words: ['Bluebird'], then: 'by_severity', severity: 'low' }], severity: { then: { medium: 'ask' }, of: { iban: 'high' } }, judged: { sets: { gdpr: ['asks-health-data'] }, own: [{ name: 'Discounts', rule: 'No discount above 10 percent is promised.', severity: 'high' }] } })
    const now = content({ own: [{ name: 'Projects', words: ['Bluebird'], then: 'by_severity', severity: 'high' }], severity: { asks: 'auditor' }, judged: { sets: { common: ['legal-advice'] }, own: [{ name: 'Discounts', rule: 'No discount above 5 percent is promised.', severity: 'critical' }], places: ['input'], away: 'go_on', most: { usd: '0.002' }, model: 'judge-eu' } })
    expect(lines(old, now)).toEqual([
      ['Words “Projects”', 'As its severity says', 'As its severity says (another severity)'],
      ['What follows from the severity “medium”', 'a person decides', 'it stands on the page Problems too'], ['Who decides when a severity asks a person', 'Whoever decides in the area', 'Auditors'], ['Severity of “Account numbers (IBAN)”', 'high', 'As usual'],
      ['GDPR: “Asks for health data that is not needed”', 'Asked', 'Not asked'], ['For everybody: “Gives advice of a lawyer”', 'Not asked', 'Asked'], ['Rule in words “Discounts”', 'high', 'critical (another sentence and other places)'],
      ['Where a model reads the texts: what comes in', 'Asked where it makes sense', 'Asked'],
      ['Where a model reads the texts: what goes out', 'Asked where it makes sense', 'Not asked'], ['The model that reads the texts', 'judge', 'judge-eu'], ['While this model is away', 'a person decides', 'the text goes on, and the record says it'], ['What this model may cost for a text', '$0.01', '$0.0020'],
    ])
    expect(summary(old, now)).toBe('one list of words changed, what follows from a severity changed, and checks by a model changed')
  })
  test('a set of rules for a law: it, its edition, an answer and a lawyer', () => {
    expect(lines({}, GDPR)[0]).toEqual(['Set “GDPR”', 'Off', 'In use'])
    expect(lines(GDPR, ANSWERED)).toEqual([
      ['Edition of the set “GDPR”', '1', '2'], ['GDPR: Sensitive data has a reason', 'No answer yet', 'No'], ['GDPR: checked by a lawyer', 'Nobody yet', 'By Nora Notary, on Dec 1, 2026'],
    ])
    expect(lines(GDPR, switchedOff(GDPR, 'gdpr'))[0]).toEqual(['Set “GDPR”', 'In use', 'Off'])
    expect(summary({}, GDPR)).toContain('“GDPR” switched on')
    expect(summary(GDPR, {})).toContain('“GDPR” switched off')
    expect(summary(GDPR, ANSWERED)).toBe('1 answer and checked by a lawyer')
  })
  test('makers and places that get no text (BLD-1)', () => {
    expect(lines({}, { models: { notFrom: ['nvidia-nim'], notIn: ['china'] } })).toEqual([['Texts to Nvidia NIM', 'Nothing', 'No text goes there'], ['Texts to a place: China', 'Nothing', 'No text goes there']])
    expect(lines({ models: { notIn: ['unknown'] } }, {})).toEqual([['Texts to a place: Where nobody has said it', 'No text goes there', 'Nothing']])
    expect(summary({}, { models: { notFrom: ['groq'] } })).toBe('to whom or to where no text goes changed')
  })
  test('where agents remember: nowhere, or which services', () => {
    expect(lines({}, { memory: { services: [] } })).toEqual([['Where agents remember', 'Each area decides', 'Only in the database of the Runtime']])
    expect(lines({ memory: { services: [] } }, { memory: { services: ['agentcore', 'house'] } })).toEqual([
      ['Where agents remember', 'Only in the database of the Runtime', 'Also at these services'], ['Memory service “Bedrock AgentCore”', 'Nothing', 'Allowed'], ['Memory service “house”', 'Nothing', 'Allowed'],
    ])
    expect(summary({}, { memory: { services: ['mem0'] } })).toBe('where agents remember changed')
    expect(lines({}, { clouds: { services: [] } })).toEqual([['Services of clouds that may read texts', 'Each area decides', 'None: no text leaves for a check']])
    expect(lines({ clouds: { services: [] } }, { clouds: { services: ['azure-ai-language', 'house'] } })).toEqual([
      ['Services of clouds that may read texts', 'None: no text leaves for a check', 'Only these services'], ['Service of a cloud “Azure AI Language”', 'Nothing', 'Allowed'], ['Service of a cloud “house”', 'Nothing', 'Allowed'],
    ])
    expect(summary({}, { clouds: { services: ['azure-ai-language'] } })).toBe('which services of clouds may read texts changed')
  })
  test('a file for somebody outside: each thing in it that stands on none of its pages', () => {
    expect(lines({ content: { filesToOutside: { comments: 'approval' } } }, { content: { filesToOutside: { comments: 'refuse', hidden: 'note' } } })).toEqual([
      ['A file for somebody outside: Comments', 'A person decides first', 'The file does not go out'], ['A file for somebody outside: Hidden sheets, rows, slides and words', 'Each area decides', 'Only noted'],
    ])
    expect(summary({}, { content: { filesToOutside: { open_changes: 'refuse' } } })).toBe('files for somebody outside changed')
  })

  test('where code and browsers run: nowhere outside, or at which companies', () => {
    expect(lines({}, { outside: { places: [] } })).toEqual([['Where code and browsers run', 'Each area decides', 'Only in the company’s own boxes']])
    expect(lines({ outside: { places: [] } }, { outside: { places: ['e2b', 'house'] } })).toEqual([
      ['Where code and browsers run', 'Only in the company’s own boxes', 'Also at these companies'], ['Place outside “E2B”', 'Nothing', 'Allowed'], ['Place outside “house”', 'Nothing', 'Allowed'],
    ])
    expect(summary({}, { outside: { places: ['e2b'] } })).toBe('where code and browsers run changed')
  })
  test('a number of their own, a day, and a point that no rule meets', () => {
    const [hours, looked] = ['SOC 2: Everybody signs in again after some hours', 'SOC 2: Somebody looks at all roles twice a year']
    expect(lines(SOC2, HOLDS)).toEqual([[hours, 'the number of the set', 'after 8 hours at the latest'], [looked, 'No answer yet', 'Yes'], [`${looked}, done on`, 'No day named', 'Dec 1, 2026']])
    expect(lines(HOLDS, SOC2)).toEqual([[hours, 'after 8 hours at the latest', 'the number of the set'], [looked, 'Yes', 'No answer yet'], [`${looked}, done on`, 'Dec 1, 2026', 'No day named']])
    expect(summary(SOC2, HOLDS)).toBe('2 answers')
    const gone = structuredClone(HOLDS)
    gone.sets!.soc2!.answers!['session-hours'] = { says: 'not_ours', words: 'One sign-in serves the whole company.' }
    expect(lines(HOLDS, gone)).toEqual([[hours, 'Yes', 'Not our case (other words)'], [hours, 'after 8 hours at the latest', 'the number of the set']])
    const point = pointsOfSet(findLawSet('soc2')).find(({ list, rules }) => list === 'yours' && rules.length === 0)!.id
    const [[what, ...says]] = lines(SOC2, { sets: { soc2: { ...SOC2.sets!.soc2!, answers: { [answerOfPoint(point)]: { says: 'no' } } } } }) as [string[]]
    expect([what!.startsWith(`SOC 2: ${point}, `), says]).toEqual([true, ['No answer yet', 'No']])
  })
  test('what a set keeps nowhere', () => {
    const [before, after]: WrittenRules[] = [{}, { content: { notKept: ['card'] } }]
    expect(lines(before!, after!)).toEqual([['Card numbers', 'Kept as the areas decide', 'Never kept, not encrypted either']])
    expect(summary(before!, after!)).toBe('what is never kept changed')
  })
  test('says what it was and what it is', () => {
    const table = lines(BEFORE, AFTER)
    expect(table[0]).toEqual(['Dates of birth, what comes in and what models read', 'Only counted', 'Hidden'])
    expect(table).toContainEqual(['Characters that nobody sees', 'Only noted', 'Each area decides'])
    expect(table).toContainEqual(['Hate, what comes in, “low”', 'Each area decides', 'Ask a person'])
    expect(table).toContainEqual(['Words “Projects”', 'Hidden', 'Refused (2 added, 1 removed, and another pattern)'])
    expect(table).toContainEqual(['Topic “Plans”', 'Nothing', 'Refused'])
    expect(table).toContainEqual(['What stays readable', '', '1 added'])
    expect(table).toContainEqual(['For people who decide: Email addresses', 'Nothing', 'Readable'])
    expect(table).toContainEqual(['Check “Google Model Armor”', 'Nothing', 'Away: stop'])
    expect(table).toContainEqual(['Model “claude-*”', 'Allowed', 'Nothing'])
  })
  test('what is the same in several places is one line, and what is not stays apart', () => {
    const iban = (input: 'hide' | 'refuse') => ({ content: { places: { input: { iban: input }, from_outside: { iban: 'hide' as const }, to_model: { iban: 'hide' as const }, to_system: { iban: 'hide' as const } } } })
    expect(lines({}, iban('hide'))).toEqual([['Account numbers (IBAN), all texts', 'Each area decides', 'Hidden']])
    expect(lines({}, iban('refuse'))).toEqual([['Account numbers (IBAN), what comes in', 'Each area decides', 'Refused'], ['Account numbers (IBAN), documents and systems, what models read, and what goes out', 'Each area decides', 'Hidden']])
  })
  test('what stands below each email: each language has its line with the whole text, and who gets emails without it', () => {
    const [all, except] = ['What stands below each email', 'Who gets emails without what stands below them']
    expect(lines({}, { content: { belowEmails: { text: { any: 'Example GmbH\n\nHRB 12345', de: 'Beispiel GmbH\nHRB 12345' } } } })).toEqual([[all, 'Each area decides', 'Example GmbH · HRB 12345'], ['What stands below emails in German', 'as in every other language', 'Beispiel GmbH · HRB 12345']])
    expect(lines({ content: { belowEmails: { text: 'Example GmbH, HRB 12345' } } }, { content: { belowEmails: { text: 'Example GmbH, HRB 777', except: ['acme.test'] } } })).toEqual([[all, 'Example GmbH, HRB 12345', 'Example GmbH, HRB 777'], [except, '', '1 added']])
    expect([summary({}, { content: { belowEmails: { text: 'Example GmbH, HRB 12345' } } }), lines({ content: { belowEmails: { text: 'Example GmbH, HRB 12345' } } }, {})]).toEqual(['what stands below emails changed', [[all, 'Example GmbH, HRB 12345', 'Each area decides']]])
  })
  test('messages to one person: how many, what follows with the next one, and who is left out', () => {
    const [most, over, except] = ['How many messages of agents one person gets within 24 hours', 'When somebody has had that many messages of agents', 'Whose messages are not counted']
    expect(lines({}, { content: { messagesToOne: {} } })).toEqual([[most, 'Each area decides', '3'], [over, 'Each area decides', 'A person decides about the next one']])
    expect(lines({ content: { messagesToOne: { most: 5, except: ['acme.test'] } } }, { content: { messagesToOne: { most: 5, over: 'refuse', except: ['acme.test', '+49 30 1234567'] } } })).toEqual([
      [over, 'A person decides about the next one', 'The next one does not go out'], [except, '', '1 added'],
    ])
    expect(lines({ content: { messagesToOne: { most: 1 } } }, {})).toEqual([[most, '1', 'Each area decides'], [over, 'A person decides about the next one', 'Each area decides']])
  })
  test('what an answer says was done: what follows when nothing shows it', () => {
    const below = 'When an answer says that something was done, and nothing shows it'
    expect(lines({}, { content: { whatWasDone: {} } })).toEqual([[below, 'Each agent decides', 'A person decides']])
    expect(lines({ content: { whatWasDone: { below: 'try_again' } } }, { content: { whatWasDone: { below: 'say_so' } } })).toEqual([[below, 'The agent answers once more, then a person decides', 'The answer goes on and says which sentences nothing shows']])
    const missing = 'When something that was asked is missing in an answer'
    expect(lines({}, { content: { everyQuestion: {} } })).toEqual([[missing, 'Each agent decides', 'A person decides']])
    expect(lines({ content: { everyQuestion: { below: 'try_again' } } }, { content: { everyQuestion: { below: 'say_so' } } })).toEqual([[missing, 'The agent answers once more, then a person decides', 'The answer goes on and says what is missing']])
  })

  test('sources of answers: the share in percent, and what follows with fewer', () => {
    const [share, below] = ['How many sentences of an answer need a source', 'When too few sentences of an answer have a source']
    expect(lines({}, { content: { sources: {} } })).toEqual([[share, 'Each agent decides', 'At least 80%'], [below, 'Each agent decides', 'A person decides']])
    expect(lines({ content: { sources: { below: 'say_so' } } }, { content: { sources: { least: '1', below: 'try_again' } } })).toEqual([
      [share, 'At least 80%', 'All of them'], [below, 'The answer goes on and says which sentences have none', 'The agent answers once more, then a person decides'],
    ])
    expect(differenceLines(t, [{ part: 'sources_below', before: 'person', after: 'ask_twice' }, { part: 'sources', before: null, after: 'most' }]).map(({ after }) => after)).toEqual(['ask_twice', 'most'])
  })
  test('the topics that agents speak about, one by one, and texts without sense (GRD-5)', () => {
    const topic = (name: string, about: string, examples?: string[]) => ({ name, about, ...(examples && { examples }) })
    const before = { content: { onlyTopics: { topics: [topic('Computers', 'Laptops.'), topic('Rights', 'Who may use what.')] } } }
    const after = { content: { onlyTopics: { topics: [topic('Computers', 'Laptops and screens.', ['My screen stays black']), topic('Network', 'WLAN.')], sure: 'strict' as const, then: 'refuse' as const }, sense: { least: '0.9' } } }
    expect(lines({}, before)).toEqual([
      ['Only these topics: what follows', 'Nothing', 'Answer with a friendly sentence'], ['Allowed topic “Computers”', 'Nothing', 'Allowed'], ['Allowed topic “Rights”', 'Nothing', 'Allowed'],
      ['Only these topics: how sure it must be', 'Nothing', 'Usual'], ['Only these topics: two topics in one text', 'Nothing', 'Answer only the allowed part'], ['Only these topics: while nobody can say what a text is about', 'Nothing', 'Go on, and note it'],
    ])
    expect(lines(before, after)).toEqual([
      ['Only these topics: what follows', 'Answer with a friendly sentence', 'Refuse the text'], ['Allowed topic “Computers”', 'Allowed', 'Allowed (another description and other examples)'], ['Allowed topic “Rights”', 'Allowed', 'Nothing'], ['Allowed topic “Network”', 'Nothing', 'Allowed'],
      ['Only these topics: how sure it must be', 'Usual', 'Strict'], ['Without sense: what follows', 'Nothing', 'Ask again in a friendly way'], ['Without sense: from which chance on', 'Nothing', 'From 90%'],
    ])
    expect(summary({}, before)).toBe('2 allowed topics added and allowed topics changed')
    expect(summary(before, after)).toBe('one allowed topic added, one allowed topic changed, one allowed topic removed, and more')
    expect(summary({}, { content: { sense: {} } })).toBe('texts without sense changed')
    expect(differenceLines(t, [{ part: 'only_topics', before: 'say', after: 'laugh' }, { part: 'sense_least', before: null, after: 'often' }]).map(({ after }) => after)).toEqual(['laugh', 'often'])
  })
  test('a version that somebody wrote with a later program shows its own words in place of nothing', () => {
    expect(differenceLines(t, [{ part: 'pictures', what: 'faces', before: null, after: 'blur' }])[0]).toEqual({ key: '0', what: 'pictures', before: 'Nothing', after: 'blur' })
    expect(differenceLines(t, [{ part: 'kind', what: 'voice_print', place: 'on_paper', before: 'note', after: 'hide' }])[0]).toEqual({ key: '0', what: 'voice_print, on_paper', before: 'Only counted', after: 'Hidden' })
  })
})

describe('what somebody changed, in one sentence', () => {
  test('as the picture says it', () => {
    const [before, after]: [OrganizationRules, OrganizationRules] = [
      { content: { places: { input: { birth_date: 'note' }, to_model: { birth_date: 'note' } } } },
      { content: { places: { input: { birth_date: 'hide' }, to_model: { birth_date: 'hide' } }, topics: [{ name: 'Prices', about: 'Prices that are not public.' }] } },
    ]
    expect(summary(before, after)).toBe('“Dates of birth” from only counted to hidden and one topic added')
    expect(summary({}, after)).toBe('“Dates of birth” now hidden and one topic added')
    expect(summary(after, {})).toBe('“Dates of birth” left to each area and one topic removed')
    expect(summary(before, { content: { places: { input: { birth_date: 'hide' }, to_model: { birth_date: 'refuse' } } } })).toBe('“Dates of birth” changed')
    expect(summary(before, before)).toBe('')
  })
  test('names three things, and says that there is more', () => {
    expect(summary(BEFORE, AFTER)).toBe('“Dates of birth” from only counted to hidden, one topic added, one topic changed, and more')
    expect(summary({}, { content: { sources: {} } })).toBe('sources of answers changed')
    expect(summary({}, { content: { whatWasDone: {} } })).toBe('what an answer says was done changed')
    expect(summary({}, { content: { everyQuestion: {} } })).toBe('what was asked changed')
    expect([summary({}, { content: { messagesToOne: {} } }), summary({ content: { messagesToOne: {} } }, { content: { messagesToOne: { except: ['acme.test'] } } })]).toEqual(['messages to one person changed', 'messages to one person changed'])
    expect(summary({}, { content: { readable: ['Example Corp'] } }, 7)).toBe('what stays readable changed and more')
  })
})

describe('where a version works', () => {
  const NOW = Date.parse('2026-12-28T16:00:00.000Z')
  const runtime = (more: Partial<StudioContentRulesRuntime> = {}): StudioContentRulesRuntime => ({ id: 'a', name: 'Production', state: 'connected', lastSeenAt: '2026-12-28T10:10:00.000Z', areas: ['finance'], number: 8, reach: 'holds', problem: null, notHeld: [], ...more } as StudioContentRulesRuntime)
  const newest = { version: { number: 8 } } as Parameters<typeof everywhereWords>[1]['newest']
  test('the badge: everywhere, in some, and nowhere', () => {
    expect(everywhereWords(t, { newest: null, runtimes: [runtime()] })).toBeNull()
    expect(everywhereWords(t, { newest, runtimes: [] })).toEqual({ text: 'Version 8, and no Runtime is connected', tone: 'quiet' })
    expect(everywhereWords(t, { newest, runtimes: [runtime(), runtime()] })).toEqual({ text: 'Version 8 works everywhere', tone: 'good' })
    expect(everywhereWords(t, { newest, runtimes: [runtime(), runtime({ reach: 'silent', number: 7 }), runtime({ notHeld: [{ what: 'checks.valid-sql', why: 'no_server', area: null }] } as never)] })).toEqual({ text: 'Version 8 works in 1 of 3 Runtimes', tone: 'attention' })
    expect(isWell(runtime({ notHeld: [{ what: 'content.pictures', why: 'not_known' }] } as never))).toBe(false)
  })
  test('each other state says why, and since when nobody heard of it', () => {
    expect(reachWords(t, runtime(), NOW)).toBeNull()
    expect(reachWords(t, runtime({ reach: 'silent' }), NOW)).toMatch(/^not reached since \d\d?:\d\d/)
    expect(reachWords(t, runtime({ reach: 'silent', lastSeenAt: '2026-12-21T10:10:00.000Z' }), NOW)).toContain('2026')
    expect(reachWords(t, runtime({ reach: 'silent', lastSeenAt: null }), NOW)).toBe('not reached yet')
    for (const problem of ['bad_signature', 'older_number', 'other_organization', 'unknown_key', 'key_revoked', 'key_expired', 'format_too_new', 'not_found', 'not_rules']) expect(reachWords(t, runtime({ reach: 'refused', problem }), NOW), problem).toMatch(/^refused: [a-z ]+/)
    expect(reachWords(t, runtime({ reach: 'refused', problem: 'made_up' }), NOW)).toBe('refused: made_up')
    for (const reach of STUDIO_CONTENT_RULES_REACH) expect(reachWords(t, runtime({ reach }), NOW) ?? '', reach).not.toContain('studio.')
    expect(momentWord('2026-12-21T10:10:00.000Z', NOW).length).toBeGreaterThan(8)
  })
  test('what does not hold there is called by its name', () => {
    const line = (what: string, why: string) => notHeldWords(t, { what, why } as StudioContentRulesRuntime['notHeld'][number])
    expect(line('checks.model-armor', 'no_server')).toBe('Does not hold there: Google Model Armor. It is not set up.')
    expect(line('checks.valid-sql', 'no_places')).toBe('Does not hold there: valid-sql. The rules do not say where to ask it.')
    expect(line('content.topics', 'no_judge')).toBe('Does not hold there: Topics. The area has no model that looks for them.')
    expect(line('content.sources', 'no_part')).toBe('Does not hold there: Sources of answers. This part is switched off in the area.')
    expect(line('content.whatWasDone', 'no_part')).toBe('Does not hold there: What an answer says was done. This part is switched off in the area.')
    expect(line('content.everyQuestion', 'no_part')).toBe('Does not hold there: What was asked. This part is switched off in the area.')
    expect(line('checks.azure-ai-language', 'not_allowed')).toBe('Does not hold there: Azure AI Language. These rules do not allow this service.')
    expect(line('content.pictures', 'not_known')).toBe('Does not hold there: content.pictures. Its program is too old for it.')
    expect(line('content.pictures', 'made_up')).toBe('Does not hold there: content.pictures (made_up).')
  })
})

describe('short words of a card', () => {
  test('places, kinds, levels and checks in a line', () => {
    expect(placesWord(t, CONTENT_PLACES)).toBe('All texts')
    expect(placesWord(t, ['to_system', 'input'])).toBe('What comes in and what goes out')
    expect(kindsInWords(t, ['name', 'address', 'ip_address'])).toBe('Names of people, postal addresses, IP addresses')
    expect([happensWord(t, 'hide', CONTENT_PLACES), happensWord(t, 'hide', ['to_model']), happensWord(t, 'hide', ['input']), happensWord(t, 'note', CONTENT_PLACES)]).toEqual(['Hidden everywhere', 'Hidden from models', 'Hidden', 'Only counted'])
    expect(levelsWord(t, HARM_CHOICES.refuse_medium)).toBe('Stop from “medium”')
    expect(levelsWord(t, { low: 'note', medium: 'ask', high: 'refuse' })).toBe('“low”: Note, “medium”: Ask a person, and “high”: Stop')
    expect(checkWords(t, 'model-armor', { places: ['input'], away: 'ask', found: 'refuse' })).toBe('What comes in. What it finds: Stop. Away: ask a person.')
    expect(checkWords(t, 'azure-ai-language', { places: ['input'], away: 'stop', found: 'ask' })).toBe('What comes in. What it finds is one of the kinds above, and the rule of that kind says what follows. Away: stop.')
    expect(checkWords(t, 'opa', { places: [], away: 'stop', found: 'ask' })).toBe('Each time something is read or changed. Away: stop.')
    expect([...CLOUDS, 'http', 'opa', 'valid-sql'].map((id) => checkName(t, id))).toEqual(['Azure AI Content Safety', 'Azure AI Language', 'Amazon Bedrock Guardrails', 'Google Model Armor', 'NVIDIA NeMo Guardrails', 'All HTTP servers', 'All OPA servers', 'valid-sql'])
    expect(titleOf(t, { number: 9, state: 'draft' })).toBe('Version 9, a draft')
  })
  test('each kind of data and each rule has a word', () => {
    for (const kind of CONTENT_SHAPES) expect(kindsInWords(t, [kind]), kind).not.toBe(kind)
    for (const rule of CONTENT_RULES) expect(happensWord(t, rule, ['input']), rule).not.toBe(rule)
  })
})

test('each refusal of the service says what to do, and none shows a code', () => {
  const refused = (code: PlatformErrorCode, details: unknown = undefined) => (rulesProblem(t, new PlatformApiError({ status: 409, code, message: 'Not now.', ...(details === undefined ? {} : { details }) } as never)) as { text: string }).text
  const all = STUDIO_CONTENT_RULES_REFUSALS.map((reason) => refused('conflict', { reason }))
  expect(new Set(all).size).toBe(STUDIO_CONTENT_RULES_REFUSALS.length)
  for (const text of [...all, refused('conflict'), refused('payload_too_large'), refused('validation_failed'), refused('forbidden', { reason: 'edited_by_you' })]) expect(text).toMatch(/^[A-Z][^_{}]+\.$/)
  // everything else is said as on every page of Studio
  expect(rulesProblem(t, new PlatformApiError({ status: 403, code: 'forbidden', message: 'x' }))).toHaveProperty('key')
  expect(refused('conflict', { reason: 'made_up' })).toBe(refused('conflict', { reason: 'changed' }))
})

/** A type that the page takes from the service, and one that the format has, are the same lines. */
const _same: (change: RulesChange) => Parameters<typeof summaryOf>[1][number] = (change) => change
void _same

test('a role that a company has made itself is called by its name', () => {
  expect(rolesWith(['service-head', 'approver'])).toEqual(['operator', 'approver', 'administrator', 'builder', 'auditor', 'service-head'])
  expect([roleWord(t, 'approver'), roleWord(t, 'service-head')]).toEqual(['Approvers', 'service-head'])
})
