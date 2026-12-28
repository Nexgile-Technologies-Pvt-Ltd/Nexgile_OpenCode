import { describe, expect, it } from 'bun:test'
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { bytes, good } from '../../check/__tests__/helpers.ts'
import { checkPackage } from '../../check/index.ts'
import type { PackageFiles } from '../../files/index.ts'
import { alike, applyEdits, EditsSchema, isRefused, isSameEdit, type ProposedEdit } from '../change.ts'

const AGENT = 'agents/help.yaml'
const file = (instructions: string, more = '') => `# The help desk. Ask Ada before you change it.
id: help
title: Help desk
description: Answers questions about devices.
role: You work at the help desk.
instructions: |
${instructions.split('\n').map((line) => (line === '' ? '' : `  ${line}`)).join('\n')}
model: main # the cheap one
mode: read
tools: [read:find-help]
${more}output:
  type: object
  properties: { answer: { type: string } }
`
const INSTRUCTIONS = `Read the ticket and look for the document that helps. Say in which document each step
stands.

Never ask for a password.`
const files = (text = file(INSTRUCTIONS)): PackageFiles => new Map([[AGENT, bytes(text)], ['ontology/objects/device.yaml', bytes('id: device\ntitle: Device\nkey: id\nproperties:\n  id: { type: string }\n')]])
const after = (edits: ProposedEdit[], from = files()): string => {
  const done = applyEdits(from, edits)
  if (!done.ok) throw new Error(`${done.problem.code} in ${done.problem.edit}`)
  return new TextDecoder().decode(done.files.get(AGENT))
}
const problem = (edits: ProposedEdit[], from = files()) => {
  const done = applyEdits(from, edits)
  return done.ok ? null : done.problem.code
}
const say = (text: string, insteadOf?: string): ProposedEdit => ({ do: 'say', agent: 'help', text, ...(insteadOf !== undefined && { insteadOf }) })

describe('laying a proposal over a package', () => {
  it('writes sentences below the instructions and leaves every other line and comment alone', () => {
    const text = 'First find out what device it is: a Mac, a Windows computer or a phone. Give the steps for that device only, and ask when the ticket does not say it.'
    expect(after([say(text)])).toBe(file(`${INSTRUCTIONS}
First find out what device it is: a Mac, a Windows computer or a phone. Give the steps for that
device only, and ask when the ticket does not say it.`))
  })
  it('puts a sentence in the place of another one, also when its lines are broken elsewhere', () => {
    expect(after([say('Name the document and its chapter for each step.', 'Say in which   document each step\nstands.')])).toBe(file(`Read the ticket and look for the document that helps. Name the document and its chapter for each
step.

Never ask for a password.`))
    expect(after([say('Never ask for a password or a code.', 'Never ask for a password.')])).toBe(file(INSTRUCTIONS.replace('password.', 'password or a code.')))
  })
  it('collects examples below one heading', () => {
    const [one, two] = [{ do: 'example', agent: 'help', asked: 'The VPN\nis slow.', answer: 'Which device is it?' }, { do: 'example', agent: 'help', asked: 'No sound.', answer: 'Is it a Mac?' }] as const
    expect(after([one, two])).toBe(file(`${INSTRUCTIONS}

Examples:
- Asked: “The VPN is slow.” Answer: “Which device is it?”
- Asked: “No sound.” Answer: “Is it a Mac?”`))
    // something stands below the examples: a new heading, and no example in the middle of it
    expect(after([two], files(file(`${INSTRUCTIONS}\n\nExamples:\n- One.\n\nBe brief.`)))).toContain('Be brief.\n\n  Examples:\n  - Asked: “No sound.”')
  })
  it('tells an agent of an object, and raises a limit to at most twice what it is', () => {
    expect(after([{ do: 'know', agent: 'help', what: 'object:device' }])).toMatch(/knows:\s*(?:\[ ?|- )"?object:device/)
    const limited = files(file(INSTRUCTIONS, 'max_model_calls: 6\n'))
    expect(after([{ do: 'limit', agent: 'help', limit: 'max_model_calls', to: 12 }], limited)).toContain('max_model_calls: 12')
    expect(problem([{ do: 'limit', agent: 'help', limit: 'max_model_calls', to: 13 }], limited)).toBe('too_much')
    expect(problem([{ do: 'limit', agent: 'help', limit: 'max_model_calls', to: 6 }], limited)).toBe('nothing_new')
    expect(problem([{ do: 'limit', agent: 'help', limit: 'max_model_calls', to: 3 }], limited)).toBe('nothing_new')
    // without a limit in the file, nobody raises one that is not there
    expect(problem([{ do: 'limit', agent: 'help', limit: 'max_model_calls', to: 5 }])).toBe('too_much')
    expect(after([{ do: 'limit', agent: 'help', limit: 'max_tool_calls', to: 100 }])).toContain('max_tool_calls: 100')
    expect(problem([{ do: 'limit', agent: 'help', limit: 'max_tool_calls', to: 101 }])).toBe('too_much')
  })
  it('does all of it or nothing, and names the edit that does not fit', () => {
    const from = files()
    const before = new TextDecoder().decode(from.get(AGENT))
    expect(applyEdits(from, [say('Be brief.'), { do: 'know', agent: 'help', what: 'object:planet' }])).toEqual({ ok: false, problem: { code: 'not_there', edit: 1 } })
    expect(new TextDecoder().decode(from.get(AGENT))).toBe(before)
    expect(problem([{ do: 'say', agent: 'nobody', text: 'Be brief.' }])).toBe('agent_unknown')
    expect(problem([say('Be brief.', 'Stands nowhere.')])).toBe('not_there')
    expect(problem([say('Be brief.', 'Never')], files(file('Never one. Never two.')))).toBe('twice')
    expect(problem([say('never ask for a PASSWORD!')])).toBe('nothing_new')
    expect(problem([say('x'.repeat(1_000))], files(file('y '.repeat(9_800))))).toBe('too_much')
    expect(problem([say('Be brief.')], new Map([[AGENT, bytes('id: help\ninstructions: [1, 2]\n')]]))).toBe('unreadable')
    expect(problem([say('Be brief.')], new Map([[AGENT, bytes('id: [help\n')]]))).toBe('unreadable')
  })
  it('says what changed, one file once', () => {
    const done = applyEdits(files(), [say('Be brief.'), { do: 'know', agent: 'help', what: 'object:device' }])
    if (!done.ok) throw new Error(done.problem.code)
    expect(done.changed.map(({ path }) => path)).toEqual([AGENT])
    expect(done.changed[0]!.before).not.toBe(done.changed[0]!.after)
  })
  it('leaves a real package without a mistake', () => {
    const helpdesk = good('helpdesk')
    const done = applyEdits(helpdesk, [
      { do: 'say', agent: 'refunds', text: 'Say in one sentence what you did.' }, { do: 'example', agent: 'refunds', asked: 'Is inv-1 paid?', answer: 'Yes, on 3 March.' },
      { do: 'limit', agent: 'refunds', limit: 'max_model_calls', to: 20 },
    ])
    if (!done.ok) throw new Error(done.problem.code)
    expect(checkPackage(done.files, { cedar, only: 'error' }).findings).toEqual([])
    expect(done.changed).toHaveLength(1)
  })
})

describe('what a proposal may be', () => {
  it('has no way to a right, an address, a test or another field', () => {
    for (const bad of [
      { do: 'say', agent: 'help', text: '' }, { do: 'say', agent: '../policies/x', text: 'a' }, { do: 'setField', file: 'policies/a.cedar', path: [], value: 'permit' },
      { do: 'know', agent: 'help', what: 'action:pay' }, { do: 'limit', agent: 'help', limit: 'budget', to: 5 }, { do: 'limit', agent: 'help', limit: 'max_tool_calls', to: 1.5 }, { do: 'say', agent: 'help', text: 'x'.repeat(1_501) },
    ]) expect(EditsSchema.safeParse([bad]).success).toBe(false)
    expect(EditsSchema.safeParse([]).success).toBe(false)
    expect(EditsSchema.safeParse(Array.from({ length: 6 }, () => ({ do: 'say', agent: 'help', text: 'a' }))).success).toBe(false)
  })
})

describe('the same proposal again', () => {
  const no = say('First find out what device it is. Give the steps for that device only.')
  it('is known when it says the same in other words', () => {
    expect(isSameEdit(no, say('Find out first what device it is, and give only the steps for that device.'))).toBe(true)
    expect(isSameEdit(no, { do: 'example', agent: 'help', asked: 'What device is it?', answer: 'First find out what device it is, then give the steps for that device only.' })).toBe(true)
    expect(isSameEdit(no, say('When no document helps, say so and hand the ticket over to a person.'))).toBe(false)
    expect(isSameEdit(no, { ...no, agent: 'other' } as ProposedEdit)).toBe(false)
    expect(isSameEdit({ do: 'limit', agent: 'help', limit: 'max_tool_calls', to: 60 }, { do: 'limit', agent: 'help', limit: 'max_tool_calls', to: 80 })).toBe(true)
    expect(isSameEdit({ do: 'limit', agent: 'help', limit: 'max_tool_calls', to: 60 }, { do: 'limit', agent: 'help', limit: 'max_model_calls', to: 60 })).toBe(false)
  })
  it('is only refused when nothing in it is new', () => {
    expect(isRefused([no], [no])).toBe(true)
    expect(isRefused([no, say('Hand over what no document says.')], [no])).toBe(false)
    expect(isRefused([no], [])).toBe(false)
  })
  it('does not take a long text for the same because a short one stands in it', () => {
    expect(alike('Be brief.', `Be brief. ${'Then say in which document each step stands and who wrote it last year. '.repeat(3)}`)).toBeLessThan(0.7)
    expect(alike('', '')).toBe(1)
    expect(alike('a', '')).toBe(0)
  })
})
