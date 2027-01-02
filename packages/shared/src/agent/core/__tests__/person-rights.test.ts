/** CTL-3: what the agent does for somebody only when they may do it themselves. */
import { afterEach, describe, expect, it } from 'bun:test'
import { onRefusedWork, type RefusedWork } from '../../../rule-sets/refused-work.ts'
import { approvesChange, mayStillMerge, mergesChange, personRefusal, personToolRefusal, rightsOfNow, setPersonRights, stillMay, type PersonAct } from '../person-rights.ts'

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
    `gh api graphql -f query='mutation { enqueuePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }'`,
    'curl -X PUT https://api.github.com/repos/acme/shop/pulls/12/merge',
    'curl -X PUT https://git.example.com/api/v4/projects/7/merge_requests/3/merge',
    'glab mr merge 3',
    'glab mr accept 3',
    'glab api -X PUT projects/7/merge_requests/3/merge',
    // into a merge train, which merges it when its turn comes (#2305)
    'glab api -X POST projects/7/merge_trains/merge_requests/3',
    'glab api projects/7/merge_trains/merge_requests/3 -f when_pipeline_succeeds=true',
    `curl -X POST -H "PRIVATE-TOKEN: $T" "https://git.example.test/api/v4/projects/acme%2Fshop/merge_trains/merge_requests/3?squash=true"`,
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
    // the other hosts, by their APIs
    'curl -X POST https://api.bitbucket.org/2.0/repositories/acme/shop/pullrequests/3/merge',
    'curl -X POST "https://git.example.test/rest/api/latest/projects/A/repos/shop/pull-requests/3/merge?version=2"',
    `curl -X PATCH -d '{"status":"completed","lastMergeSourceCommit":{"commitId":"a"}}' "https://dev.azure.com/acme/shop/_apis/git/repositories/shop/pullRequests/3?api-version=7.1"`,
    `curl -X PATCH -d '{"autoCompleteSetBy":{"id":"a"}}' https://dev.azure.com/acme/shop/_apis/git/repositories/shop/pullrequests/3?api-version=7.1`,
    `az rest --method patch --uri https://dev.azure.com/acme/shop/_apis/git/repositories/shop/pullRequests/3 --body '{"status": "completed"}'`,
    `gh api graphql -f query='mutation { mergeBranch(input: {base: "main", head: "x"}) { clientMutationId } }'`,
    `curl -d '{"query":"mutation { mergeRequestAccept(input: {iid: 3}) { errors } }"}' https://git.example.test/api/graphql`,
    // GitLab takes a line of a text as an order
    'glab mr note 3 -m "/merge"',
    'glab mr note 3 --message=/merge',
    'glab mr update 3 --description "Ready.\n/merge"',
    "glab mr note 3 -m \"$(cat <<'EOF'\nReady.\n\n/merge\nEOF\n)\"",
    'glab api projects/7/merge_requests/3/notes -f body=/merge',
    `curl -X POST -d '{"body":"Ready\\n/merge"}' https://git.example.test/api/v4/projects/7/merge_requests/3/notes`,
    // and a push that asks for the merge
    'git push -o merge_request.create -o merge_request.auto_merge origin feature',
    'git push --push-option=merge_request.merge_when_pipeline_succeeds origin feature',
    'git -c push.pushOption=merge_request.auto_merge push origin feature',
    'git config push.pushOption merge_request.auto_merge',
    'git config --add push.pushOption merge_request.merge_when_pipeline_succeeds && git push origin feature',
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=push.pushOption GIT_CONFIG_VALUE_0=merge_request.auto_merge git push origin feature',
    'git push -o merge_request.create -o merge_request.description=/merge origin feature',
    'git push -o merge_request.create -o "merge_request.description=Ready.\\n/merge" origin feature',
    // the main branch without Git
    'gh api -X PATCH repos/acme/shop/git/refs/heads/main -f sha=abc',
    'gh api -X PUT repos/acme/shop/contents/README.md -f message=x -f content=eA== -f branch=main',
    'gh api --method PUT repos/acme/shop/contents/README.md -f message=x -f content=eA==',
    'glab api projects/7/repository/commits -f branch=trunk -f commit_message=x',
    `curl -X POST -d '{"branch":"master","commit_message":"x","actions":[]}' https://git.example.test/api/v4/projects/7/repository/commits`,
  ])('%s', (command) => {
    expect(mergesChange(command, ['trunk'])).toBe(true)
    setPersonRights({ behind: () => ['mia'], refusal: (_, act) => `no ${act}`, known: () => true, mainBranches: () => ['trunk'] })
    expect(personToolRefusal('s', { command })).toBe('no merge')
  })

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
    'az repos pr update --id 3 --auto-complete false',
    'curl https://api.bitbucket.org/2.0/repositories/acme/shop/pullrequests/3',
    'curl "https://dev.azure.com/acme/shop/_apis/git/repositories/shop/pullRequests/3?api-version=7.1"',
    `curl -X PATCH -d '{"status":"abandoned"}' https://dev.azure.com/acme/shop/_apis/git/repositories/shop/pullRequests/3`,
    'glab mr note 3 -m "please do not /merge"',
    'glab mr note 3 -m "See docs/merge, or /merge_requests/3"',
    'glab api projects/7/merge_requests/3/notes',
    'glab api projects/7/merge_trains',
    'printf "/merge\n" > notes.md',
    'git push -o merge_request.create -o merge_request.title="Auto merge" origin feature',
    'git push -o merge_request.create -o merge_request.description="See docs/merge" origin feature',
    'git config push.pushOption ci.skip',
    'git config --get push.pushOption',
    'git commit -m "explains merge_request.auto_merge"',
    'gh api repos/acme/shop/contents/README.md',
    'gh api repos/acme/shop/contents/README.md?ref=main',
    'gh api -X PUT repos/acme/shop/contents/README.md -f message=x -f content=eA== -f branch=feature',
    'gh api repos/acme/shop/git/refs -f ref=refs/heads/feature -f sha=$(git rev-parse main)',
    'glab api projects/7/repository/commits -f branch=feature -f start_branch=main -f commit_message=x',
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

  it('one that puts a request into a merge queue or a merge train merges it too (#2305)', () => {
    host(['merge'])
    for (const tool of ['enqueue_pull_request', 'enqueuePullRequest', 'add_to_merge_train', 'addToMergeTrain', 'start_merge_train', 'add_pull_request_to_merge_queue', 'api.add-to-merge-queue']) expect([tool, personToolRefusal('s', { source: 'host', tool })]).toEqual([tool, 'no merge'])
    for (const tool of ['list_merge_trains', 'get_merge_queue', 'address_merge_train_comment']) expect([tool, personToolRefusal('s', { source: 'host', tool })]).toEqual([tool, undefined])
  })

  it('a tool merges by what is in its input too, and the API of a Git server by where it goes', () => {
    host(['merge'])
    for (const [tool, input] of [
      ['update_pull_request', { id: 3, status: 'Completed' }], ['repo_update_pull_request', { pullRequestId: 3, autoComplete: true }], ['create_merge_request_note', { iid: 3, body: 'Ready.\n/merge' }],
      ['api_gitlab', { method: 'PUT', path: '/projects/7/merge_requests/3/merge' }], ['api_gitlab', { method: 'POST', path: '/projects/7/merge_trains/merge_requests/3' }], ['api_gitlab', { method: 'POST', path: '/projects/7/merge_requests/3/notes', params: { body: '/merge' } }],
      ['api_github', { method: 'POST', path: '/graphql', params: { query: 'mutation { mergePullRequest(input: {}) { clientMutationId } }' } }], ['api_azure', { method: 'PATCH', path: '/_apis/git/repositories/a/pullrequests/3', params: { status: 'completed' } }],
      ['push_files', { branch: 'main', files: [] }], ['create_or_update_file', { branch: 'refs/heads/master', path: 'a.md' }], ['api_gitlab', { method: 'POST', path: '/projects/7/repository/commits', params: { branch: 'main' } }],
    ] as [string, Record<string, unknown>][]) expect([tool, personToolRefusal('s', { source: 'git', tool, input })]).toEqual([tool, 'no merge'])
    for (const [tool, input] of [
      ['update_pull_request', { id: 3, status: 'Active', autoComplete: false }], ['create_merge_request_note', { iid: 3, body: 'somebody has to write /merge' }], ['create_issue', { title: 'mergePullRequest', body: 'status completed' }],
      ['api_gitlab', { method: 'GET', path: '/projects/7/merge_requests/3' }], ['push_files', { branch: 'feature', files: [] }], ['get_file_contents', { ref: 'main', path: 'a.md' }], ['api_gitlab', { method: 'GET', path: '/projects/7/repository/commits', params: { ref_name: 'main' } }],
    ] as [string, Record<string, unknown>][]) expect([tool, personToolRefusal('s', { source: 'git', tool, input })]).toEqual([tool, undefined])
  })

  it('what is refused now is told on, once for each try, and what is only asked is not (LST-3)', () => {
    const told: RefusedWork[] = []
    onRefusedWork((one) => { told.push(one) })
    host(['merge', 'sources', 'sign_ins', 'threads'])
    personToolRefusal('s', { command: 'gh pr merge 1' })
    personToolRefusal('s', { command: 'ls' })
    personToolRefusal('t', { source: 'github', tool: 'merge_pull_request' })
    personRefusal('s', 'sign_ins')
    stillMay('mia', 'threads')
    host([])
    personToolRefusal('s', { command: 'gh pr merge 1' })
    onRefusedWork(null)
    expect(told).toEqual([{ by: 'right', what: 'merge', sessionId: 's' }, { by: 'right', what: 'sources', sessionId: 't' }])
  })

  it('only a merge waits for what holds at this moment', async () => {
    host([])
    expect(rightsOfNow('s', { command: 'gh pr merge 1' })).toBeUndefined() // a host that cannot ask
    let not: PersonAct[] = []
    const asked: string[] = []
    setPersonRights({ behind: (id) => [`of-${id}`], refusal: (_, act) => (not.includes(act) ? `no ${act}` : undefined), known: () => true, askNow: async (people) => { asked.push(people.join('+')); not = ['merge'] } })
    for (const call of [{ command: 'ls' }, { command: 'git push origin feature' }, {}, { source: 'github', tool: 'list_pull_requests' }]) expect(rightsOfNow('s', call)).toBeUndefined()
    expect([asked, personToolRefusal('s', { command: 'gh pr merge 1' })]).toEqual([[], undefined])
    await rightsOfNow('s', { command: 'gh pr merge 1' })
    expect([asked, personToolRefusal('s', { command: 'gh pr merge 1' })]).toEqual([['of-s'], 'no merge'])
    await rightsOfNow('t', { source: 'github', tool: 'merge_pull_request' })
    not = []
    expect([await mayStillMerge('mia'), asked]).toEqual(['no', ['of-s', 'of-t', 'mia']])
    setPersonRights(null)
    expect([rightsOfNow('s', { command: 'gh pr merge 1' }), await mayStillMerge('mia')]).toEqual([undefined, 'yes'])
  })

  it('a source for somebody of whom the host has not heard yet waits until it asked', async () => {
    const known = new Set(['mia'])
    setPersonRights({ behind: (id) => [id], refusal: (people) => (people.every((one) => known.has(one)) ? undefined : 'left'), known: () => true, isNew: (people) => people.some((one) => !known.has(one)), askNow: async () => void known.add('sam') })
    expect([rightsOfNow('mia', { source: 'desk', tool: 'write_ticket' }), rightsOfNow('sam', { command: 'ls' })]).toEqual([undefined, undefined])
    await rightsOfNow('sam', { source: 'desk', tool: 'write_ticket' })
    expect(personToolRefusal('sam', { source: 'desk', tool: 'write_ticket' })).toBeUndefined()
    setPersonRights(null)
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

describe('a command that approves a change (PRQ-9)', () => {
  it.each([
    'gh pr review 12 --approve',
    'gh pr review --approve --body "fine"',
    'gh pr review 12 -a',
    'gh pr review 12 -ab "fine"',
    'gh pr review 12 --approve=true',
    'gh -R acme/shop pr review 12 --approve',
    'cd shop && GH_DEBUG=1 gh pr review 12 --approve',
    'bash -c "gh pr review 12 --approve"',
    'echo $(gh pr review 12 --approve)',
    'gh api -X POST repos/acme/shop/pulls/12/reviews -f event=APPROVE',
    'gh api repos/acme/shop/pulls/12/reviews --input - <<< \'{"event":"APPROVE"}\'',
    'gh api repos/acme/shop/pulls/12/reviews/7/events -f event=APPROVE',
    `gh api graphql -f query='mutation { addPullRequestReview(input: {pullRequestId: "x", event: APPROVE}) { clientMutationId } }'`,
    `curl -X POST -d '{"event":"APPROVE"}' https://api.github.com/repos/acme/shop/pulls/12/reviews`,
    'glab mr approve 3',
    'glab mr note 3 -m "/approve"',
    'glab mr note 3 --message=/approve',
    'glab mr note 3 -m "/submit_review approve"',
    'glab api projects/7/merge_requests/3/notes -f body=/approve',
    `curl -X POST -d '{"body":"Fine.\\n/approve"}' https://git.example.test/api/v4/projects/7/merge_requests/3/discussions`,
    'glab api -X POST projects/7/merge_requests/3/approve',
    'git push -o merge_request.create -o merge_request.description=/approve origin feature',
    'curl -X POST https://git.example.test/api/v4/projects/7/merge_requests/3/approve?sha=abc',
    'az repos pr set-vote --id 3 --vote approve',
    'az repos pr set-vote --id 3 --vote=approve-with-suggestions',
    `curl -X PUT -d '{"vote": 10}' https://dev.azure.com/acme/shop/_apis/git/repositories/shop/pullRequests/3/reviewers/me?api-version=7.1`,
    'curl -X POST https://api.bitbucket.org/2.0/repositories/acme/shop/pullrequests/3/approve',
    `curl -X PUT -d '{"status":"APPROVED"}' https://git.example.test/rest/api/latest/projects/A/repos/shop/pull-requests/3/participants/bot`,
  ])('%s', (command) => expect(approvesChange(command)).toBe(true))

  it.each([
    '',
    'gh pr review 12 --comment --body "somebody has to approve it"',
    'gh pr review 12 --request-changes -b "no"',
    'gh pr review 12 --approve=false',
    'gh pr comment 12 --body "please approve"',
    'gh pr view 12 --json reviewDecision',
    'gh api repos/acme/shop/pulls/12/reviews',
    `gh api repos/acme/shop/pulls/12/reviews -f event=COMMENT -f body="approve"`,
    'glab mr view 3',
    'glab mr note 3 -m "ready to approve"',
    'glab mr note 3 -m "somebody has to write /approve"',
    'glab api projects/7/issues/3/notes -f body=/approve',
    'git push -o merge_request.create -o merge_request.description="somebody has to write /approve" origin feature',
    'glab api projects/7/merge_requests/3/approvals',
    'az repos pr set-vote --id 3 --vote wait-for-author',
    'echo "gh pr review --approve"',
    'git commit -m "gh pr review --approve"',
    'grep -rn "APPROVE" src',
  ])('not %s', (command) => expect(approvesChange(command)).toBe(false))
})

describe('an approval by the agent (PRQ-9)', () => {
  const host = (approvals?: () => string | undefined) => setPersonRights({ behind: () => ['a'], refusal: () => undefined, known: () => true, ...(approvals ? { approvals } : {}) })

  it('is refused where the host says so, whoever asked', () => {
    host(() => 'never')
    expect(personToolRefusal('s', { command: 'gh pr review 12 --approve' })).toBe('never')
    expect(personToolRefusal('s', { command: 'gh pr review 12 --comment -b ok' })).toBeUndefined()
    expect(personToolRefusal('s', { source: 'git', tool: 'approve_merge_request', input: {} })).toBe('never')
    expect(personToolRefusal('s', { source: 'git', tool: 'pull_request_review_write', input: { method: 'create', event: 'APPROVE' } })).toBe('never')
    expect(personToolRefusal('s', { source: 'git', tool: 'pull_request_review_write', input: { method: 'create', event: 'COMMENT', body: 'APPROVE' } })).toBeUndefined()
    expect(personToolRefusal('s', { source: 'git', tool: 'vote_pull_request', input: { vote: 10 } })).toBe('never')
    expect(personToolRefusal('s', { source: 'tickets', tool: 'approve_invoice', input: { status: 'approved' } })).toBeUndefined()
  })

  it('is not looked at with the switch off, nor on the desktop', () => {
    host(() => undefined)
    expect(personToolRefusal('s', { command: 'gh pr review 12 --approve' })).toBeUndefined()
    host()
    expect(personToolRefusal('s', { command: 'gh pr review 12 --approve' })).toBeUndefined()
    setPersonRights(null)
    expect(personToolRefusal('s', { command: 'gh pr review 12 --approve' })).toBeUndefined()
  })
})
