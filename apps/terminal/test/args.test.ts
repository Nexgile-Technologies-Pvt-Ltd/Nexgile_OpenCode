import { describe, expect, it } from 'bun:test'
import { distance, FLAGS, helpText, parseArgs, UsageError } from '../src/args'

const wrong = (...argv: string[]) => { try { parseArgs(argv) } catch (error) { if (error instanceof UsageError) return error.message; throw error } return null }

describe('what is written after nexgile', () => {
  it('is a chat, a message, a command or work without a screen', () => {
    expect(parseArgs([])).toMatchObject({ command: 'chat', rest: [] })
    expect(parseArgs(['repair the test'])).toMatchObject({ command: 'chat', rest: ['repair the test'] })
    expect(parseArgs(['repair', 'the', 'test'])).toMatchObject({ command: 'chat', rest: ['repair', 'the', 'test'] })
    expect(parseArgs(['-p', 'do it', '--json', '--max-steps=5', '--max-cost', '0,5'])).toMatchObject({ command: 'print', rest: ['do it'], isJson: true, maxSteps: 5, maxCostUsd: 0.5 })
    // The task may stand before the option, and a task may begin with the name of a command
    expect(parseArgs(['do it', '-p'])).toMatchObject({ command: 'print', rest: ['do it'] })
    expect(parseArgs(['-p', 'update the notes'])).toMatchObject({ command: 'print', rest: ['update the notes'] })
    expect(parseArgs(['resume', 'voucher', '--mode', 'plan'])).toMatchObject({ command: 'resume', rest: ['voucher'], mode: 'safe' })
    expect(parseArgs(['-c'])).toMatchObject({ command: 'chat', resume: true })
    expect(parseArgs(['--source', 'one', '--source', 'two', '--no-save']).sources).toEqual(['one', 'two'])
    expect(parseArgs(['-h']).command).toBe('help')
    expect(parseArgs(['sessions', '--version']).command).toBe('version')
  })

  it('leaves what stands after -- as it is', () => {
    expect(parseArgs(['mcp', 'add', 'files', '--', 'npx', '-y', 'server', '--root', '.'])).toMatchObject({ command: 'mcp', rest: ['add', 'files', 'npx', '-y', 'server', '--root', '.'] })
    expect(parseArgs(['--', '--json is what I mean'])).toMatchObject({ command: 'chat', rest: ['--json is what I mean'], isJson: false })
  })

  it('refuses what it does not know, and says what is near', () => {
    expect(wrong('--hepl')).toContain('Did you mean --help?')
    expect(wrong('--jsno')).toContain('Did you mean --json?')
    expect(wrong('--yolo')).toBe('There is no option --yolo. nexgile --help shows them all.')
    expect(wrong('sesions')).toContain('Did you mean nexgile sessions?')
    expect(wrong('--mode', 'yes')).toContain('There are: plan, manual, edits, auto, bypass')
    expect(wrong('--effort', 'huge')).toContain('There are:')
    expect(wrong('--max-steps', '1.5')).toContain('whole number')
    for (const value of ['0', '-1', 'x', 'NaN', 'Infinity']) expect(wrong('--max-cost', value)).toContain('needs a number above zero')
    expect(wrong('--model')).toContain('needs a value')
    expect(wrong('--json=yes')).toContain('takes no value')
  })

  it('has every option in its help, in lines of at most 140 signs', () => {
    const help = helpText()
    for (const flag of FLAGS) for (const name of flag.names) expect(help).toContain(name)
    for (const line of help.split('\n')) if (!line.includes('https://')) expect(line.length).toBeLessThanOrEqual(140)
  })

  it('counts how far two words are from each other', () => {
    expect([distance('help', 'help'), distance('hepl', 'help'), distance('', 'abc')]).toEqual([0, 2, 3])
  })
})
