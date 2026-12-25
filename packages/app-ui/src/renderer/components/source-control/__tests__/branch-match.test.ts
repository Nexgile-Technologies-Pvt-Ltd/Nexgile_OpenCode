import { describe, expect, it } from 'bun:test'
import { branchNameParts, CREATE_BRANCH_VALUE, currentFirst, rankBranchRow } from '../branch-match'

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

describe('the rows of the picker', () => {
  it('start with the branch one is on and keep the order of the others', () => {
    const branches = [{ name: 'agent/new', current: false }, { name: 'agent/old', current: false }, { name: 'main', current: true }]
    expect(currentFirst(branches).map(branch => branch.name)).toEqual(['main', 'agent/new', 'agent/old'])
  })

  it('keep the last part of a name, which tells the branches of one agent apart', () => {
    expect(branchNameParts('nexgile/thread-19361b50/clouddriver-note')).toEqual({ folders: 'nexgile/thread-19361b50/', last: 'clouddriver-note' })
    expect(branchNameParts('main')).toEqual({ folders: '', last: 'main' })
  })
})
