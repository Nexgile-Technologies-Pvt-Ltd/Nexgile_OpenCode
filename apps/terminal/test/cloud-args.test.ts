import { describe, expect, it } from 'bun:test'
import { UsageError } from '../src/args'
import { CLOUD_COMMANDS, cloudHelp, parseCloudArgs, STATES } from '../src/cloud/args'

const wrong = (...argv: string[]) => { try { parseCloudArgs(argv) } catch (error) { if (error instanceof UsageError) return error.message; throw error } return null }

describe('what is written after nexgile cloud', () => {
  it('is a command, its words and its options, in any order', () => {
    expect(parseCloudArgs(['run', '--here', 'Export in', 'the time zone', '--mode=plan', '--max-cost', '0,5', '--context', 'a.log', '--context', 'b.log', '--pull-request', '--watch', '--key', 'k'])).toMatchObject({
      command: 'run', rest: ['Export in', 'the time zone'], isHere: true, mode: 'safe', budgetUsd: 0.5, context: ['a.log', 'b.log'], isPullRequest: true, isWatched: true, key: 'k', isJson: false,
    })
    expect(parseCloudArgs(['--json', 'list', '--state', 'needs-you, Working', '--limit', '3', '--everyone'])).toMatchObject({ command: 'list', isJson: true, state: ['needs_you', 'working'], limit: 3, isEveryone: true })
    // Without a word the platform decides about a pull request
    expect([['run', 'x'], ['run', 'x', '--no-pull-request'], ['run', 'x', '--pull-request']].map((argv) => parseCloudArgs(argv).isPullRequest)).toEqual([undefined, false, true])
    expect([parseCloudArgs(['run', 'x', '--mode', 'manual']).mode, parseCloudArgs(['run', 'x', '--mode', 'AUTO']).mode]).toEqual(['ask', 'guarded'])
    expect(parseCloudArgs(['watch', '0198a1b2', '-C', '/tmp/x', '--org', 'acme-dev'])).toMatchObject({ command: 'watch', rest: ['0198a1b2'], folder: '/tmp/x', org: 'acme-dev' })
    // A single dash is the pipe, and after two of them everything is a word
    expect(parseCloudArgs(['send', '0198a1b2', '-'])).toMatchObject({ rest: ['0198a1b2', '-'] })
    expect(parseCloudArgs(['run', '--here', '--', '--json is missing', '-h'])).toMatchObject({ rest: ['--json is missing', '-h'], isJson: false, command: 'run' })
  })

  it('shows the help where one is asked for, and where nothing was written', () => {
    for (const argv of [[], ['help'], ['--help'], ['-h'], ['run', '--help'], ['run', 'x', '-h', '--here'], ['--json']]) expect(parseCloudArgs(argv).command).toBe('help')
  })

  it('refuses what it does not know, and says what is near', () => {
    expect(wrong('resume')).toBe('There is no command nexgile cloud resume. nexgile cloud --help shows them all.')
    expect(wrong('aply', 'x')).toContain('Did you mean nexgile cloud apply?')
    expect(wrong('run', 'x', '--her')).toContain('Did you mean --here?')
    expect(wrong('run', 'x', '--yolo')).toBe('nexgile cloud has no option --yolo. nexgile cloud --help shows them all.')
    // No option may hold a token: the list of processes would show it
    expect(wrong('run', 'x', '--token', 'abc')).toStartWith('nexgile cloud has no option --token.')
    for (const mode of ['bypass', 'edits', 'safe', '']) expect(wrong('run', 'x', '--mode', mode)).toMatch(mode ? /takes the modes plan, manual and auto/ : /needs a value/)
    for (const cost of ['0', '-1', 'x', 'NaN', 'Infinity']) expect(wrong('run', 'x', '--max-cost', cost)).toContain('needs a number above zero')
    for (const limit of ['1.5', '0', 'all']) expect(wrong('list', '--limit', limit)).toMatch(/whole number|above zero/)
    expect(wrong('list', '--state', 'working,done')).toBe(`There is no state "done". There are: ${STATES.join(', ')}.`)
    expect(wrong('list', '--state', ',')).toContain('There is no state ","')
    expect(wrong('run', 'x', '--repo')).toBe('--repo needs a value: --repo <owner/name>.')
    expect(wrong('run', 'x', '--repo=')).toBe('--repo needs a value: --repo <owner/name>.')
    for (const id of ['w1', 'shop-demo', '01936f3c-7a2b-7c4d-8e5f-60718293a4bx']) expect(wrong('run', 'x', '--workspace', id)).toBe(`"${id}" is no id of a workspace. It stands in the address of the workspace in the app.`)
    expect(wrong('run', 'x', '--here=yes')).toBe('--here takes no value.')
    expect(wrong('apply', '0198a1b2', '--stat')).toBe('--stat goes with nexgile cloud diff.')
    expect(wrong('stop', '0198a1b2', '--no-input')).toBe('--no-input goes with nexgile cloud run and send.')
  })

  it('has every command and option in its help', () => {
    const help = cloudHelp()
    for (const command of CLOUD_COMMANDS) if (command !== 'help') expect(help).toContain(`\nnexgile cloud ${command} `)
    for (const line of help.split('\n')) expect([line, line.length <= 160]).toEqual([line, true])
  })
})
