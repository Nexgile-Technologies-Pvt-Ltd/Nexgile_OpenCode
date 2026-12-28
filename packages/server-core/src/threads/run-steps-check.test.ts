/**
 * CWK-3: a second agent checks the change of a cloud run: when it is asked, what goes back to the builder and what the builder may answer,
 * when it ends, what it may cost, what the step says, and what the platform is told of what is left. The run is that of `run-steps.test.ts`.
 */
import { describe, expect, it } from 'bun:test'
import { getThreadReportCallbacks } from '@nexgile/shared/agent'
import { workItemThreadSteps } from '@nexgile/shared/threads/run-steps'
import type { StartWorkItemThreadRequest } from '@nexgile/shared/threads/work-items'
import { agent, chats, github, INPUT, PASS, service, settled, slug, start, states, step, thread, told, useRunOfSteps, write } from './__fixtures__/run-of-steps'
import type { Asked } from './threads.test-support'

useRunOfSteps()

describe('a second agent checks (CWK-3)', () => {
  const EMPTIED = { weight: 'stops', criterion: 2, file: 'src/basket.ts', line: 1, problem: 'The basket is emptied too early.', shows: 'The server answers 500: it is gone.', short: 'a failed merge emptied the basket' }
  const SMALL = { weight: 'should', file: 'src/basket.ts', line: 2, problem: 'A week is not named.' }
  const says = (...findings: object[]) => JSON.stringify({ tool: 'verdict', findings })
  /** Finds what is wrong as long as the change has it. */
  const honest = ({ prompt }: Asked) => (prompt.includes('+export const EMPTIES') ? says(EMPTIED) : says())
  const answering = (...answers: string[]) => {
    let n = 0
    chats.checker = () => answers[Math.min(n++, answers.length - 1)]!
  }
  const checkStart = (over: Partial<StartWorkItemThreadRequest> = {}) => start({ check: true, ...over })
  /** The run up to its build, with a mistake in it. */
  async function built(text = 'export const total = 2\nexport const EMPTIES = true\n'): Promise<void> {
    await checkStart()
    await agent.read()
    await agent.report('plan', 'done', 'BUILDER-SUMMARY of the plan', 'BUILDER-PLAN: empty it first')
    await agent.edit('src/basket.ts', text)
    write(thread().worktree!, '.nexgile/work/SHOP-2/plan.md', 'BUILDER-NOTE\n')
  }
  const publish = async () => {
    agent.commit('SHOP-2: keep it\n\nBUILDER-COMMIT: all is well')
    agent.push()
    agent.openPr()
    await agent.finish()
    await settled()
  }
  /** What the platform is told of what the checks left, and with it that the thread writes nothing into the pull request itself. */
  const left = () => {
    expect(github.body).toBe('Keeps the basket for a week.')
    return workItemThreadSteps(thread(), new Date())!.left
  }
  const tested = async () => {
    await agent.bash('bun test', PASS)
    return agent.report('tests')
  }

  it('its step stands after the build, the agent is told of it, and a run without it is as before', async () => {
    await checkStart()
    expect(states()).toEqual({ plan: 'running', build: 'waits', check: 'waits', tests: 'waits', pull_request: 'waits' })
    expect(chats.sent[0]!.text).toContain('plan, build, a check by a second agent, tests, pull request')
    expect(chats.sent[0]!.text).toContain('`answers`')
    await start({ input: { ...INPUT, item: { ...INPUT.item, runId: 'run_2' } } })
    expect(chats.sent[1]!.text).not.toContain('second agent')
  })

  it('a mistake is found, goes back marked as the checker\'s, is fixed, and a new checker finds nothing', async () => {
    chats.checker = honest
    chats.checkUsd = 0.05
    await built()
    const sentBack = await agent.report('build', 'done', 'BUILDER-SUMMARY of the build')
    expect(sentBack).toStartWith('Recorded: build is done. A second agent, which did not see how you built it, read your change (check 1 of 3).')
    expect(sentBack).toContain('1. stops: src/basket.ts:1 ("Done when" line 2): The basket is emptied too early.')
    expect(states()).toEqual({ plan: 'done', build: 'running', check: 'waits', tests: 'waits', pull_request: 'waits' })
    expect(step('check').numbers).toMatchObject({ rounds: 1, findings: 1, left: 1 })

    await agent.edit('src/basket.ts', 'export const total = 2\n')
    const clean = await agent.report('build')
    expect(clean).toContain('found nothing that stops it')
    expect(clean).toContain('Now run the tests')
    expect(states()).toMatchObject({ build: 'done', check: 'done', tests: 'running' })
    expect(step('check')).toMatchObject({ summary: 'Found that a failed merge emptied the basket. The builder fixed it, then nothing was found.', numbers: { rounds: 2, findings: 1, left: 0 } })
    expect(await tested()).toStartWith('Recorded: tests is done. Now commit')
    await publish()
    expect(states()).toEqual({ plan: 'done', build: 'done', check: 'done', tests: 'done', pull_request: 'done' })
    expect(left()).toEqual({ at: expect.any(String), lines: [] })
    // At most one report every two seconds; nothing of it before the thread has reported, for more may come of it until then
    while (!told.at(-1)!.left) await Bun.sleep(50)
    expect(told.at(-1)!.left).toEqual(left())
    // (its pull request may be looked for a moment longer)
    for (const steps of told) expect([steps.steps.some(row => row.step !== 'pull_request' && (row.state === 'waits' || row.state === 'running')) && !!steps.left, steps.left?.lines ?? []]).toEqual([false, []])
    expect(chats.asked).toHaveLength(2)

    // Not a word of the builder, in either: neither what it said nor what it noted
    for (const { prompt, systemPrompt } of chats.asked) {
      expect(prompt).toContain('1. A basket is there after six days')
      expect(prompt + systemPrompt).not.toContain('BUILDER-')
    }
    // the second does not know that there was a first
    expect(chats.asked[1]!.prompt).not.toContain('emptied too early')
    expect(chats.asked[0]).toMatchObject({ model: 'other', purpose: 'run-check' })
    // the cost is on the run and on its step
    await agent.bash('ls')
    expect(thread().runSteps!.checkSpentUsd).toBeCloseTo(0.1, 6)
    expect(thread().runSteps!.spentUsd).toBeCloseTo(0.1, 6)
    expect(step('check').costUsd).toBeCloseTo(0.1, 6)
  })

  it('after three rounds with findings the run goes on, and the pull request lists them for the person', async () => {
    answering(says(EMPTIED, SMALL))
    await built()
    for (let round = 1; round <= 2; round++) {
      expect(await agent.report('build')).toContain(`(check ${round} of 3)`)
      await agent.edit('src/basket.ts', `export const total = ${round + 2}\n`)
    }
    const last = await agent.report('build')
    expect(last).toContain('for the 3rd and last time')
    expect(last).toContain('Now run the tests')
    expect(states()).toMatchObject({ build: 'done', check: 'failed: findings_left', tests: 'running' })
    await agent.edit('src/basket.ts', 'export const total = 9\n')
    await agent.report('build')
    await tested()
    await publish()
    expect(chats.asked).toHaveLength(3)
    expect(states()).toMatchObject({ check: 'failed: findings_left', tests: 'done', pull_request: 'done' })
    expect(step('check').summary).toBe('Found that a failed merge emptied the basket. After 3 checks one finding is left for you.')
    expect(left()!.lines).toEqual([
      { weight: 'stops', criterion: 2, place: 'src/basket.ts:1', text: 'The basket is emptied too early. The server answers 500: it is gone.' },
      { weight: 'should', place: 'src/basket.ts:2', text: 'A week is not named.' },
      { weight: 'note', text: 'What was changed after the last check was not checked again: the run had no check left.' },
    ])
  })

  it('"not a problem because …" goes to the next checker as a claim, and nothing else of the builder', async () => {
    chats.checker = ({ prompt }) => (prompt.includes('<claim>not a problem because the caller keeps a copy</claim>') ? says() : says(EMPTIED))
    await built()
    await agent.report('build')
    expect(await agent.report('build')).toStartWith('Not recorded: nothing changed since the check')
    expect(await agent.report('build', 'done', 'x', undefined, [{ finding: 4, because: 'no' }])).toStartWith('Not recorded: each of `answers`')
    expect(chats.asked).toHaveLength(1)
    expect(await agent.report('build', 'done', 'BUILDER-SUMMARY', undefined, [{ finding: 1, because: 'not a problem because the caller keeps a copy' }])).toContain('found nothing that stops it')
    expect(chats.asked[1]!.prompt).toContain('a claim, not a fact')
    expect(chats.asked[1]!.prompt).not.toContain('BUILDER-')
    expect(step('check').summary).toBe('Found that a failed merge emptied the basket. The builder said why that is no problem, and the next check found nothing.')
    await tested()
    await publish()
    expect(left()!.lines).toMatchObject([{ weight: 'note', place: 'src/basket.ts:1', text: expect.stringContaining('The code was left as it is: not a problem because the caller keeps a copy') }])
  })

  it('what changes while the tests are put right is checked again when they pass, and sends the build back when it is wrong', async () => {
    chats.checker = honest
    await built('export const total = 2\n')
    await agent.report('build')
    await agent.edit('src/basket.ts', 'export const total = 3\nexport const EMPTIES = true\n')
    expect(await tested()).toContain('(check 2 of 3)')
    expect(states()).toMatchObject({ build: 'running', check: 'waits', tests: 'waits' })
    await agent.edit('src/basket.ts', 'export const total = 3\n')
    expect(await tested()).toContain('found nothing that stops it. Now commit')
    expect(states()).toMatchObject({ build: 'done', check: 'done', tests: 'done', pull_request: 'running' })
  })

  it('documents that change after the check are no reason to check again; the change of an agent that says nothing is checked at its end', async () => {
    chats.checker = honest
    await built('export const total = 2\n')
    await agent.report('build')
    await agent.edit('README.md', 'A week.\n')
    await tested()
    await publish()
    expect([chats.asked.length, step('check').state]).toEqual([1, 'done'])
  })

  it('an agent that never reports a step: its change is checked at its end, and it is sent back', async () => {
    chats.checker = honest
    await built()
    await agent.bash('bun test', PASS)
    agent.commit()
    agent.push()
    agent.openPr()
    const before = chats.sent.length
    await agent.finish()
    expect(chats.asked).toHaveLength(1)
    while (chats.sent.length === before) await Bun.sleep(5)
    expect(chats.sent).toHaveLength(before + 1)
    expect(chats.sent.at(-1)!.text).toContain('(check 1 of 3)')
    expect(thread().lastReport).toBeUndefined()
    expect(states()).toMatchObject({ build: 'running', check: 'waits', tests: 'waits' })
    await agent.edit('src/basket.ts', 'export const total = 2\n')
    await agent.bash('bun test', PASS)
    await publish()
    expect(chats.asked).toHaveLength(2)
    expect(thread().lastReport!.report.outcome).toBe('finished')
    expect(states()).toEqual({ plan: 'done', build: 'done', check: 'done', tests: 'done', pull_request: 'done' })
  })

  it('no usable answer twice: "not checked", never "all right", and the platform is told so', async () => {
    chats.checker = () => 'Looks good to me!'
    await built()
    expect(await agent.report('build')).toContain('could not check the change this time')
    expect(states()).toMatchObject({ check: 'not_possible: not_checked', tests: 'running' })
    await tested()
    await publish()
    expect(states()).toMatchObject({ check: 'not_possible: not_checked', tests: 'done', pull_request: 'done' })
    expect(step('check').summary).toBe('Not checked: the checker gave no answer.')
    expect(left()).toEqual({ at: expect.any(String), notChecked: 'no_answer', lines: [] })
  })

  it('no model can be asked (no key, its limit is used up): the run goes on, and says that nobody checked', async () => {
    chats.checker = () => { throw new Error('429 the limit is used up') }
    await built()
    await agent.report('build')
    await tested()
    await publish()
    expect(states()).toMatchObject({ build: 'done', check: 'not_possible: not_checked', tests: 'done', pull_request: 'done' })
    // asked again at the tests, and then no more
    expect(chats.asked).toHaveLength(4)
  })

  it('the budget is used up before the check: no request is made, and the first line of the pull request says so', async () => {
    chats.checker = honest
    await built()
    chats.spent = 5
    await agent.report('build')
    expect(chats.asked).toHaveLength(0)
    expect(states()).toMatchObject({ check: 'not_possible: check_budget' })
    chats.spent = 4.9
    chats.checkUsd = 0.05
    await tested()
    await publish()
    chats.spent = 0
    expect(chats.asked.length).toBeGreaterThan(0)
  })

  it('all checks together cost at most a quarter of the budget', async () => {
    chats.checkUsd = 0.5
    chats.checker = () => '{"tool": "grep", "pattern": "total"}'
    await built()
    await agent.report('build')
    await tested()
    await publish()
    // of 5 dollars: three requests, with the last the quarter is passed by no more than one request
    expect(chats.asked).toHaveLength(3)
    expect(thread().runSteps!.checkSpentUsd).toBe(1.5)
    expect(states()).toMatchObject({ check: 'not_possible: check_budget' })
    expect(left()).toMatchObject({ notChecked: 'budget', lines: [] })
    expect(thread().budget!.spentUsd).toBe(1.5)
  })

  it('stopped while the checker reads: the check ends, and nothing of it is written', async () => {
    let aborted = false
    chats.checker = ({ signal }) => new Promise((_, reject) => signal!.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) }, { once: true }))
    await built()
    const reporting = agent.report('build')
    while (chats.asked.length === 0) await Bun.sleep(5)
    expect(states()).toMatchObject({ build: 'done', check: 'running' })
    await service.runner.stop('ws', slug(), thread().id)
    expect(await reporting).toContain('was stopped')
    await settled()
    expect(aborted).toBe(true)
    expect(states()).toEqual({ plan: 'done', build: 'done', check: 'stopped', tests: 'waits', pull_request: 'waits' })
    expect(thread().runSteps!.check).toBeUndefined()
    expect(left()).toEqual({ at: expect.any(String), notChecked: 'ended', lines: [] })
  })

  it('stopped while the change is checked at the end of the thread: it is stopped, and not sent back', async () => {
    chats.checker = ({ signal }) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
    await built()
    agent.commit()
    const sent = () => chats.sent.filter(message => message.sessionId === 's1').length
    const before = sent()
    await getThreadReportCallbacks('s1')!.report({ outcome: 'finished', summary: 'x', did: 'x', assumed: [], could_not_reach: [], done_when: [] } as never)
    chats.end('s1')
    while (chats.asked.length === 0) await Bun.sleep(5)
    expect(thread().checking).toBe(true)
    await service.runner.stop('ws', slug(), thread().id)
    while (thread().checking) await Bun.sleep(5)
    await settled()
    expect(thread().lastReport!.report.outcome).toBe('stopped')
    expect(sent()).toBe(before)
    expect(states()).toMatchObject({ check: 'stopped' })
  })

  it('a change that somebody asks for is checked too, with their words, and its checks are counted anew', async () => {
    answering(says(EMPTIED), says(EMPTIED), says(EMPTIED), says())
    await built()
    for (let n = 0; n < 3; n++) {
      await agent.report('build')
      await agent.edit('src/basket.ts', `export const total = ${n + 5}\n`)
    }
    await tested()
    await publish()
    expect(left()!.lines[0]).toMatchObject({ weight: 'stops' })
    const result = await start({ check: true, change: { round: 2, text: 'Keep it for eight days', askedBy: 'Olivia Owner' } })
    expect(result).toMatchObject({ ok: true, round: 2 })
    expect(states()).toEqual({ build: 'running', check: 'waits', tests: 'waits', pull_request: 'waits' })
    expect(left()).toBeUndefined()
    expect(chats.sent.at(-1)!.note).toContain('build, a check by a second agent, tests and pull request')
    await agent.edit('src/basket.ts', 'export const days = 8\n')
    expect(await agent.report('build')).toContain('found nothing that stops it')
    expect(chats.asked.at(-1)!.prompt).toContain('- Keep it for eight days')
    await tested()
    agent.commit()
    agent.push()
    await agent.finish()
    await settled()
    expect(states()).toEqual({ build: 'done', check: 'done', tests: 'done', pull_request: 'done' })
    expect(left()!.lines).toEqual([])
  })

  it('the platform says it for each round: a change that it does not ask to check has no such step', async () => {
    chats.checker = () => says()
    await built()
    await agent.report('build')
    await tested()
    await publish()
    expect(await start({ change: { round: 2, text: 'Keep it for eight days', askedBy: 'Olivia Owner' } })).toMatchObject({ ok: true, round: 2 })
    expect(Object.keys(states())).toEqual(['build', 'tests', 'pull_request'])
    expect(chats.sent.at(-1)!.note).not.toContain('second agent')
    await agent.edit('src/basket.ts', 'export const total = 8\n')
    expect(await agent.report('build')).toContain('Now run the tests')
    expect(chats.asked).toHaveLength(1)
  })

  it('an item without "Done when" lines: the requirement is checked, and the step and what is left say that lines are missing', async () => {
    chats.checker = () => says()
    await start({ check: true, input: { ...INPUT, acceptance: [], specDocuments: [{ kind: 'requirements', markdown: '# Kept baskets\n\nFor a week.' }] } })
    await agent.read()
    await agent.report('plan')
    await agent.edit('src/basket.ts', 'export const total = 2\n')
    await agent.report('build')
    expect(chats.asked[0]!.prompt).toContain('<document name="requirements.md">\n# Kept baskets')
    expect(step('check').summary).toContain('The item has no "Done when" lines, so the requirement was checked.')
    await tested()
    await publish()
    expect(left()!.lines).toMatchObject([{ weight: 'note', text: expect.stringContaining('The item has no "Done when" lines.') }])
  })

  it('a build that changed nothing is checked by nobody', async () => {
    chats.checker = honest
    await checkStart()
    await agent.read()
    await agent.report('plan')
    await agent.report('build', 'not_possible', 'There is nothing to change.')
    await agent.finish()
    await settled()
    expect(chats.asked).toHaveLength(0)
    expect(states()).toMatchObject({ build: 'not_possible: nothing_changed', check: 'not_possible: nothing_changed' })
    // That nobody checked it says nothing: there is no change
    expect(left()).toEqual({ at: expect.any(String), lines: [] })
  })

  it('while the run goes on the platform is told the numbers of the check, and none of its findings but the summary', async () => {
    chats.checker = honest
    await built()
    await agent.report('build')
    await agent.edit('src/basket.ts', 'export const total = 2\n')
    await agent.report('build')
    const check = () => told.at(-1)?.steps.find(s => s.step === 'check')
    while (check()?.state !== 'done') await Bun.sleep(20)
    expect(check()).toMatchObject({ state: 'done', numbers: { rounds: 2, findings: 1, left: 0, files: 1, filesRead: 1 } })
    expect(JSON.stringify(told.at(-1))).not.toContain('emptied too early')
  })

  it('a builder that takes its whole change back after a finding has nothing left to check: the step says so, and the tests are next', async () => {
    chats.checker = honest
    await built()
    await agent.report('build')
    await agent.edit('src/basket.ts', 'export const total = 1\n')
    expect(await agent.report('build', 'not_possible', 'It was right as it was.')).toContain('Now run the tests')
    expect(states()).toMatchObject({ build: 'not_possible: nothing_changed', check: 'not_possible: nothing_changed', tests: 'running' })
    expect(chats.asked).toHaveLength(1)
  })

  describe('and another tries it out (CWK-4)', () => {
    const steps = () => service.runner.runSteps
    const held = (tree: string, result: 'holds' | 'does_not_hold' = 'holds') => ({
      summary: 'All of it holds.',
      tryOut: { at: new Date().toISOString(), state: 'tried' as const, kind: 'web' as const, lines: [{ line: 1, text: 'A basket is there after six days', result, sentence: 'Seen.', second: 3 }], extras: [], phone: true, tree },
    })
    const treeNow = () => service.runner.review.stateTree(thread().worktree!, 'test')
    const both = async () => {
      service.runner.tryOuts.available = () => true
      await built()
    }

    it('its step comes after the check and the tests, and what the check sends back is tested and tried again', async () => {
      chats.checker = () => says()
      await both()
      expect(states()).toEqual({ plan: 'done', build: 'running', check: 'waits', tests: 'waits', try: 'waits', pull_request: 'waits' })
      expect(chats.sent[0]!.text).toContain('plan, build, a check by a second agent, tests, a try in the running application, pull request')
      expect(await agent.report('build')).toContain('Now run the tests')
      expect(await tested()).toContain('Now call try_it_out')
      expect(states()).toMatchObject({ check: 'done', tests: 'done', try: 'running' })
      expect(await steps().tryBegins(thread().id, 'agent')).toBeUndefined()
      expect(await steps().tried(thread().id, held(await treeNow()))).toBeGreaterThan(0)
      expect(states()).toMatchObject({ try: 'done', pull_request: 'running' })
      // The builder goes on after it, and the next check finds something: nothing of what came after counts any more
      chats.checker = honest
      await agent.edit('src/basket.ts', 'export const total = 3\nexport const EMPTIES = true\n')
      await agent.bash('bun test', PASS)
      expect(await agent.report('tests')).toContain('read your change (check 2 of 3)')
      expect(states()).toMatchObject({ build: 'running', check: 'waits', tests: 'waits', try: 'waits', pull_request: 'waits' })
    })

    it('tried once more while the pull request is written: that waits, and goes on after it', async () => {
      chats.checker = () => says()
      await both()
      await agent.report('build')
      await tested()
      await steps().tryBegins(thread().id, 'agent')
      await steps().tried(thread().id, held(await treeNow()))
      expect(states()).toMatchObject({ try: 'done', pull_request: 'running' })
      expect(await steps().tryBegins(thread().id, 'agent')).toBeUndefined()
      expect(states()).toMatchObject({ try: 'running', pull_request: 'waits' })
      await steps().tried(thread().id, held(await treeNow()))
      expect(states()).toMatchObject({ try: 'done', pull_request: 'running' })
    })

    it('what does not hold is repaired, and what repaired it is checked again; what the application wrote itself is not', async () => {
      chats.checker = () => says()
      await both()
      await agent.report('build')
      await tested()
      await steps().tryBegins(thread().id, 'agent')
      const before = await treeNow()
      write(thread().worktree!, 'data/visits.db', 'one visit\n')
      await steps().tried(thread().id, { ...held(await treeNow()), before })
      expect(await agent.report('tests')).not.toContain('second agent')
      expect(chats.asked).toHaveLength(1)
      await steps().tryBegins(thread().id, 'agent')
      await steps().tried(thread().id, held(await treeNow(), 'does_not_hold'))
      expect(states()).toMatchObject({ build: 'running', check: 'waits', tests: 'waits', try: 'waits' })
      await agent.edit('src/basket.ts', 'export const total = 4\n')
      expect(await agent.report('build')).toContain('read the change and found nothing that stops it')
      expect(chats.asked).toHaveLength(2)
      expect(states()).toMatchObject({ build: 'done', check: 'done', tests: 'running', try: 'waits' })
    })

    it('a change that was checked as often as it may be keeps what was found while it is repaired', async () => {
      chats.checker = honest
      await both()
      for (const n of [1, 2, 3]) {
        await agent.edit('src/basket.ts', `export const total = ${n + 5}\nexport const EMPTIES = true\n`)
        await agent.report('build')
      }
      expect(states().check).toBe('failed: findings_left')
      await tested()
      await steps().tryBegins(thread().id, 'agent')
      await steps().tried(thread().id, held(await treeNow(), 'does_not_hold'))
      expect(states()).toMatchObject({ build: 'running', check: 'failed: findings_left', tests: 'waits', try: 'waits' })
      await agent.edit('src/basket.ts', 'export const total = 4\nexport const EMPTIES = true\n')
      expect(await agent.report('build')).toContain('Now run the tests')
      expect(chats.asked).toHaveLength(3)
    })

    // The builder goes on after its try, and its process ends while the second agent reads
    const breaksOff = async (text: string) => {
      chats.checker = () => says()
      await both()
      await agent.report('build')
      await tested()
      await steps().tryBegins(thread().id, 'agent')
      await steps().tried(thread().id, held(await treeNow()))
      chats.checker = ({ signal }) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
      await agent.edit('src/basket.ts', text)
      await agent.bash('bun test', PASS)
      const reporting = agent.report('build')
      while (chats.asked.length < 2) await Bun.sleep(5)
      steps().stopCheck(thread().id)
      await reporting
      expect(states()).toMatchObject({ build: 'done', check: 'running', tests: 'done' })
      chats.checker = honest
    }

    it('a check that broke off with the process of the agent that waited for it is made up for before anybody tries the change', async () => {
      await breaksOff('export const total = 5\n')
      expect(await steps().tryBegins(thread().id, 'agent')).toBeUndefined()
      expect(chats.asked).toHaveLength(3)
      expect(states()).toMatchObject({ build: 'done', check: 'done', tests: 'done', try: 'running' })
    })

    it('and what it finds goes back before anybody tries the change', async () => {
      await breaksOff('export const total = 3\nexport const EMPTIES = true\n')
      expect(await steps().tryBegins(thread().id, 'agent')).toContain('Not started. A second agent')
      expect(states()).toMatchObject({ build: 'running', check: 'waits', tests: 'waits', try: 'waits' })
    })

    it('stopped while that check reads: nobody tries the change', async () => {
      await breaksOff('export const total = 5\n')
      chats.checker = ({ signal }) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
      const trying = steps().tryBegins(thread().id, 'agent')
      while (chats.asked.length < 3) await Bun.sleep(5)
      await service.runner.stop('ws', slug(), thread().id)
      expect(await trying).toContain('Not started. The check was stopped')
      await settled()
      expect(states()).toMatchObject({ check: 'stopped', try: 'done' })
    })

    it('cannot begin while the second agent reads', async () => {
      let answer: ((text: string) => void) | undefined
      chats.checker = () => new Promise<string>(resolve => { answer = resolve })
      await both()
      const reporting = agent.report('build')
      while (!answer) await Bun.sleep(5)
      expect(await steps().tryBegins(thread().id, 'agent')).toContain('a second agent is reading your change')
      answer(says())
      expect(await reporting).toContain('found nothing that stops it')
      expect(states()).toMatchObject({ check: 'done', tests: 'running', try: 'waits' })
    })
  })
})
