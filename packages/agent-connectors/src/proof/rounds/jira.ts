import { about, type Round } from '../round.ts'
import { always, has, neededFields, ownField, TEXT } from './help.ts'

/** Jira Cloud, and Jira on a server of the company. */
export const jira: Round = {
  back: { 'make-issue': ({ issue }) => ['delete-issue', { issue }] },
  async run(here) {
    const { account, system, read, make, change, start, choices, fields, refused, pick, part, name, day, file, mark } = here
    const projects = await read('find-projects', {})
    const { project } = pick(projects, (one: any) => !one.isService, 'a project')
    await choices('project', {}, { has: has('value', project) })
    const { kinds } = await read('read-project', { project })
    const { kind } = pick(kinds, (one: any) => !one.isPart && one.kind !== 'Epic', 'a kind of issue')
    await choices('kind', { project })
    await choices('state', { project })
    const { value: priority } = pick(await choices('priority'), always, 'a priority')
    const { value: component } = pick(await choices('component', { project }), always, 'a component')
    if (system === 'jira') await choices('label')
    const own = await fields(`${project}/${kind}`)
    await read('find-people', { words: account.name.split(' ')[0]! }, { has: (all: any[]) => all.length > 0 })

    const { issue } = await make('make-issue', { project, kind, title: name('an issue'), text: 'A **bold** word.', due: day(5), more: neededFields(own, here) })
    await read('read-issue', { issue }, { has: { title: name('an issue'), project, kind, due: day(5) } })
    const label = mark.replaceAll(' ', '-')
    await change('change-issue', { issue, title: name('an issue, changed'), addText: 'One more line.', addLabels: [label], priority })
    await read('read-issue', { issue }, { has: { title: name('an issue, changed'), priority, labels: (all: string[]) => all.includes(label), text: (text: string) => text.includes('**bold**') && text.includes('One more line.') } })
    await change('change-issue', { issue, components: [component] })
    await change('change-issue', { issue, more: ownField(own, here) })
    await part(async () => {
      const { to } = pick(await read('read-moves', { issue }), (one: any) => one.needs.length === 0 && one.stage !== 'open', 'a move that needs nothing')
      await change('move-issue', { issue, to })
      await read('read-issue', { issue }, { has: { state: to } })
      await start('issue-moved', { project, alsoOwn: true }, { issue, state: to }, { within: '2m' })
    })
    await part(async () => {
      const { comment } = await change('write-comment', { issue, text: name('a comment') })
      await read('read-comments', { issue }, { has: has('comment', comment) })
      await start('comment-written', { project, alsoOwn: true }, { comment }, { within: '2m' })
      await change('remove-comment', { issue, comment })
    })
    await part(async () => {
      const { file: added } = await change('add-file', { issue, file: file('Nexgile check.txt', TEXT, name('a file')) })
      await read('read-file', { file: added }, { holds: name('a file') })
      await change('remove-file', { file: added })
    })
    await read('find-issues', { project: [project], label }, { within: '2m', has: has('issue', issue) })
    await start('issue-made', { project, alsoOwn: true }, { issue }, { within: '2m' })
    await start('issue-changed', { project, alsoOwn: true }, { issue }, { within: '2m' })
    await part(async () => {
      const { project: desk } = pick(projects, (one: any) => one.isService, 'a project of Jira Service Management')
      const { kinds: asked } = await read('read-project', { project: desk })
      const { kind: request } = pick(asked, (one: any) => !one.isPart, 'a kind of request')
      const made = await make('make-issue', { project: desk, kind: request, title: name('a request'), more: neededFields(await fields(`${desk}/${request}`), here) })
      const { comment } = await change('write-note', { issue: made.issue, text: name('a note') })
      await read('read-comments', { issue: made.issue }, { has: about(comment, (all: any[]) => all.some((one) => one.comment === comment && one.isInternal)) })
    })
    const gone = await make('make-issue', { project, kind, title: name('one that goes at once'), more: neededFields(own, here) })
    await change('delete-issue', { issue: gone.issue })
    await refused('read-issue', { issue: gone.issue }, 'not_found')
  },
}
