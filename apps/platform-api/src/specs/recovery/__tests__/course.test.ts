import { describe, expect, test } from 'bun:test'
import { afterAnswer, branchesAtOnce, budgetLeft, isBranchSpent, keptBack, leastForPages, leastOf, pagesLeft, pagesOfBranch, shareOf, type AnswerEnd, type MoneyLeft } from '../course.ts'

describe('what a branch has to write (WHL-3)', () => {
  test('a page and a design for each feature, in the order of the branch', () => {
    expect(pagesOfBranch(['a', 'b'])).toEqual([{ featureId: 'a', kind: 'feature' }, { featureId: 'a', kind: 'system_design' }, { featureId: 'b', kind: 'feature' }, { featureId: 'b', kind: 'system_design' }])
    expect(pagesOfBranch([])).toEqual([])
  })

  test('of a feature that somebody wrote by hand meanwhile only the design is left', () => {
    expect(pagesOfBranch(['a', 'b'], { pages: new Set(['a']), designs: new Set(['b']) }).map((p) => `${p.featureId} ${p.kind}`)).toEqual(['a system_design', 'b feature'])
  })

  test('what is written whole is not left; a page with titles that are missing is', () => {
    const pages = pagesOfBranch(['a', 'b'])
    const left = pagesLeft(pages, [{ featureId: 'a', kind: 'feature', isWhole: true }, { featureId: 'a', kind: 'system_design', isWhole: false }, { featureId: 'x', kind: 'feature', isWhole: true }])
    expect(left.map((p) => `${p.featureId} ${p.kind}`)).toEqual(['a system_design', 'b feature', 'b system_design'])
    expect(pagesLeft(pages, pages.map((p) => ({ ...p, isWhole: true })))).toEqual([])
  })
})

describe('what comes after an answer (WHL-3)', () => {
  const after = (over: Partial<AnswerEnd>) => afterAnswer({ error: null, began: true, brought: 0, left: 3, tries: 0, ...over })

  test('with nothing left the branch is done, however the answer ended', () => {
    for (const error of [null, 'timeout', 'cost_limit', 'turn_failed', 'lost']) {
      expect(after({ error, left: 0, brought: 1, tries: 2 })).toEqual({ state: 'done', tries: 0, lastError: null, goesOn: false, isFailure: false })
    }
  })

  test('an answer that wrote something is followed by the next one, and the tries begin again', () => {
    for (const error of [null, 'timeout', 'cost_limit', 'context_full', 'lost']) {
      expect(after({ error, brought: 1, tries: 2 })).toEqual({ state: 'waiting', tries: 0, lastError: null, goesOn: true, isFailure: false })
    }
    expect(after({ error: 'turn_failed', brought: 1 })).toMatchObject({ state: 'waiting', lastError: 'turn_failed', goesOn: true, isFailure: false })
  })

  test('three answers that brought nothing are the end of a branch, with the reason of the last', () => {
    expect(after({ error: 'timeout' })).toEqual({ state: 'waiting', tries: 1, lastError: 'timeout', goesOn: false, isFailure: true })
    expect(after({ tries: 1 })).toMatchObject({ state: 'waiting', tries: 2, lastError: 'no_documents' })
    expect(after({ error: 'cost_limit', tries: 2 })).toMatchObject({ state: 'failed', tries: 3, lastError: 'cost_limit' })
    expect(after({ error: 'code_unavailable', began: false, tries: 2 })).toMatchObject({ state: 'failed', lastError: 'code_unavailable' })
  })

  test('a service that is away is no try of a branch', () => {
    for (const error of ['runner_unavailable', 'limit_reached', 'plan_limit']) expect(after({ error, tries: 2, began: false })).toEqual({ state: 'waiting', tries: 2, lastError: error, goesOn: false, isFailure: true })
    // the model never answered: it is overloaded, or away
    expect(after({ error: 'turn_failed', began: false, tries: 2 })).toMatchObject({ state: 'waiting', tries: 2, isFailure: true })
    expect(after({ error: 'turn_failed', began: true, tries: 2 })).toMatchObject({ state: 'failed' })
  })

  test('a server that was started again says nothing at all', () => {
    expect(after({ error: 'lost', tries: 1 })).toEqual({ state: 'waiting', tries: 1, lastError: 'lost', goesOn: false, isFailure: false })
  })
})

describe('how many branches work at the same time (WHL-3)', () => {
  test('six, or what the plan lets run, or what the admins set, and it says which', () => {
    expect(branchesAtOnce({ plan: null, own: null })).toEqual({ now: 6, most: 6, why: null })
    expect(branchesAtOnce({ plan: 20, own: 10 })).toEqual({ now: 6, most: 6, why: null })
    expect(branchesAtOnce({ plan: 2, own: null })).toEqual({ now: 2, most: 6, why: 'plan' })
    expect(branchesAtOnce({ plan: 5, own: 3 })).toEqual({ now: 3, most: 6, why: 'organisation' })
    expect(branchesAtOnce({ plan: 3, own: 3 })).toMatchObject({ now: 3, why: 'plan' })
    // two work in one workspace, as in a run without a tree
    expect(branchesAtOnce({ plan: 1, own: null })).toMatchObject({ now: 2, why: 'plan' })
    expect(branchesAtOnce({ plan: 0, own: 1 })).toMatchObject({ now: 1, why: 'organisation' })
  })
})

describe('what an answer may cost (WHL-3)', () => {
  const money = (over: Partial<MoneyLeft> = {}): MoneyLeft => ({ budgetUsd: 10, spentUsd: 0, reservedUsd: 0, dayLeftUsd: 100, pageUsd: null, ...over })

  test('the budget is shared among those that begin, and a part of it is kept back', () => {
    expect(budgetLeft(money())).toBe(9.7)
    expect(shareOf(money(), 6, 5)).toBeCloseTo(9.7 / 6, 5)
    expect(shareOf(money(), 1, 5)).toBe(5)
    expect(shareOf(money({ budgetUsd: 1000 }), 6, 5)).toBe(5)
  })

  test('six that begin one after the other never get more than the budget has', () => {
    for (const budgetUsd of [0.3, 1, 2, 7, 40]) {
      let reservedUsd = 0
      let began = 0
      for (let left = 6; left > 0; left--) {
        const share = shareOf(money({ budgetUsd, reservedUsd }), left, 5)
        if (share === null) break
        reservedUsd += share
        began++
      }
      expect(reservedUsd).toBeLessThanOrEqual(budgetUsd * 0.97 + 1e-5)
      expect(began).toBeGreaterThanOrEqual(Math.min(6, Math.floor((budgetUsd * 0.97) / 0.1)))
    }
  })

  test('three percent of a limit are kept back, since an answer ends after the step that passed its money', () => {
    expect([keptBack(100), keptBack(1)]).toEqual([3, 0.03])
  })

  test('a branch with a limit of its own is spent when less is left than any answer needs; one without a limit never is', () => {
    const spent = (maxCostUsd: number | null, costUsd: number) => isBranchSpent({ maxCostUsd, costUsd })
    expect([spent(null, 1_000), spent(1, 0), spent(1, 0.95), spent(1, 0.96), spent(1, 1.2)]).toEqual([false, false, false, true, true])
  })

  test('with less than a page costs nothing begins', () => {
    expect(shareOf(money({ spentUsd: 9.65 }), 1, 5)).toBeNull()
    expect(shareOf(money({ spentUsd: 9, pageUsd: 0.9 }), 1, 5)).toBeNull()
    expect(shareOf(money({ spentUsd: 9, pageUsd: 0.6 }), 6, 5)).toBe(0.7)
    // an installation that lets an answer cost less than that means it
    expect(shareOf(money(), 3, 0.04)).toBe(0.04)
  })

  test('what is left of the day counts as the budget does', () => {
    expect(shareOf(money({ dayLeftUsd: 1.2 }), 6, 5)).toBe(0.2)
    expect(shareOf(money({ dayLeftUsd: 0.05 }), 1, 5)).toBeNull()
  })

  test('an answer needs what a page cost until now, but never more than it may cost', () => {
    expect(leastOf(null, 5)).toBe(0.1)
    expect(leastOf(0.01, 5)).toBe(0.05)
    expect(leastOf(0.4, 5)).toBe(0.4)
    expect(leastOf(9, 5)).toBe(5)
  })

  test('DGN-3: one that writes pages of the design reads first, so it needs what such answers cost in this run, and more than one that reached its limit had', () => {
    const least = (done: number[], cut: number[] = [], page: number | null = 0.07) => leastForPages({ done, cut }, page)
    expect([least([]), least([], [], null)]).toEqual([0.14, 0.2])
    expect(least([0.1, 0.2])).toBe(0.225)
    // the run over the shop: two of them began with 0.0876 and 0.078, and brought nothing
    expect(least([0.1389, 0.1406], [0.0987])).toBeCloseTo(0.2096, 4)
    expect(least([], [0.0987])).toBeCloseTo(0.148, 3)
    expect(least([0.1], [0.3])).toBe(0.45)
    // while others work, it waits for the money that they leave
    expect(shareOf(money({ spentUsd: 9.4, reservedUsd: 0.1, pageUsd: least([0.1389, 0.1406]) }), 3, 5)).toBeNull()
    expect(shareOf(money({ spentUsd: 9.4, pageUsd: least([0.1389, 0.1406]) }), 3, 5)).toBe(0.3)
  })
})
