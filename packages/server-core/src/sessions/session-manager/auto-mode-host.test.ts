/**
 * #341: auto mode's reviewer is shown a thread's request. A thread's brief is sent hidden, so it
 * saw `(none)` and blocked the very install the person had named.
 */
import { describe, expect, it } from 'bun:test'
import { autoModeHistory } from './auto-mode-host'
import { renderUserTurns } from '../../../../shared/src/agent/auto-mode/transcript.ts'

const brief = { role: 'user' as const, hidden: true, content: '<thread brief>…the whole first message…</thread brief>' }

describe('autoModeHistory', () => {
  it("a thread: the person's message as the root request, the task as the coordinator's, then what the person wrote to it", () => {
    const history = autoModeHistory([brief, { role: 'user', content: 'Use v3 of the yaml package.' }], {
      person: 'Add a YAML config parser to the Go service; install gopkg.in/yaml.v3 if you need it.',
      task: 'Add parser.go with Parse(path) using gopkg.in/yaml.v3, with tests.',
      personSaid: ['Use v3 of the yaml package.', 'Keep it small.'],
    })
    expect(history.rootRequest).toBe('Add a YAML config parser to the Go service; install gopkg.in/yaml.v3 if you need it.')
    expect(history.userTurns).toEqual([
      { text: 'Add parser.go with Parse(path) using gopkg.in/yaml.v3, with tests.', from: 'agent_instruction' },
      // Said in its pane before this chat shows it: once, not twice.
      { text: 'Keep it small.', from: 'user' },
      { text: 'Use v3 of the yaml package.', from: 'user' },
    ])
    const rendered = renderUserTurns(history).join('\n')
    expect(rendered).toContain('install gopkg.in/yaml.v3 if you need it')
    expect(rendered).toContain('root_user')
    expect(rendered).toContain('parent_agent')
    expect(rendered).not.toContain('(none)')
  })

  it('a thread the coordinator started on its own: the task, with no root request', () => {
    const history = autoModeHistory([brief], { task: 'Tidy the README.' })
    expect(history.rootRequest).toBeUndefined()
    expect(history.userTurns).toEqual([{ text: 'Tidy the README.', from: 'agent_instruction' }])
  })

  it('any other chat as before: its visible messages, the hidden ones left out', () => {
    const history = autoModeHistory([
      brief,
      { role: 'user', content: 'Build the app' },
      { role: 'user', content: 'From the lead', sender: { kind: 'agent' } as never },
      { role: 'tool', content: '', toolName: 'Bash', toolInput: { command: 'make' } },
    ], undefined)
    expect(history).toEqual({
      userTurns: [{ text: 'Build the app', from: 'user' }, { text: 'From the lead', from: 'agent_instruction' }],
      priorToolCalls: [{ name: 'Bash', input: { command: 'make' } }],
    })
    expect(renderUserTurns(autoModeHistory([brief], undefined)).join('\n')).toContain('(none)')
  })
})
