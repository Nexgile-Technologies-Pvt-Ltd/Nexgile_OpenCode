import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Round } from '../round.ts'
import { always, has, ownField, TEXT } from './help.ts'

const NAME: DataSchema = { type: 'string', maxLength: 200 }
const place = (repo: string) => { const [owner, name] = repo.split('/'); return { owner, name } }
const inRepository = (path: string, right: string[], more: string[] = []) => ({
  right, input: { type: 'object' as const, properties: Object.fromEntries(['owner', 'name', ...more].map((one) => [one, NAME])), required: ['owner', 'name', ...more] }, request: { method: 'DELETE' as const, path: `/repos/{owner}/{name}${path}` },
})

/**
 * What GitHub deletes only for an administrator stays closed: issues, discussions and pull requests. Everything else goes.
 * The branch begins one commit before the newest one, so that there is something to bring up to date.
 */
export const github: Round = {
  asks: {
    repo: { title: { en: 'A repository that is only for tests, with its owner', de: 'Ein Repository, das nur für Tests da ist, mit seinem Eigentümer' }, example: 'acme/try-out', pattern: '^[\\w.-]+/[\\w.-]+$' },
    workflow: { title: { en: 'The file of a workflow there that somebody may start by hand and that does no harm. Leave it empty when there is none', de: 'Die Datei eines Workflows dort, den man von Hand starten darf und der nichts anrichtet. Leer lassen, wenn es keinen gibt' }, example: 'check.yml', pattern: '^[\\w.-]+\\.ya?ml$' },
    newRepository: { title: { en: 'The name of a repository that is not there yet, with its owner. The check makes it and deletes it. Leave it empty when the account may not delete repositories', de: 'Der Name eines Repositorys, das es noch nicht gibt, mit Eigentümer. Die Prüfung legt es an und löscht es. Leer lassen, wenn das Konto keine Repositorys löschen darf' }, example: 'acme/nexgile-check', pattern: '^[\\w.-]+/[\\w.-]+$' },
  },
  there: {
    'find-projects': ({ repo }) => ({ owner: repo?.split('/')[0] }),
    compare: ({ repo, branch }) => ({ repo, from: branch, to: branch }),
  },
  back: {
    'make-issue': ({ repo, issue }) => ['close-issue', { repo, issue, reason: 'not_planned' }],
    'make-branch': ({ repo, branch }) => ['delete-own-branch', { repo, branch }],
    'make-pull-request': ({ repo, pull }) => ['close-pull-request', { repo, pull }],
    'make-release': ({ repo, release }) => ['delete-release-draft', { repo, release }],
    'publish-release': ({ repo, release, tag }) => [['remove-release', { ...place(repo), release }], ['remove-tag', { ...place(repo), tag }]],
    'make-repository': ({ repo }) => ['remove-repository', place(repo)],
    'make-label': ({ repo, label }) => ['remove-label', { ...place(repo), label }],
    'make-milestone': ({ repo, link }) => ['remove-milestone', { ...place(repo), milestone: link.split('/').at(-1) }],
    'make-discussion': ({ repo, discussion }) => ['close-discussion', { repo, discussion, reason: 'outdated' }],
    'add-to-project': ({ project, entry, wasThere }) => (wasThere ? null : ['take-out-of-project', { project, entry }]),
  },
  tidies: {
    // https://docs.github.com/en/rest/releases/releases#delete-a-release
    'remove-release': inRepository('/releases/{release}', ['contents:write'], ['release']),
    // https://docs.github.com/en/rest/git/refs#delete-a-reference
    'remove-tag': inRepository('/git/refs/tags/{tag}', ['contents:write'], ['tag']),
    // https://docs.github.com/en/rest/repos/repos#delete-a-repository
    'remove-repository': inRepository('', ['administration:write']),
    // https://docs.github.com/en/rest/issues/labels#delete-a-label
    'remove-label': inRepository('/labels/{label}', ['issues:write'], ['label']),
    // https://docs.github.com/en/rest/issues/milestones#delete-a-milestone
    'remove-milestone': inRepository('/milestones/{milestone}', ['issues:write'], ['milestone']),
  },
  async run(here) {
    const { account, given, read, make, change, gone, start, choices, fields, refused, pick, part, name, day, file, mark } = here
    const repo = given('repo')
    const slug = mark.toLowerCase().replaceAll(' ', '-')
    const { about, branch: main } = await read('read-repository', { repo })
    // what stands there already, so that nothing is lost whenever this ends
    await change('change-repository', { repo, about })
    await read('find-repositories', { words: `${repo}`.split('/')[1]! })
    await choices('repo', {}, { has: has('value', repo) })
    for (const of of ['kind', 'status', 'label', 'milestone']) await choices(of, { repo })
    const people = await read('find-people', { repo })
    await read('list-people-of-repository', { repo })
    const other = pick(people, (one: any) => one.person !== account.name && one.name !== null, 'another person who may work in the repository')

    // ── issues
    const { label } = await make('make-label', { repo, label: slug, color: 'd73a4a', about: mark })
    const milestone = await make('make-milestone', { repo, title: name('a milestone'), due: day(20) })
    await change('change-milestone', { repo, milestone: milestone.milestone, text: name('changed') })
    const kind = await fields('issue')
    const { issue } = await make('make-issue', { repo, title: name('an issue'), text: 'A **bold** word.', labels: [label], milestone: milestone.milestone })
    await read('read-issue', { repo, issue }, { has: { title: name('an issue'), state: 'open', labels: [label] } })
    await change('change-issue', { repo, issue, title: name('an issue, changed'), addText: 'One more line.' })
    await part(async () => void (await change('change-issue', { repo, issue, more: ownField(kind, here) })))
    await change('label-issue', { repo, issue, remove: [label] })
    await change('assign', { repo, issue, add: [account.name] })
    await change('lock-issue', { repo, issue, reason: 'resolved' })
    await change('unlock-issue', { repo, issue })
    await part(async () => {
      const { comment } = await change('write-comment', { repo, issue, text: name('a comment') })
      await read('read-comments', { repo, issue }, { has: has('comment', comment) })
      await start('comment-written', { repo, alsoOwn: true }, { comment })
      await change('delete-comment', { repo, comment })
    })
    await change('close-issue', { repo, issue, reason: 'completed' })
    await start('issue-moved', { repo, alsoOwn: true }, { issue, state: 'closed' })
    await change('reopen-issue', { repo, issue })
    await start('issue-made', { repo, alsoOwn: true }, { issue })
    await start('issue-changed', { repo, alsoOwn: true }, { issue })
    // "It takes some time until the search knows what is new"
    await read('find-issues', { words: mark, repos: [repo] }, { within: '5m', has: has('issue', issue) })
    await refused('read-issue', { repo, issue: 99_999_999 }, 'not_found')

    // ── a project, when the owner has one
    await part(async () => {
      const { project } = pick(await read('find-projects', { owner: `${repo}`.split('/')[0]! }), (one: any) => !one.isClosed, 'a project of the owner of the repository')
      const { fields: columns } = await read('read-project', { project })
      const { entry } = await make('add-to-project', { project, repo, issue })
      const column = pick(columns, (one: any) => one.kind === 'choice' && one.choices.length > 0, 'a field with choices in the project')
      await change('change-field-in-project', { project, entry, field: column.field, value: column.choices[0].value })
      await read('list-project-entries', { project }, { has: has('entry', entry) })
    })

    // ── a branch, commits and a pull request
    const commits = await read('list-commits', { repo, branch: main })
    await read('list-tags', { repo })
    const branch = `agent/${slug}`
    await make('make-branch', { repo, branch, ...(commits[1] && { from: commits[1].commit }) })
    await part(async () => {
      const path = `${slug}/a.txt`
      const { commit } = await change('make-commit', { repo, branch, message: name('a commit'), files: [{ path, text: 'One\nTwo\nThree\n' }] })
      await read('read-commit', { repo, commit }, { has: { message: (text: string) => text.startsWith(name('a commit')) } })
      await read('list-branches', { repo, words: slug }, { has: has('branch', branch) })
      await read('find-files', { repo, folder: slug, branch }, { has: has('path', path) })
      await read('read-file', { repo, path, branch }, { has: { text: 'One\nTwo\nThree\n' } })
      await change('write-file', { repo, branch, path: `${slug}/b.txt`, text: name('a file'), message: name('one more file') })
      await change('delete-file', { repo, branch, path: `${slug}/b.txt`, message: name('one file less') })
      await read('compare', { repo, from: main, to: branch }, { has: { isSame: false } })
      await start('commits-pushed', { repo, branch, alsoOwn: true }, { branch, kind: 'written' }, { within: '1m' })

      const { pull } = await make('make-pull-request', { repo, from: branch, title: name('a pull request'), text: 'Please **do not** merge it.' })
      await read('read-pull-request', { repo, pull }, { has: { title: name('a pull request'), state: 'open', from: (from: string) => from.endsWith(branch) } })
      await read('read-changes', { repo, pull }, { has: has('path', path) })
      await read('read-checks', { repo, pull })
      await change('change-pull-request', { repo, pull, title: name('a pull request, changed'), addLabels: [label] })
      await change('bring-up-to-date', { repo, pull })
      await part(async () => {
        await change('ask-for-review', { repo, pull, people: [other.person] })
        await change('take-back-review-request', { repo, pull, people: [other.person] })
      })
      await part(async () => {
        const { comment } = await change('write-review-comment', { repo, pull, path, line: 2, text: name('a remark') })
        const { comment: answer } = await change('answer-review-comment', { repo, pull, comment, text: name('an answer') })
        const { review } = await change('write-review', { repo, pull, text: name('a review') })
        await read('read-reviews', { repo, pull }, { has: has('comment', comment) })
        await start('review-written', { repo, alsoOwn: true }, { review })
        await change('delete-review-comment', { repo, comment: answer })
        await change('delete-review-comment', { repo, comment })
      })
      await start('pull-request-made', { repo, alsoOwn: true }, { pull })
      await read('find-pull-requests', { words: mark, repos: [repo] }, { within: '5m', has: has('pull', pull) })
      await change('close-pull-request', { repo, pull })
      await change('reopen-pull-request', { repo, pull })
    })
    await part(async () => {
      const { path } = pick(await read('find-files', { repo }), (one: any) => one.kind === 'file', 'a file')
      await read('read-file', { repo, path })
    })
    await read('find-commits', { words: `${commits[0]?.message ?? 'a'}`.split(/\W+/)[0] || 'a', repos: [repo] })
    await read('find-code', { words: 'a', repos: [repo] })

    // ── releases
    await part(async () => {
      await read('list-releases', { repo })
      const { text } = await read('write-release-notes', { repo, tag: slug })
      const draft = await make('make-release', { repo, tag: slug, title: name('a release'), text })
      const { release } = draft
      await change('change-release', { repo, release, text: name('changed'), isPreview: true })
      const { file: added } = await change('add-release-file', { repo, release, file: file('nexgile-check.txt', TEXT, name('a file')) })
      await read('read-release', { repo, release }, { has: { title: name('a release'), isDraft: true, files: has('file', added) } })
      await read('read-release-file', { repo, file: added }, { holds: name('a file') })
      await change('delete-release-file', { repo, release, file: added })
      await make('publish-release', { repo, release, isLatest: false }, { unnamed: 'it names the draft that the check has made' })
      await gone(draft)
      await start('release-published', { repo, alsoOwn: true, alsoPreviews: true }, { release })
      const second = await make('make-release', { repo, tag: `${slug}-2`, title: name('a second one') })
      await change('delete-release-draft', { repo, release: second.release })
    })

    // ── workflows
    await part(async () => {
      await read('list-workflows', { repo })
      await choices('workflow', { repo })
      const runs = await read('list-workflow-runs', { repo })
      await read('read-artifact', { repo, artifact: await firstArtifact(here, repo, runs) })
      const { run } = await change('start-workflow', { repo, workflow: given('workflow') })
      const found = run ?? (pick(await read('list-workflow-runs', { repo, workflow: given('workflow') }, { within: '1m', has: (all: any[]) => all.some((one) => one.because === 'workflow_dispatch') }), (one: any) => one.because === 'workflow_dispatch', 'the run that was started')).run
      await change('stop-workflow-run', { repo, run: found }, { elseMissing: 'a run that still goes' })
      await read('read-workflow-run', { repo, run: found }, { within: '5m', has: { result: (result: string) => result !== 'runs' && result !== 'waits' } })
      await read('list-workflow-runs', { repo, workflow: given('workflow') })
      await change('run-again', { repo, run: found, all: true })
      await change('stop-workflow-run', { repo, run: found }, { elseMissing: 'a run that still goes' })
    })
    await start('workflow-run-failed', { repo, alsoOwn: true }, null)

    // ── discussions
    await part(async () => {
      const { value: category } = pick(await choices('category', { repo }), (one: any) => one.value !== 'Announcements', 'a category of discussions')
      const { discussion } = await make('make-discussion', { repo, category, title: name('a discussion'), text: 'A **bold** word.' })
      const { comment } = await change('write-in-discussion', { repo, discussion, text: name('a comment') })
      await read('read-discussion', { repo, discussion }, { has: { title: name('a discussion'), talk: has('comment', comment) } })
      await change('delete-discussion-comment', { repo, discussion, comment })
      await change('close-discussion', { repo, discussion, reason: 'resolved' })
      await change('reopen-discussion', { repo, discussion })
      await read('find-discussions', { repo, words: mark }, { within: '5m', has: has('discussion', discussion) })
    })
    await make('make-repository', { repo: given('newRepository'), about: mark })
  },
}

/** The first file of a workflow run that is still there. Runs without files are the rule, so a few are looked at. */
async function firstArtifact({ read, pick }: Parameters<Round['run']>[0], repo: string, runs: any): Promise<any> {
  for (const { run } of Array.isArray(runs) ? runs.slice(0, 5) : []) {
    const { files } = await read('read-workflow-run', { repo, run })
    const found = Array.isArray(files) ? files.find((one: any) => !one.isGone) : undefined
    if (found) return found.artifact
  }
  return pick([], always, 'a run with a file')
}
