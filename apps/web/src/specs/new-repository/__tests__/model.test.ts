/** SCP-9: the rules and words of a new repository from a template (`new-repository/model.ts`). */
import { describe, expect, test } from 'bun:test'
import { HOST_PROBLEMS, PlatformApiError, REPOSITORY_NAME_LIMITS, type RepositoryCreationCheck } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { checkWords, exampleName, groupFault, HOST_PROBLEM_KEYS, nameFault, newRepositoryProblem, ownersFor, prefillOf, protectionUrl, usableTemplates, withoutPrefill } from '../model'
import { githubOwner, gitlabOwner, gitlabTemplate, list, otherOwner, template } from './fixtures'

const refusal = (reason: string, code = 'conflict', status = 409) => new PlatformApiError({ status, code: code as never, message: `${reason} (test)`, requestId: 'req_1', details: { reason } })
/** A key without English words comes back as itself. */
const said = (words: { key: string; values?: Record<string, unknown> }) => {
  const text = en(words.key, words.values)
  expect(text).not.toBe(words.key)
  expect(text).not.toContain('{{')
  return text
}

describe('what a person may start from, and where the repository goes', () => {
  test('only templates the person may use are offered', () => {
    expect(usableTemplates(list({ items: [template(), template({ id: 'x', mayUse: false })] })).map(t => t.id)).toEqual([template().id])
  })

  test('a template of one host gives a repository on that host only', () => {
    expect(ownersFor(list(), template())).toEqual([githubOwner, otherOwner])
    expect(ownersFor(list(), gitlabTemplate)).toEqual([gitlabOwner])
    expect(ownersFor(list(), template({ provider: 'gitlab', host: 'gitlab.other.test' }))).toEqual([])
    expect(ownersFor(list(), null)).toEqual([])
  })

  test('GitLab: the connected group or a group in it, in any case; nothing beside it', () => {
    for (const group of ['acme/shop', 'ACME/Shop', 'acme/shop/apps', ' acme/shop ']) expect([group, groupFault(group, gitlabOwner)]).toEqual([group, null])
    for (const group of ['', 'acme', 'acme/shopping', 'acme/shop/', 'acme/shop/..', 'acme/shop/a b', 'other/shop']) expect([group, groupFault(group, gitlabOwner)?.key]).toEqual([group, 'specs.newRepository.errors.group'])
    expect(said(groupFault('', gitlabOwner)!)).toBe('Enter acme/shop or a group in it.')
  })
})

describe('the name', () => {
  test('empty, too long, characters no host takes, and the rule, in this order', () => {
    const key = (name: string, rule: string | null = null) => nameFault(name, rule)?.key.replace('specs.newRepository.errors.', '') ?? null
    expect(key('')).toBe('nameRequired')
    expect(key('   ')).toBe('nameRequired')
    expect(key('a'.repeat(REPOSITORY_NAME_LIMITS.nameChars))).toBeNull()
    expect(key('a'.repeat(REPOSITORY_NAME_LIMITS.nameChars + 1))).toBe('nameTooLong')
    for (const name of ['my shop', 'a/b', 'магазин', 'shop🚀', '..', '---', 'shop.git', 'shop.wiki']) expect([name, key(name)]).toEqual([name, 'nameInvalid'])
    expect(key('orders', '{shop,billing}-*')).toBe('nameRule')
    expect(key('shop-orders', '{shop,billing}-*')).toBeNull()
    expect(key(' shop-orders ', 'shop-*')).toBeNull()
    expect(said(nameFault('orders', 'shop-*')!)).toBe('The name doesn’t follow the rule: shop-*')
    expect(said(nameFault('a'.repeat(101), null)!)).toContain('100')
    said(nameFault('', null)!)
    said(nameFault('a b', null)!)
  })

  test('an example follows its rule, or there is none', () => {
    expect(exampleName('{shop,billing}-*', 'name')).toBe('shop-name')
    expect(exampleName('*', 'name')).toBe('name')
    expect(exampleName('{broken', 'name')).toBeNull()
    expect(exampleName('a'.repeat(100) + '*', 'name')).toBeNull()
  })
})

describe('what the host said', () => {
  const check = (over: Partial<RepositoryCreationCheck> = {}): RepositoryCreationCheck => ({ fitsRule: true, name: 'not_seen', template: 'template', person: 'may', problem: null, ...over })
  const of = { fullName: 'acme/orders', template: template() }

  test('a taken name, no template and a template the person cannot open stop them; each says why', () => {
    expect(checkWords(check({ name: 'taken' }), of).stops.map(s => [s.field, said(s.words)])).toEqual([['name', 'GitHub already has a repository acme/orders. Choose another name.']])
    const both = checkWords(check({ template: 'not_a_template', person: 'may_not' }), of).stops
    expect(both.map(s => s.field)).toEqual(['template', 'template'])
    for (const stop of both) expect(said(stop.words)).toContain('acme/service-template')
  })

  test('a free name is said as far as Nexgile sees; a template it cannot see is a note', () => {
    expect(checkWords(check(), of)).toEqual({ stops: [], notes: [{ key: 'specs.newRepository.notes.nameFree', values: { name: 'acme/orders' } }] })
    expect(checkWords(check({ template: 'not_seen' }), of).notes.map(n => n.key)).toEqual(['specs.newRepository.notes.templateNotSeen', 'specs.newRepository.notes.nameFree'])
    expect(checkWords(check({ fitsRule: false }), of).notes).toEqual([])
  })

  test('a host that did not answer stops nobody and is not read as a free name', () => {
    for (const problem of HOST_PROBLEMS) {
      const words = checkWords(check({ name: 'not_asked', template: 'not_asked', person: 'unknown', problem }), of)
      expect(words.stops).toEqual([])
      expect(words.notes).toEqual([{ key: HOST_PROBLEM_KEYS[problem], values: { host: 'GitHub' } }])
      said(words.notes[0]!)
    }
  })
})

describe('a refusal by its reason', () => {
  test('every reason of the routes has its own words, and names go to the name field', () => {
    const reasons = ['repository_name_rule', 'repository_name_taken', 'not_a_template', 'template_not_readable', 'template_for_admins', 'repository_not_there', 'repository_elsewhere', ...HOST_PROBLEMS.map(p => `host_${p}`)]
    const seen = reasons.map((reason) => {
      const problem = newRepositoryProblem(refusal(reason), 'GitHub')
      expect(problem.key, reason).toStartWith('specs.newRepository.')
      said({ key: problem.key, values: { ...problem.values, name: 'acme/orders' } })
      return problem
    })
    expect(new Set(seen.map(p => p.key)).size).toBe(reasons.length)
    expect(seen.filter(p => p.field === 'name').length).toBe(2)
    expect(newRepositoryProblem(refusal('repository_not_there'), 'GitHub')).toMatchObject({ notThere: true, retryable: true })
  })

  test('anything else has the words of the specs pages', () => {
    expect(newRepositoryProblem(new PlatformApiError({ status: 404, code: 'not_found', message: 'x', requestId: 'r' }), 'GitHub').gone).toBe(true)
    for (const [status, code] of [[422, 'limit_reached'], [403, 'feature_disabled']] as const) said(newRepositoryProblem(new PlatformApiError({ status, code, message: 'x', requestId: 'r' }), 'GitHub'))
    expect(newRepositoryProblem(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', requestId: 'r' }), 'GitHub')).toEqual({ key: 'specs.newRepository.errors.tooMany', values: { max: 20 } })
    expect(newRepositoryProblem(new Error('offline'), 'GitHub').key).not.toStartWith('specs.newRepository.')
  })
})

describe('an address that asks for the form', () => {
  test('its template and name, the anchor alone, or nothing', () => {
    expect(prefillOf('?template=T1&name=shop-orders', '')).toEqual({ template: 'T1', name: 'shop-orders' })
    expect(prefillOf('?name=x', '#new-repository')).toEqual({ template: null, name: 'x' })
    expect(prefillOf('', '#new-repository')).toEqual({ template: null, name: '' })
    expect(prefillOf('?tab=1', '#other')).toBeNull()
    expect(prefillOf(`?name=${'n'.repeat(500)}`, '')?.name.length).toBe(REPOSITORY_NAME_LIMITS.nameChars)
  })

  test('is taken out once used, and leaves the rest', () => {
    expect(withoutPrefill('https://app.test/o/acme/specs/SHOP/settings/repositories?template=T1&name=x&keep=1#new-repository')).toBe('/o/acme/specs/SHOP/settings/repositories?keep=1')
    expect(withoutPrefill('https://app.test/o/acme/specs/SHOP/settings/repositories#new-repository')).toBeNull()
  })
})

test('the host page of a branch’s protection', () => {
  expect(protectionUrl('https://github.com/acme/orders', 'github')).toBe('https://github.com/acme/orders/settings/branches')
  expect(protectionUrl('https://gitlab.test/acme/orders', 'gitlab')).toBe('https://gitlab.test/acme/orders/-/settings/repository')
})
