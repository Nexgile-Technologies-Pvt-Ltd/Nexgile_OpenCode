/** CTL-3: what the agent does for somebody only when they may do it themselves. */
import { afterEach, describe, expect, it } from 'bun:test'
import { mergesChange, personRefusal, personToolRefusal, setPersonRights, stillMay, type PersonAct } from '../person-rights.ts'

afterEach(() => setPersonRights(null))

describe('a command that brings a change into the main branch', () => {
  it.each([
    'gh pr merge 12 --squash',
    'gh pr merge',
    'gh -R acme/shop pr merge 12',
    'gh pr --repo acme/shop merge 12',
    '/usr/bin/gh pr merge 12',
    'cd shop && gh pr merge 12 --auto',
    'true; (gh pr merge 12)',
    'GH_DEBUG=1 gh pr merge 12',
    'env GH_DEBUG=1 gh pr merge 12',
    'sudo gh pr merge 12',
    'bash -c "gh pr merge 12"',
    'echo $(gh pr merge 12)',
    'gh api -X PUT repos/acme/shop/pulls/12/merge',
    'gh api repos/acme/shop/merges -f base=main -f head=x',
    `gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }'`,
    `gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {pullRequestId: "x"}) { clientMutationId } }'`,
    'curl -X PUT https://api.github.com/repos/acme/shop/pulls/12/merge',
    'curl -X PUT https://git.example.com/api/v4/projects/7/merge_requests/3/merge',
    'glab mr merge 3',
    'glab mr accept 3',
    'glab api -X PUT projects/7/merge_requests/3/merge',
    'az repos pr update --id 3 --status completed',
    'az repos pr update --id 3 --status=completed',
    'az repos pr update --id 3 --auto-complete true',
    'git push origin main',
    'git push origin HEAD:main',
    'git push origin feature:refs/heads/main',
    'git push origin +feature:master',
    'git -C shop push -u origin main',
    'git -c push.default=current push origin main',
    'git push -o ci.skip origin main',
    'git push origin trunk',
    'git push --all origin',
    'git push --mirror backup',
  ])('%s', (command) => expect(mergesChange(command, ['trunk'])).toBe(true))

  it.each([
    '',
    'gh pr view 12',
    'gh pr create --title "merge the main branch"',
    'gh pr comment 12 --body "please do not merge"',
    'gh api repos/acme/shop/pulls/12',
    'git merge main',
    'git push origin feature/merge-main',
    'git push origin main-page',
    'git push origin main:feature',
    'git push -u origin feature',
    'git push',
    'git push origin trunk',
    'git log main',
    'echo "git push origin main"',
    'git commit -m "gh pr merge"',
    'glab mr view 3',
    'az repos pr update --id 3 --status active',
    'az repos pr create --title "completed"',
    'cat merge.txt',
    'npm run merge',
  ])('not: %s', (command) => expect(mergesChange(command)).toBe(false))
})

describe('what is asked of the host', () => {
  function host(not: PersonAct[], known = true) {
    const asked: string[] = []
    setPersonRights({
      behind: (sessionId) => [`of-${sessionId}`],
      refusal: (people, act) => {
        asked.push(`${people.join('+') || 'nobody'}:${act}`)
        return not.includes(act) ? `no ${act}` : undefined
      },
      known: () => known,
    })
    return asked
  }

  it('nothing on the desktop, where there is no host', () => {
    expect(personToolRefusal('s', { command: 'gh pr merge 1' })).toBeUndefined()
    expect(personToolRefusal('s', { source: 'wiki', tool: 'search' })).toBeUndefined()
    expect(stillMay('p', 'merge')).toBe('yes')
  })

  it('a merge asks for the people of the session, and nothing else asks', () => {
    const asked = host(['merge'])
    expect(personToolRefusal('s', { command: 'gh pr merge 1' })).toBe('no merge')
    expect(personToolRefusal('s', { command: 'ls' })).toBeUndefined()
    expect(personToolRefusal('s', { command: 'git push origin feature' })).toBeUndefined()
    expect(personToolRefusal('s', {})).toBeUndefined()
    expect(asked).toEqual(['of-s:merge'])
  })

  it("every tool of a source needs the right to use sources, and one that merges the right to merge too", () => {
    let asked = host(['sources'])
    expect(personToolRefusal('s', { source: 'wiki', tool: 'search' })).toBe('no sources')
    asked = host(['merge'])
    expect(personToolRefusal('s', { source: 'github', tool: 'merge_pull_request' })).toBe('no merge')
    expect(personToolRefusal('s', { source: 'github', tool: 'list_pull_requests' })).toBeUndefined()
    expect(personToolRefusal('s', { source: 'gitlab', tool: 'accept_merge_request' })).toBe('no merge')
    expect(personToolRefusal('s', { source: 'github', tool: 'create_pull_request' })).toBeUndefined()
    expect(asked).toEqual(['of-s:sources', 'of-s:merge', 'of-s:sources', 'of-s:sources', 'of-s:merge', 'of-s:sources'])
  })

  it('what happens later is asked for whoever wanted it, or for nobody known', () => {
    const asked = host([])
    expect(stillMay('mia', 'merge')).toBe('yes')
    expect(stillMay(undefined, 'merge')).toBe('yes')
    personRefusal('s', 'sign_ins')
    expect(asked).toEqual(['mia:merge', 'nobody:merge', 'of-s:sign_ins'])
    host(['merge'])
    expect(stillMay('mia', 'merge')).toBe('no')
    host(['merge'], false)
    expect(stillMay('mia', 'merge')).toBe('later')
  })
})
