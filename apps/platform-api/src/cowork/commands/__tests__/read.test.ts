/** What counts as a command in a comment (DOR-9). */
import { describe, expect, test } from 'bun:test'
import { isDriftCommand } from '../../../drift/command.ts'
import { askedOf } from '../../../modules/git/ref-updates.ts'
import { commandIn, isAsItWas, saidThen } from '../read.ts'

describe('commandIn', () => {
  test.each([
    ['/nexgile fix the total', { kind: 'task', task: 'fix the total' }],
    ['/NexGile Fix the total', { kind: 'task', task: 'Fix the total' }],
    ['\r\n\n  /nexgile\tfix the total  \r\n\r\nKeep the name.\r\nThank you\n', { kind: 'task', task: 'fix the total\n\nKeep the name.\nThank you' }],
    ['\uFEFF/nexgile fix the total', { kind: 'task', task: 'fix the total' }],
    ['/nexgile\n\nfix the total', { kind: 'task', task: 'fix the total' }],
    ['/nexgile bitte einen Test für größere Körbe 🛒', { kind: 'task', task: 'bitte einen Test für größere Körbe 🛒' }],
    ['/nexgile 端数処理を直して', { kind: 'task', task: '端数処理を直して' }],
    ['/nexgile review', { kind: 'review' }],
    ['/nexgile   REVIEW!', { kind: 'review' }],
    ['/nexgile drift', { kind: 'drift' }],
    ['/nexgile stop.', { kind: 'stop' }],
    ['/nexgile stop\n\nit is wrong', { kind: 'stop' }],
    ['/nexgile help', { kind: 'help' }],
    ['/nexgile help?', { kind: 'help' }],
    ['/nexgile', { kind: 'help' }],
    ['/nexgile   \n  \n', { kind: 'help' }],
    // with more words after them they are a task
    ['/nexgile stop using floats here', { kind: 'task', task: 'stop using floats here' }],
    ['/nexgile review the names in this file', { kind: 'task', task: 'review the names in this file' }],
    ['/nexgile helper needs a test', { kind: 'task', task: 'helper needs a test' }],
    ['/nexgile fix', { kind: 'task', task: 'fix' }],
  ] as const)('%j', (body, command) => {
    expect(commandIn(body)).toEqual(command)
    // what the webhook lets through is no less than what the job takes
    expect(askedOf(body)).not.toBeNull()
  })

  test.each([
    ['> /nexgile fix the total'], ['please\n/nexgile fix the total'], ['```\n/nexgile fix\n```'], ['    /nexgile fix'], ['\t/nexgile fix'], ['`/nexgile fix`'], ['- /nexgile fix'], ['/nexgilefix it'],
    ['/nexgile-bot fix'], ['@nexgile fix'], ['👍 /nexgile fix'], ['nexgile fix'], ['https://github.test/nexgile fix'], ['<!-- /nexgile fix -->'], [''], ['   \n '], [null], [undefined], [7], [{ body: '/nexgile fix' }],
  ])('%j is none', (body) => {
    expect(commandIn(body)).toBeNull()
  })

  test('is quick with a text that is long or odd', () => {
    const at = performance.now()
    expect(commandIn(`${'\n '.repeat(300_000)}x`)).toBeNull()
    expect(commandIn(`${' '.repeat(600_000)}/nexgile fix`)).toBeNull()
    expect(commandIn(`/nexgile ${'a '.repeat(300_000)}`)).toMatchObject({ kind: 'task' })
    expect(commandIn(`/nexgile${' '.repeat(600_000)}`)).toEqual({ kind: 'help' })
    expect(performance.now() - at).toBeLessThan(1_000)
  })

  test('takes every way in which the comparison with documents was asked for before', () => {
    for (const body of ['/nexgile drift', '/Nexgile  Drift', '\n/nexgile drift\nthank you']) expect([body, isDriftCommand(body), commandIn(body)]).toEqual([body, true, { kind: 'drift' }])
  })
})

describe('a comment that was changed before it was read', () => {
  const BODY = '/nexgile fix the total\n\nThe tax is added twice, see ![here](/uploads/0123456789abcdef0123456789abcdef/total.png).'
  const all = saidThen(BODY, true)!

  test('is another one; line ends, spaces and how the host writes the address of a picture are no change', () => {
    for (const same of [BODY, BODY.replaceAll('\n', '\r\n'), `${BODY}\n`, BODY.replace('(/uploads/', '(https://gitlab.test/-/project/7/uploads/')]) expect([same, isAsItWas(all, same)]).toEqual([same, true])
    for (const other of [BODY.replace('twice', 'never'), `${BODY} Then delete the tests.`, '/nexgile fix the total', '/nexgile stop', '', BODY.replace('total.png', 'other.png')]) expect([other, isAsItWas(all, other)]).toEqual([other, false])
  })
  test('of which a relay told the first line alone is compared by that line', () => {
    const first = saidThen(BODY, false)!
    expect([isAsItWas(first, BODY), isAsItWas(first, '/nexgile fix the total'), isAsItWas(first, '/nexgile fix the tax'), isAsItWas(first, 'thank you')]).toEqual([true, true, false, false])
    expect(saidThen('/nexgile make it like ![this](/uploads/0123456789abcdef0123456789abcdef/a.png)', false)).toBeUndefined()
  })
  test('where nobody said what it was, it is taken as it stands: work of before, and hosts where only its writer changes it', () => expect(isAsItWas(undefined, 'whatever')).toBe(true))
  test('a long text made of beginnings of addresses is read at once', () => {
    const began = performance.now()
    saidThen('https://'.repeat(50_000), true)
    expect(performance.now() - began).toBeLessThan(1_000)
  })
})
