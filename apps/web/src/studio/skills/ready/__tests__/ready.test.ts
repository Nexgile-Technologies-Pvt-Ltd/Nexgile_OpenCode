import { describe, expect, test } from 'bun:test'
import { READY_SKILLS } from '@nexgile/agent-spec/skills/ready'
import { PlatformApiError, StudioReadySkill, type StudioBranch } from '@nexgile/platform-client'
import { matchStudioRoute, studioNewerReadyPath, studioReadySkillPath, studioReadySkillsPath } from '../../../paths'
import { inProjectProblem, skillProblem, sourceWords } from '../../skill-words'
import { besideText, branchToStart, findReady, freeName, lacksWords, languageFor, measuredWords, needsWords, ownWords } from '../ready-words'

/** The words of the key with the values behind them, so that a test sees both. */
const t = ((key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key)) as never
const ID = '01890000-0000-7000-8000-000000000001'
const nothing: StudioReadySkill['needs'] = { sees: false, tables: false, sources: false, writes: [] }
const agent = { id: 'one', title: 'One', always: [], whenNeeded: [], tables: false, sources: false, writes: [], callsTools: true }
/** The ones that come with this version, as the service sends them. */
const skills = READY_SKILLS.map(({ id, version, areas, words, search, needs, programs, cases }) => StudioReadySkill.parse({ id, version, areas, words, search, needs: { ...nothing, ...needs }, programs, cases, measured: null, library: 0, projects: 0, older: 0 }))
const file = (path: string, isProgram = false) => ({ path, sizeBytes: 1, sha256: 'a'.repeat(64), isProgram, runsIn: null, content: 'x' })

describe('the branch that gets a skill', () => {
  const branch = (id: string, mayChange: boolean, isMain = false) => ({ id, isMain, mayChange }) as StudioBranch
  test('is the one from which the person came, else the main one, else the first that they may change', () => {
    const all = [branch('main', true, true), branch('old', false), branch('next', true)]
    expect(branchToStart(all, 'next')?.id).toBe('next')
    expect(branchToStart(all, null)?.id).toBe('main')
    expect(branchToStart(all, 'of-another-project')?.id).toBe('main')
    expect(branchToStart(all, 'old')?.id).toBe('main')
    expect(branchToStart([branch('main', false, true), branch('old', false), branch('next', true)], 'main')?.id).toBe('next')
    expect(branchToStart([branch('main', false, true)], 'main')).toBeNull()
  })
})

describe('the addresses of the pages', () => {
  test('lead to the list, to one, and to the newer version of a copy in a project or in the library', () => {
    expect(matchStudioRoute('skills/ready')).toEqual({ page: 'readySkills', readyId: null })
    expect(matchStudioRoute('skills/ready/meeting-minutes')).toEqual({ page: 'readySkills', readyId: 'meeting-minutes' })
    expect(matchStudioRoute(`skills/ready/meeting-minutes/in/${ID.toUpperCase()}/our-minutes`)).toEqual({ page: 'newerReadySkill', at: { in: 'project', projectId: ID, name: 'our-minutes' } })
    expect(matchStudioRoute(`skills/${ID}/ready`)).toEqual({ page: 'newerReadySkill', at: { in: 'library', textId: ID } })
    for (const wrong of ['skills/ready/Meeting', 'skills/ready/a/b', `skills/ready/a/in/${ID}`, `skills/ready/a/at/${ID}/b`, 'skills/ready/a/in/7/b', `skills/ready/a/in/${ID}/B`, `skills/ready/a/in/${ID}/b/c`, `skills/${ID}/ready/now`]) expect([wrong, matchStudioRoute(wrong)]).toEqual([wrong, { page: 'notFound' }])
  })

  test('are what the links of the pages say', () => {
    expect(studioReadySkillsPath('acme', { search: 'a & b', area: 'files' })).toBe('/o/acme/studio/skills/ready?search=a+%26+b&area=files')
    expect(studioReadySkillPath('acme', 'letters', { language: 'de' })).toBe('/o/acme/studio/skills/ready/letters?language=de')
    for (const at of [{ in: 'library', textId: ID }, { in: 'project', projectId: ID, name: 'our-minutes' }] as const) {
      expect(matchStudioRoute(studioNewerReadyPath('acme', 'meeting-minutes', at).replace('/o/acme/studio/', ''))).toEqual({ page: 'newerReadySkill', at })
    }
  })
})

describe('what a search finds', () => {
  const found = (search: string, area: Parameters<typeof findReady>[2] = null) => findReady(skills, search, area)
  test('is each of them by its title and by its name, in both languages', () => {
    for (const { id, words } of skills) {
      for (const search of [words.en.title, words.de.title, id]) expect([search, found(search).list.map((one) => one.id)]).toEqual([search, expect.arrayContaining([id])])
    }
  })

  test('are the words that people use for it, first of all the right one', () => {
    for (const [search, id] of [['protocol of a call', 'meeting-minutes'], ['Besprechungsprotokoll', 'meeting-minutes'], ['Rechnung', 'reading-invoices'], ['xlsx', 'excel-files'], ['slides', 'powerpoint-files'], ['Vertrag', 'reading-contracts'], ['Stellenanzeige', 'job-advertisements'], ['Übersetzen', 'translation'], ['SQL', 'questions-to-a-database'], ['Reisekosten', 'travel-costs']] as const) {
      expect([search, found(search).list[0]?.id]).toEqual([search, id])
    }
  })

  test('is less with an area, all without a word, and nothing for words that no skill has', () => {
    expect(found('').list).toHaveLength(skills.length)
    const finance = found('', 'finance').list
    expect(finance.length).toBeGreaterThan(0)
    expect(finance.length).toBeLessThan(skills.length)
    expect(finance.every(({ areas }) => areas.includes('finance'))).toBe(true)
    expect(found('xyzzy').list).toEqual([])
  })
})

describe('the words of one', () => {
  test('name what lies beside the text: a folder with several files by how many, and programs by themselves', () => {
    expect(besideText([file('SKILL.md'), file('fields.md'), file('examples/a.md'), file('examples/b.md'), file('assets/letter.md'), file('scripts/check.py', true)])).toEqual({ others: ['fields.md', 'examples/ (2)', 'assets/letter.md'], programs: ['scripts/check.py'] })
    expect(besideText([file('SKILL.md')])).toEqual({ others: [], programs: [] })
  })

  test('say what it needs, and what an agent lacks: only what is not there', () => {
    expect(needsWords(t, nothing)).toEqual([])
    const all: StudioReadySkill['needs'] = { sees: true, tables: true, sources: true, writes: ['docx', 'pdf'] }
    expect(needsWords(t, all)).toEqual(['studio.skills.ready.needs.sees', 'studio.skills.ready.needs.tables', 'studio.skills.ready.needs.sources', expect.stringMatching(/needs\.writes .*kind\.docx.*kind\.pdf/)])
    expect(lacksWords(t, all, agent)).toEqual(['studio.skills.ready.lacks.tables', 'studio.skills.ready.lacks.sources', expect.stringMatching(/lacks\.writes .*kind\.docx.*kind\.pdf/)])
    expect(lacksWords(t, all, { ...agent, tables: true, sources: true, writes: ['pdf'] })).toEqual([expect.stringMatching(/lacks\.writes (?!.*kind\.pdf).*kind\.docx/)])
    expect(lacksWords(t, all, { ...agent, tables: true, sources: true, writes: ['docx', 'pdf', 'xlsx'] })).toEqual([])
    expect(lacksWords(t, nothing, agent)).toEqual([])
  })

  test('tell how the cases ended, and of how many when each ran several times', () => {
    const measured = { model: 'm', judge: 'j', day: '2026-12-30', of: 10, with: 10, without: 6 }
    expect(measuredWords(t, measured, 10)).toEqual({ with: 'studio.skills.ready.cases.with {"number":"10"}', without: 'studio.skills.ready.cases.without {"number":"6"}' })
    expect(measuredWords(t, { ...measured, of: 30, with: 28, without: 17 }, 10)).toEqual({ with: 'studio.skills.ready.cases.withOf {"number":"28","all":"30"}', without: 'studio.skills.ready.cases.without {"number":"17"}' })
  })

  test('count the own changes, and say nothing where nobody knows', () => {
    expect([ownWords(t, null), ownWords(t, 0), ownWords(t, 2)]).toEqual([null, 'studio.skills.ready.own.none', 'studio.skills.ready.own.some {"count":2,"number":"2"}'])
  })

  test('are in the language of the reader, and in English for every third one', () => {
    expect(['de', 'de-CH', 'DE', 'en', 'fr', 'den', null, undefined].map(languageFor)).toEqual(['de', 'de', 'de', 'en', 'en', 'en', 'en', 'en'])
  })

  test('name the source of a version of the library', () => {
    expect(sourceWords(t, { kind: 'ready', id: 'letters', version: '1.0', language: 'de' })).toMatch(/^studio\.skills\.source\.readyDe .*letters.*1\.0/)
    expect(sourceWords(t, { kind: 'ready', id: 'letters', version: '1.0', language: 'en' })).toMatch(/^studio\.skills\.source\.readyEn .*letters.*1\.0/)
  })
})

test('a free name is the next number, also for a long name', () => {
  expect(freeName('letters', [])).toBe('letters')
  expect(freeName('letters', ['letters', 'letters-2'])).toBe('letters-3')
  const long = `${'a'.repeat(59)}-bcde`
  expect(freeName(long, [long])).toBe(`${'a'.repeat(59)}-2`)
  expect(freeName(long, [long]).length).toBeLessThanOrEqual(64)
})

test('each reason for a no has its own sentence, and "taken" and "newer" speak of the project where the skill goes into one', () => {
  const refusal = (status: number, reason: string, details: object = {}) => new PlatformApiError({ status, code: status === 404 ? 'not_found' : 'conflict', message: 'English for developers', details: { reason, ...details } })
  for (const [status, reason, key] of [[404, 'no_ready_skill', 'noReadySkill'], [409, 'newer_ready', 'newerReady'], [409, 'no_copy', 'noCopy'], [409, 'comes_from_elsewhere', 'comesFromElsewhere'], [404, 'no_newer', 'noNewer'], [409, 'own_changes', 'ownChanges']] as const) {
    for (const problemOf of [skillProblem, inProjectProblem]) expect(problemOf(null, refusal(status, reason))).toEqual({ key: `studio.skills.refused.${key}`, isRefusal: true })
  }
  const taken = refusal(409, 'name_taken', { name: 'letters' })
  expect(skillProblem(null, taken)).toMatchObject({ key: 'studio.skills.refused.nameTaken', values: { name: 'letters' } })
  expect(inProjectProblem(null, taken)).toEqual({ key: 'studio.skills.ready.refused.nameTaken', values: { name: 'letters' }, isRefusal: true })
  expect(skillProblem(null, refusal(409, 'newer_version')).key).toBe('studio.skills.refused.newerVersion')
  expect(inProjectProblem(null, refusal(409, 'newer_version')).key).toBe('studio.texts.refused.newerProject')
  expect(inProjectProblem(null, refusal(409, 'broken_agent', { file: 'agents/a.yaml' }))).toMatchObject({ key: 'studio.texts.refused.brokenAgent', values: { file: 'agents/a.yaml' }, isRefusal: true })
  expect(inProjectProblem(null, new PlatformApiError({ status: 422, code: 'limit_reached', message: 'no', details: { limit: 'studio_package_skills', max: 200 } }))).toMatchObject({ key: 'studio.texts.refused.tooManySkills', isRefusal: true })
})
