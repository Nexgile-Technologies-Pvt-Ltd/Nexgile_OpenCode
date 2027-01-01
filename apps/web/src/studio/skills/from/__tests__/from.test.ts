import { describe, expect, test } from 'bun:test'
import { MARKED_NOTICES } from '@nexgile/agent-spec/skills'
import { STUDIO_SOURCE_PROBLEMS, StudioSkillsTake, type StudioSkillFollows, type StudioSkillFound, type StudioSkillInfo, type StudioSkillNotice, type StudioSkillsFound } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { matchStudioRoute, studioSkillPath, studioSkillsAddressPath } from '../../../paths'
import { linesOf } from '../AddressRule'
import { choicesAgain, chosenOf, faultyOf, firstChoices, hasNew, isKeptChoices, takeOf, type Choices } from '../choosing'
import { noteFor, pairsOf, type NewerFile } from '../OneNewer'
import { checkWords, differenceWords, isPassing, licenceName, licenceWords, placeName, problemWords, refWords, sinceWords, sourceMark } from '../from-words'

/** The words of the key with the values behind them, so that a test sees both. */
const t = ((key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key)) as never
const ID = '01890000-0000-7000-8000-000000000001'
const found = (folder: string, more: Partial<StudioSkillFound> = {}): StudioSkillFound => ({
  folder, name: folder.split('/').at(-1)!, description: 'How it is done.', list: [{ path: 'SKILL.md', sizeBytes: 100, sha256: 'a'.repeat(64), isProgram: false, runsIn: null }], sizeBytes: 100, licence: { kind: 'free', name: 'MIT', file: 'LICENSE' }, changed: null, notes: [], notices: [], mistakes: [], has: null, ...more,
})
const mark: StudioSkillNotice = { code: 'wrong_order', file: 'SKILL.md', line: 14 }
const COMMIT = 'c'.repeat(40)
const all = (...skills: StudioSkillFound[]): StudioSkillsFound => ({ repository: { id: null, name: 'acme/skills', url: 'https://github.com/acme/skills', host: 'github', before: null }, ref: { kind: 'default', name: 'main' }, folder: '', commit: COMMIT, url: null, skills, isMore: false })

describe('the addresses of the pages', () => {
  test('lead to the look at an address, to those that came in together, and to the newer version', () => {
    expect(matchStudioRoute('skills/address')).toEqual({ page: 'skillsAddress' })
    expect(matchStudioRoute(`skills/${ID}/together`)).toEqual({ page: 'skillsTogether', textId: ID })
    expect(matchStudioRoute(`skills/${ID}/newer`)).toEqual({ page: 'newerSkill', textId: ID })
    for (const wrong of ['skills/address/one', 'skills/7/newer', `skills/${ID}/newer/now`]) expect(matchStudioRoute(wrong)).toEqual({ page: 'notFound' })
    expect(studioSkillsAddressPath('acme', { address: 'https://github.com/acme/skills?a=b' })).toBe('/o/acme/studio/skills/address?address=https%3A%2F%2Fgithub.com%2Facme%2Fskills%3Fa%3Db')
    expect(studioSkillPath('acme', ID, { file: 'a b.md' }, '/newer')).toBe(`/o/acme/studio/skills/${ID}/newer?file=a+b.md`)
  })
})

describe('what a person chooses', () => {
  const has = { id: ID, title: 'Their title', newest: 3, same: false }
  const skills = [found('a/letters'), found('a/magic', { notices: [mark] }), found('a/travel', { has }), found('a/same', { has: { ...has, same: true } }), found('a/broken', { mistakes: [{ file: 'SKILL.md', message: 'No name.' }] })]

  test('begins with what is new and has nothing that somebody must look at first', () => {
    const choices = firstChoices(skills)
    expect(chosenOf(skills, choices).map(({ name }) => name)).toEqual(['letters', 'travel'])
    expect([choices.get('a/letters'), choices.get('a/travel')]).toEqual([{ isChosen: true, as: 'own', title: 'Letters', name: 'letters' }, expect.objectContaining({ as: 'version' })])
    expect([hasNew(skills, choices), hasNew(skills, new Map([...choices].filter(([folder]) => folder === 'a/travel')))]).toEqual([true, false])
  })

  test('is sent with the commit that was looked at: a skill of its own, or the next version of the one that is there', () => {
    const choices: Choices = new Map([...firstChoices(skills)].map(([folder, one]) => [folder, folder === 'a/letters' ? { ...one, title: '  Our letters ', name: ' our-letters ' } : one]))
    const body = takeOf('https://github.com/acme/skills', all(...skills), choices, ID)
    expect(body).toEqual({
      from: { kind: 'address', address: 'https://github.com/acme/skills' }, ref: { kind: 'default', name: 'main' }, commit: COMMIT, unitId: ID,
      skills: [{ folder: 'a/letters', title: 'Our letters', name: 'our-letters' }, { folder: 'a/travel', title: 'Their title', version: { id: ID, base: 3 } }],
    })
    expect(StudioSkillsTake.safeParse(body).success).toBe(true)
    expect(takeOf('x', all(...skills), choices)).not.toHaveProperty('unitId')
  })

  test('names the first one that cannot be sent as it is, and only among those that are chosen', () => {
    const choices = new Map(firstChoices(skills))
    expect(faultyOf(skills, choices)).toBeUndefined()
    choices.set('a/letters', { ...choices.get('a/letters')!, name: 'Not A Name' })
    expect(faultyOf(skills, choices)?.folder).toBe('a/letters')
    choices.set('a/letters', { ...choices.get('a/letters')!, isChosen: false })
    expect(faultyOf(skills, choices)).toBeUndefined()
  })
})

describe('the words of the table', () => {
  test('say the worst thing first, where it stands, and that there is more', () => {
    expect(checkWords(t, [], false)).toEqual({ look: 'good', words: 'studio.skills.from.check.clean', more: null })
    expect(checkWords(t, [{ code: 'secret', file: 'notes.md', line: 1 }, mark, mark], false)).toEqual({ look: 'bad', words: 'studio.skills.from.check.line {"what":"studio.skills.from.what.wrongOrder","line":"14"}', more: 'studio.skills.from.check.more {"count":1,"number":"1"}' })
    expect(checkWords(t, [{ code: 'program_elsewhere', file: 'run.sh' }], false).words).toBe('studio.skills.from.check.file {"what":"studio.skills.from.what.programElsewhere","file":"run.sh"}')
    expect(checkWords(t, [mark], true)).toEqual({ look: 'bad', words: 'studio.skills.from.check.cannot', more: null })
  })
  test('know each thing that has to be looked at, beside the licence and the commit that stand elsewhere', () => {
    for (const code of MARKED_NOTICES.filter((one) => !['no_licence', 'licence_forbids', 'commit_elsewhere'].includes(one))) expect([code, checkWords(t, [{ code, file: 'SKILL.md' }], false).look]).toEqual([code, 'bad'])
    for (const code of ['no_licence', 'licence_forbids', 'commit_elsewhere'] as const) expect(checkWords(t, [{ code, file: 'SKILL.md' }], false).look).toBe('good')
  })
  test('say whether a company may use it, not by a colour alone', () => {
    expect(licenceWords(t, { kind: 'free', name: 'MIT', file: 'LICENSE' })).toEqual({ name: 'MIT', word: null, look: null })
    for (const [kind, word] of [['none', 'none'], ['forbids', 'forbids'], ['conditions', 'conditions'], ['unknown', 'unknown']] as const) expect(licenceWords(t, { kind, name: '', file: null }).word).toBe(`studio.skills.from.licence.${word}`)
    expect([licenceName(t, { kind: 'none', name: '', file: null }), licenceName(t, { kind: 'unknown', name: '', file: 'LICENSE' }), licenceName(t, { kind: 'free', name: 'MIT', file: null })]).toEqual(['studio.skills.from.licence.none', 'studio.skills.from.licence.noName', 'MIT'])
  })
  test('a branch, a tag and a commit, and a sign that turns the direction is shown as what it is', () => {
    expect(refWords(t, { kind: 'default', name: null })).toBe('studio.skills.from.ref.default')
    expect(refWords(t, { kind: 'commit', name: COMMIT })).toBe('studio.skills.from.ref.commit {"name":"ccccccc"}')
    expect(refWords(t, { kind: 'branch', name: 'a\u202Eb' })).not.toContain('\u202E')
    expect(placeName('https://github.com/acme/sk\u202Eills')).toStartWith('github.com/acme/sk')
    expect(placeName('https://github.com/acme/sk\u202Eills')).not.toContain('\u202E')
  })
})

describe('what became of the place', () => {
  const follows = (more: Partial<StudioSkillFollows>): StudioSkillFollows => ({ repository: 'acme/skills', url: 'https://github.com/acme/skills', host: 'github', isConnected: false, ref: { kind: 'tag', name: 'v1' }, folder: 'a', lookedAt: null, newer: null, problem: null, ...more })
  const newer = { commit: COMMIT, tag: 'v2', since: '2026-12-30T08:00:00.000Z', files: 2, lines: 6, own: 'none' as const, marked: 0 }
  const since = '2026-12-30T08:00:00.000Z'

  test('each kind of it has its words, with the day and the place of now', () => {
    for (const code of STUDIO_SOURCE_PROBLEMS) {
      const [key] = problemWords(t, follows({ problem: { code, since, to: 'https://github.com/other/skills' } })).split(' ')
      expect([code, (en as Record<string, string>)[key!]]).toEqual([code, expect.stringContaining('{{since}}')])
    }
    expect(problemWords(t, follows({ problem: { code: 'renamed', since, to: 'https://github.com/other/skills' } }))).toContain('"to":"github.com/other/skills"')
  })
  test('the list names what somebody has to look at, and not what ends by itself', () => {
    const is = (of: StudioSkillFollows | undefined) => sourceMark({ follows: of } as Pick<StudioSkillInfo, 'follows'>)?.is ?? null
    expect([is(undefined), is(follows({})), is(follows({ newer }))]).toEqual([null, null, 'newer'])
    expect(STUDIO_SOURCE_PROBLEMS.map((code) => [code, is(follows({ problem: { code, since, to: null } }))])).toEqual(STUDIO_SOURCE_PROBLEMS.map((code) => [code, isPassing(code) ? null : ['gone', 'no_ref', 'no_folder', 'not_connected'].includes(code) ? 'gone' : 'changed']))
    // the newer version is what a person wants to hear first
    expect(is(follows({ newer, problem: { code: 'tag_moved', since, to: null } }))).toBe('newer')
  })
  test('how much differs, and whether something of it is their own', () => {
    expect(differenceWords(t, newer)).toBe('studio.skills.from.newer.linesNone {"count":6,"number":"6"}')
    expect(differenceWords(t, { ...newer, own: 'against' })).toStartWith('studio.skills.from.newer.linesSome')
    expect(differenceWords(t, { ...newer, own: null })).toStartWith('studio.skills.from.newer.lines ')
    expect(differenceWords(t, { ...newer, lines: 0 })).toBe('studio.skills.from.newer.files {"count":2,"number":"2"}')
  })
  test('since when, by the day of the person', () => {
    const now = Date.parse('2026-12-30T12:00:00.000Z')
    expect([sinceWords(t, '2026-12-30T11:00:00.000Z', now), sinceWords(t, '2026-12-29T12:00:00.000Z', now), sinceWords(t, '2026-12-20T12:00:00.000Z', now)]).toEqual(['studio.skills.from.since.today', 'studio.skills.from.since.yesterday', expect.stringContaining('studio.skills.from.since.day')])
  })
})

test('of the files of a newer version, those in which somebody has to choose come first, and the list says so until they have', () => {
  const files = [['SKILL.md', 'none'], ['limits.md', 'against'], ['notes.md', 'apart'], ['tone.md', 'against']].map(([path, own]) => ({ path, own, change: 'changed', before: 'a', after: 'b', kept: null }) as unknown as NewerFile)
  expect(pairsOf(files).map(({ path }) => path)).toEqual(['limits.md', 'tone.md', 'SKILL.md', 'notes.md'])
  const note = noteFor(t, files, new Map([['tone.md', 'own']]))
  expect(['SKILL.md', 'limits.md', 'notes.md', 'tone.md'].map(note)).toEqual([null, 'studio.skills.from.next.sideToChoose', null, 'studio.skills.from.next.sideChosen'])
})

test('the list of allowed addresses: one in each line, without the empty ones', () => {
  expect(linesOf(' github.com/acme \r\n\n  git.acme.test\n')).toEqual(['github.com/acme', 'git.acme.test'])
  expect(linesOf(' \n ')).toEqual([])
})

describe('what a person had chosen before the page was gone', () => {
  const skills = [found('a/letters'), found('a/travel', { has: { id: ID, title: 'Their title', newest: 3, same: false } })]
  const kept = { commit: COMMIT, choices: [...firstChoices(skills)].map(([folder, one]): [string, typeof one] => [folder, { ...one, isChosen: false, title: 'Mine' }]) }
  test('is there again as long as the same commit stands there', () => {
    expect([...choicesAgain(all(...skills), kept).values()].map(({ title, isChosen }) => [title, isChosen])).toEqual([['Mine', false], ['Mine', false]])
    expect(choicesAgain({ ...all(...skills), commit: 'd'.repeat(40) }, kept)).toEqual(firstChoices(skills))
    expect(choicesAgain(all(...skills), null)).toEqual(firstChoices(skills))
  })
  test('is made anew where it is not possible any more, or was never one', () => {
    const now = [found('a/letters', { mistakes: [{ file: 'SKILL.md', message: 'x' }] }), found('a/travel'), found('a/more')]
    expect(choicesAgain(all(...now), kept)).toEqual(firstChoices(now))
    expect(isKeptChoices(kept)).toBe(true)
    for (const wrong of [null, [], {}, { commit: 'x' }, { commit: 'x', choices: [['a', {}]] }, { commit: 'x', choices: [['a', { ...kept.choices[0]![1], as: 'else' }]] }]) expect(isKeptChoices(wrong)).toBe(false)
  })
})
