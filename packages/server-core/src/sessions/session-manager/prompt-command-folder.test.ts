import { describe, expect, it } from 'bun:test'
import { promptCommandWithoutFolder } from './prompt-commands'

/**
 * `/init` in a chat with no project folder had the agent go looking for a codebase: it read another
 * project the person has and planned to write AGENTS.md into it. The commands that work on the
 * chat's project now say what to do instead.
 */
describe('promptCommandWithoutFolder', () => {
  const noFile = () => false

  it('refuses /init, /review and /security-review in a chat with no project folder, naming the command', () => {
    for (const command of ['init', 'review', 'security-review']) {
      const refusal = promptCommandWithoutFolder(`/${command} staged`, false, noFile)
      expect(refusal).toContain(`/${command} has nothing to work on`)
      expect(refusal).toContain('folder button')
    }
    expect(promptCommandWithoutFolder('/INIT', false, noFile)).toContain('/init')
  })

  it('lets them run with a project folder, and lets everything else through', () => {
    expect(promptCommandWithoutFolder('/init', true, noFile)).toBeNull()
    expect(promptCommandWithoutFolder('/create-skill a release checklist', false, noFile)).toBeNull()
    expect(promptCommandWithoutFolder('/goal tests pass', false, noFile)).toBeNull()
    expect(promptCommandWithoutFolder('please /init this', false, noFile)).toBeNull()
  })

  it('lets a command file of the same name run (a global one may replace /review)', () => {
    expect(promptCommandWithoutFolder('/review', false, name => name === 'review')).toBeNull()
  })
})
