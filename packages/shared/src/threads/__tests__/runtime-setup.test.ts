/**
 * A runtime the project needs and this computer lacks (PHP, Go, the .NET SDK, …) has one owner. Live,
 * three threads of one project each found PHP missing and each did something else (one had
 * `apt-get install` allowed with nobody asked, one unpacked a copy in /tmp after its install was
 * refused, one reported finished with its page never run), and no thread asked the person.
 * The coordinator starts one setup thread first and makes the others wait for it, gives a missing
 * runtime to one thread, tells the person what to approve and where, and has the blocked threads
 * carry on once it runs. Each thread installs what it needs itself (its install asks the person) and
 * never works around a refused one.
 */
import { describe, expect, it } from 'bun:test'
import { ensureConfigDir } from '../../config/storage.ts'
import { COORDINATOR_MODE_SLUG } from '../../modes/builtin.ts'
import { COORDINATOR_PROMPT, ENVIRONMENT_SETUP_SECTION, WORKSPACE_SETUP_SECTION } from '../../modes/prompts/coordinator-prompt.ts'
import { getSessionModePromptSection } from '../../modes/session-prompt.ts'
import { buildThreadFirstMessage, THREAD_RUNTIME_RULES, WORKSPACE_RUNTIME_RULES } from '../thread-prompt.ts'

ensureConfigDir()

const input = { projectName: 'Tasks', title: 'Build the PHP API', task: 'Build a PHP 8 API on SQLite', folder: '/work/tasks' }

describe('a thread\'s rules for what its work needs to run', () => {
  it('are in the first message of every thread that runs things, not of a Chat thread', () => {
    expect(buildThreadFirstMessage({ ...input, mode: 'code' })).toContain(THREAD_RUNTIME_RULES)
    expect(buildThreadFirstMessage(input)).toContain('## What your work needs to run')
    expect(buildThreadFirstMessage({ ...input, mode: 'chat' })).not.toContain('## What your work needs to run')
  })

  it('come before the report rules, which name a runtime it may not install as something it lacks', () => {
    const message = buildThreadFirstMessage({ ...input, mode: 'code' })
    expect(message.indexOf('## What your work needs to run')).toBeLessThan(message.indexOf('## Your report'))
    expect(message).toContain('a runtime or tool the person did not let you install')
  })

  it('check the runtime first, install it with one command that asks the person, and keep the setup', () => {
    expect(THREAD_RUNTIME_RULES).toContain('Before you build, test or run the app, check what it needs')
    expect(THREAD_RUNTIME_RULES).toContain('install it yourself, with one command in the way this computer installs software')
    expect(THREAD_RUNTIME_RULES).toContain('asks the person to Approve or Deny it in your thread, unless their thread approvals already allow it: wait for their answer')
    expect(THREAD_RUNTIME_RULES).toContain('Do not leave it for another thread, ask another thread to do it, or wait for one to, unless your task says a thread sets it up')
    expect(THREAD_RUNTIME_RULES).toContain('name in your report\'s `did` what you installed, its version and the command')
  })

  it('never work around a missing or refused install, and never call a check that could not run done', () => {
    expect(THREAD_RUNTIME_RULES).toContain('Never get around a missing or refused install with a copy of your own: no package unpacked or built in a temporary folder')
    expect(THREAD_RUNTIME_RULES).toContain('report "blocked"')
    expect(THREAD_RUNTIME_RULES).toContain('A check that did not run is never met: when your task needs it, your report is "blocked", not "finished"')
  })
})

describe('the coordinator\'s ENVIRONMENT SETUP', () => {
  it('is in its prompt, before how it handles a thread\'s message', () => {
    expect(COORDINATOR_PROMPT).toContain(ENVIRONMENT_SETUP_SECTION)
    expect(COORDINATOR_PROMPT.indexOf('\nENVIRONMENT SETUP\n')).toBeLessThan(COORDINATOR_PROMPT.indexOf('\nA THREAD\'S MESSAGE\n'))
    expect(COORDINATOR_PROMPT.split('\nENVIRONMENT SETUP\n')).toHaveLength(2)
  })

  it('checks the prerequisite first: a setup thread the others wait for', () => {
    expect(ENVIRONMENT_SETUP_SECTION).toContain('Each such prerequisite has exactly one owner, a thread, and you keep track of it until it runs.')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('start a setup thread first')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('pass its id in their start_thread waits_for')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('Work that runs nothing (a document, a style change) does not wait.')
  })

  it('gives a missing runtime one owner and never passes it around or works around it', () => {
    expect(ENVIRONMENT_SETUP_SECTION).toContain('never leave it without an owner: the setup thread owns it; without one, the first thread that reported it does')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('Tell the owner with message_thread to install it now')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('Never ask a thread to look again for an installation it reported missing, never move the setup from one thread to another')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('never tell a thread to use a copy unpacked, downloaded or built somewhere else')
    // Live (elixir): two threads started together both installed it, and the person approved it twice
    expect(ENVIRONMENT_SETUP_SECTION).toContain('Never leave the install to two threads')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('name that thread in the task of every other thread that needs the runtime')
  })

  it('tells the person what to approve and where, and resumes the threads it held up', () => {
    expect(ENVIRONMENT_SETUP_SECTION).toContain('which thread installs it and that its install waits for their Approve on that thread')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('which threads and checks wait for it')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('tell each thread that is blocked on it, or that finished without running a check that needed it, to carry on and run its checks now (message_thread)')
    expect(ENVIRONMENT_SETUP_SECTION).toContain('Save the setup to project memory')
  })

  it('never asks the person to approve in the chat what only the thread asks', () => {
    // The reference's rule still holds: the approval is the thread's ask, answered on the thread
    expect(COORDINATOR_PROMPT).toContain('Never approve anything for a thread and never ask the person to approve, in the chat, something only the thread can ask')
    expect(ENVIRONMENT_SETUP_SECTION).not.toMatch(/approve it here|approve in the chat/i)
  })

  it('a step the person wants to be asked about waits for their answer, and nobody writes of an approval that was not given', () => {
    // Live: "ask me before the command" ran at once in Auto, and was reported as "after your approval"
    const thread = buildThreadFirstMessage(input)
    expect(thread).toContain('when your task says to ask the person before a step, do not take the step; report "blocked" with `question` first')
    expect(thread).toContain('Never write that the person approved something when no answer of theirs says so')
    expect(COORDINATOR_PROMPT).toContain('never write that the person approved a step unless the thread\'s report says that they answered')
    expect(COORDINATOR_PROMPT).toContain('write in the task that the thread reports "blocked" with that question before it takes the step')
  })
})

/**
 * LST-3: asked in one sentence for a repair of one line in a Java and in a Go repository, in a cloud workspace, nothing was repaired: the rules above made the
 * coordinator start a setup thread that the repair waited for, and that thread ask the person for `sudo apt-get install`, which cannot work there.
 */
describe('in a cloud workspace', () => {
  const inOne = (has: boolean) => {
    const before = process.env.NEXGILE_SANDBOX_REQUIRED
    if (has) process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    else delete process.env.NEXGILE_SANDBOX_REQUIRED
    try {
      return getSessionModePromptSection(COORDINATOR_MODE_SLUG, {})
    } finally {
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = before
    }
  }

  it('a thread hears of its workspace, and nothing of the person\'s computer, apt or an approval', () => {
    const message = buildThreadFirstMessage({ ...input, mode: 'code', inWorkspace: true })
    expect(message).toContain(WORKSPACE_RUNTIME_RULES)
    expect(message).not.toContain(THREAD_RUNTIME_RULES)
    expect(message.split('## What your work needs to run')).toHaveLength(2)
    expect(WORKSPACE_RUNTIME_RULES).not.toMatch(/\bapt\b|Homebrew|Approve/)
    expect(WORKSPACE_RUNTIME_RULES).toContain('Nobody has to approve that')
    expect(buildThreadFirstMessage({ ...input, mode: 'chat', inWorkspace: true })).not.toContain('## What your work needs to run')
  })

  it('a refused host ends the search, not the work, and the report names it all at once', () => {
    expect(WORKSPACE_RUNTIME_RULES).toContain('When a host is refused, do not look for another way to the same thing')
    expect(WORKSPACE_RUNTIME_RULES).toContain('Do all of your task that needs no runtime all the same')
    expect(WORKSPACE_RUNTIME_RULES).toContain('once for all hosts that are missing')
    expect(WORKSPACE_RUNTIME_RULES).toContain('A check that did not run is never met.')
  })

  it('the coordinator has the section for a workspace there, in the same place, and everywhere else the one it always had', () => {
    const [there, here] = [inOne(true), inOne(false)]
    expect(there).toContain(WORKSPACE_SETUP_SECTION)
    expect(there).not.toContain(ENVIRONMENT_SETUP_SECTION)
    expect(there.replace(WORKSPACE_SETUP_SECTION, () => ENVIRONMENT_SETUP_SECTION)).toBe(here)
    expect(here).toContain(ENVIRONMENT_SETUP_SECTION)
  })

  it('a repair for one thread starts at once; only several threads get one that sets a runtime up first', () => {
    expect(WORKSPACE_SETUP_SECTION).toContain('Never start a setup thread for it and never let it wait for one')
    expect(WORKSPACE_SETUP_SECTION).toContain('Only when several threads will build or test on a runtime')
    expect(WORKSPACE_SETUP_SECTION).toContain('never leave the install to two threads')
    expect(WORKSPACE_SETUP_SECTION).toContain('first what is ready, such as the pull request, and that its tests did not run')
  })
})
