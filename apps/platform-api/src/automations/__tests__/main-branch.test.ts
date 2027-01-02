/** LST (#2305): what a trigger names of the main branch after that got another name. */
import { describe, expect, test } from 'bun:test'
import type { RepositoryFilter } from '@nexgile/platform-client'
import { namesAfter, triggerAfter } from '../triggers/main-branch.ts'

const push = (branches: string[]) => ({ type: 'code_push', repositoryId: 'r', branches })
const opened = (...filters: RepositoryFilter[]) => ({ type: 'pr_opened', repositoryId: 'r', filters, requireWriteAccess: false })

describe('a trigger that names the main branch', () => {
  test('a push: the whole name only, each name once, the others as they were', () => {
    expect(triggerAfter(push(['release/*', 'master', 'develop']), 'master', 'main')).toEqual(push(['release/*', 'main', 'develop']))
    // both names were there, for the days of the change
    expect(triggerAfter(push(['master', 'main']), 'master', 'main')).toEqual(push(['main']))
    for (const branches of [[], ['main'], ['mast*'], ['**'], ['master/old'], ['Master']]) expect(triggerAfter(push(branches), 'master', 'main')).toBeNull()
  })

  test('something in a repository: the filters of branches that hold the whole name', () => {
    expect(triggerAfter(opened({ field: 'base', op: 'equals', value: ' Master ' }, { field: 'title', op: 'equals', value: 'master' }), 'master', 'main')).toEqual(
      opened({ field: 'base', op: 'equals', value: 'main' }, { field: 'title', op: 'equals', value: 'master' }),
    )
    expect(triggerAfter(opened({ field: 'base', op: 'not_one_of', value: 'develop,master , main' }), 'master', 'main')).toEqual(opened({ field: 'base', op: 'not_one_of', value: 'develop, main' }))
    // the pull request that brings the main branch into production
    expect(triggerAfter(opened({ field: 'head', op: 'one_of', value: 'master' }), 'master', 'main')).toEqual(opened({ field: 'head', op: 'one_of', value: 'main' }))
    for (const filter of [
      { field: 'base', op: 'contains', value: 'master' }, { field: 'base', op: 'starts_with', value: 'master' }, { field: 'base', op: 'pattern', value: 'master' }, { field: 'labels', op: 'equals', value: 'master' },
      { field: 'base', op: 'equals', value: 'masters' },
    ] satisfies RepositoryFilter[]) expect(triggerAfter(opened(filter), 'master', 'main')).toBeNull()
  })

  test('a trigger without branches, and names with signs of their own', () => {
    expect(triggerAfter({ type: 'ticket_labeled', labels: ['master'] } as { type: string }, 'master', 'main')).toBeNull()
    expect(namesAfter(['a+b (old)', 'x'], 'a+b (old)', 'trunk/$&')).toEqual(['trunk/$&', 'x'])
  })
})
