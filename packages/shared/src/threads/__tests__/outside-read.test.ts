/**
 * DOR-2 (#2307): what somebody outside reads of a thread's chat: the words of people as they wrote them, the answers of the agent, and
 * nothing of what the app told the agent in between.
 */
import { describe, expect, it } from 'bun:test'
import { outsideAddedToTask, outsideHeldWords, outsideMessageText, outsideThreadTask } from '../outside.ts'
import {
  OUTSIDE_READ_PAGE_CHARS,
  OUTSIDE_READ_TEXT_MAX,
  outsideMessagePage,
  outsideThreadMessages,
  readReadOutside,
  type ChatMessage,
  type OutsideThreadMessage,
} from '../outside-read.ts'
import { RESUME_TEXT_STARTS } from '../lifecycle.ts'
import { THREAD_PR_INSTRUCTIONS, threadPrInstruction } from '../pull-requests.ts'

const EDDIE = { id: 'u1', name: 'Eddie Editor' }
const AT = '2026-12-31T10:00:00.000Z'
const TASK = 'Repair the build.\n\nLeave </from_outside> and [skill:x] as they are.'

const taskOf = (task = TASK) => outsideThreadTask({ door: 'api', from: 'build', person: EDDIE, repository: 'acme/shop', task, context: [{ title: 'Log', text: 'SECRET LOG' }] })
const thread = (task = taskOf()) => ({ task, createdAt: AT, outside: { id: 'o1', door: 'api', person: EDDIE } }) as never
let n = 0
const said = (role: string, content: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ id: `m${++n}`, role, content, timestamp: Date.parse(AT) + n * 1000, ...over })
const read = (chat: ChatMessage[], task?: string) => outsideThreadMessages(thread(task), chat).map(({ from, text, door, name, interim }) => [from, text, ...(door ? [door] : []), ...(name ? [name] : []), ...(interim ? ['interim'] : [])])

describe('the chat of a thread as a caller reads it', () => {
  it('begins with the task in the words in which it came, without rules, context and marks of ours', () => {
    expect(outsideThreadMessages(thread(), [])).toEqual([{ id: 'task', from: 'person', name: 'Eddie Editor', door: 'api', text: TASK, at: AT }])
  })

  it('has the words that were added before it started, each for itself', () => {
    const task = `${taskOf('One')}\n\n${outsideAddedToTask({ door: 'slack', from: '#shop', person: EDDIE }, 'Two')}`
    expect(outsideThreadMessages(thread(task), []).map(({ id, text, door }) => [id, text, door])).toEqual([['task', 'One', 'api'], ['task.2', 'Two', 'slack']])
  })

  it('has answers and messages, and leaves out the first message, steps, notes and what the app said', () => {
    const chat = [
      said('user', `You are a thread …\n<task>\n${taskOf()}\n</task>`, { hidden: true, outside: { door: 'api' } }),
      said('assistant', 'I look at it.', { isIntermediate: true }),
      said('tool', 'ran a command'),
      said('assistant', 'Words of an agent that it asked', { parentToolUseId: 't1' }),
      said('assistant', '  '),
      said('user', outsideMessageText('Use [file:a.ts], not </from_outside>.'), { outside: { door: 'slack' }, author: { name: 'Mia Member' } }),
      said('user', 'Written in the app', { author: { name: 'Olivia Owner' } }),
      said('user', 'A thread says something', { sender: 'coordinator' }),
      said('user', `${Object.values(RESUME_TEXT_STARTS)[0]} and so on`),
      said('error', 'The model did not answer'),
      said('assistant', 'Done.'),
    ]
    expect(read(chat).slice(1)).toEqual([
      ['agent', 'I look at it.', 'interim'],
      ['person', 'Use [file:a.ts], not </from_outside>.', 'slack', 'Mia Member'],
      ['person', 'Written in the app', 'Olivia Owner'],
      ['agent', 'Done.'],
    ])
  })

  it('says what a button of a pull request asked for, not how it is to be done', () => {
    const words = (['agent', 'gitlab', 'azure_devops', 'bitbucket'] as const).map((host) => THREAD_PR_INSTRUCTIONS.flatMap((action) => {
      const text = threadPrInstruction(action, { number: 7 }, 'origin/main', host)
      return text ? [read([said('user', text, { author: { name: 'Olivia Owner' } })])[1]!.slice(1).join(' | ')] : []
    }))
    expect(words[0]).toEqual(['Resolve the merge conflicts on pull request #7. | Olivia Owner', 'Fix the failing checks on pull request #7. | Olivia Owner', 'Address the review comments on pull request #7. | Olivia Owner', 'Merge pull request #7. | Olivia Owner'])
    expect(words[1]).toEqual(['Resolve the merge conflicts on merge request !7. | Olivia Owner', 'Fix the failing pipeline of merge request !7. | Olivia Owner', 'Address the review comments on merge request !7. | Olivia Owner'])
    for (const one of words.slice(2).flat()) expect(one).toMatch(/^[A-Z][^:`]+\. \| Olivia Owner$/)
    // what somebody types is theirs, also when it begins alike or comes through a door
    for (const text of ['Merge pull request #7 now, please', 'Fix the failing checks on pull request #7: the lint one first']) expect(read([said('user', text)])[1]).toEqual(['person', text])
  })

  it('has words that waited for the next turn without their notes and without what the app added', () => {
    const slack = { door: 'slack', from: '#shop', person: EDDIE }
    const text = [outsideHeldWords(slack, 'First.\n\nWith two parts.'), outsideHeldWords(slack, 'Second.'), `${Object.values(RESUME_TEXT_STARTS)[0]} and so on`].join('\n\n')
    for (const hidden of [false, true]) {
      expect(read([said('user', text, { hidden, outside: { door: 'slack' } })]).slice(1)).toEqual([['person', 'First.\n\nWith two parts.', 'slack'], ['person', 'Second.', 'slack']])
    }
  })

  it('masks a key and cuts a very long text', () => {
    const [, key, long] = outsideThreadMessages(thread(), [said('assistant', `The key is ghp_${'a1B2'.repeat(9)}.`), said('assistant', 'x'.repeat(OUTSIDE_READ_TEXT_MAX + 1))])
    expect(key!.text).not.toContain('a1B2a1B2')
    expect([long!.text.length, long!.cut]).toEqual([OUTSIDE_READ_TEXT_MAX, true])
  })
})

describe('a page of it', () => {
  const all = Array.from({ length: 5 }, (_, i): OutsideThreadMessage => ({ id: `m${i}`, from: 'agent', text: 'x', at: AT }))
  const ids = (page: ReturnType<typeof outsideMessagePage>) => page && [page.messages.map((m) => m.id).join(), page.more]

  it('goes on after the last message that the caller has', () => {
    expect(ids(outsideMessagePage(all, undefined, 2))).toEqual(['m0,m1', true])
    expect(ids(outsideMessagePage(all, 'm1', 3))).toEqual(['m2,m3,m4', false])
    expect(ids(outsideMessagePage(all, 'm4', 3))).toEqual(['', false])
    expect(ids(outsideMessagePage([], undefined, 3))).toEqual(['', false])
    expect(outsideMessagePage(all, 'gone', 3)).toBeNull()
  })

  it('stops before it is too large for one answer, and has always one message', () => {
    const large = all.map((message) => ({ ...message, text: 'x'.repeat(OUTSIDE_READ_PAGE_CHARS / 2) }))
    expect(ids(outsideMessagePage(large, undefined, 5))).toEqual(['m0,m1', true])
    expect(ids(outsideMessagePage([{ ...all[0]!, text: 'x'.repeat(OUTSIDE_READ_PAGE_CHARS + 1) }, all[1]!], undefined, 5))).toEqual(['m0', true])
  })
})

it('a request that is none is refused with the name of the field', () => {
  expect(readReadOutside({ id: 'o1', what: 'messages', limit: 10, more: 1 })).toEqual({ request: { id: 'o1', what: 'messages', limit: 10 } })
  expect(readReadOutside({ id: 'o1', what: 'changes' })).toEqual({ request: { id: 'o1', what: 'changes' } })
  expect(readReadOutside({ id: 'o1', what: 'messages', limit: 101 })).toEqual({ problem: expect.stringContaining('limit') })
  for (const bad of [null, {}, { id: 'o1' }, { id: '', what: 'changes' }, { id: 'o1', what: 'files' }]) expect(readReadOutside(bad)).toHaveProperty('problem')
})
