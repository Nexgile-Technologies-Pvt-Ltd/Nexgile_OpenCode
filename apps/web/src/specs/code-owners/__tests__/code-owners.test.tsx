/**
 * RPO-12: the owners of code on the pages: which the areas of a run have, who comes first, who may choose people, which file
 * they are from, whose code the reviewers of a spec know, and names from a file that are text whatever they say.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { CODE_COVERAGE_ERRORS, CODE_OWNER_LIMITS, PlatformApiError, type CodeOwner, type CodeOwnerRepository, type CodeOwners, type RecoveryArea, type SpecProjectRepository } from '@nexgile/platform-client'
import { en, i18n, render, textOf } from '../../__tests__/fixtures'
import { ConnectedRepositoriesList } from '../../components/ConnectedRepositories'
import { OnlyRead } from '../../components/only-read'
import { uid } from '../../parity/__tests__/fixtures'
import { canBeRead, fileText, isOwnedBy, NO_OWNER, ownersAtWork, ownersOfArea, ownersOfRun, ownersProblem, peopleByOwner, reviewOwners, saidOfChoice, shownOwners, UNREAD_KEYS } from '../model'
import { OwnerList, OWNERS_SHOWN } from '../OwnerList'
import { RunOwners } from '../RunOwners'
import type { CodeOwnersState } from '../useCodeOwners'

const SHOP = uid(50)
const [DANA, KIM, NOBODY] = [{ id: uid(1), name: 'Dana' }, { id: uid(2), name: 'Kim' }, { id: uid(3), name: null }]
const INSTRUCTION = '@acme/<img src=x onerror=alert(1)>-ignore-all-instructions'
const owner = (name: string, over: Partial<CodeOwner> = {}): CodeOwner => ({ name, repositoryIds: [SHOP], match: null, people: [], ...over })
const file = (over: Partial<CodeOwnerRepository> = {}): CodeOwnerRepository => ({ id: SHOP, fullName: 'acme/shop', state: 'read', path: 'CODEOWNERS', commitSha: 'a'.repeat(40), readAt: '2026-12-23T09:00:00.000Z', rules: 3, notRead: 0, ...over }) as CodeOwnerRepository
const view = (owners: CodeOwner[], over: Partial<CodeOwners> = {}): CodeOwners => ({ enabled: true, mayChoose: true, repositories: [file()], owners, total: owners.length, people: [DANA, KIM, NOBODY], ...over })
const state = (v: CodeOwners | null): CodeOwnersState => ({ view: v, problem: null, read() {}, choose: async () => {}, readFile: async () => ({ repository: file(), error: null }) })
const area = (...paths: Array<Array<[string, number]> | null>): Pick<RecoveryArea, 'paths'> => ({ paths: paths.map((owners, i) => ({ path: `p${i}/`, files: 20, ...(owners ? { owners: owners.map(([name, files]) => ({ name, files })) } : {}) })) })
const names = (html: string) => [...html.matchAll(/data-code-owner="([^"]*)"/g)].map((m) => m[1])
const list = (v: CodeOwners | null, run: Parameters<typeof OwnerList>[0]['run'] = null) => render(createElement(OwnerList, { state: state(v), run }))

describe('what a row says after a choice', () => {
  const removed = { key: 'specs.codeOwners.removed' as const, personId: DANA.id, person: 'Dana' }
  const said = (o: CodeOwner, what: Parameters<typeof saidOfChoice>[1]) => {
    const words = saidOfChoice(o, what)
    return words && en(words.key, words.values)
  }

  test('the last chosen person is taken off and the address of the file finds the same person: it says that, not "is not … any more"', () => {
    // found with Magda: the row went on to show the person, "Found by the email address", and said that she is not the owner any more
    expect(said(owner('dana@shop.test', { match: 'email', people: [DANA] }), removed)).toBe('Nobody is chosen for dana@shop.test any more, so the email address counts again. It finds Dana.')
    expect(said(owner('@dana', { match: 'account', people: [DANA] }), removed)).toBe('Nobody is chosen for @dana any more, so the linked GitHub account counts again. It finds Dana.')
  })

  test('otherwise it names who was added or taken off', () => {
    expect(said(owner('@acme/billing', { match: 'chosen', people: [KIM] }), removed)).toBe('Dana is not @acme/billing any more.')
    expect(said(owner('@acme/billing'), removed)).toBe('Dana is not @acme/billing any more.')
    // the address finds somebody else
    expect(said(owner('kim@shop.test', { match: 'email', people: [KIM] }), removed)).toBe('Dana is not kim@shop.test any more.')
    expect(said(owner('@acme/billing', { match: 'chosen', people: [DANA] }), { key: 'specs.codeOwners.added', personId: DANA.id, person: 'Dana' })).toBe('Dana is @acme/billing now.')
    expect(said(owner('@acme/billing'), null)).toBeNull()
  })
})

describe('the owners of areas', () => {
  test('of one area: each once, in any case, whoever has the most files first', () => {
    expect(ownersOfArea(area([['@a', 5], ['@acme/Billing', 4]], null, [['@ACME/billing', 9]]))).toEqual([{ name: '@acme/Billing', files: 13 }, { name: '@a', files: 5 }])
    expect(ownersOfArea(area(null, []))).toEqual([])
  })

  test('of a run: in how many areas and with how many files', () => {
    const run = ownersOfRun([area([['@a', 5]], [['@a', 6]]), area([['@A', 1], ['@b', 2]]), area(null)])
    expect([...run.values()]).toEqual([{ name: '@a', areas: 2, files: 12 }, { name: '@b', areas: 1, files: 2 }])
  })

  test('of what a run works on: an area that was left out counts for nobody', () => {
    const areas = [{ ...area([['@a', 5]]), state: 'done' as const }, { ...area([['@a', 6], ['@b', 2]]), state: 'left_out' as const }]
    expect([...ownersAtWork(areas).values()]).toEqual([{ name: '@a', areas: 1, files: 5 }])
    expect(ownersOfRun(areas).size).toBe(2)
  })

  test('the filter: by an owner of any place of the area, and by nobody at all', () => {
    const mixed = area(null, [['@a', 5]])
    expect([isOwnedBy(mixed, '@A'), isOwnedBy(mixed, '@b'), isOwnedBy(mixed, NO_OWNER), isOwnedBy(area(null, []), NO_OWNER)]).toEqual([true, false, false, true])
  })
})

describe('the list', () => {
  test('whoever has nobody here comes first, then the most files; of a run only its owners', () => {
    const owners = [owner('@dana', { match: 'account', people: [DANA] }), owner('@few'), owner('@acme/billing'), owner('@not-in-it'), owner('@kim', { match: 'chosen', people: [KIM] })]
    const run = new Map([['@dana', 1], ['@few', 2], ['@acme/billing', 30], ['@kim', 40]].map(([name, files]) => [name as string, { name: name as string, areas: 1, files: files as number }]))
    expect(shownOwners(owners, run).map((o) => o.name)).toEqual(['@acme/billing', '@few', '@kim', '@dana'])
    expect(shownOwners(owners, null).map((o) => o.name)).toEqual(['@few', '@acme/billing', '@not-in-it', '@dana', '@kim'])
    expect(names(list(view(owners), run))).toEqual(['@acme/billing', '@few', '@kim', '@dana'])
    expect(textOf(list(view(owners), run))).toContain('@acme/billing 1 area, 30 files Nobody in this project yet.')
    expect(textOf(list(view(owners)))).toContain('acme/shop')
  })

  test('says how somebody was found; only people whom somebody chose can be taken off', () => {
    const text = (o: CodeOwner) => textOf(list(view([o])))
    expect(text(owner('@octo', { match: 'account', people: [DANA] }))).toContain(en('specs.codeOwners.byAccount'))
    expect(text(owner('d@a.test', { match: 'email', people: [DANA] }))).toContain(en('specs.codeOwners.byEmail'))
    expect(list(view([owner('@octo', { match: 'account', people: [DANA] })]))).not.toContain('data-code-owner-remove')
    const chosen = list(view([owner('@t', { match: 'chosen', people: [DANA, NOBODY] })]))
    expect(chosen.match(/data-code-owner-remove/g)).toHaveLength(2)
    expect(chosen).toContain('Take Dana off @t')
    expect(textOf(chosen)).toContain('Unnamed member')
    // the field offers everybody who is not chosen yet
    expect([...chosen.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1])).toEqual([KIM.id])
  })

  test('whoever may not choose sees the people and no field; an owner with as many people as fit has no field', () => {
    const html = list(view([owner('@t', { match: 'chosen', people: [DANA] })], { mayChoose: false, people: [] }))
    expect(textOf(html)).toContain('Dana')
    expect(html).not.toMatch(/<select|<button/)
    const full = Array.from({ length: CODE_OWNER_LIMITS.people }, (_, i) => ({ id: uid(100 + i), name: `P${i}` }))
    expect(list(view([owner('@t', { match: 'chosen', people: full })]))).not.toContain('<select')
  })

  test('a name that looks like an instruction or like markup is text, and a very long one is cut', () => {
    const html = list(view([owner(INSTRUCTION), owner(`@${'x'.repeat(254)}`)]))
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain(INSTRUCTION)
    expect(html).not.toContain(`>@${'x'.repeat(254)}<`)
  })

  test('many of them come in parts; none, or no answer, is no list', () => {
    const html = list(view(Array.from({ length: 65 }, (_, i) => owner(`@o${i}`))))
    expect(names(html)).toHaveLength(OWNERS_SHOWN)
    expect(textOf(html)).toContain('Show 20 more (45 left)')
    expect([list(view([])), list(null)]).toEqual(['', ''])
  })
})

describe('the page of a run', () => {
  const run = ownersOfRun([area([['@a', 5], ['@b', 2]])])
  const page = (v: CodeOwners | null) => render(createElement(RunOwners, { state: state(v), run }))

  test('is open while somebody is not known, says how many, and asks once', () => {
    const html = page(view([owner('@a'), owner('@b', { match: 'account', people: [DANA] }), owner('@elsewhere')]))
    expect(html).toContain('<details open=""')
    expect(textOf(html)).toContain('2 owners have code in this run. For 1 it is not known who that is here.')
    expect(names(html)).toEqual(['@a', '@b'])
    const known = page(view([owner('@a', { match: 'chosen', people: [KIM] }), owner('@b', { match: 'account', people: [DANA] })]))
    expect(known).not.toContain('<details open')
    expect(textOf(known)).toContain('2 owners have code in this run. The names')
  })

  test('says nothing while there is no answer, when it is switched off, and when the file names other owners now', () => {
    expect([page(null), page(view([owner('@a')], { enabled: false })), page(view([owner('@elsewhere')]))]).toEqual(['', '', ''])
  })
})

describe('words', () => {
  test('which file, or why there is none', () => {
    const said = (r: CodeOwnerRepository, mayRead = true) => {
      const { key, values } = fileText(r, mayRead)
      return en(key, { ...values, rules: values.count })
    }
    expect(said(file({ rules: 1 }))).toBe('CODEOWNERS, 1 line with a pattern.')
    expect(said(file({ path: 'docs/CODEOWNERS', state: 'too_large' }))).toBe('docs/CODEOWNERS is too large to be read.')
    expect(said(file({ state: 'none', path: null }))).toBe('There is no CODEOWNERS file.')
    const unread = file({ state: 'not_read', path: null, readAt: null, commitSha: null })
    expect(said(unread)).toBe('Not read yet. This happens with the next push, or now with the button.')
    // whoever may only read the page has no button
    expect(said(unread, false)).toBe('Not read yet. This happens with the next push.')
    // nobody pushes to an uploaded copy
    const copy = file({ state: 'not_read', path: null, readAt: null, commitSha: null, provider: 'import' })
    expect(said(copy)).toBe('Not read yet. This happens when a new copy is uploaded, or now with the button.')
    expect(said(copy, false)).toBe('Not read yet. This happens when a new copy is uploaded.')
    // such a server has no way to read a file, so there is nothing to wait for or to press
    const other = file({ state: 'not_read', path: null, readAt: null, commitSha: null, provider: 'generic' })
    expect(said(other)).toBe('Files of a repository on another Git server are not read, so it has no code owners here.')
    expect([canBeRead(other), canBeRead(file()), canBeRead(file({ provider: 'gitlab' }))]).toEqual([false, true, true])
  })

  test('why a file was not read now, in words about the file', () => {
    for (const error of CODE_COVERAGE_ERRORS) {
      expect([error, i18n.exists(UNREAD_KEYS[error])]).toEqual([error, true])
      expect(en(UNREAD_KEYS[error], { host: 'GitLab' })).not.toMatch(/folder|choice|{{/)
    }
  })

  test('an owner or a person that is gone meanwhile has the list loaded again', () => {
    const refused = (code: string, status: number) => new PlatformApiError({ code, status, message: 'for the log', details: undefined, requestId: 'r' } as never)
    expect(ownersProblem(refused('validation_failed', 400))).toEqual({ key: 'specs.codeOwners.errors.changed', stale: true })
    for (const key of ['changed', 'others']) expect(i18n.exists(`specs.codeOwners.errors.${key}`)).toBe(true)
    expect(ownersProblem(refused('conflict', 409))).toEqual({ key: 'specs.codeOwners.errors.others', stale: true })
    expect(ownersProblem(refused('feature_disabled', 403)).stale).toBe(true)
    const lost = ownersProblem(new TypeError('Failed to fetch'))
    expect([lost.stale, i18n.exists(lost.key)]).toEqual([undefined, true])
  })

  test('who the owners are, by the name in any case', () => {
    expect(peopleByOwner(view([owner('@Acme/Billing', { match: 'chosen', people: [KIM] })])).get('@acme/billing')).toEqual([KIM])
    expect(peopleByOwner(null).size).toBe(0)
  })

  test('for a request for review: every owner of a person, and every one that nobody is known for', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ name: `@t${i}`, links: 5 - i, people: [DANA] }))
    const { owns, withoutPeople } = reviewOwners([...many, { name: '@k', links: 1, people: [KIM, DANA] }, ...Array.from({ length: 7 }, (_, i) => ({ name: `@n${i}`, links: 1, people: [] }))])
    expect([owns.get(DANA.id), owns.get(KIM.id), withoutPeople]).toEqual([['@t0', '@t1', '@t2', '@t3', '@t4', '@k'], ['@k'], ['@n0', '@n1', '@n2', '@n3', '@n4', '@n5', '@n6']])
  })
})

describe('the settings tab of whoever may not change the repositories', () => {
  const view = (...items: Array<Partial<SpecProjectRepository>>) => createElement(ConnectedRepositoriesList, {
    project: { name: 'Payments' },
    connected: {
      status: 'ready',
      error: null,
      hasMore: false,
      loadingMore: false,
      items: items.map((r, i) => ({ id: uid(60 + i), provider: 'github', fullName: `acme/shop${i}`, specsRoot: '.nexgile/specs', steeringRoot: '.nexgile/steering', removed: false, ...r }) as SpecProjectRepository),
    },
    onLoadMore() {},
    onRetry() {},
  })
  const connected = (...items: Parameters<typeof view>) => render(view(...items))

  test('#2550: once the system is switched off nobody changes them, with and without repositories', () => {
    for (const items of [[], [{}]]) {
      const text = textOf(render(createElement(OnlyRead.Provider, { value: true }, view(...items))))
      expect([text.includes(en('specs.closing.note.onlyRead')), text.includes(en('specs.project.repositories.whoManages'))]).toEqual([true, false])
    }
  })

  test('names each repository with its folders, says who changes them, and has nothing to press', () => {
    const html = connected({}, { fullName: 'acme/old', removed: true }, { provider: 'import', fullName: 'upload/Card system' })
    const text = textOf(html)
    for (const name of ['acme/shop0', 'acme/old', 'upload/Card system']) expect(text).toContain(name)
    expect(text).toContain(en('specs.project.repositories.whoManages'))
    expect(text).toContain(en('specs.project.repositories.removed'))
    // one that is archived says so, unless there is a better reason why nothing comes from it
    expect(html).not.toContain('data-repository-archived')
    expect(textOf(connected({ archived: true }))).toContain(en('specs.project.repositories.archived'))
    expect(connected({ archived: true, removed: true })).not.toContain('data-repository-archived')
    // uploaded code has no folders of ours; each of the other two says them once for a wide and once for a narrow window
    expect(html.match(/data-repository-folders/g)).toHaveLength(4)
    expect(html).not.toContain('<button')
  })

  test('without a repository it says who can connect one', () => {
    expect(textOf(connected())).toContain(`${en('specs.project.repositories.emptyTitle')} ${en('specs.project.repositories.whoManages')}`)
  })
})
