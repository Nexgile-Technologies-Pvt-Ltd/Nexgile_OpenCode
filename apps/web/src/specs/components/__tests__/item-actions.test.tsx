/**
 * Rename and Delete on the page of a spec or a document, and the deleted specs of a project: who sees them, and the rows
 * with their dates. The dialogs and the whole way are in `apps/web/e2e/specs/specs-rename-delete.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { DeletedSpec, SpecProjectDetail } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { specsProblem } from '../../specs-errors'
import { DeletedSpecsView } from '../DeletedSpecs'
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

describe('the deleted specs of a project', () => {
  const gone: DeletedSpec = { id: 's1', slug: 'rueck', title: 'Rück <b> 💳', type: 'feature', deletedAt: '2026-12-01T10:00:00.000Z', purgeAfter: '2026-12-31T10:00:00.000Z' }
  const quiet = { more: false, restoringId: null, problem: null, notice: null, onRestore: none }

  test('nothing without one; a row says until when, and its button names the spec', () => {
    expect(render(<DeletedSpecsView items={[]} {...quiet} />)).toBe('')
    const html = render(<DeletedSpecsView items={[gone]} {...quiet} />)
    expect(textOf(html)).toContain('Scheduled for deletion on Dec 31, 2026')
    expect(html).toContain('aria-label="Restore Rück &lt;b&gt; 💳"')
  })

  test('the last one restored: the sentence stays', () => {
    expect(textOf(render(<DeletedSpecsView items={[]} {...quiet} notice="Rück was restored." />))).toContain('Rück was restored.')
  })

  test('a spec that is not deleted any more has words of its own', () => {
    expect(specsProblem({ status: 409, code: 'conflict', details: { reason: 'not_deleted' } }).key).toBe('specs.deletedSpecs.notDeleted')
  })
})
