/**
 * Locks on a project (ORG-4) without a browser: what they say, what can be locked, and what the stores of the pages do when one refuses a
 * save. In the browser: apps/web/e2e/studio/members.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { PlatformApiError, STUDIO_LOCK_LIMITS, StudioLock, studioLockHolds, type PlatformErrorCode } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, IDS } from '../../../shell/__tests__/fake-fetch'
import { platform } from '../../../shell/platform'
import { bytes, Service, textsOf, until } from '../../edit/__tests__/made-up'
import { lockedOf, studioProblem } from '../../studio-errors'
import LockBanner from '../LockBanner'
import { endWords, folderWords, lockProblem, lockedBy, ownAsk, partsOf, partWords, untilFault, untilWords } from '../lock-words'
import { VersionLocks } from '../VersionLocks'

setupI18n()
const t = i18n.t.bind(i18n)
const AT = '2026-12-28T10:00:00.000Z'
const OLIVIA = { id: IDS.user, name: 'Olivia Owner' }
const lock = (more: Partial<StudioLock> = {}): StudioLock => StudioLock.parse({ id: IDS.created, path: '', reason: 'The audit looks at version 12.', version: 12, by: OLIVIA, at: AT, until: null, ended: null, ...more })
const refusal = (more: Partial<StudioLock> = {}) => ({ reason: 'locked', lock: lock(more), files: [], total: 0 })
const error = (code: PlatformErrorCode, status: number, details: unknown) => new PlatformApiError({ status, code, message: 'The words of the service', details })
const text = (html: string) => html.replaceAll(/<[^>]+>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll(/\s+/g, ' ').trim()
const drawn = (page: JSX.Element) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{page}</I18nextProvider>)

describe('the words', () => {
  test('who, what and until when, also of a person who is not there any more', () => {
    expect([lockedBy(t, lock()), lockedBy(t, lock({ by: null }))]).toEqual(['Locked by Olivia Owner', 'Locked by Somebody who is not here any more'])
    expect([partWords(t, lock()), partWords(t, lock({ path: 'policies/' }))]).toEqual(['The whole project', 'policies/'])
    expect(untilWords(t, lock())).toBe('')
    expect(untilWords(t, lock({ until: '2027-01-08T12:00:00.000Z' }))).toMatch(/^until Jan 8, 2027/)
  })
  test('how it ended: by a person, or by itself', () => {
    expect(endWords(t, lock())).toBe('')
    expect(endWords(t, lock({ ended: { at: AT, by: OLIVIA, byItself: false } }))).toMatch(/^Olivia Owner unlocked it on Dec 28, 2026/)
    expect(endWords(t, lock({ ended: { at: AT, by: null, byItself: true } }))).toMatch(/^It ended by itself on Dec 28, 2026/)
  })
  test('what a page says of a change that a lock refused: which part and why, never the words of the service', () => {
    const said = (details: unknown, code: PlatformErrorCode = 'conflict', status = 409) => { const { key, values } = lockProblem(error(code, status, details)); return t(key, values) as string }
    expect(said(refusal())).toBe('Not done, because the project is locked: “The audit looks at version 12.”')
    expect(said(refusal({ path: 'policies/refund.cedar' }))).toBe('Not done, because policies/refund.cedar is locked: “The audit looks at version 12.”')
    expect(said({ reason: 'locked_already', lock: lock() })).toContain('Somebody else has locked this meanwhile')
    expect(said({ limit: 'studio_locks', max: STUDIO_LOCK_LIMITS.open }, 'limit_reached', 422)).toContain('50 locks')
    expect(said([{ path: 'body.path', message: 'must be a file' }], 'validation_failed', 400)).toContain('does not have this file')
    expect(said([{ path: 'until', message: 'must be a time' }], 'validation_failed', 400)).toContain('This time is over')
    expect(lockedOf(error('conflict', 409, refusal()))?.lock.version).toBe(12)
    for (const other of [null, undefined, error('conflict', 409, { reason: 'same_place_changed' }), new Error('locked')]) expect(lockedOf(other)).toBeNull()
  })
  test('each part of Studio that has words of its own for what was refused says the lock, and not that somebody was faster', async () => {
    const studio = join(import.meta.dir, '../..')
    const said: Record<string, string> = {}
    for (const path of new Bun.Glob('**/*.{ts,tsx}').scanSync(studio)) {
      for (const [, name, first, returns] of readFileSync(join(studio, path), 'utf8').matchAll(/export function (\w+Problem)\((\w+: TFunction[^,]*, )?error: unknown[^)]*(?:\[\])?\): ([^\n]+) \{\n/g)) {
        if (returns!.endsWith('| null')) continue
        const tell = (await import(join(studio, path)))[name!] as (...all: unknown[]) => { key: string; values?: Record<string, string> } | { text: string }
        const problem = tell(...(first ? [t] : []), error('conflict', 409, refusal()))
        said[name!] = 'text' in problem ? problem.text : t(problem.key, problem.values)
      }
    }
    expect(Object.keys(said).length).toBeGreaterThanOrEqual(12)
    for (const [name, words] of Object.entries(said)) expect(`${name}: ${words}`).toBe(`${name}: Not done, because the project is locked: “The audit looks at version 12.”`)
  })
  test('what the person asked for is theirs, and not what others asked', () => {
    const asks = [{ by: { id: IDS.acme, name: 'Mia' }, words: '', at: AT }, { by: OLIVIA, words: 'A price is wrong', at: AT }]
    expect(ownAsk({ asks }, OLIVIA.id)?.words).toBe('A price is wrong')
    expect([ownAsk({ asks: asks.slice(0, 1) }, OLIVIA.id), ownAsk({ asks }, null)]).toEqual([null, null])
  })
})

describe('what can be locked', () => {
  test('each file, and each folder before what is in it with the number of its files', () => {
    const files = ['workflows/a.yaml', 'agent-package.yaml', 'ontology/rules/b.yaml', 'ontology/rules/a.yaml', 'ontology/objects/x.yaml']
    const parts = partsOf(files)
    expect(parts.map(({ path }) => path)).toEqual([
      'agent-package.yaml', 'ontology/', 'ontology/objects/', 'ontology/objects/x.yaml', 'ontology/rules/', 'ontology/rules/a.yaml', 'ontology/rules/b.yaml', 'workflows/', 'workflows/a.yaml',
    ])
    // the number beside a folder is what the lock would hold
    for (const { path, files: inside } of parts) expect(files.filter((file) => studioLockHolds(path, file)).length, path).toBe(inside ?? 1)
    expect([folderWords(t, 1), folderWords(t, 1200)]).toEqual(['folder, one file', 'folder, 1,200 files'])
    expect(partsOf([])).toEqual([])
  })
  test('a time that is over or too far away is said before anything is sent', () => {
    const now = new Date('2026-12-28T10:00').getTime()
    expect(['', '2026-12-28T10:00', '2026-12-28T09:59', '2026-12-28T10:01', '2027-12-29T09:00', '2027-12-30T11:00', 'no time'].map((typed) => untilFault(typed, now))).toEqual([null, 'past', 'past', null, null, 'far', 'past'])
  })
})

describe('above the pages of a project', () => {
  const banner = (locks: StudioLock[], more: Partial<Parameters<typeof LockBanner>[0]> = {}) =>
    drawn(<LockBanner client={platform} orgId={IDS.acme} orgSlug="acme-dev" projectId={IDS.created} locks={locks} mayUnlock={false} mayAsk={false} isBeside={false} onChanged={async () => {}} {...more} />)
  test('the whole project: who, why, until when, and only what the person may do', () => {
    const reader = banner([lock({ reason: '<b>Audit</b>', until: '2027-01-08T12:00:00.000Z' }), lock({ path: 'policies/' })])
    expect(text(reader)).toMatch(/^Locked by Olivia Owner until Jan 8, 2027, .+: <b>Audit<\/b> Everybody can read, try and compare\./)
    expect(reader).not.toMatch(/data-lock-(?:ask|unlock)/)
    expect(banner([lock()], { mayAsk: true })).toMatch(/data-lock-ask=""/)
    const both = banner([lock()], { mayAsk: true, mayUnlock: true })
    expect([both.includes('data-lock-ask=""'), both.includes('data-lock-unlock=""')]).toEqual([true, true])
  })
  test('parts: the first two by name, how many more, and the way to all of them', () => {
    const parts = ['a/', 'b.yaml', 'c.yaml', 'd.yaml'].map((path) => lock({ path }))
    expect(text(banner(parts.slice(0, 1)))).toContain('One part is locked: a/')
    const four = banner(parts, { mayAsk: true, mayUnlock: true })
    expect(text(four)).toContain('4 parts are locked: a/, b.yaml, and 2 more')
    expect(four).toContain(`/studio/projects/${IDS.created}/members`)
    expect(four).not.toMatch(/data-lock-(?:ask|unlock)/)
  })
  test('the list of versions names three locks of a version and counts the others', () => {
    const locks = ['', 'a/', 'b.yaml', 'c.yaml', 'd.yaml'].map((path) => lock({ path }))
    expect(text(drawn(<VersionLocks locks={locks} />))).toMatch(/^The whole project \. Locked by Olivia Owner on Dec 28, 2026, .+ 2 more locks$/)
    expect(drawn(<VersionLocks />)).toBe('')
  })
})

describe('a save that a lock refuses', () => {
  const FLOW = 'workflows/refund.yaml'
  const RULE = 'agents/reader.yaml'
  const FILES = bytes({ [FLOW]: 'id: refund\ntitle: Refund\nsteps:\n  - id: look\n    title: Look\n    kind: end\n    result: paid\n', [RULE]: 'id: reader\ntitle: Reader\n' })
  const title = (value: string, file = FLOW): Command => ({ do: 'setField', file, path: ['title'], value })
  const isStill = ({ now }: ReturnType<Service['person']>) => () => !now().isSaving
  const locked = (path = '') => errorAnswer(409, 'conflict', refusal({ path }))

  test('keeps the change, asks the page once, and is not sent again with each further change while the lock holds', async () => {
    const service = new Service(FILES)
    let locks = ['']
    const olivia = service.person({ isHeld: (files) => locks.some((path) => files.some((file) => studioLockHolds(path, file))) })
    service.answers = [locked()]
    olivia.store.do(title('One'), 'One.')
    await until(isStill(olivia))
    expect([service.requests.length, olivia.told(), service.versions.length, olivia.now().isWaiting]).toEqual([1, 1, 1, false])
    expect(studioProblem(olivia.now().code.refused).key).toBe('studio.locks.refused.project')
    olivia.store.do(title('Two'), 'Two.')
    await until(isStill(olivia))
    expect([service.requests.length, olivia.now().code.changes.size, lockedOf(olivia.now().code.refused) !== null]).toEqual([1, 1, true])

    // what would be saved elsewhere is all of it, with the words of both
    const { base, message, files, deleted } = olivia.store.toSave()
    expect([base, message, files?.map(({ path }) => path), deleted]).toEqual([1, 'One. Two.', [FLOW], []])
    expect(files![0]!.content).toContain('title: Two')

    // the lock ends, and the page saves by itself
    locks = []
    olivia.store.save()
    await until(isStill(olivia))
    expect([service.versions.length, service.messages[1], olivia.now().code.changes.size]).toEqual([2, 'One. Two.', 0])
  })
  test('of one file goes on as soon as only other files are changed', async () => {
    const service = new Service(FILES)
    const olivia = service.person({ isHeld: (files) => files.some((file) => studioLockHolds(RULE, file)) })
    service.answers = [locked(RULE)]
    olivia.store.do(title('Other', RULE), 'Agent.')
    await until(isStill(olivia))
    olivia.store.do(title('One'), 'One.')
    await until(isStill(olivia))
    expect([service.requests.length, service.versions.length]).toEqual([1, 1])
    const back = edit(olivia.store.files, title('Reader', RULE))
    expect(back.ok).toBe(true)
    olivia.store.do(title('Reader', RULE), 'Back.')
    await until(isStill(olivia))
    expect(service.versions.length).toBe(2)
    expect([textsOf(service.newest.files).get(FLOW)!.includes('title: One'), textsOf(service.newest.files).get(RULE)]).toEqual([true, textsOf(FILES).get(RULE)])
  })
})
