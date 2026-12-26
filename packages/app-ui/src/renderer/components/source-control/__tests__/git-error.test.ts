import { describe, expect, it } from 'bun:test'
import { gitErrorKey } from '../git-error'

describe('gitErrorKey', () => {
  it('knows a machine on which git has no name and address yet', () => {
    for (const message of [
      'Author identity unknown *** Please tell me who you are. Run git config --global user.email "you@example.com"',
      "Committer identity unknown\n\n*** Please tell me who you are.\n\nfatal: unable to auto-detect email address (got 'mia@bench.(none)')",
      'fatal: empty ident name (for <mia@bench>) not allowed',
      'fatal: no email was given and auto-detection is disabled',
    ]) expect(gitErrorKey(message)).toBe('sourceControl.noIdentity')
  })

  it("leaves every other error in git's own words", () => {
    expect(gitErrorKey('error: pathspec \'x\' did not match any file(s) known to git')).toBeNull()
    expect(gitErrorKey('husky - pre-commit script failed (code 1)')).toBeNull()
  })
})
