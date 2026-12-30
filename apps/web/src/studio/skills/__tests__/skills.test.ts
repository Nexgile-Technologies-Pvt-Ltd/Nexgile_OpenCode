import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { bytesOfWords, isNoText, wordsOf } from '@nexgile/agent-spec/files'
import { MARKED_NOTICES, SKILL_NOTICES } from '@nexgile/agent-spec/skills'
import { strToU8, zipSync } from 'fflate'
import { PlatformApiError, STUDIO_SKILL_MARKED, STUDIO_SKILL_NOTICES, type PlatformErrorCode, type StudioSkill, type StudioSkillInfo } from '@nexgile/platform-client'
import { matchStudioRoute, studioNewSkillPath, studioSkillPath, studioSkillsPath } from '../../paths'
import { readSkills } from '../reading'
import { areSame, filesOf, givenBy, isKept, newFile, pathFault, placeFor, textWith, wordsIn, type FormFile } from '../skill-form'
import { sharingChange, type Sharing } from '../sharing'
import { fits, holds, markedCodes, noticeGroups, noticeWords, noteWords, ownerName, skillProblem, sourceWords, titleFrom } from '../skill-words'
import { askedFor, candidatesOfFile, candidatesOfRepository, choiceFault, firstChoice, type Candidate } from '../taking-in'

const zipOf = (files: Record<string, string | Uint8Array>): Uint8Array => zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, typeof content === 'string' ? strToU8(content) : content])))
/** The words of the key with the values behind them, so that a test sees both. */
const t = ((key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key)) as never
const ID = '01890000-0000-7000-8000-000000000001'
const info = (said: Partial<StudioSkillInfo> = {}): StudioSkillInfo => ({
  id: ID, name: 'refund-letters', title: 'Refund letters', description: 'How a letter about a refund is written', version: 7, waiting: null, files: 4, programs: 1, sizeBytes: 100, source: 'hand', owner: { role: 'finance-head' },
  audience: 'everybody', writtenAt: '2026-12-01T00:00:00.000Z', projects: 3, older: 0, oldest: null, ...said,
})

describe('the address', () => {
  test('leads to the list, a skill, its form and its comparison', () => {
    expect(matchStudioRoute('skills')).toEqual({ page: 'skills', textId: null })
    expect(matchStudioRoute('skills/new')).toEqual({ page: 'newSkill' })
    expect(matchStudioRoute(`skills/${ID.toUpperCase()}`)).toEqual({ page: 'skills', textId: ID })
    expect(matchStudioRoute(`skills/${ID}/change`)).toEqual({ page: 'changeSkill', textId: ID })
    expect(matchStudioRoute(`skills/${ID}/compare`)).toEqual({ page: 'compareSkill', textId: ID })
    for (const wrong of ['skills/7', `skills/${ID}/files`, `skills/${ID}/change/now`, 'skills/new/one']) expect(matchStudioRoute(wrong)).toEqual({ page: 'notFound' })
  })
  test('has what is open and what is searched', () => {
    expect(studioSkillsPath('acme', { search: 'a b', waits: null })).toBe('/o/acme/studio/skills?search=a+b')
    expect(studioNewSkillPath('acme')).toBe('/o/acme/studio/skills/new')
    expect(studioSkillPath('acme', ID, { from: '1', to: '2' }, '/compare')).toBe(`/o/acme/studio/skills/${ID}/compare?from=1&to=2`)
  })
})

describe('what a look has found', () => {
  test('the service, the format and the page know the same kinds, and each has its words', () => {
    expect([...STUDIO_SKILL_NOTICES]).toEqual([...SKILL_NOTICES])
    expect([...STUDIO_SKILL_MARKED]).toEqual([...MARKED_NOTICES])
    expect(new Set(SKILL_NOTICES.map((code) => noticeWords(t, { code, what: '' }))).size).toBe(SKILL_NOTICES.length)
  })
  test('one line for each kind, marked ones first, each place once', () => {
    const groups = noticeGroups([
      { code: 'needs_network', file: 'scripts/a.py', line: 1, what: 'requests' }, { code: 'secret', file: 'SKILL.md', line: 4 }, { code: 'needs_network', file: 'scripts/a.py', line: 2, what: 'socket' },
      { code: 'secret', file: 'SKILL.md', line: 4 }, { code: 'secret', file: 'notes.md', line: 9 },
    ])
    expect(groups.map(({ code, what, isMarked, places }) => [code, what, isMarked, places.length])).toEqual([['secret', undefined, true, 2], ['needs_network', 'requests', false, 1], ['needs_network', 'socket', false, 1]])
    expect(markedCodes([{ code: 'secret', file: 'a' }, { code: 'secret', file: 'b' }, { code: 'file_missing', file: 'c' }, { code: 'macro', file: 'd' }])).toEqual(['secret', 'macro'])
  })
  test('signs that nobody sees are written out', () => {
    expect(noticeWords(t, { code: 'file_missing', what: 'a\u202eb' })).toContain('U+202E')
    expect(noteWords(t, { code: 'renamed', from: 'A\u200bb', to: 'a-b' })).toContain('U+200B')
  })
})

describe('what a skill is, in words', () => {
  test('its files and programs, or only a text', () => {
    expect(holds(t, { files: 1, programs: 0 })).toBe('studio.skills.holds.text')
    expect(holds(t, { files: 4, programs: 0 })).toBe('studio.skills.holds.files {"count":4,"number":"4"}')
    expect(holds(t, { files: 4, programs: 1 })).toContain('studio.skills.holds.programs {"count":1')
  })
  test('who answers for it, and where it came from', () => {
    expect(ownerName(t, null)).toBe('studio.skills.owner.nobody')
    expect(ownerName(t, { role: 'finance-head' })).toBe('finance-head')
    expect(ownerName(t, { person: { id: ID, name: '' } })).toBe('studio.changes.maker.nobody')
    expect(sourceWords(t, { kind: 'git', repository: 'acme/skills', commit: 'a'.repeat(40), folder: '', url: null })).toBe('studio.skills.source.gitAll {"repository":"acme/skills","commit":"aaaaaaa","folder":""}')
    expect(sourceWords(t, { kind: 'git', repository: 'acme/skills', commit: 'a'.repeat(40), folder: 'x', url: null })).toStartWith('studio.skills.source.gitFolder')
    expect(titleFrom('refund-letters')).toBe('Refund letters')
  })
  test('is found by its title, its sentence, its name and who answers for it', () => {
    for (const words of ['refund', 'LETTER finance', 'written', 'refund-letters']) expect(fits(words, info())).toBe(true)
    expect(fits('refund customs', info())).toBe(false)
    expect(fits('nobody', info({ owner: null }))).toBe(false)
  })
})

describe('why something was refused', () => {
  const refusal = (code: PlatformErrorCode, status: number, details: object) => new PlatformApiError({ status, code, message: 'English for developers', details })
  test('names what to do, by the reason', () => {
    expect(skillProblem(null, refusal('conflict', 409, { reason: 'own_work' }))).toEqual({ key: 'studio.skills.refused.ownWork', isRefusal: true })
    expect(skillProblem(null, refusal('conflict', 409, { reason: 'name_taken', name: 'a-b' }))).toEqual({ key: 'studio.skills.refused.nameTaken', values: { name: 'a-b' }, isRefusal: true })
    expect(skillProblem(null, refusal('validation_failed', 400, { reason: 'skill', mistakes: [{ file: 'a.md', message: 'no' }, 'x'], total: 3 }))).toEqual({ key: 'studio.skills.refused.mistakes', mistakes: [{ file: 'a.md', message: 'no' }], more: 2, isRefusal: true })
    expect(skillProblem(null, refusal('limit_reached', 422, { limit: 'studio_texts', max: 1000 }))).toEqual({ key: 'studio.skills.refused.tooMany', values: { max: '1,000' }, isRefusal: true })
    expect(skillProblem(null, refusal('limit_reached', 422, { limit: 'studio_skill_bytes', max: 1024 ** 3 }))).toEqual({ key: 'studio.skills.refused.noRoom', values: { size: '1 GB' }, isRefusal: true })
    expect(skillProblem(null, refusal('not_found', 404, {}))).toEqual({ key: 'studio.skills.refused.gone', isRefusal: true })
    expect(skillProblem(null, refusal('validation_failed', 400, { reason: 'which_unit', field: 'unitId', units: [] }))).toEqual({ key: 'studio.unit.refused.which', isRefusal: true })
    expect(skillProblem(null, refusal('internal', 500, {})).isRefusal).toBeUndefined()
  })
})

const HEAD = '---\nname: refund-letters\ndescription: How a letter is written\n---\nBegin with the reason.\n'

describe('a file with skills', () => {
  test('gives each skill with its bytes, its look and what is different', async () => {
    const found = await readSkills({ name: 'skills.zip', bytes: zipOf({ 'a/SKILL.md': HEAD, 'a/scripts/days.py': 'print(1)\n', 'a/logo.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0]), 'b/SKILL.md': '---\nname: b\n---\nx\n', '.DS_Store': 'x' }) })
    if (!found.ok) throw new Error(found.why)
    const [a, b] = found.skills
    expect(a!.list.map(({ path, isProgram, runsIn }) => [path, isProgram, runsIn])).toEqual([['SKILL.md', false, null], ['logo.png', false, null], ['scripts/days.py', true, 'python']])
    expect(isNoText(a!.files.find(({ path }) => path === 'logo.png')!.content)).toBe(true)
    expect(a!.mistakes).toEqual([])
    expect(b!.mistakes.length).toBeGreaterThan(0)
    expect(b!.files).toEqual([])
  })
  test('that is none says why', async () => {
    expect(await readSkills({ name: 'a.txt', bytes: bytesOfWords('hello') })).toEqual({ ok: false, why: 'other' })
    expect(await readSkills({ name: 'a.zip', bytes: zipOf({ 'a.md': 'x' }) })).toEqual({ ok: false, why: 'no_skill' })
    expect(await readSkills({ name: 'a.zip', bytes: zipOf({ '../SKILL.md': HEAD }) })).toMatchObject({ ok: false, why: 'leaves' })
  })
})

describe('what comes in', () => {
  const candidate = (said: Partial<Candidate> = {}): Candidate => ({ key: '', folder: '', name: 'refund-letters', description: 'x', list: [], sizeBytes: 1, notes: [], notices: [], mistakes: [], has: null, given: { kind: 'zip', name: 'a.zip', files: [{ path: 'SKILL.md', content: HEAD }] }, ...said })
  const has = { id: ID, title: 'Refund letters', newest: 4, same: false }
  test('is chosen when it can come in and is new', () => {
    expect(firstChoice(candidate())).toEqual({ isChosen: true, title: 'Refund letters', as: 'own', name: 'refund-letters' })
    expect(firstChoice(candidate({ mistakes: [{ file: '', message: 'x' }] })).isChosen).toBe(false)
    expect(firstChoice(candidate({ has: { ...has, same: true } })).isChosen).toBe(false)
    expect(firstChoice(candidate({ has })).as).toBe('version')
  })
  test('becomes a version of the one with its name, or a skill with another name', () => {
    const one = candidate({ has })
    expect(askedFor(one, firstChoice(one))).toEqual({ kind: 'write', textId: ID, body: { base: 4, given: one.given } })
    const own = { ...firstChoice(one), as: 'own' as const }
    expect(choiceFault(own, one)).toBe('sameName')
    expect(choiceFault({ ...own, name: 'Refunds!' }, one)).toBe('name')
    expect(choiceFault({ ...own, name: 'refunds', title: ' ' }, one)).toBe('title')
    expect(choiceFault({ ...own, name: 'refunds' }, one)).toBeNull()
    expect(askedFor(one, { ...own, name: ' refunds ' })).toMatchObject({ kind: 'create', body: { name: 'refunds', title: 'Refund letters' } })
    // A version stays in the unit of its skill
    expect(askedFor(one, firstChoice(one), ID).body).not.toHaveProperty('unitId')
    expect(askedFor(one, { ...own, name: 'refunds' }).body).not.toHaveProperty('unitId')
    for (const unitId of [ID, null]) expect(askedFor(one, { ...own, name: 'refunds' }, unitId)).toMatchObject({ kind: 'create', body: { unitId } })
  })
  test('knows the newest version of the library, also a refused one', async () => {
    const found = await readSkills({ name: 'SKILL.md', bytes: bytesOfWords(HEAD) })
    if (!found.ok) throw new Error(found.why)
    const list = [{ path: 'SKILL.md', sha256: createHash('sha256').update(HEAD).digest('hex') }]
    const hasOf = (newest: number, shown: object) => {
      const there = { skill: info(), versions: [{ version: newest, state: 'refused' }, { version: 8 }], shown: { version: 8, list, ...shown } } as unknown as StudioSkill
      return candidatesOfFile('SKILL.md', found.skills, new Map([['refund-letters', there]]))[0]!.has
    }
    expect(hasOf(9, {})).toEqual({ id: ID, title: 'Refund letters', newest: 9, same: false })
    expect(hasOf(8, {})).toMatchObject({ newest: 8, same: true })
    for (const other of [[], [...list, { path: 'a.md', sha256: 'x' }], [{ ...list[0]!, sha256: 'x' }], [{ ...list[0]!, path: 'a.md' }]]) expect(hasOf(8, { list: other })).toMatchObject({ same: false })
    const ref = { kind: 'branch', name: 'release/2' } as const
    expect(candidatesOfRepository('r', 'a'.repeat(40), ref, [{ ...candidate(), folder: 'x/y', list: [], licence: null, changed: null }])[0]!.given).toEqual({ kind: 'git', repositoryId: 'r', commit: 'a'.repeat(40), folder: 'x/y', ref })
  })
})

describe('the form', () => {
  const FULL = '---\nname: refund-letters\n# ours\nlicense: Apache-2.0\ndescription: How a letter is written\n---\nBegin with the reason.\n'
  test('changes only what somebody wrote: the rest of the head stays', () => {
    expect(wordsIn('refund-letters', FULL)).toEqual({ description: 'How a letter is written', body: 'Begin with the reason.' })
    const next = textWith('refund-letters', FULL, { description: 'New: words', body: 'Another text' })
    expect(next).toContain('# ours\nlicense: Apache-2.0')
    expect(wordsIn('refund-letters', next)).toEqual({ description: 'New: words', body: 'Another text' })
    expect(textWith('refund-letters', FULL, wordsIn('refund-letters', FULL))).toBe(FULL)
    expect(textWith('skill', null, { description: 'a', body: 'b' })).toBe('---\nname: skill\ndescription: a\n---\n\nb\n')
  })
  const before: FormFile[] = filesOf({ shown: { list: [{ path: 'SKILL.md', sizeBytes: 1 }, { path: 'a.md', sizeBytes: 2 }, { path: 'b.png', sizeBytes: 3 }, { path: 'c.md', sizeBytes: 4 }] } } as unknown as StudioSkill)
  test('sends what is new or changed, a file with another name under both, and the ones that go', async () => {
    expect(before.map(({ path }) => path)).toEqual(['a.md', 'b.png', 'c.md'])
    const files = [{ ...before[0]!, content: 'changed' }, { ...before[1]!, path: 'pictures/b.png' }, newFile(before, 'scripts/x.py', 'print(1)')]
    const given = await givenBy(files, before, { was: FULL, now: FULL }, async (path) => `content of ${path}`)
    expect(given).toEqual({ kind: 'hand', files: [{ path: 'a.md', content: 'changed' }, { path: 'pictures/b.png', content: 'content of b.png' }, { path: 'scripts/x.py', content: 'print(1)' }], deleted: ['b.png', 'c.md'] })
    expect((await givenBy(before, before, { was: FULL, now: 'other' }, async () => ''))).toEqual({ kind: 'hand', files: [{ path: 'SKILL.md', content: 'other' }], deleted: [] })
    expect(areSame(before, before)).toBe(true)
    expect(areSame(files, before)).toBe(false)
  })
  test('a file that takes the name of another one that went is sent once', async () => {
    const files = [{ ...before[0]!, path: 'c.md' }, before[1]!]
    expect(await givenBy(files, before, { was: FULL, now: FULL }, async () => 'A')).toEqual({ kind: 'hand', files: [{ path: 'c.md', content: 'A' }], deleted: ['a.md'] })
  })
  test('says what is wrong with a name', () => {
    const [a] = before as [FormFile]
    expect(pathFault(before, a)).toBeNull()
    expect(pathFault(before, { ...a, path: ' ' })).toEqual({ is: 'empty' })
    expect(pathFault(before, { ...a, path: 'C.MD' })).toEqual({ is: 'twice' })
    for (const path of ['../a.md', '/a.md', 'skill.md', '.env', 'a\\b']) expect(pathFault(before, { ...a, path })).toMatchObject({ is: 'wrong' })
    expect(placeFor('days.py')).toBe('scripts/days.py')
    expect(placeFor('letter.docx')).toBe('letter.docx')
  })
  test('keeps only words that this form wrote', () => {
    expect(isKept({ title: '', description: '', body: '', note: '', base: '1', from: '1' })).toBe(true)
    expect(isKept({ title: '', description: '', body: '', note: '', base: '1' })).toBe(false)
  })
  test('the bytes of a chosen file stay as they are', () => {
    const bytes = new Uint8Array([0, 1, 255])
    expect(bytesOfWords(newFile([], 'a.bin', wordsOf(bytes)).content!)).toEqual(bytes)
    expect(newFile([], 'a.bin', wordsOf(bytes)).sizeBytes).toBe(3)
  })
})

describe('"Who may use it"', () => {
  const opened: Sharing = { audience: 'projects', projects: ['a', 'b'], proposed: null }
  test('sends only what the person changed: the rest may be another by now', () => {
    expect(sharingChange(opened, opened, ['a', 'b', 'c'])).toEqual({})
    expect(sharingChange(opened, { ...opened, audience: 'everybody' }, [])).toEqual({ audience: 'everybody' })
    expect(sharingChange(opened, { ...opened, audience: 'everybody', proposed: 'always' }, [])).toEqual({ audience: 'everybody', proposed: 'always' })
    const all: Sharing = { audience: 'everybody', projects: [], proposed: 'always' }
    expect(sharingChange(all, { ...all, proposed: null }, [])).toEqual({ proposed: null })
    // the page takes the proposal away together with the audience, and the server does the same
    expect(sharingChange(all, { ...all, audience: 'projects', projects: ['a'] }, [])).toEqual({ audience: 'projects', projects: ['a'] })
  })
  test('puts what was added and taken out into the list of this moment, with what another window added to it', () => {
    expect(sharingChange(opened, { ...opened, projects: ['b', 'd'] }, ['a', 'b', 'c'])).toEqual({ projects: ['b', 'c', 'd'] })
    // somebody else did the same already
    expect(sharingChange(opened, { ...opened, projects: ['b', 'd'] }, ['b', 'd'])).toEqual({ projects: ['b', 'd'] })
  })
})
