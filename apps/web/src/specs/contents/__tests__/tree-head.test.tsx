/** The head of a tree while it is not known yet what somebody can add: the search waits in its place (`WaitsBeside`), and is not pushed to the side. */
import { expect, test } from 'bun:test'
import { Plus } from 'lucide-react'
import { render } from '../../__tests__/fixtures'
import { TreeHead } from '../TreeHead'

const ADD = { id: 'skill', icon: Plus, label: 'New skill', run: () => {} }
const head = (waits: boolean, adds = [] as (typeof ADD)[]) => render(<TreeHead title="Skills" filterId="f" isFilterOpen={false} isFiltered={false} onFilter={() => {}} adds={adds} waits={waits} />)

test('the empty place stands before the search, and goes with the answer', () => {
  expect(head(true)).toContain('data-answer-waits="beside"></span><button type="button" class="frame-button" aria-label="Search and filter"')
  expect(head(false, [ADD])).not.toContain('data-answer-waits')
  expect(head(false, [ADD])).toContain('data-tree-add-button')
})
