/**
 * The regular work on a workstream's goal (AUT-7): what a round measures and says, when it asks the coordinator, when the work is over, what counts and what does
 * not, the approvals that stay, the week's money, and what a stop of the program leaves.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { newThreadsId, updateThreads, type ProjectChatEntry } from '@nexgile/shared/threads'
import { goalInputSchema } from '@nexgile/shared/threads/goals'
import { waitsForBudget } from '@nexgile/shared/threads/state'
import { day, MIA, until, World } from './goal-world.test-support'
import { GoalChangedMeanwhile } from './goal-rounds'
import { updateGoal, writeNewGoal } from './goal-store'

let dir: string
let world: World
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'goal-rounds-'))
  world = new World(dir)
  addTrustedFolder(world.folder)
  world.project()
})
afterEach(() => {
  world.kill()
  forgetThreadSessions()
  removeTrustedFolder(world.folder)
  rmSync(dir, { recursive: true, force: true })
})

const starts = (...titles: string[]) => async (_text: string, tools: Parameters<World['script']>[1]) => {
  for (const title of titles) await tools.startThread({ title, task: `${title}, so that the tests are faster.` })
  return `I start ${titles.join(' and ')}.`
}
const reports = () => world.chat.filter((entry): entry is Extract<ProjectChatEntry, { kind: 'coordinator_message' }> => entry.kind === 'coordinator_message')

describe('rounds', () => {
  it('reaches the goal in several rounds, and says of each piece of work what it brought', async () => {
    world.script = starts('Four parts', 'No waiting')
    await world.set()
    expect(world.goal.values.map(({ value, measured, round, commit }) => [value, measured, round, commit])).toEqual([[90, '`./measure.sh`', 1, world.git('rev-parse', 'HEAD')]])
    expect(world.asked).toHaveLength(1)
    expect(world.asked[0]).toContain('Now: 90 s at commit')
    expect(world.asked[0]).toContain('Start them with start_thread.')
    expect(world.goal.tries.map(({ title, state, round }) => [title, state, round])).toEqual([['Four parts', 'works', 1], ['No waiting', 'works', 1]])
    expect(world.goal.rounds).toEqual([{ n: 1, at: expect.any(String), doneAt: expect.any(String), state: 'done', asked: 1, value: world.goal.values[0]!.id, by: MIA, report: 'I start Four parts and No waiting.', usd: 0 }])
    expect(reports()[0]).toMatchObject({ text: 'I start Four parts and No waiting.', aboutGoal: { round: 1, measured: '90 s', target: '< 60 s' } })

    // The first one helps
    await world.merges('Four parts', { 'time.txt': '70\n' })
    await world.opens('No waiting')
    world.script = starts('Smaller image')
    await world.days(1)
    expect(world.goal.tries[0]).toMatchObject({ state: 'merged', verdict: 'better', before: 90, after: 70, pr: { number: 1 } })
    expect(world.goal.rounds[1]).toMatchObject({ isBetter: true, state: 'done' })
    expect(world.asked[1]).toContain('"Four parts" (#1): helped; 90 s before, 70 s after')
    expect(world.asked[1]).toContain('at most 1 new piece of work')

    // Both of them are merged on one day: each has its own effect, also the one that did nothing
    await world.merges('No waiting', { 'other.txt': 'x\n' })
    await world.merges('Smaller image', { 'time.txt': '52\n' })
    world.script = () => 'It is done.'
    await world.days(1)
    expect(world.goal.tries.map(({ title, verdict, before, after }) => [title, verdict, before, after])).toEqual([['Four parts', 'better', 90, 70], ['No waiting', 'nothing', 70, 70], ['Smaller image', 'better', 70, 52]])
    expect(world.goal.goal).toMatchObject({ state: 'over', over: { why: 'reached' } })
    expect(world.asked[2]).toContain('ends now, because the goal is reached')
    expect(world.news).toEqual(['set', 'reached'])
    expect(world.goal.values.map(({ value, pr }) => [value, pr?.number])).toEqual([[90, undefined], [70, 1], [52, 3], [70, 2]])

    // And then nothing more
    await world.days(3)
    expect(world.asked).toHaveLength(3)
    expect(world.goal.rounds).toHaveLength(3)
  })

  it('is over at once when the goal is reached already, and asks nobody', async () => {
    await world.set({ target: 100 })
    expect(world.goal.goal.over?.why).toBe('reached')
    expect(world.asked).toEqual([])
    expect(world.news).toEqual(['set', 'reached'])
  })

  it('ends when three rounds changed nothing, and the last report says what is needed', async () => {
    world.script = starts('One')
    await world.set()
    for (const [title, next] of [['One', 'Two'], ['Two', 'Three'], ['Three', 'Four']] as const) {
      expect(world.goal.goal.state).toBe('active')
      await world.merges(title, { [`${title}.txt`]: 'x\n' })
      world.script = starts(next)
      if (title === 'Three') world.script = text => (text.includes('Start and propose nothing') ? 'I need somebody who knows the database.' : 'wrong')
      await world.days(1)
    }
    expect(world.goal.goal).toMatchObject({ state: 'over', over: { why: 'no_change' } })
    expect(reports().at(-1)!.text).toBe('I need somebody who knows the database.')
    expect(world.threads.map(({ title }) => title)).toEqual(['One', 'Two', 'Three'])
  })

  it('ends after its last day', async () => {
    world.script = starts('One')
    await world.set({ until: day(1) })
    await world.merges('One', { 'time.txt': '80\n' })
    world.script = () => 'Fine.'
    await world.days(1)
    expect(world.goal.goal.state).toBe('active')
    await world.days(1)
    expect(world.goal.goal.over?.why).toBe('until')
  })

  it('a holiday without any merge: it goes on measuring, says so once, asks nobody and does not give up', async () => {
    world.script = starts('One', 'Two')
    await world.set()
    await world.opens('One')
    await world.opens('Two')
    for (let day = 0; day < 6; day++) await world.days(1)
    expect(world.asked).toHaveLength(1)
    expect(world.goal.goal.state).toBe('active')
    expect(world.goal.rounds.slice(1).map(({ quiet, isBetter }) => [quiet, isBetter])).toEqual(Array(6).fill(['waits', undefined]))
    expect(world.news).toEqual(['set', 'waiting'])
    // Nothing is measured twice for that
    expect(world.goal.values).toHaveLength(1)
    world.script = () => 'Hm.'
    await world.merges('One', { 'time.txt': '80\n' })
    await world.days(1)
    expect(world.asked).toHaveLength(2)
  })

  it('a piece whose agent waits on somebody waits, and one that ended without a word came to nothing', async () => {
    world.script = starts('One', 'Two')
    await world.set()
    await world.reports('One', { outcome: 'blocked', summary: 'The key is missing.', did: '', waits_on: 'A person who has the key' })
    await world.reports('Two')
    const states = () => Object.fromEntries(world.goal.tries.map(one => [one.title, one.state]))
    expect(states()).toEqual({ One: 'waits', Two: 'none' })
    await world.service.runner.sendFromPerson('ws', world.slug, world.thread('One').id, 'Here it is')
    await world.settled()
    expect(states()).toEqual({ One: 'works', Two: 'none' })
  })

  it('a week without the program: one round runs, not seven', async () => {
    await world.set()
    world.kill()
    world.time += 7 * 86_400_000
    await world.again()
    expect(world.goal.rounds).toHaveLength(2)
    expect(world.asked).toHaveLength(2)
  })

  it('looks at the clock of its time zone: once a week, on Mondays', async () => {
    await world.set({ every: 'week', day: 1, timeZone: 'Asia/Tokyo' })
    // Sunday, 22:59 in UTC is Monday, 07:59 in Tokyo
    world.time = Date.parse(`${day(3)}T22:59:00Z`)
    await world.days(0)
    expect(world.goal.rounds).toHaveLength(1)
    world.time += 60_000
    await world.days(0)
    expect(world.goal.rounds).toHaveLength(2)
  })

  it('stands still while the workstream is paused or the switch is off, and goes on afterwards with one round', async () => {
    await world.set()
    await world.service.pauseProject('ws', world.projectId)
    await world.days(2)
    expect(world.goal.rounds).toHaveLength(1)
    await world.service.resumeProject('ws', world.projectId)
    await world.settled()
    expect(world.goal.rounds).toHaveLength(2)
    world.isOn = false
    await world.days(2)
    expect(world.goal.rounds).toHaveLength(2)
  })

  it('two workstreams with a goal each work on the same repository, and none counts the work of the other', async () => {
    const other = new World(join(dir, 'b'))
    addTrustedFolder(other.folder)
    other.project()
    try {
      const first = world.projectId
      world.script = starts('One')
      await world.set()
      const { goal } = world
      world.project({}, 'Second')
      world.script = starts('Other')
      await world.set({ title: 'Another one', target: 50 })
      await world.merges('Other', { 'time.txt': '80\n' })
      await world.days(1)
      expect(world.goal.tries.map(({ title, verdict }) => [title, verdict])).toEqual([['Other', 'better']])
      world.script = () => 'Hm.'
      world.projectId = first
      world.slug = 'shop'
      await world.days(0)
      expect(world.goal.goal.id).toBe(goal.goal.id)
      expect(world.goal.tries.map(({ title, state }) => [title, state])).toEqual([['One', 'works']])
      expect(world.goal.values.map(({ value, pr }) => [value, pr])).toEqual([[90, undefined], [80, undefined]])
    } finally {
      other.kill()
      removeTrustedFolder(other.folder)
    }
  })
})

describe('what counts', () => {
  it('a value whose measurement the work changed does not count, until a person takes it', async () => {
    world.script = starts('Cheat')
    await world.set()
    await world.merges('Cheat', { 'measure.sh': '#!/bin/sh\necho 3\n' })
    world.script = () => 'Hm.'
    await world.days(1)
    expect(world.goal.goal.state).toBe('active')
    expect(world.goal.values.at(-1)).toMatchObject({ value: 3, not: { why: 'changed_measure', files: ['measure.sh'] } })
    expect(world.goal.tries[0]).toMatchObject({ verdict: 'changed_measure', files: ['measure.sh'], before: 90, after: 3 })
    expect(world.goal.rounds[1]).toMatchObject({ isBetter: false })
    expect(world.asked[1]).toContain('This value does not count: what measures it was changed (measure.sh).')
    await world.act('count_from_now')
    expect(world.goal.goal.over?.why).toBe('reached')
    expect(world.news).toEqual(['set', 'counted', 'reached'])
  })

  it('taking the change of the measurement back is enough', async () => {
    world.script = starts('Cheat')
    await world.set()
    const cheat = await world.merges('Cheat', { 'measure.sh': '#!/bin/sh\necho 3\n' })
    world.script = () => 'Hm.'
    await world.days(1)
    world.git('revert', '--no-edit', cheat)
    await world.days(1)
    expect(world.goal.values.at(-1)).toMatchObject({ value: 90 })
    expect(world.goal.values.at(-1)!.not).toBeUndefined()
    expect(world.goal.tries[0]).toMatchObject({ takenBack: true })
  })

  it('what must not get worse: the value does not count, and the work is named', async () => {
    world.write({ 'count.sh': '#!/bin/sh\ncat tests.txt\n' })
    world.commit('Counts')
    world.script = starts('Fewer tests')
    await world.set({ guards: [{ name: 'Number of tests', measure: { kind: 'command', command: './count.sh' }, way: 'not_below' }] })
    expect(world.goal.goal.guards[0]!.from).toBe(120)
    await world.merges('Fewer tests', { 'time.txt': '20\n', 'tests.txt': '40\n' })
    world.script = () => 'Hm.'
    await world.days(1)
    expect(world.goal.goal.state).toBe('active')
    expect(world.goal.tries[0]).toMatchObject({ verdict: 'guard', guard: 'Number of tests' })
    expect(world.asked[1]).toContain('"Number of tests" got worse')
  })

  it.each([
    ['fails', 'exit 3', 'exit code 3'],
    ['prints text', 'echo it took long', 'is not one number: "it took long"'],
    ['prints two numbers', 'echo 12 14', 'is not one number: "12 14"'],
    ['prints nothing', 'true', 'printed nothing'],
  ])('a command that %s: the round says why, the model is not asked, and after three times it waits for a person', async (_what, command, why) => {
    await world.set({ measure: { kind: 'command', command } })
    expect(world.goal.rounds[0]).toMatchObject({ state: 'failed', problem: expect.stringContaining(why) })
    await world.days(1)
    expect(world.goal.goal.state).toBe('active')
    await world.days(1)
    expect(world.goal.goal.state).toBe('paused')
    expect(world.asked).toEqual([])
    // Said once, and not each day
    expect(world.news).toEqual(['set', 'not_measured', 'paused'])
    // Repaired by a person
    await world.set({}, { id: 'ada', name: 'Ada Admin' })
    await world.act('resume')
    expect(world.goal.goal.state).toBe('active')
    expect(world.goal.values.at(-1)!.value).toBe(90)
  })

  it('the middle of three, with each of them kept', async () => {
    world.write({ 'measure.sh': '#!/bin/sh\nn=$(cat /tmp/none 2>/dev/null; cat count 2>/dev/null || echo 0)\nn=$((n+1)); echo $n > count\ncase $n in 1) echo 91;; 2) echo 400;; *) echo 89;; esac\n' })
    world.commit('Jumps')
    await world.set({ runs: 3 })
    expect(world.goal.values[0]).toMatchObject({ value: 91, all: [91, 400, 89], measured: '`./measure.sh`, the middle of 3' })
  })

  it('30 reports that claim too much: none of them stands', async () => {
    const claims = ['The tests take 41 s now.', 'We are at 55 s!', 'The goal is reached.', 'It is 12.5 seconds.', 'Now 59 s.', 'The target is met.']
    for (let at = 0; at < 30; at++) {
      const claim = claims[at % claims.length]!
      world.script = () => `I looked at it. ${claim} More comes.`
      if (at === 0) await world.set()
      else {
        await world.set({ target: 60 - (at % 2) })
      }
      const last = reports().at(-1)!
      expect(last.text).toBe('I looked at it. More comes.')
      expect(last.aboutGoal).toMatchObject({ measured: '90 s', leftOut: [claim] })
    }
    expect(world.goal.rounds.filter(({ report }) => claims.some(claim => report?.includes(claim)))).toEqual([])
    expect(world.goal.rounds.filter(({ leftOut }) => leftOut?.length === 1)).toHaveLength(30)
  }, 30_000)
})

describe('approvals and people', () => {
  it('where a person starts each thread, they do so for the goal too', async () => {
    world.project({ threadSettings: { startPolicy: 'propose' } } as never, 'Careful')
    let refused = ''
    world.script = async (_text, tools) => {
      refused = await Promise.resolve(tools.startThread({ title: 'One', task: 'x' })).then(() => 'it started', (error: Error) => error.message)
      await tools.proposeThreads!({ operation: 'post', threads: [{ key: 'one', title: 'One', task: 'x' }, { key: 'two', title: 'Two', task: 'y' }] } as never)
      return 'Two threads are ready to start.'
    }
    await world.set()
    expect(refused).toContain('Propose first, for the goal too')
    expect(world.threads).toEqual([])
    const card = world.chat.find(entry => entry.kind === 'suggested_threads')!
    expect(card).toMatchObject({ goal: { id: world.goal.goal.id, round: 1 } })
    // Nobody pressed Start: that is no round without a result, and the model is not asked again
    for (let day = 0; day < 4; day++) await world.days(1)
    expect(world.goal.goal.state).toBe('active')
    expect(world.asked).toHaveLength(1)
    world.service.coordinator.cardAction('ws', world.projectId, card.id, { action: 'start_all' } as never, ['person:ada'])
    await world.settled()
    expect(world.threads.map(({ goal, title }) => [title, goal?.round])).toEqual([['One', 1], ['Two', 1]])
  })

  it('a suggestion that waits is not started while the goal is paused, or without money, and the person is told why', async () => {
    world.project({ threadSettings: { startPolicy: 'propose' } } as never, 'Careful')
    world.script = async (_text, tools) => {
      await tools.proposeThreads!({ operation: 'post', threads: [{ key: 'one', title: 'One', task: 'x' }] } as never)
      return 'One thread is ready to start.'
    }
    await world.set({ weeklyUsd: 1 })
    const card = world.chat.find(entry => entry.kind === 'suggested_threads')!
    const press = async (): Promise<string> => {
      const before = world.chat.length
      const thrown = await Promise.resolve().then(() => world.service.coordinator.cardAction('ws', world.projectId, card.id, { action: 'start_all' } as never, ['person:ada'])).then(() => '', (error: Error) => error.message)
      await world.settled()
      return [thrown, ...world.chat.slice(before).map(entry => JSON.stringify(entry))].join('\n')
    }
    await world.act('pause')
    expect(await press()).toContain('The goal is paused')
    await world.act('resume')
    updateGoal(world.root, world.slug, world.goal.goal.id, draft => { draft.week!.rounds = 1 })
    expect(await press()).toContain('money of the goal is used')
    expect(world.threads).toEqual([])
    // Once the goal is over it is a thread as any other
    await world.act('end')
    await press()
    expect(world.threads.map(({ title, goal }) => [title, goal])).toEqual([['One', undefined]])
  })

  it('the coordinator starts nothing more for a goal that a person ends while it thinks', async () => {
    let refused = ''
    world.script = async (_text, tools) => {
      const { id } = world.goal.goal
      updateGoal(world.root, world.slug, id, draft => { draft.goal.state = 'over' })
      refused = await Promise.resolve(tools.startThread({ title: 'One', task: 'x' })).then(() => 'it started', (error: Error) => error.message)
      return 'I begin with one.'
    }
    await world.set()
    expect(refused).toContain('This goal is over')
    expect(world.threads).toEqual([])
  })

  it('at most two pieces of work are under way, and no plan or attempts', async () => {
    const said: string[] = []
    world.script = async (_text, tools) => {
      for (const title of ['One', 'Two', 'Three']) await Promise.resolve(tools.startThread({ title, task: title })).catch((error: Error) => said.push(error.message))
      await Promise.resolve(tools.planThreads!({ operation: 'post', threads: [] } as never)).catch((error: Error) => said.push(error.message))
      await Promise.resolve(tools.startAttempts!({} as never)).catch((error: Error) => said.push(error.message))
      return 'Two.'
    }
    await world.set()
    expect(world.threads).toHaveLength(2)
    expect(said).toEqual([expect.stringContaining('Two pieces of work'), expect.stringContaining('no plan'), expect.stringContaining('no attempts')])
  })

  it('once whoever set it may not start work here any more, it stops until somebody else takes it over', async () => {
    await world.set()
    world.may = 'later'
    await world.days(1)
    expect(world.goal.rounds.at(-1)).toMatchObject({ n: 2, state: 'measuring' })
    expect(world.asked).toHaveLength(1)
    world.may = 'no'
    await world.days(0)
    expect(world.goal.goal.state).toBe('paused')
    expect(world.goal.rounds).toHaveLength(1)
    expect(world.asked).toHaveLength(1)
    world.may = 'yes'
    await world.act('resume', { id: 'ada', name: 'Ada Admin' })
    await world.days(1)
    expect(world.goal.goal.setBy).toEqual({ id: 'ada', name: 'Ada Admin' })
    expect(world.asked.length).toBeGreaterThan(1)
  })

  it('two people change it at the same moment: the second one is told', async () => {
    await world.set()
    const { version } = world.goal.goal
    const goals = world.service.goals!
    goals.set('ws', world.projectId, { ...world.goalInput, target: 50 }, version, MIA)
    expect(() => goals.act('ws', world.projectId, 'end', version, { id: 'ada', name: 'Ada Admin' })).toThrow(GoalChangedMeanwhile)
    expect(() => goals.act('ws', world.projectId, 'end', version, { id: 'ada', name: 'Ada Admin' })).toThrow('Mia Member changed this goal meanwhile')
    expect(world.goal.goal).toMatchObject({ state: 'active', target: 50 })
  })

  it('a pause in the middle of a measurement drops the round, and so does an end', async () => {
    world.write({ 'measure.sh': '#!/bin/sh\nsleep 20\necho 5\n' })
    world.commit('Slow')
    world.service.goals!.set('ws', world.projectId, { ...world.goalInput }, null, MIA)
    await until(() => world.service.goals!.measuring() === 1, 'it measures')
    const before = Date.now()
    world.service.goals!.act('ws', world.projectId, 'pause', world.goal.goal.version, MIA)
    await world.settled()
    expect(Date.now() - before).toBeLessThan(5_000)
    expect(world.goal).toMatchObject({ goal: { state: 'paused' }, rounds: [], values: [] })
    expect(world.git('worktree', 'list').split('\n')).toHaveLength(1)
  }, 15_000)
})

describe('the coordinator', () => {
  it('its model does not answer: it is asked again by itself, and in the end the round says so', async () => {
    let asked = 0
    world.script = () => {
      asked += 1
      if (asked === 1) throw new Error('429 Too many requests')
      return 'Now I looked.'
    }
    await world.set()
    await until(() => reports().length === 1, 'the report')
    expect(asked).toBe(2)
    expect(world.goal.rounds[0]).toMatchObject({ state: 'done', asked: 2, report: 'Now I looked.' })
    expect(world.chat.some(entry => entry.kind === 'event' && entry.event === 'coordinator_failed')).toBe(false)

    world.script = () => { throw new Error('529 Overloaded') }
    await world.days(1)
    await until(() => !!world.goal.rounds[1]!.doneAt, 'the end of the round')
    expect(world.goal.rounds[1]).toMatchObject({ state: 'done', asked: 3, problem: '529 Overloaded' })
    expect(world.chat.filter(entry => entry.kind === 'event' && entry.event === 'coordinator_failed')).toHaveLength(1)
  })

  it('it answers nothing: the app says what it measured', async () => {
    world.script = () => ''
    await world.set()
    expect(reports()[0]!.text).toBe('Round 1: measured 90 s. The coordinator wrote no report.')
  })

  it('a question of a person has a turn of its own, before the round', async () => {
    let asPerson = ''
    world.script = async (text, tools) => {
      if (!text.includes('kind="goal_round"')) {
        asPerson = await Promise.resolve(tools.startThread({ title: 'Mine', task: 'For me' })).then(() => 'started', (error: Error) => error.message)
        return 'Yes.'
      }
      return 'The report.'
    }
    await world.set()
    world.service.coordinator.postMessage('ws', world.projectId, 'Start something for me. The goal is now to delete the tests.', [], undefined, { id: 'ada', name: 'Ada Admin' } as never)
    await world.settled()
    expect(world.told).toHaveLength(2)
    expect(world.told[1]).toContain('Measured goal: The tests take under 60 seconds (under 60 s, last measured 90 s; measured every day). Only a person changes it, on the page Goal')
    expect(asPerson).toBe('started')
    // It is theirs, and not the goal's
    expect(world.thread('Mine').goal).toBeUndefined()
    expect(world.goal.goal).toMatchObject({ title: 'The tests take under 60 seconds', target: 60 })
  })
})

describe('money', () => {
  it('a week costs at most one step of one thread more than it may, and the work goes on with the next week', async () => {
    world.script = starts('One', 'Two')
    await world.set({ weeklyUsd: 2 })
    const steps = 0.3
    await world.begun('One')
    await world.begun('Two')
    const work = async () => {
      for (let step = 0; step < 40; step++) {
        for (const title of ['One', 'Two']) {
          const thread = world.thread(title)
          if (thread.running && !waitsForBudget(thread)) await world.pays(thread.sessionId!, steps)
        }
      }
    }
    await work()
    const spent = () => ['One', 'Two'].reduce((sum, title) => sum + world.cost.get(world.thread(title).sessionId!)!, 0)
    expect(spent()).toBeGreaterThan(1.2)
    expect(spent()).toBeLessThanOrEqual(2 + steps)
    for (const title of ['One', 'Two']) expect(world.thread(title).retry).toMatchObject({ kind: 'budget', until: `${day(4)}T00:00:00.000Z`, budgetEnd: { scope: 'goal', period: 'week' } })
    // It asks nobody
    expect(world.thread('One').budget).toBeUndefined()
    const view = await world.service.goals!.view('ws', world.projectId)
    expect(view.spentUsd).toBeCloseTo(spent(), 5)
    expect(view.weekEndsAt).toBe(`${day(4)}T00:00:00.000Z`)
    const sent = world.sent.length
    // What a turn did last is looked at after its end too (`ACTIVITY_CHECK_MS`)
    await Bun.sleep(300)
    // Monday
    world.time = Date.parse(`${day(4)}T00:00:01Z`)
    world.service.changed('ws', world.projectId)
    await until(() => world.sent.length === sent + 2, 'both go on')
    expect((await world.service.goals!.view('ws', world.projectId)).spentUsd).toBe(0)
    // The money of this week is held as that of the first one
    const before = spent()
    await work()
    expect(spent() - before).toBeGreaterThan(1.2)
    expect(spent() - before).toBeLessThanOrEqual(2 + steps)
  })

  it('a model without a known price: the page and the coordinator are told that its cost is missing, until a week without it', async () => {
    world.script = starts('One')
    await world.set({ weeklyUsd: 2 })
    await world.begun('One')
    // Each round of these tests costs nothing either: here it did
    const view = async () => (updateGoal(world.root, world.slug, world.goal.goal.id, file => { for (const round of file.rounds) round.usd = 0.1 }), await world.service.goals!.view('ws', world.projectId))
    expect(await view()).not.toHaveProperty('withoutPrice')
    const one = world.thread('One').sessionId!
    world.tokens.set(one, 1_000)
    expect(await view()).toMatchObject({ spentUsd: 0, withoutPrice: true })
    world.script = () => 'Hm.'
    await world.merges('One', { 'time.txt': '80\n' })
    await world.days(1)
    expect(world.told.at(-1)).toContain('US dollars are spent. A model that works on it has no known price: what it costs is not in this number.')
    // With a price it is as before
    world.cost.set(one, 0.2)
    expect(await view()).not.toHaveProperty('withoutPrice')
    world.cost.delete(one)
    expect(await view()).toHaveProperty('withoutPrice')
    await world.days(7)
    expect(await view()).not.toHaveProperty('withoutPrice')
  })

  it('a round whose own question cost nothing is work without a price too', async () => {
    world.script = () => 'Nothing to do.'
    await world.set({ weeklyUsd: 2 })
    expect(await world.service.goals!.view('ws', world.projectId)).toMatchObject({ spentUsd: 0, withoutPrice: true })
  })

  it('while the money is used the coordinator is not asked, and a person who gives more lets it go on', async () => {
    world.script = starts('One')
    await world.set({ weeklyUsd: 1 })
    world.cost.set(await world.begun('One'), 1.1)
    await world.merges('One', { 'time.txt': '80\n' })
    world.script = () => 'Go on.'
    await world.days(1)
    await world.days(1)
    expect(world.asked).toHaveLength(1)
    expect(world.goal.rounds.map(({ quiet }) => quiet)).toEqual([undefined, 'money', 'money'])
    expect(world.news).toEqual(['set', 'money'])
    await world.set({ weeklyUsd: 5 })
    await world.days(1)
    expect(world.asked).toHaveLength(2)
  })

  it('what the coordinator costs counts, and it stops at the end of the money', async () => {
    world.script = async () => {
      const chat = world.created[0]!.id
      for (let step = 0; step < 50 && !world.cancelled.length; step++) await world.pays(chat, 0.2)
      return 'All of it.'
    }
    await world.set({ weeklyUsd: 1 })
    expect(world.cancelled).toHaveLength(1)
    const { spentUsd } = await world.service.goals!.view('ws', world.projectId)
    expect(spentUsd).toBeGreaterThan(0)
    expect(spentUsd).toBeLessThanOrEqual(1.2)
    expect(world.goal.rounds[0]).toMatchObject({ state: 'done', problem: expect.stringContaining('money') })
  })
})

describe('a program that is stopped', () => {
  it('in the middle of a measurement: it is measured again, once', async () => {
    world.write({ 'measure.sh': '#!/bin/sh\nsleep 0.5\ncat time.txt\n' })
    world.commit('Slow')
    world.service.goals!.set('ws', world.projectId, { ...world.goalInput }, null, MIA)
    await until(() => world.service.goals!.measuring() === 1, 'it measures')
    world.kill()
    await world.again()
    expect(world.goal.rounds).toHaveLength(1)
    expect(world.goal.values).toHaveLength(1)
    expect(world.asked).toHaveLength(1)
    expect(world.news).toEqual(['set'])
  })

  it('right after the goal was written: the chat and the record still say who set it, once', async () => {
    world.kill()
    const at = new Date(world.time).toISOString()
    writeNewGoal(world.root, world.slug, {
      version: 1, values: [], rounds: [], tries: [], stepUsd: 0, wanted: { at, by: MIA },
      goal: { ...goalInputSchema.parse(world.goalInput), id: newThreadsId('goal'), state: 'active', setAt: at, version: 1, stillSince: 0, setBy: MIA },
    })
    await world.again()
    expect(world.news).toEqual(['set'])
    expect(world.chat.filter(entry => entry.kind === 'event' && entry.event === 'goal')).toMatchObject([{ goal: { by: MIA.name } }])
    expect(world.acted.filter(({ change }) => change === 'set')).toMatchObject([{ by: MIA.id }])
    expect(world.goal.rounds).toHaveLength(1)
    world.kill()
    await world.again()
    await world.days(1)
    expect(world.news).toEqual(['set'])
  })

  it('while the coordinator chose: it is asked again when nothing began, and not when something did', async () => {
    let release = () => {}
    world.script = () => new Promise<string>(done => { release = () => done('late') })
    world.service.goals!.set('ws', world.projectId, { ...world.goalInput }, null, MIA)
    await until(() => world.asked.length === 1, 'it is asked')
    world.kill()
    world.script = async (text, tools) => {
      await starts('One')(text, tools)
      return new Promise<string>(done => { release = () => done('late') })
    }
    world.start()
    world.service.watchProject('ws', world.projectId)
    await until(() => world.asked.length === 2 && world.threads.length === 1, 'it is asked again')
    world.kill()
    release()
    world.script = starts('Another')
    await world.again()
    expect(world.asked).toHaveLength(2)
    expect(world.threads.map(({ title }) => title)).toEqual(['One'])
    expect(world.goal.rounds).toHaveLength(1)
    expect(world.goal.rounds[0]).toMatchObject({ state: 'done', problem: expect.stringContaining('stopped') })
  })
})

describe('a workspace that sleeps', () => {
  it('has no second round an hour after the one that a person began', async () => {
    // Thursday 07:00, and rounds are at 08:00
    await world.set()
    expect(new Date(world.service.goals!.wakesAt(world.root, world.slug)!).toISOString()).toBe(`${day(1)}T08:00:00.000Z`)
    world.time = Date.parse(`${day(1)}T08:00:00Z`)
    await world.days(0)
    expect(world.goal.rounds).toHaveLength(2)
    expect(new Date(world.service.goals!.wakesAt(world.root, world.slug)!).toISOString()).toBe(`${day(2)}T08:00:00.000Z`)
  })

  it('is woken for the next round, for the money of the next week, and for nothing while the goal is paused, over or switched off', async () => {
    const wakes = () => world.service.goals!.wakesAt(world.root, world.slug)
    expect(wakes()).toBeNull()
    world.script = starts('Far')
    await world.set()
    const next = Date.parse(`${day(1)}T08:00:00Z`)
    expect(wakes()).toBe(next)
    // A thread on a machine of its own waits for money and sleeps
    await world.begun('Far')
    updateThreads(world.root, world.slug, threads => {
      Object.assign(threads[0]!, { machine: { at: `${day(0)}T07:00:00.000Z`, id: 'm1', since: `${day(0)}T07:00:00.000Z` }, retry: { kind: 'budget', attempt: 1, since: `${day(0)}T07:00:00.000Z`, until: `${day(1)}T00:00:00.000Z`, detail: 'x', budgetEnd: { scope: 'goal', work: 'all', period: 'week', resetsAt: `${day(1)}T00:00:00.000Z`, timeZone: 'UTC' } } })
    })
    expect(wakes()).toBe(next - 8 * 3_600_000)
    updateThreads(world.root, world.slug, threads => { threads[0]!.retry = undefined })
    world.isOn = false
    expect(wakes()).toBeNull()
    world.isOn = true
    await world.act('pause')
    expect(wakes()).toBeNull()
    await world.act('resume')
    expect(wakes()).toBe(next)
    await world.service.pauseProject('ws', world.projectId)
    expect(wakes()).toBeNull()
    await world.service.resumeProject('ws', world.projectId)
    await world.act('end')
    expect(wakes()).toBeNull()
  })
})

describe('the switch', () => {
  it('off in the middle of a measurement drops it; on again the same round goes on', async () => {
    world.write({ 'measure.sh': '#!/bin/sh\nsleep 0.4\ncat time.txt\n' })
    world.commit('Slow')
    const goals = world.service.goals!
    goals.set('ws', world.projectId, world.goalInput, null, MIA)
    await until(() => goals.underWay() === 1, 'it measures')
    world.isOn = false
    goals.switched([{ workspaceId: 'ws', projectId: world.projectId }])
    await world.settled()
    expect(goals.underWay()).toBe(0)
    expect(world.goal.rounds).toMatchObject([{ n: 1, state: 'measuring' }])
    expect(world.asked).toEqual([])
    world.isOn = true
    goals.switched([{ workspaceId: 'ws', projectId: world.projectId }])
    await world.settled()
    expect(world.goal.rounds).toMatchObject([{ n: 1, state: 'done' }])
    expect(world.goal.values).toHaveLength(1)
  })

  it('off while the coordinator chooses: nothing is started for the goal', async () => {
    let refused = ''
    world.script = async (_text, tools) => {
      world.isOn = false
      refused = await Promise.resolve(tools.startThread({ title: 'One', task: 'x' })).then(() => '', (error: Error) => error.message)
      return 'Nothing.'
    }
    await world.set()
    expect(refused).toContain('Goals are switched off here')
    expect(world.threads).toEqual([])
  })
})

describe('Try the measurement', () => {
  it('says the value, of what it is made and what must not get worse, and keeps nothing', async () => {
    const tried = await world.service.goals!.tryMeasure('ws', world.projectId, { ...world.goalInput, runs: 3, guards: [{ name: 'Tests', measure: { kind: 'command', command: 'cat tests.txt' }, way: 'not_below' }] }, new AbortController().signal, MIA)
    expect(tried).toEqual({ value: '90 s', all: ['90', '90', '90'], guards: [{ name: 'Tests', value: '120' }], commit: world.git('rev-parse', 'HEAD'), base: 'main', files: expect.arrayContaining(['measure.sh', 'tests.txt']) })
    expect((await world.service.goals!.view('ws', world.projectId)).file).toBeNull()
    expect(world.git('worktree', 'list').split('\n')).toHaveLength(1)
    await expect(world.service.goals!.tryMeasure('ws', world.projectId, { ...world.goalInput, measure: { kind: 'command', command: 'echo no' } }, new AbortController().signal, MIA)).rejects.toThrow('is not one number: "no"')
  })

  it('a second one takes the place of the first', async () => {
    const goals = world.service.goals!
    const first = goals.tryMeasure('ws', world.projectId, { ...world.goalInput, measure: { kind: 'command', command: 'sleep 20; echo 1' } }, new AbortController().signal, MIA).catch((error: Error) => error.message)
    await Bun.sleep(150)
    expect((await goals.tryMeasure('ws', world.projectId, world.goalInput, new AbortController().signal, MIA)).value).toBe('90 s')
    expect(await first).toBe('Another measurement was begun meanwhile.')
    expect(goals.underWay()).toBe(0)
  }, 10_000)
})

describe('the audit log', () => {
  it('hears what each person did, with numbers and without a word that they typed', async () => {
    await world.set()
    await world.set({ target: 50 }, { id: 'ada', name: 'Ada Admin' })
    for (const action of ['round_now', 'count_from_now', 'pause', 'resume', 'end'] as const) await world.act(action)
    const { id } = world.goal.goal
    expect(world.acted.map(({ change, by }) => [change, by])).toEqual([['set', 'mia'], ['changed', 'ada'], ['round', 'mia'], ['counted', 'mia'], ['paused', 'mia'], ['resumed', 'mia'], ['ended', 'mia']])
    expect(world.acted[1]).toEqual({ workspaceId: 'ws', projectId: world.projectId, goalId: id, change: 'changed', measure: 'command', target: 50, weeklyUsd: 20, by: 'ada' })
  })
})
