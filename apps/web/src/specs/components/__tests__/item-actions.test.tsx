/**
 * Rename and Delete on the page of a spec or a document, and the deleted specs of a project: who sees them, and the rows
 * with their dates. The dialogs and the whole way are in `apps/web/e2e/specs/specs-rename-delete.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { specsProblem } from '../../specs-errors'
import { DeletedSpecsView, restoreProblem, type DeletedThing } from '../DeletedSpecs'
import { ItemActions, type ChangeableItem } from '../ItemActions'

const client = { call: () => Promise.reject(new Error('no request in a render')) } as never
const spec: ChangeableItem = { of: 'spec', id: 's1', title: 'Rück <b> 💳' }
const none = () => {}

const actions = (allowed: string[], item: ChangeableItem = spec) => render(<ItemActions client={client} orgId="o" project={{ allowed } as unknown as SpecProjectDetail} item={item} onRenamed={none} onDeleted={none} />)

describe('Rename and Delete', () => {
  test('an Editor renames, an Admin also deletes, a Viewer sees neither', () => {
    expect(actions([])).toBe('')
    expect(textOf(actions(['document.edit']))).toBe(en('specs.itemActions.rename.open'))
    expect(actions(['document.edit', 'spec.delete'])).toContain('data-item-delete="spec"')
  })

  test('a document that nobody can change is not renamed', () => {
    const doc = (locked: boolean): ChangeableItem => ({ of: 'document', id: 'd1', title: 'The night', name: 'switch-over-2027-08-01', locked })
    expect(textOf(actions(['document.edit', 'spec.delete'], doc(true)))).toBe(en('specs.itemActions.delete.open'))
    expect(textOf(actions(['document.edit'], doc(false)))).toBe(en('specs.itemActions.rename.open'))
  })
})

describe('the deleted specs and documents of a project', () => {
  const gone: DeletedThing = { of: 'spec', id: 's1', slug: 'rueck', title: 'Rück <b> 💳', type: 'feature', deletedAt: '2026-12-01T10:00:00.000Z', purgeAfter: '2026-12-31T10:00:00.000Z' }
  const quiet = { more: false, restoringId: null, problem: null, notice: null, onRestore: none }

  test('nothing without one; a row says until when, and its button names the spec', () => {
    expect(render(<DeletedSpecsView items={[]} {...quiet} />)).toBe('')
    const html = render(<DeletedSpecsView items={[gone]} {...quiet} />)
    expect(textOf(html)).toContain('Scheduled for deletion on Dec 31, 2026')
    expect(html).toContain('aria-label="Restore Rück &lt;b&gt; 💳"')
  })

  test('one that was signed stays stored, and is not announced for deletion', () => {
    const text = textOf(render(<DeletedSpecsView items={[{ ...gone, staysStored: true }]} {...quiet} />))
    expect(text).toContain('Can be restored until Dec 31, 2026')
    expect(text).toContain(en('specs.deletedSpecs.staysStored'))
    expect(text).not.toMatch(/Scheduled for deletion|permanently deleted/)
  })

  test('a document says what it is, so a feature and a spec of the same name are told apart', () => {
    const { slug: _slug, type: _type, ...rest } = gone as Extract<DeletedThing, { of: 'spec' }>
    const feature: DeletedThing = { ...rest, of: 'document', id: 'd1', kind: 'feature', name: 'checkout', specTitle: null }
    const html = render(<DeletedSpecsView items={[gone, feature]} {...quiet} />)
    expect(textOf(html.slice(html.indexOf('data-deleted-spec=')))).toMatch(/Rück <b> 💳\s*Spec.*Rück <b> 💳\s*Feature/s)
    expect(html).toContain('data-deleted-document="checkout"')
  })

  test('an API contract says of which spec it is, and what keeps it from coming back is said about it', () => {
    const contract: DeletedThing = { of: 'document', id: 'c1', kind: 'contract', name: 'orders.openapi.yaml', title: 'orders.openapi.yaml', specTitle: 'Rück <b> 💳', deletedAt: gone.deletedAt, purgeAfter: gone.purgeAfter }
    expect(textOf(render(<DeletedSpecsView items={[contract]} {...quiet} />))).toContain('API contract of Rück <b> 💳')
    const says = (thing: DeletedThing, error: Record<string, unknown>) => restoreProblem(thing, error)
    expect(says(contract, { status: 409, code: 'name_taken', details: { name: contract.name } })).toEqual({ key: 'specs.deletedSpecs.contractNameTaken' })
    expect(says(contract, { status: 409, code: 'document_locked' })).toEqual({ key: 'specs.deletedSpecs.contractLocked' })
    expect(says(contract, { status: 422, code: 'limit_reached', details: { limit: 'contracts_per_spec', max: 10 } })).toEqual({ key: 'specs.contracts.errors.tooMany', values: { max: 10 } })
    expect(says(contract, { status: 404, code: 'not_found' }).key).toBe('specs.project.errors.notFound')
    // a spec whose folder has a newer spec keeps its own words
    expect(says(gone, { status: 409, code: 'conflict', details: { reason: 'slug_taken' } }).key).toBe('specs.deletedSpecs.nameTaken')
  })

  test('the last one restored: the sentence stays', () => {
    expect(textOf(render(<DeletedSpecsView items={[]} {...quiet} notice="Rück was restored." />))).toContain('Rück was restored.')
  })

  test('a spec that is not deleted any more has words of its own, and a design whose feature got another one', () => {
    expect(specsProblem({ status: 409, code: 'conflict', details: { reason: 'feature_has_design' } }).key).toBe('specs.deletedSpecs.hasDesign')
    expect(specsProblem({ status: 409, code: 'conflict', details: { reason: 'not_deleted' } }).key).toBe('specs.deletedSpecs.notDeleted')
  })
})
