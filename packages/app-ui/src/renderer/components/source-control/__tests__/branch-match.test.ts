import { describe, expect, it } from 'bun:test'
import { CREATE_BRANCH_VALUE, rankBranchRow } from '../branch-match'

const rows = [CREATE_BRANCH_VALUE, 'main', 'feature/late-trains', 'origin/feature/late-trains', 'release/2026.4']
const shown = (query: string) => rows
  .map(value => ({ value, rank: rankBranchRow(value, query) }))
  .filter(row => row.rank > 0)
  .sort((a, b) => b.rank - a.rank)
  .map(row => row.value)

describe('rankBranchRow', () => {
  it('puts the branches that match before "Create branch"', () => {
    expect(shown('feature/late')).toEqual(['feature/late-trains', 'origin/feature/late-trains', CREATE_BRANCH_VALUE])
    expect(shown('LATE feat')).toEqual(['feature/late-trains', 'origin/feature/late-trains', CREATE_BRANCH_VALUE])
  })

  it('offers only "Create branch" for a name that no branch holds, also when its letters are spread over one', () => {
    expect(shown('fix')).toEqual([CREATE_BRANCH_VALUE])
    expect(shown('flat')).toEqual([CREATE_BRANCH_VALUE])
  })
})
