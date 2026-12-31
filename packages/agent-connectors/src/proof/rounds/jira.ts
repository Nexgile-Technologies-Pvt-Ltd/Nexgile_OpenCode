import { about, type Here, missing, type Round } from '../round.ts'
import { always, has, neededFields, ownField, TEXT } from './help.ts'

const [NUMBER, KEY] = [{ type: 'string', maxLength: 20 }, { type: 'string', maxLength: 10 }] as const
/** The fields that a new issue needs, as the list of `make-issues` takes them. */
const inList = (fields: Record<string, any>) => Object.entries(fields).map(([field, value]) => ({ field, ...(Array.isArray(value) ? { values: value.map(String) } : { value: String(value) }) }))

/** What a choice gives in the box: the name, or the number where two have the same name. */
const chosen = (value: string, called: string) => about([value, called], (all: any[]) => all.some((one) => one.value === value || one.value === called))

/** What stands beside an issue: links, pages, hours, and whoever watches. */
async function around({ account, given, read, change, choices, pick, part, name, at }: Here, issue: any, other: any): Promise<void> {
  await part(async () => {
    const { relation } = pick(await read('list-kinds-of-link', {}), always, 'a kind of link')
    await choices('relation', {}, { has: has('value', relation) })
    const { link } = await change('link-issues', { issue, relation, other })
    await read('read-links', { issue }, { has: { links: about(link, (all: any[]) => all.some((one) => one.link === link && one.issue === other)) } })
    await change('remove-link', { issue, link })
  })
  await part(async () => {
    const { link } = await change('link-page', { issue, url: 'https://example.com/nexgile-check', title: name('a page') })
    await read('read-links', { issue }, { has: { pages: has('link', link) } })
    await change('remove-link', { issue, link })
  })
  await part(async () => {
    const { log } = await change('write-work-log', { issue, time: '1h 30m', startedAt: at(-120), text: name('an hour') })
    await read('read-work-logs', { issue }, { has: about(log, (all: any[]) => all.some((one) => one.log === log && one.minutes === 90)) })
    await change('change-work-log', { issue, log, time: '2h' })
    await change('delete-work-log', { issue, log })
  })
  await part(async () => {
    await change('add-watcher', { issue, person: account.id })
    await read('list-watchers', { issue }, { has: { watchers: has('person', account.id) } })
    await change('remove-watcher', { issue, person: account.id })
    await change('tell-about-issue', { issue, text: name('a notice'), people: [given('colleague')] })
  })
}

/** A sprint that is taken away again before it has begun. */
async function planned({ read, make, change, choices, pick, name, at }: Here, project: any, issue: any): Promise<void> {
  const { board, name: called } = pick(await read('list-boards', { project }), (one: any) => one.kind === 'scrum', 'a board with sprints')
  await choices('board', { project }, { has: chosen(board, called) })
  await read('read-board', { board })
  // Jira takes 30 characters
  const { sprint } = await make('make-sprint', { board, name: name('a sprint') })
  await choices('sprint', { board }, { has: chosen(sprint, name('a sprint')) })
  await read('list-sprints', { board, state: ['planned'] }, { has: has('sprint', sprint) })
  await change('change-sprint', { sprint, goal: name('a goal'), startsAt: at(1_440), endsAt: at(15 * 1_440) })
  await change('move-to-sprint', { sprint, issues: [issue] })
  await read('read-sprint', { sprint }, { within: '2m', has: { issues: has('issue', issue) } })
  await read('find-issues-on-board', { board, where: 'sprint', sprint }, { within: '2m', has: has('issue', issue) })
  await change('move-to-backlog', { issues: [issue] })
}

/** A version, up to its release and back. */
async function versioned({ read, make, change, choices, before, start, name, day }: Here, project: any): Promise<void> {
  const { version } = await make('make-version', { project, name: name('a version'), startsOn: day(1), releasesOn: day(10) })
  await choices('version', { project }, { has: chosen(version, name('a version')) })
  await read('list-versions', { project, state: 'open' }, { has: has('version', version) })
  await change('change-version', { project, version, name: name('a version, changed') })
  await before('version-released', { project })
  await change('release-version', { project, version, day: day(9) })
  await start('version-released', { project }, { version }, { within: '2m' })
  await change('reopen-version', { project, version })
}

/** A project of our own, with a sprint that begins and ends in it. Only somebody who administers Jira can make one. */
async function ofProject({ read, make, change, choices, before, start, gone, pick, part, name, at, mark }: Here): Promise<void> {
  const { value: kindOfProject } = pick(await choices('project-kind'), (one: any) => one.value === 'scrum', 'a kind of project with sprints')
  const { project } = await make('make-project', { project: `NX${mark.replace(/\D/g, '').slice(0, 8)}`, name: name('a project'), kind: kindOfProject })
  await change('change-project', { project, about: name('a text'), newIssuesGoTo: 'nobody' })
  await part(async () => {
    const { board } = pick(await read('list-boards', { project }, { within: '1m', has: (all: any[]) => all.length > 0 }), always, 'a board with sprints')
    const { kinds } = await read('read-project', { project })
    const { kind } = pick(kinds, (one: any) => !one.isPart && one.kind !== 'Epic', 'a kind of issue')
    const made = await make('make-sprint', { board, name: name('one to end') })
    const { sprint } = made
    const { issue } = await make('make-issue', { project, kind, title: name('one that stays open') })
    await change('move-to-sprint', { sprint, issues: [issue] })
    await before('sprint-began-or-ended', { board })
    // by its name: the number of a sprint can be so short that it says nothing about whose it is
    const its = { board, sprint: name('one to end') }
    await change('start-sprint', { ...its, startsAt: at(0), endsAt: at(14 * 1_440) })
    await start('sprint-began-or-ended', { board }, { sprint, change: 'began' }, { within: '2m' })
    const { state } = await change('close-sprint', { ...its, openTo: 'backlog' })
    // nobody can delete one that has run. It goes with its project
    if (state === 'closed') await gone(made)
  })
}

/** Jira Cloud, and Jira on a server of the company. */
export const jira: Round = {
  asks: { colleague: { title: { en: 'The mail address of somebody who may see the issues of the first project. Jira sends them a notice', de: 'Die Mailadresse von jemandem, der die Vorgänge des ersten Projekts sehen darf. Jira schickt eine Mitteilung dorthin' }, example: 'alex@example.com' } },
  back: {
    'make-issue': ({ issue }) => ['delete-issue', { issue }],
    'make-issues': ({ issues }) => issues.filter((one: any) => one.issue !== null).map(({ issue }: any) => ['delete-issue', { issue }]),
    'make-sprint': ({ sprint }) => ['delete-sprint', { sprint }],
    'make-version': ({ version }) => ['remove-version', { version }],
    'make-project': ({ project }) => ['remove-project', { project }],
  },
  // both are gone for good, so no agent gets them
  tidies: {
    // https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-project-versions/#api-rest-api-3-version-id-removeandswap-post
    'remove-version': { right: ['manage:jira-project'], input: { type: 'object', properties: { version: NUMBER }, required: ['version'] }, request: { method: 'POST', path: '/version/{version}/removeAndSwap', body: {} } },
    // https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/#api-rest-api-3-project-projectidorkey-delete
    'remove-project': { right: ['manage:jira-configuration'], input: { type: 'object', properties: { project: KEY }, required: ['project'] }, request: { method: 'DELETE', path: '/project/{project}' } },
  },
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
    await part(async () => {
      const fields = inList(neededFields(own, here))
      const { issues } = await make('make-issues', { project, issues: ['one of two', 'the other one'].map((words) => ({ kind, title: name(words), ...(fields.length > 0 && { fields }) })) })
      const other = Array.isArray(issues) ? pick(issues, (one: any) => one.issue !== null, 'an issue').issue : missing({ why: 'before', about: 'make-issues' })
      await around(here, issue, other)
    })
    await part(() => planned(here, project, issue))
    await part(() => versioned(here, project))
    for (const action of ['list-components', 'list-kinds-of-issue', 'list-states'] as const) await read(action, { project })
    await read('list-results', {})
    await part(() => ofProject(here))
    const gone = await make('make-issue', { project, kind, title: name('one that goes at once'), more: neededFields(own, here) })
    await change('delete-issue', { issue: gone.issue })
    await refused('read-issue', { issue: gone.issue }, 'not_found')
  },
}
