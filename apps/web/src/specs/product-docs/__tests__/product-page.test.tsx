/**
 * SPC-08 step 9: the Product page's lists and the New document form, rendered with `react-dom/server`. The starter
 * set and the create requests run against the local stack in `e2e/specs/specs-product-docs.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { ProjectDocumentSummary } from '@nexgile/platform-client'
import { PlatformApiError } from '@nexgile/platform-client'
import { en, i18n, render, textOf } from '../../__tests__/fixtures'
import { specsProblem } from '../../specs-errors'
import { checkNewProjectDoc, followTitle, NEW_PROJECT_DOC_DEFAULTS, newProjectDocBody, NewProjectDocFields, type NewProjectDocValues } from '../NewProjectDocDialog'
import { alwaysChars, productInBar, ProductLists, type ProductListsProps } from '../ProductPage'

let n = 0
function doc(name: string, kind: 'product' | 'steering', inclusion: ProjectDocumentSummary['frontMatter']['inclusion'], promptChars: number): ProjectDocumentSummary {
  n++
  return {
    id: `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`,
    projectId: '01a2273d-97a2-7000-9e62-0000000000a1',
    kind,
    name,
    title: name[0]!.toUpperCase() + name.slice(1),
    revision: 1,
    sizeBytes: promptChars + 30,
    promptChars,
    frontMatter: { inclusion, fileMatchPattern: null, description: null, name: null, complex: false },
    lock: 'none',
    design: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  }
}

const props = (over: Partial<ProductListsProps>): ProductListsProps => ({
  orgSlug: 'acme-dev',
  projectKey: 'NEX',
  state: { status: 'ready', items: [], error: null },
  now: Date.parse('2026-12-02T10:00:00.000Z'),
  mayCreate: true,
  settingUp: false,
  setUpProblem: null,
  onSetUp: () => {},
  onNew: () => {},
  onRetry: () => {},
  ...over,
})

describe('the Product page', () => {
  test('none yet: Set up product documents and New document for people who may create; neither for the others', () => {
    const markup = render(createElement(ProductLists, props({})))
    expect(textOf(markup)).toContain(en('specs.productDocs.page.emptyTitle'))
    expect(markup).toContain('data-set-up-product-docs')
    expect(markup).toContain('data-new-project-doc')
    expect(textOf(markup)).toContain(en('specs.productDocs.page.setUp'))
    const reader = render(createElement(ProductLists, props({ mayCreate: false })))
    expect(reader).not.toContain('data-set-up-product-docs')
    expect(reader).not.toContain('data-new-project-doc')
    expect(textOf(reader)).toContain(en('specs.productDocs.page.emptyReadOnly'))
    // while it runs, and when it failed
    const busy = render(createElement(ProductLists, props({ settingUp: true })))
    expect(textOf(busy)).toContain(en('specs.productDocs.page.settingUp'))
    const failed = render(createElement(ProductLists, props({ setUpProblem: specsProblem(new PlatformApiError({ status: 503, code: 'unavailable', message: 'down' })) })))
    expect(textOf(failed)).toContain(en('specs.project.errors.unavailable'))
  })

  test('steering files from the repository and no product document: the rest of the starter set is still one click away', () => {
    const items = [doc('naming', 'steering', 'always', 42)]
    const markup = render(createElement(ProductLists, props({ state: { status: 'ready', items, error: null } })))
    expect(markup.match(/data-set-up-product-docs/g)).toHaveLength(1)
    expect(textOf(markup)).toContain(en('specs.productDocs.page.setUpRest'))
    expect(render(createElement(ProductLists, props({ mayCreate: false, state: { status: 'ready', items, error: null } })))).not.toContain('data-set-up-product-docs')
  })

  test('the two lists, each document with its file, inclusion and characters; the Always total; no set-up button once a product document exists', () => {
    const items = [doc('tech', 'steering', 'always', 1200), doc('product', 'steering', 'always', 800), doc('problem', 'product', 'manual', 5000), doc('api', 'steering', 'fileMatch', 300)]
    expect(alwaysChars(items)).toBe(2000)
    // a longer document is cut in a chat, and counts as what the chat gets
    expect(alwaysChars([...items, doc('long', 'steering', 'always', 20_030)])).toBe(18_000)
    expect(textOf(render(createElement(ProductLists, props({ state: { status: 'ready', items: [doc('long', 'steering', 'always', 20_030)], error: null } }))))).toContain('16,000 of 20,030')
    expect(textOf(render(createElement(ProductLists, props({ state: { status: 'ready', items: [doc('long', 'product', 'manual', 20_030)], error: null } }))))).not.toContain('16,000')
    const markup = render(createElement(ProductLists, props({ state: { status: 'ready', items, error: null } })))
    const text = textOf(markup)
    expect(markup).toContain('data-product-list="product"')
    expect(markup).toContain('data-product-list="steering"')
    expect(markup).not.toContain('data-set-up-product-docs')
    const inBar = (mayCreate: boolean, count: number) => productInBar(i18n.t, { mayCreate, count, onNew: () => {} }).action
    expect(inBar(true, items.length)).toMatchObject({ label: en('specs.productDocs.page.newDocument'), data: { 'data-new-project-doc': '' } })
    // a project without a document has it in the empty place, and a reader nowhere
    for (const none of [inBar(true, 0), inBar(false, items.length)]) expect(none).toBeFalsy()
    expect(markup).toContain('data-always-chars="2000"')
    expect(text).toContain(en('specs.productDocs.page.alwaysChars', { count: 2000, chars: '2,000' }))
    expect(text).toContain('tech.md')
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/product/problem"')
    expect(markup).toMatch(/data-product-doc="api"[\s\S]*?data-inclusion="fileMatch"/)
    expect(text).toContain(en('specs.productDocs.frontMatter.inclusion.fileMatch'))
    // Product documents first, then Steering
    expect(markup.indexOf('data-product-section="product"')).toBeLessThan(markup.indexOf('data-product-section="steering"'))
    // only steering documents: the product list says none
    const steeringOnly = render(createElement(ProductLists, props({ state: { status: 'ready', items: [items[0]!], error: null } })))
    expect(textOf(steeringOnly)).toContain(en('specs.productDocs.page.noneOfKind'))
  })

  test('the list cannot be read (the database down): the unavailable sentence with Retry', () => {
    const markup = render(createElement(ProductLists, props({ state: { status: 'error', error: new PlatformApiError({ status: 503, code: 'unavailable', message: 'down' }) } })))
    expect(textOf(markup)).toContain(en('specs.project.errors.unavailable'))
    expect(markup).toContain('<button')
    expect(textOf(render(createElement(ProductLists, props({ state: { status: 'loading' } }))))).toContain(en('specs.productDocs.page.loading'))
  })
})

describe('New document', () => {
  test('a name is the file name: lower-case letters, digits and dashes, 1 to 64; a title of one line up to 200', () => {
    const check = (name: string, title = 'API rules') => checkNewProjectDoc({ kind: 'steering', name, title }).map((f) => `${f.field}:${f.key}`)
    expect(check('api-rules')).toEqual([])
    expect(check('0x')).toEqual([])
    expect(check('')).toEqual(['name:specs.productDocs.new.nameRequired'])
    for (const bad of ['Tech', '../tech', '-tech', 'tech.md', 'a/b', 'a'.repeat(65), 'tech rules']) expect(check(bad)).toEqual(['name:specs.productDocs.new.nameRule'])
    expect(check('a'.repeat(64))).toEqual([])
    expect(check('tech', '   ')).toEqual(['title:specs.productDocs.new.titleRequired'])
    expect(check('tech', 'x'.repeat(201))).toEqual(['title:specs.productDocs.new.titleTooLong'])
    expect(check('tech', 'two\nlines')).toEqual(['title:specs.productDocs.new.titleRule'])
    expect(newProjectDocBody({ kind: 'product', name: 'users', title: '  Users  ' })).toEqual({ kind: 'product', name: 'users', title: 'Users' })
  })

  test('the name follows the title until the person writes one of their own; one they empty follows again', () => {
    const type = (values: NewProjectDocValues, change: Partial<NewProjectDocValues>) => followTitle(values, { ...values, ...change })
    let values = type(NEW_PROJECT_DOC_DEFAULTS, { title: 'Zeitzonen & Größen „Q3“ 🗓️' })
    expect(values.name).toBe('zeitzonen-grossen-q3')
    values = type(values, { title: 'Time zones' })
    expect(values.name).toBe('time-zones')
    values = type(type(values, { name: 'zones' }), { title: 'Time zones of regions' })
    expect(values).toMatchObject({ name: 'zones', title: 'Time zones of regions' })
    values = type(type(values, { name: '' }), { title: 'Regions' })
    expect(values.name).toBe('regions')
    // the kind alone changes nothing; a title without a letter gives no name, which the form then asks for
    expect(type(values, { kind: 'steering' })).toEqual({ kind: 'steering', name: 'regions', title: 'Regions' })
    expect(type(values, { title: '🗓️' }).name).toBe('')
    expect(checkNewProjectDoc(type(NEW_PROJECT_DOC_DEFAULTS, { title: 'x'.repeat(100) }))).toEqual([])
  })

  test('the fields: kind with what each means, title, name with its file name; errors under their field', () => {
    const markup = render(createElement(NewProjectDocFields, { values: { ...NEW_PROJECT_DOC_DEFAULTS, name: 'api-rules' }, onChange: () => {}, nameError: en('specs.productDocs.errors.nameTaken'), titleError: null, busy: false }))
    const text = textOf(markup)
    expect(text).toContain(en('specs.productDocs.kind.product'))
    expect(text).toContain(en('specs.productDocs.new.steeringHint'))
    expect(text).toContain(en('specs.productDocs.new.nameHint', { file: 'api-rules.md' }))
    expect(text).toContain(en('specs.productDocs.errors.nameTaken'))
    expect(markup).toMatch(/data-new-project-doc-kind="product"[^>]*checked|checked[^>]*data-new-project-doc-kind="product"/)
    expect(markup).toContain('aria-invalid="true"')
  })
})
