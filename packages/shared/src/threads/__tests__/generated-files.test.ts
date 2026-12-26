/**
 * Seen with a real system: a thread changed a contract and wrote its client code again with the contract's compiler,
 * as asked. The files in the repository had been changed by hand after they were generated, so that the web server
 * could read them; the new ones were the compiler's own, its report called them right, and the web server did not
 * start any more. A thread that changes files is told to compare first.
 */
import { describe, expect, it } from 'bun:test'
import { CHECKS_COVER_CHANGE_RULE } from '../../prompts/checks-rule.ts'
import { buildThreadFirstMessage, THREAD_GENERATED_FILES_RULE } from '../thread-prompt.ts'

const input = { projectName: 'Shop', title: 'Add a field to the contract', task: 'Add the field and generate the clients again' }

describe('a file that a tool wrote, and that a thread writes again', () => {
  it('is compared with what the tool makes of the unchanged source, in every thread that changes files', () => {
    const own = buildThreadFirstMessage({ ...input, mode: 'code', folder: '/w/shop', worktree: { branch: 'nexgile/field', base: 'main', trailer: 'Nexgile-Thread: a/b' } })
    expect(own).toContain(THREAD_GENERATED_FILES_RULE)
    expect(own.indexOf(THREAD_GENERATED_FILES_RULE)).toBeLessThan(own.indexOf('## Your report'))
    expect(buildThreadFirstMessage({ ...input, folder: '/w/shop' })).toContain(THREAD_GENERATED_FILES_RULE)
  })

  it('is no concern of a thread that changes nothing: Chat mode, or a project without a folder', () => {
    expect(buildThreadFirstMessage({ ...input, mode: 'chat', folder: '/w/shop' })).not.toContain(THREAD_GENERATED_FILES_RULE)
    expect(buildThreadFirstMessage({ ...input, mode: 'code', folder: '' })).not.toContain(THREAD_GENERATED_FILES_RULE)
  })

  it('says what to do with a difference, and that the report names it', () => {
    expect(THREAD_GENERATED_FILES_RULE).toContain('first run that tool on the source as it was before your change')
    expect(THREAD_GENERATED_FILES_RULE).toContain('keep those differences in the new file')
    expect(THREAD_GENERATED_FILES_RULE).toContain('check that every name its readers use is still there')
    expect(THREAD_GENERATED_FILES_RULE).toContain('say in your report what they were')
  })
})

describe('the checks a thread runs', () => {
  it('cover the package it changed, in every thread that changes files', () => {
    expect(CHECKS_COVER_CHANGE_RULE).toContain('must cover the package you changed')
    expect(CHECKS_COVER_CHANGE_RULE).toContain('do not look at types')
    expect(buildThreadFirstMessage({ ...input, mode: 'code', folder: '/w/shop' })).toContain(CHECKS_COVER_CHANGE_RULE)
    expect(buildThreadFirstMessage({ ...input, mode: 'chat', folder: '/w/shop' })).not.toContain(CHECKS_COVER_CHANGE_RULE)
    expect(buildThreadFirstMessage({ ...input, mode: 'code', folder: '' })).not.toContain(CHECKS_COVER_CHANGE_RULE)
  })
})
