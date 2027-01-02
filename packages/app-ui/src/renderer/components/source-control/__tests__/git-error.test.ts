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

  it('knows a push that the remote refuses because it has newer commits, in both ways git says it', () => {
    for (const why of ['non-fast-forward', 'fetch first']) {
      expect(gitErrorKey(`To https://git.acme.test/shop/api.git\n ! [rejected]        main -> main (${why})\nfailed to push some refs to 'https://git.acme.test/shop/api.git'`)).toBe('sourceControl.remoteAhead')
    }
  })

  it("leaves every other error in git's own words", () => {
    expect(gitErrorKey('error: pathspec \'x\' did not match any file(s) known to git')).toBeNull()
    expect(gitErrorKey('husky - pre-commit script failed (code 1)')).toBeNull()
    // Refused by a rule of the host: pulling does not help, and its reason stands in the lines
    expect(gitErrorKey(' ! [remote rejected] main -> main (protected branch hook declined)')).toBeNull()
  })
})
