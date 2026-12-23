/** SCP-9: the rule for the names of new repositories, and the bodies of the template routes. */
import { describe, expect, test } from 'bun:test'
import { isRepositoryName, REPOSITORY_NAME_LIMITS, repositoryNameFits, repositoryNamePatterns, repositoryNameRuleFault } from '../src/repository-name-rule.ts'
import { CreateRepositoryCreationBody, REPOSITORY_TEMPLATE_LIMITS, RepositoryNameRuleBody, SaveRepositoryTemplateBody } from '../src/index.ts'

describe('the rule for names', () => {
  test('what a rule takes and refuses', () => {
    const rule = '{shop,billing}-*-service'
    for (const name of ['shop-orders-service', 'billing-a-service', 'shop-a-b-service', 'shop---service']) expect({ name, fits: repositoryNameFits(rule, name) }).toEqual({ name, fits: true })
    // a star stands for at least one character, and case counts
    for (const name of ['orders', 'shop--service', 'shop-service', 'Shop-orders-service', 'shop-orders-service2', 'shipping-orders-service', '']) expect({ name, fits: repositoryNameFits(rule, name) }).toEqual({ name, fits: false })
    expect(repositoryNameFits(null, 'anything')).toBe(true)
    expect(repositoryNameFits('exact', 'exact')).toBe(true)
    expect(repositoryNameFits('exact', 'exactly')).toBe(false)
    // a rule nobody can use takes no name
    expect(repositoryNameFits('{a', '{a')).toBe(false)
  })

  test('the same answer as a regular expression, for every short rule and name', () => {
    const letters = ['a', 'b', '*']
    const rules = [1, 2, 3, 4, 5].flatMap((length) => Array.from({ length: letters.length ** length }, (_, i) => Array.from({ length }, (_, k) => letters[Math.floor(i / letters.length ** k) % letters.length]).join('')))
    const names = [1, 2, 3, 4, 5, 6].flatMap((length) => Array.from({ length: 2 ** length }, (_, i) => Array.from({ length }, (_, k) => (i >> k) & 1 ? 'a' : 'b').join('')))
    const wrong: string[] = []
    for (const rule of rules) {
      const expected = new RegExp(`^${rule.replace(/\*+/g, '.+')}$`)
      for (const name of names) if (repositoryNameFits(rule, name) !== expected.test(name)) wrong.push(`${rule} ${name}`)
    }
    expect(wrong).toEqual([])
  })

  test('a rule written to be slow is not', () => {
    const at = performance.now()
    expect(repositoryNameFits('*a'.repeat(100), `${'a'.repeat(99)}b`)).toBe(false)
    expect(performance.now() - at).toBeLessThan(50)
  })

  test('why a rule cannot be used', () => {
    const faults: Array<[string, ReturnType<typeof repositoryNameRuleFault>]> = [
      ['', 'empty'],
      ['a'.repeat(REPOSITORY_NAME_LIMITS.ruleChars), null],
      ['a'.repeat(REPOSITORY_NAME_LIMITS.ruleChars + 1), 'too_long'],
      ['a b', 'characters'],
      ['a/b', 'characters'],
      ['größe', 'characters'],
      ['{a b,c}', 'characters'],
      // a star inside a choice is no choice
      ['{a*,b}', 'characters'],
      ['{a', 'braces'],
      ['a}', 'braces'],
      ['{}', 'braces'],
      ['{a,}', 'braces'],
      ['{a,{b}}', 'braces'],
      ['{a}', null],
      ['*', null],
      ['{0,1,2,3,4,5,6,7,8,9}{0,1,2,3,4,5,6,7,8,9}', null],
      ['{0,1,2,3,4,5,6,7,8,9}{0,1,2,3,4,5,6,7,8,9}{a,b}', 'too_many'],
    ]
    for (const [rule, fault] of faults) expect({ rule, fault: repositoryNameRuleFault(rule) }).toEqual({ rule, fault })
    expect(repositoryNamePatterns('{a,b}-*{c,d}')).toEqual({ patterns: ['a-*c', 'a-*d', 'b-*c', 'b-*d'] })
  })

  test('what both hosts take for a name', () => {
    for (const name of ['a', 'shop-api', 'Shop_API.v2', '.github', 'x'.repeat(100), '1']) expect({ name, ok: isRepositoryName(name) }).toEqual({ name, ok: true })
    for (const name of ['', '.', '..', '-', '___', 'a b', 'a/b', 'emoji-🎯', 'x'.repeat(101), 'shop.git', 'shop.WIKI', 'feed.atom']) expect({ name, ok: isRepositoryName(name) }).toEqual({ name, ok: false })
  })
})

describe('the bodies of the routes', () => {
  const id = '01a2273d-97a2-7000-9e62-918f72541c90'
  const template = { installationId: id, fullName: 'acme/service-template', purpose: 'A web service', usableBy: 'project_admins' }

  test('a template: trimmed, one line, a path of the host', () => {
    expect(SaveRepositoryTemplateBody.parse({ ...template, fullName: ' acme/platform/service-template ', purpose: ' A web service ' })).toEqual({ ...template, fullName: 'acme/platform/service-template', purpose: 'A web service' } as never)
    for (const over of [{ fullName: 'acme' }, { fullName: 'acme//x' }, { fullName: '/acme/x' }, { fullName: 'acme/../x' }, { purpose: ' ' }, { purpose: 'a\nb' }, { purpose: 'x'.repeat(REPOSITORY_TEMPLATE_LIMITS.purposeChars + 1) }, { usableBy: 'all' }, { more: 1 }]) expect({ over, ok: SaveRepositoryTemplateBody.safeParse({ ...template, ...over }).success }).toEqual({ over, ok: false })
  })

  test('a new repository and the rule', () => {
    const body = { templateId: id, installationId: id, owner: 'acme', name: 'shop-api' }
    expect(CreateRepositoryCreationBody.safeParse(body).success).toBe(true)
    expect(CreateRepositoryCreationBody.safeParse({ ...body, description: '' }).success).toBe(true)
    for (const over of [{ name: 'shop api' }, { name: 'shop.git' }, { owner: '' }, { owner: 'a/' }, { description: 'x'.repeat(351) }, { description: 'a\tb' }]) expect({ over, ok: CreateRepositoryCreationBody.safeParse({ ...body, ...over }).success }).toEqual({ over, ok: false })
    expect(RepositoryNameRuleBody.parse({ nameRule: null })).toEqual({ nameRule: null })
    expect(RepositoryNameRuleBody.safeParse({ nameRule: '{a' }).success).toBe(false)
  })
})
