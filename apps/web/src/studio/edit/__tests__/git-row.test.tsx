/** "Open pull requests" among the tools of an agent (TOL-5): what stands there, and what a press does to the files. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { isError } from '@nexgile/agent-picture'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, rightOf, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { giveGit, gitToolsOf, takeGit, type GitWords } from '../git-tools'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const AGENT = 'letter-reader'
const READER = `agents/${AGENT}.yaml`
const OPEN = 'ontology/actions/open-pull-request.yaml'
const refund = example('refund')
const DAY = '2026-12-31'
/** A project whose agent works in a repository and has nothing with which it could send something there. */
const REPAIRER = 'repairer'
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const mender: PackageFiles = new Map([...example('small-repair')].flatMap(([path, content]): Array<[string, Uint8Array]> => {
  if (/^(ontology\/(actions|objects|reads\/(?!get-issue))|tests\/)/.test(path)) return []
  if (path.endsWith('.cedar')) return [[path, bytes('permit (\n  principal == Workflow::"repair-issue",\n  action == Action::"get-issue",\n  resource\n);\n')]]
  return [[path, path === `agents/${REPAIRER}.yaml` ? bytes(new TextDecoder().decode(content).replace(/^mode: act\ntools: .*$/m, 'mode: read\ntools: []')) : content]]
}))
const WORDS: GitWords = {
  connection: 'The Git server', object: 'Pull request of an agent', goesOn: 'It repairs what is open already.', answers: 'It answers people who have asked.',
  calls: { open_pull_request: 'Open a pull request', push: 'Push a repair of it', answer_review: 'Answer in a pull request', pull_requests: 'Pull requests of a branch', branch: 'Where a branch stands', comments: 'Comments in a pull request' },
  fields: { repository: 'Repository', branch: 'Branch', into: 'It goes to', commit: 'Last commit', title: 'Title', text: 'Text', commits: 'Commits', files: 'Files', added: 'New lines', removed: 'Lines taken out', pull_request: 'Pull request', comment: 'The comment' },
}
const after = (files: PackageFiles, commands: readonly Command[]): PackageFiles =>
  commands.reduce((now, command) => {
    const done = edit(now, command)
    if (!done.ok) throw new Error(`${JSON.stringify(command)}: ${done.problem.message}`)
    return done.files
  }, files)
const give = (files: PackageFiles, agent = AGENT) => after(files, giveGit(files, agent, WORDS, DAY))
const take = (files: PackageFiles, agent = AGENT) => after(files, takeGit(agent, gitToolsOf(files, agent)))
const valueOf = (files: PackageFiles, path: string) => lookAt(files, path)?.value as Record<string, Json>
const set = (files: PackageFiles, file: string, path: string[], value: Json) => after(files, [{ do: 'setField', file, path, value }])
const mistakes = (files: PackageFiles) => checkPackage(files).findings.filter(isError).map(({ code, file, path }) => `${code} ${file} ${path.join('.')}`)
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')
const formOf = (files: PackageFiles, groups = ['cnx', 'sbx'], more: Partial<Editing> = {}) => {
  const editing = { files, model: readPackage(files).package.model, findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(groups), run: () => null, ...more } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={READER} path={[]} title="Letter reader" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}
/** Somebody has said who decides, and the owner has approved the entries of the business map. */
function ready(files: PackageFiles): PackageFiles {
  const drafts = ['actions/open-pull-request', 'actions/push-repair', 'actions/answer-review', 'reads/open-pull-requests', 'reads/get-branch', 'reads/get-comments', 'objects/pull-request']
  return after(files, [
    { do: 'setField', file: OPEN, path: ['approval', 'by'], value: 'role:finance-lead' }, { do: 'setField', file: OPEN, path: ['approval', 'stand_in'], value: 'role:finance-head' },
    ...drafts.map((one): Command => ({ do: 'setField', file: `ontology/${one}.yaml`, path: ['state'], value: 'approved' })),
  ])
}

describe('the row', () => {
  test('stands among the tools once Studio offers workbenches and connections, and what an agent has shows in any case', () => {
    expect(textOf(formOf(refund))).toContain('Open pull requests Pushes its work to a branch of its own and opens a pull request. It never merges')
    expect(formOf(refund)).toContain('data-git="off"')
    for (const groups of [['cnx'], ['sbx'], []]) expect(formOf(refund, groups)).not.toContain('data-git=')
    expect(formOf(give(refund), [])).toContain('data-git="on"')
  })

  test('keeps the fields open until somebody has said who decides, and says it in its own line then', () => {
    const begun = formOf(set(give(refund), OPEN, ['approval', 'by'], ''))
    expect(begun).toContain('data-field="stand_in"')
    const html = formOf(ready(give(refund)))
    expect(textOf(html)).toContain('Open pull requests finance-lead says yes before one is opened. It never merges')
    expect(html).toContain('aria-label="Who says yes: Open pull requests"')
    expect(html).not.toContain('data-field="stand_in"')
  })

  test('is off for an agent that only answers or only repairs: that action stands in the list, like any other one', () => {
    const files = ready(give(mender, REPAIRER))
    for (const id of ['push-repair', 'answer-review']) {
      const only = set(files, `agents/${REPAIRER}.yaml`, ['tools'], [`action:${id}`])
      expect(gitToolsOf(only, REPAIRER)).toEqual({ isOn: false, has: [] })
      expect(gitToolsOf(give(only, REPAIRER), REPAIRER)).toMatchObject({ isOn: true, has: { length: 3 } })
    }
  })

  test('stands for its actions: the list of the tools has none of them a second time', () => {
    const html = formOf(ready(give(refund)))
    const list = html.slice(html.indexOf('data-field="tools"'), html.indexOf('data-web-search'))
    for (const id of ['open-pull-request', 'push-repair', 'answer-review']) expect(list).not.toContain(`value="action:${id}" selected`)
  })
})

describe('a press', () => {
  test('makes the connection, the object, the reads and the actions, and only who decides is left to say', () => {
    expect(mistakes(mender)).toEqual([])
    const files = give(refund)
    expect(valueOf(files, 'connections.yaml').connections).toMatchObject({ code: { kind: 'git', title: 'The Git server', access: 'itself' } })
    const own = give(mender, REPAIRER)
    expect(valueOf(own, `agents/${REPAIRER}.yaml`)).toMatchObject({ mode: 'act', tools: ['action:open-pull-request', 'action:push-repair', 'action:answer-review'] })
    expect(valueOf(own, OPEN)).toMatchObject({ connection: 'code', call: { git: 'open_pull_request' }, effect: 'final', undo: null, check: { read: 'open-pull-requests' }, state: 'draft', approval: { when: 'always', by: 'role:shop-team' } })
    for (const id of ['open-pull-request', 'push-repair', 'answer-review']) expect(rightOf(own, { part: 'agents', id: REPAIRER }, id)).not.toBe('nobody')
    const limits = ['open-pull-request', 'push-repair', 'answer-review'].map((id) => valueOf(own, `ontology/actions/${id}.yaml`).limit as Record<string, Json>)
    expect(limits.map(({ max, per, for: of }) => `${max} per ${per} for ${of}`)).toEqual(['20 per day for area', '60 per day for area', '20 per case for agent'])
    expect(mistakes(own).filter((one) => one.includes('ontology/')).filter((one) => !one.includes('NOT_APPROVED'))).toEqual([`missing ${OPEN} approval.stand_in`])
    expect(mistakes(ready(own))).toEqual([])
  })

  test('makes nothing a second time: for another agent, or after it was switched off', () => {
    const files = ready(give(mender, REPAIRER))
    expect(gitToolsOf(take(files, REPAIRER), REPAIRER)).toEqual({ isOn: false, has: [] })
    const again = give(take(files, REPAIRER), REPAIRER)
    expect([...again.keys()].sort()).toEqual([...files.keys()].sort())
    expect(gitToolsOf(again, REPAIRER)).toEqual(gitToolsOf(files, REPAIRER))
    expect(giveGit(files, REPAIRER, WORDS, DAY)).toEqual([])
    expect(mistakes(again)).toEqual([])
  })

  test('takes the connection and the names that are there', () => {
    const there = after(refund, [{ do: 'addThing', part: 'connections', id: 'our-server', value: { kind: 'git', title: 'Our server', access: 'itself' } }, { do: 'addThing', part: 'reads', id: 'get-branch', value: { title: 'Another one' } }])
    const files = give(there)
    expect(Object.keys(valueOf(files, 'connections.yaml').connections as object)).not.toContain('code')
    expect(valueOf(files, 'ontology/actions/push-repair.yaml')).toMatchObject({ connection: 'our-server', check: { read: 'get-branch-2' } })
  })

  test('a file that is half written does not stop it', () => {
    for (const text of ['', 'title: Reader\ntools: nothing\n', 'title: Reader\ntools: [3, null, "action:"]\n']) {
      const files = new Map(refund).set(READER, bytes(text))
      expect(gitToolsOf(files, AGENT)).toEqual({ isOn: false, has: [] })
    }
  })
})
