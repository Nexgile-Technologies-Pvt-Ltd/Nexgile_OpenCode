/** RPO-7.3: the page's address, its filters, times and amounts in words, and creating the documents of an area one after another. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, RECOVERY_AREA_STATES, RECOVERY_ERRORS, RECOVERY_LEFT_OUT_REASONS, RECOVERY_PAUSES, RECOVERY_REFUSALS, RECOVERY_RUN_STATES, type RecoveryDocument, type RecoveryRun } from '@nexgile/platform-client'
import { en, i18n } from '../../__tests__/fixtures'
import { EDDIE, OLIVIA, uid } from '../../parity/__tests__/fixtures'
import { amountOf, AREA_FILTERS, AREA_STATE_KEYS, areaErrorKey, areasOf, canJoin, chosenAfter, chosenFirst, commitKey, createdHere, createDocuments, createProblem, documentKey, endedWithoutReason, fewerAtOnce, isAsPressed, FILTER_KEYS, isComparing, kept, lastStopped, leftOutWords, namesLostRun, openedRun, PAUSE_KEYS, readProgress, readRecoveryQuery, recoveryProblem, recoverySearch, REPOSITORY_ERROR_KEYS, RUN_STATE_KEYS, shownAreas, stopWords, timeWords, tookWords, versionsSeen, waitsForReview, wholeOf, withoutPrice, type CreateResult } from '../model'
import { area, BANK, document, done, run } from './fixtures'

const refused = (code: string, status = 409, details: Record<string, unknown> = {}) => new PlatformApiError({ code, status, message: 'for the log', details, requestId: 'r' } as never)

test('a plan that was discarded hides no run that did something', () => {
  const [gone, did, old] = [run({ id: uid(3), state: 'stopped', startedAt: null }), run({ id: uid(2), state: 'stopped' }), run({ id: uid(1), state: 'done' })]
  expect(openedRun([gone, did, old])).toBe(did.id)
  expect(openedRun([run({ id: uid(4), state: 'planned', startedAt: null }), gone, did])).toBe(uid(4))
  expect(openedRun([gone])).toBe(gone.id)
  expect(openedRun([])).toBeNull()
})

test('what was pressed is so already after a colleague pressed the same, and not after they pressed something else', () => {
  const [going, paused, stopped, ended, planned] = [run({ state: 'running' }), run({ state: 'paused' }), run({ state: 'stopped' }), run({ state: 'done' }), run({ state: 'planned', startedAt: null })]
  const so = (press: Parameters<typeof isAsPressed>[1]) => [going, paused, stopped, ended, planned].map((now) => isAsPressed(now!, press))
  expect(so('pause')).toEqual([false, true, false, false, false])
  expect(so('goOn')).toEqual([true, false, false, false, true])
  expect(so('start')).toEqual([true, false, false, false, false])
  // a run that came to its end was not stopped
  expect(so('stop')).toEqual([false, false, true, false, false])
})

test('that fewer agents write at once than could is said only while somebody waits for that (WLK-1)', () => {
  const of = (waiting: number, running: number, state: RecoveryRun['state'] = 'running') => fewerAtOnce({ state, atOnce: { now: 3, most: 6, why: 'plan' }, areas: { waiting, running, done: 4, failed: 0, left_out: 0 } })
  expect([of(1, 3), of(4, 0), of(40, 3)]).toEqual(['plan', 'plan', 'plan'])
  // one feature, or the last ones: nobody waits for a place
  expect([of(0, 1), of(0, 3), of(1, 2), of(0, 0), of(4, 3, 'paused')]).toEqual([null, null, null, null, null])
  expect(fewerAtOnce({ state: 'running', atOnce: { now: 6, most: 6, why: null }, areas: { waiting: 9, running: 6, done: 0, failed: 0, left_out: 0 } })).toBeNull()
})

test('the reading says how much is read, and once the tree is made how much of it is compared (WLK-1)', () => {
  const words = (reading: NonNullable<RecoveryRun['reading']>) => {
    const { done: read, of: parts, label, text } = readProgress(reading)
    return [en(label), en(text, { count: parts, read, parts })]
  }
  expect(words({ step: 'parts', parts: 2, read: 1 })).toEqual(['How much is read', '1 of 2 parts read.'])
  expect(words({ step: 'tree', parts: 2, read: 2 })).toEqual(['How much is read', '2 of 2 parts read.'])
  expect(words({ step: 'tree', parts: 2, read: 2, compared: { done: 0, of: 9 } })).toEqual(['How much is compared', '0 of 9 groups of features compared.'])
  expect(words({ step: 'tree', parts: 2, read: 2, compared: { done: 1, of: 1 } })).toEqual(['How much is compared', '1 of 1 group of features compared.'])
})

describe('the address', () => {
  test('#2231: a link that was cut off names no run, and is not answered with the newest one', () => {
    expect(['', '?run=', `?run=${uid(1)}`, `?run=${uid(1).toUpperCase()}&show=failed`].map(namesLostRun)).toEqual([false, false, false, false])
    expect([`?run=${uid(1)}x`, `?run=${uid(1).slice(0, -3)}`, '?run=%20', '?run=1&plan=new'].map(namesLostRun)).toEqual([true, true, true, true])
  })
  test('names the run, the filter and the repository, and keeps what is not its own', () => {
    expect(readRecoveryQuery('')).toEqual({ run: null, show: 'all', repository: null, owner: null, rules: null })
    expect(readRecoveryQuery(`?run=${uid(1).toUpperCase()}&show=failed&repository=${uid(2)}`)).toEqual({ run: uid(1), show: 'failed', repository: uid(2), owner: null, rules: null })
    for (const bad of ['?run=../x&show=nothing&repository=1', '?run=&show=&repository=&owner=', '?run=%F0%9F%8E%81']) expect(readRecoveryQuery(bad)).toEqual({ run: null, show: 'all', repository: null, owner: null, rules: null })
    expect(recoverySearch({ run: uid(1), show: 'review', repository: null }, '?chat=abc')).toBe(`?chat=abc&run=${uid(1)}&show=review`)
    expect(recoverySearch({ show: 'all' }, '?show=failed')).toBe('')
    // RPO-12: an owner is a name with any characters in it
    for (const owner of ['@acme/billing', 'a+b&c@a.test', '-', '@Ünï/🎁']) expect(readRecoveryQuery(recoverySearch({ owner })).owner).toBe(owner)
    expect(readRecoveryQuery('?owner=%20').owner).toBeNull()
    expect(readRecoveryQuery(`?owner=${'x'.repeat(400)}`).owner).toHaveLength(255)
    for (const show of AREA_FILTERS) expect(readRecoveryQuery(recoverySearch({ show })).show).toBe(show)
  })
})

describe('words', () => {
  test('every state, pause, filter, reason and error has its sentence', () => {
    const keys = [...RECOVERY_RUN_STATES.map((s) => RUN_STATE_KEYS[s]), ...RECOVERY_PAUSES.map((p) => PAUSE_KEYS[p]), ...RECOVERY_AREA_STATES.map((s) => AREA_STATE_KEYS[s]), ...AREA_FILTERS.map((f) => FILTER_KEYS[f]), ...RECOVERY_ERRORS.map((e) => REPOSITORY_ERROR_KEYS[e]), ...['timeout', 'cost_limit', 'lost', 'no_documents', 'tools_unreachable', 'code_unavailable', 'repository_removed', 'canceled', 'turn_failed', 'constructor'].map((code) => areaErrorKey(code))]
    for (const key of keys) expect([key, i18n.exists(key)]).toEqual([key, true])
    for (const reason of RECOVERY_LEFT_OUT_REASONS) {
      const { key, values } = leftOutWords({ reason, files: 1234 })
      expect(en(key, values)).toContain('1,234')
      expect(en(key, values)).not.toMatch(/\{\{|specs\./)
    }
  })

  test('one file of tests is one', () => {
    const said = (files: number) => { const { key, values } = leftOutWords({ reason: 'tests', files }); return en(key, values) }
    expect(said(1)).toBe('1 file of tests and what belongs to them')
    expect(said(2)).toBe('2 files of tests and what belongs to them')
  })

  test('the time that is left, in a unit that says something', () => {
    const said = (lowMinutes: number, highMinutes: number) => {
      const w = timeWords({ lowMinutes, highMinutes })
      return en(w.key, { count: w.high, low: w.low, high: w.high })
    }
    expect(said(0, 1)).toBe('Up to 1 minute')
    expect(said(3, 8)).toBe('3 to 8 minutes')
    expect(said(5, 5)).toBe('About 5 minutes')
    expect(said(22, 43)).toBe('20 to 45 minutes')
    expect(said(2, 45)).toBe('Up to 45 minutes')
    expect(said(60, 90)).toBe('60 to 90 minutes')
    expect(said(60, 91)).toBe('1 to 2 hours')
    expect(said(120, 120)).toBe('About 2 hours')
    expect(said(30, 300)).toBe('Up to 5 hours')
    expect(said(20 * 60, 36 * 60)).toBe('20 to 36 hours')
    expect(said(24 * 60, 50 * 60)).toBe('1 to 3 days')
    expect(said(100, 50 * 60)).toBe('Up to 3 days')
  })

  test('how long a run took', () => {
    const took = (minutes: number) => {
      const { key, count } = tookWords('2026-12-01T10:00:00.000Z', new Date(Date.parse('2026-12-01T10:00:00.000Z') + minutes * 60_000).toISOString())
      return en(key, { count, high: count })
    }
    expect([took(0), took(1), took(90), took(91), took(47 * 60), took(72 * 60)]).toEqual(['About 1 minute', 'About 1 minute', 'About 90 minutes', 'About 2 hours', 'About 47 hours', 'About 3 days'])
  })

  test('amounts and numbers as people type them', () => {
    expect(['120', ' 12.50 ', '12,5', '$ 40', '$0.99'].map(amountOf)).toEqual([120, 12.5, 12.5, 40, 0.99])
    for (const bad of ['', 'abc', '1.234,50', '1,000.00', '-5', '1e3', '12.345', '٣٤', '1 000', 'Infinity']) expect(amountOf(bad)).toBeNull()
    expect(['100', ' 20 ', '1.5', '-3', '', 'x'].map(wholeOf)).toEqual([100, 20, null, null, null, null])
  })

  test('each refusal has its sentence, and says whether the page is behind', () => {
    for (const reason of RECOVERY_REFUSALS) expect(i18n.exists(recoveryProblem(refused('conflict', 409, { reason })).key)).toBe(true)
    expect(recoveryProblem(refused('conflict', 409, { reason: 'recovery_state' }))).toMatchObject({ key: 'specs.recovery.errors.state', stale: true })
    expect(recoveryProblem(refused('conflict', 409, { reason: 'recovery_no_budget' })).stale).toBeUndefined()
    expect(recoveryProblem(refused('version_conflict'))).toMatchObject({ key: 'specs.recovery.errors.changed', stale: true })
    expect(recoveryProblem(refused('agent_not_ready')).key).toBe('specs.recovery.errors.agentNotReady')
    expect(recoveryProblem(refused('not_found', 404))).toMatchObject({ key: 'specs.recovery.errors.gone', stale: true })
    expect(recoveryProblem(refused('feature_disabled', 403)).stale).toBe(true)
    expect(recoveryProblem(refused('unavailable', 503)).retryable).toBe(true)
  })

  test('a project that is full says of what', () => {
    expect(createProblem(refused('limit_reached', 422, { limit: 'features_per_project', max: 1_000 }))).toEqual({ key: 'specs.recovery.errors.tooManyFeatures', values: { max: '1,000' } })
    expect(createProblem(refused('limit_reached', 422, { limit: 'design_documents_per_project', max: 1_000 })).key).toBe('specs.recovery.errors.tooManyDesigns')
    for (const error of [refused('limit_reached', 422, { limit: 'documents_per_day', max: 5 }), refused('limit_reached', 422), refused('forbidden', 403)]) expect(i18n.exists(createProblem(error).key)).toBe(true)
    expect(createProblem(refused('forbidden', 403)).key).toBe('specs.agent.chat.errors.applyForbidden')
  })
})

describe('ending a run', () => {
  test('WHL-7: the button and its question speak of the same thing: what is read, the tree, the plan, or the run', () => {
    const said = (o: Partial<RecoveryRun>) => {
      const { title, text, save } = stopWords({ ...run(), startedAt: null, ...o })
      return [i18n.t(save), i18n.t(title), i18n.t(text).includes('Nothing was written yet')]
    }
    expect(said({ state: 'reading' })).toEqual(['Stop reading', 'Stop reading?', true])
    expect(said({ state: 'planned', treeVersion: 2 })).toEqual(['Discard this tree', 'Discard this tree?', true])
    // a run whose tree somebody waits for, and one that was planned by folders
    expect(said({ state: 'paused', treeVersion: 2 })).toEqual(['Discard this tree', 'Discard this tree?', true])
    for (const state of ['planning', 'planned'] as const) expect(said({ state })).toEqual(['Discard the plan', 'Discard this plan?', false])
    expect(said({ state: 'running', startedAt: '2026-12-30T10:00:00.000Z', treeVersion: 2 })).toEqual(['Stop the run', 'End this run?', false])
    expect(stopWords({ ...run(), kind: 'check', state: 'planned', startedAt: null }).text).not.toBe(stopWords({ ...run(), state: 'planned', startedAt: null }).text)
  })
})

describe('the areas', () => {
  test('one that nobody read yet was planned at a commit, not read', () => {
    expect(en(commitKey(area(1)), { sha: 'aaaaaaa' })).toBe('Planned at aaaaaaa.')
    expect(en(commitKey(done(1)), { sha: 'aaaaaaa' })).toBe('Read at aaaaaaa.')
  })

  const areas = [done(1), done(2, { created: 2 }), area(3, { state: 'running', documents: 1 }), area(4, { repository: BANK }), area(5, { state: 'failed', documents: 1, repository: BANK }), area(6, { state: 'left_out' })]
  const shown = (show: (typeof AREA_FILTERS)[number], repository: string | null = null, state: 'running' | 'stopped' = 'running') => shownAreas({ state }, areas, { show, repository, owner: null }).map((a) => a.position)

  test('are filtered by state, by what is to look at, and by repository', () => {
    expect(AREA_FILTERS.map((f) => shown(f))).toEqual([[1, 2, 3, 4, 5, 6], [1, 5], [3], [4], [1, 2], [5], [6]])
    expect(shown('all', BANK.id)).toEqual([4, 5])
    expect(shown('review', BANK.id)).toEqual([5])
    // once a run ended, what a stopped area proposed can be looked at too
    expect(shown('review', null, 'stopped')).toEqual([1, 3, 5])
    expect(waitsForReview({ state: 'running' }, areas[2]!)).toBe(false)
  })

  test('two become one only in one repository, before the agent starts them, and with few enough files', () => {
    const all = [area(1), area(2), area(3, { repository: BANK }), area(4, { state: 'running' }), area(5, { files: 281 }), area(6, { files: 280 }), done(7), area(8, { state: 'left_out' })]
    expect(canJoin(all[0]!, all).map((a) => a.position)).toEqual([2, 6, 8])
    // a repository that was disconnected has no id any more, so its name counts too
    const gone = (n: number, fullName: string) => area(n, { repository: { id: null, fullName } })
    expect(canJoin(gone(1, 'a/x'), [gone(1, 'a/x'), gone(2, 'a/y'), gone(3, 'a/x')]).map((a) => a.position)).toEqual([3])
    // DGN-2: a page of the design has no files, and is no part of an area
    const page = area(4, { files: 0, page: { kind: 'part', name: 'billing-part', documentId: null, suggested: 0 } })
    expect(canJoin(area(1), [area(1), area(2), page]).map((a) => a.position)).toEqual([2])
    const made = { ...page, page: { ...page.page!, documentId: uid(9) } }
    expect([kept([page], [page])[0] === page, kept([page], [made])[0] === made]).toEqual([true, true])
  })

  test('that did not change stay the same objects, so that their rows are not drawn again', () => {
    const before = [area(1), area(2), area(3), done(4)]
    const now = kept(before, [area(1), area(2, { version: 2 }), area(3, { position: 4 }), done(4, { created: 1 }), area(5)])
    expect(now.map((a, i) => a === before[i])).toEqual([true, false, false, false, false])
    expect(kept(null, before)).toEqual(before)
    expect(kept(before, [])).toEqual([])
  })

  test('the numbers of a run', () => {
    expect(areasOf(run())).toBe(6)
    expect(isComparing(run())).toBe(false)
    const last = { waiting: 0, running: 0, done: 5, failed: 1, left_out: 1 }
    expect(isComparing(run({ areas: last }))).toBe(true)
    expect(isComparing(run({ areas: last, state: 'done' }))).toBe(false)
    expect([withoutPrice(run()), withoutPrice(run({ spentUsd: 0 })), withoutPrice(run({ spentUsd: 0, areas: { ...last, done: 0 } }))]).toEqual([false, true, false])
  })

  test('a dialog changes the areas its person saw, not what somebody else made of them while it was open; once they were told, those of now', () => {
    const seen = versionsSeen([area(1, { version: 4 }), area(2, { version: 1 })])
    const now = [area(1, { version: 5 }), area(2, { version: 1 }), area(3, { version: 7 })]
    // the third was read after the dialog opened
    expect(now.map(seen.of)).toEqual([4, 1, 7])
    seen.forget()
    expect(now.map(seen.of)).toEqual([5, 1, 7])
  })
})

describe('creating the documents of an area', () => {
  const docs = [document(1), document(2, { parent: 'feature-1' }), document(3)]
  const keys = docs.map(documentKey)
  const none = { onStep() {} }

  test('ticks what is not there, is theirs, and is not the same as another', () => {
    const all = [document(1), document(2, { created: true }), document(3, { sameAs: 'Billing' }), document(4, { chatOf: OLIVIA }), document(5, { chatId: null, chatOf: null }), document(6, { kind: 'system_design', name: 'feature-1' })]
    expect(chosenFirst(all, EDDIE.id)).toEqual([all[0]!, all[5]!].map(documentKey))
    expect(chosenFirst(all, OLIVIA.id)).toEqual([documentKey(all[3]!)])
  })

  test('one whose rules are still checked is not ticked until they are; what somebody chose meanwhile stays', () => {
    const before = [document(1), document(2, { rulesOpen: 3 }), document(3, { rulesOpen: 1 }), document(4, { rulesOpen: 2 }), document(5)]
    const [one, two, three, four, five] = before.map(documentKey) as [string, string, string, string, string]
    expect(chosenFirst(before, EDDIE.id)).toEqual([one, five])
    // the fifth was unticked by hand, the fourth ticked and unticked; the second and the fourth are checked now
    const now = [document(1), document(2), document(3, { rulesOpen: 1 }), document(4), document(5)]
    expect([...chosenAfter(new Set([one]), new Set([five, four]), before, now, EDDIE.id)]).toEqual([one, two])
    // ticked while it was being checked: it stays, also after that
    expect([...chosenAfter(new Set([three]), new Set([three]), before, now, EDDIE.id)]).toEqual([three, two, four])
    // created by somebody else meanwhile
    expect([...chosenAfter(new Set([one]), new Set(), before, [document(1), document(2, { created: true })], EDDIE.id)]).toEqual([one])
  })

  test('one after another in their order, with a step after each', async () => {
    const calls: string[] = []
    const steps: number[] = []
    let running = 0
    const create = async (d: RecoveryDocument) => {
      expect(++running).toBe(1)
      calls.push(d.name)
      await Promise.resolve()
      running--
      return 0
    }
    expect(await createDocuments(docs, { create, onStep: (r) => steps.push(r.created.length) })).toEqual({ created: keys, refused: [], short: {} })
    expect(calls).toEqual(['feature-1', 'feature-2', 'feature-3'])
    expect(steps).toEqual([1, 2, 3])
  })

  test('QAL-1: one whose answer was lost counts once the list says that it is there; what somebody else created before does not', () => {
    const [first, second] = [keys[0]!, keys[1]!]
    const now = [document(1), document(2, { created: true }), document(3, { created: true })]
    expect(createdHere(now, new Set([first]), new Set([first, second]))).toBe(2)
    // it is not there: the answer that did not come was a refusal, or never reached the server
    expect(createdHere([document(1), document(2), document(3)], new Set([first]), new Set([first, second]))).toBe(1)
    // counted once, also when both say it
    expect(createdHere(now, new Set([first, second]), new Set([first, second]))).toBe(2)
    expect(createdHere(now, new Set(), new Set())).toBe(0)
  })

  test('one that is there already counts, a name in use is left out, and the others go on', async () => {
    const answers: Record<string, unknown> = { 'feature-1': refused('proposal_applied'), 'feature-2': refused('name_taken', 422) }
    expect(await createDocuments(docs, { ...none, create: async (d) => { if (answers[d.name]) throw answers[d.name]; return 0 } })).toEqual({ created: [keys[0]!, keys[2]!], refused: [keys[1]!], short: {} })
    // a system design whose file in the repository another document has already
    answers['feature-2'] = refused('export_path_taken')
    expect((await createDocuments(docs, { ...none, create: async (d) => { if (answers[d.name]) throw answers[d.name]; return 0 } })).refused).toEqual([keys[1]!])
  })

  test('anything else ends it with what is there until then', async () => {
    const steps: CreateResult[] = []
    const create = async (d: RecoveryDocument) => { if (d.name === 'feature-2') throw refused('forbidden', 403); return 0 }
    await expect(createDocuments(docs, { create, onStep: (r) => steps.push(r) })).rejects.toMatchObject({ code: 'forbidden' })
    expect(steps).toEqual([{ created: [keys[0]!], refused: [], short: {} }])
  })

  test('one that arrived without all of its text is created, and named with what is missing', async () => {
    const steps: CreateResult[] = []
    const result = await createDocuments(docs, { create: async (d) => (d.name === 'feature-2' ? 4 : 0), onStep: (r) => steps.push(r) })
    expect(result).toEqual({ created: keys, refused: [], short: { [keys[1]!]: 4 } })
    expect(steps.map((r) => r.short)).toEqual([{}, { [keys[1]!]: 4 }, { [keys[1]!]: 4 }])
  })

  test('a rate limit is waited out, but not forever', async () => {
    const waited: number[] = []
    let left = 2
    const wait = async (seconds: number) => void waited.push(seconds)
    const limited = () => new PlatformApiError({ code: 'rate_limited', status: 429, message: '', requestId: 'r', retryAfterSeconds: 7 } as never)
    expect((await createDocuments(docs, { ...none, wait, create: async () => { if (left-- > 0) throw limited(); return 0 } })).created).toEqual(keys)
    expect(waited).toHaveLength(2)
    waited.length = 0
    await expect(createDocuments(docs, { ...none, wait, create: async () => { throw limited() } })).rejects.toMatchObject({ code: 'rate_limited' })
    expect(waited).toHaveLength(5)
  })

  test('nothing more is created once the dialog is gone', async () => {
    let open = true
    const calls: string[] = []
    const result = await createDocuments(docs, { going: () => open, onStep: () => { throw new Error('nobody is there') }, create: async (d) => { calls.push(d.name); open = false; return 0 } })
    expect(calls).toEqual(['feature-1'])
    expect(result.created).toEqual([keys[0]!])
  })
})

test('of the areas whose agent stopped for no reason of its own, the last one', () => {
  const stopped = (n: number, hour: string | null, lastError: string | null = 'turn_failed') => area(n, { lastError, startedAt: hour && `2026-12-20T${hour}:00:00.000Z` })
  const [early, late] = [stopped(1, '08'), stopped(2, '10')]
  expect(lastStopped([early, late, stopped(3, '09'), stopped(4, '11', 'cost_limit'), stopped(5, null, null)])).toBe(late)
  expect(lastStopped([stopped(1, null)])?.position).toBe(1)
  expect([lastStopped([]), lastStopped([area(1), stopped(4, '11', 'timeout')])]).toEqual([null, null])
})

test('what the provider said may be why an area stopped, or why the reading before the areas did', () => {
  const failed = area(1, { lastError: 'turn_failed', startedAt: '2026-12-20T09:00:00.000Z' })
  const away = run({ state: 'paused', pause: 'agent_unavailable' })
  const ofRun = { errorCode: null, at: away.createdAt }
  expect(endedWithoutReason(run(), [failed])).toEqual({ errorCode: 'turn_failed', at: failed.startedAt })
  expect(endedWithoutReason(away, [failed])).toEqual({ errorCode: 'turn_failed', at: failed.startedAt })
  expect(endedWithoutReason(away, [])).toEqual(ofRun)
  expect(endedWithoutReason(run({ state: 'paused', pause: 'failures' }), [])).toEqual(ofRun)
  expect(endedWithoutReason(run({ state: 'reading', restsUntil: '2026-12-20T09:01:00.000Z' }), [])).toEqual(ofRun)
  // a person paused it, its money is used up, it works, or its areas say something else: that is reason enough
  for (const other of [run({ state: 'paused', pause: 'person' }), run({ state: 'paused', pause: 'budget' }), run(), run({ state: 'reading' })]) expect(endedWithoutReason(other, [])).toBeNull()
  expect(endedWithoutReason(away, [area(1, { lastError: 'timeout' })])).toBeNull()
})
