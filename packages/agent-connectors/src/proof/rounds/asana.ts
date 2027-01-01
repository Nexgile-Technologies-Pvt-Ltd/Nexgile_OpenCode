import { about, type Here, type Round } from '../round.ts'
import { has } from './help.ts'

const always = (): boolean => true

/** Everything about a project of our own: it is made, filled, changed, archived, and deleted at the end. Gives its number. */
/** Enough to find one of the account, and few enough calls for a company with hundreds. */
const TEAMS = 20

/** In an organisation a project needs a team, and in a team of others Asana may refuse it. A workspace that is no organisation has none. https://developers.asana.com/reference/createproject */
async function teamOf({ account, read, choices, pick }: Here): Promise<any> {
  const offered = await choices('team')
  if (!Array.isArray(offered)) return pick(offered, always, 'a team').value
  for (const { value: team } of offered.slice(0, TEAMS)) {
    const people = await read('list-people-of-team', { team })
    if (Array.isArray(people) && people.some(({ person }: any) => person === account.id)) return team
  }
  return offered[0]?.value
}

async function ofProject(here: Here): Promise<any> {
  const { account, read, make, change, start, choices, given, pick, part, name, day } = here
  const team = await teamOf(here)
  const { project } = await make('make-project', { name: name('a project'), team, about: 'A **check**.', sections: ['First', 'Second'], due: day(20) })
  await read('read-project', { project }, { has: { name: name('a project'), about: (text: string) => text.includes('check'), sections: (all: any[]) => all.map((one) => one.name).join() === 'First,Second' } })
  await start('project-made', { alsoOwn: true }, { project })
  const { task } = await make('make-task', { project, section: 'First', title: name('one to move') })

  await part(async () => {
    const { section } = await change('make-section', { project, name: name('a section'), before: 'Second' })
    await change('change-section', { project, section, name: name('a section, changed'), after: 'Second' })
    await read('read-project', { project }, { has: { sections: (all: any[]) => all.at(-1)?.name === name('a section, changed') } })
    await change('move-to-section', { project, from: 'First', section: 'Second' })
    await read('find-tasks', { project, section: 'Second' }, { within: '1m', has: has('task', task) })
    await change('delete-section', { project, section })
  })
  await part(async () => {
    const { update } = await change('write-state-of-project', { project, state: 'at_risk', title: name('how it stands'), text: 'Only a check.' })
    await read('read-states-of-project', { project }, { has: about(update, (all: any[]) => all.some((one) => one.update === update && one.state === 'at_risk')) })
    await start('project-state-changed', { project, alsoOwn: true }, { update })
    await change('delete-state-of-project', { update })
  })
  await part(async () => {
    await read('read-brief', { project }, { has: { text: null } })
    await change('change-project', { project, name: name('a project, changed'), color: 'light-green', start: day(1), due: day(21) })
    await change('archive-project', { project })
    await read('read-project', { project }, { has: { name: name('a project, changed') } })
    await change('open-project-again', { project })
    await make('copy-project', { project, name: name('a copy of it'), due: day(28) })
  })
  await part(async () => {
    const people = [given('colleague')]
    await change('add-people-to-project', { project, people, may: 'read' })
    await read('read-people-of-project', { project, may: 'read' })
    await change('remove-people-from-project', { project, people })
  })
  await part(async () => {
    await read('find-portfolios', {})
    const { value: portfolio } = pick(await choices('portfolio'), always, 'a portfolio')
    const added = await change('add-to-portfolio', { portfolio, project })
    await read('read-portfolio', { portfolio }, { has: { items: about(added.project, (all: any[]) => all.some((one) => one.item === project)) } })
    await change('take-out-of-portfolio', { portfolio, project })
  })
  await part(async () => {
    const { allocation } = await change('make-allocation', { project, person: account.id, start: day(2), end: day(4), effort: '10' })
    await read('find-allocations', { project }, { has: about(allocation, has('allocation', allocation)) })
    await change('change-allocation', { allocation, end: day(5), effort: '20' })
    await change('delete-allocation', { allocation })
  })
  return project
}

/** What belongs to everybody in the workspace. It is there for a minute. */
async function ofWorkspace({ read, make, change, choices, given, pick, part, name }: Here, project: any): Promise<void> {
  await part(async () => {
    const { tag } = await make('make-tag', { name: name('a tag'), color: 'dark-red' })
    await read('find-tags', { words: name('a tag') }, { within: '1m', has: has('tag', tag) })
  })
  await part(async () => {
    const { field } = await make('make-field', { name: name('a field'), kind: 'choice', choices: ['One', 'Two'] })
    await read('list-fields', { words: name('a field') }, { within: '1m', has: has('field', field) })
    await change('add-field-to-project', { project, field })
    await choices('field', {}, { has: about(field, (all: any[]) => all.some((one) => one.title === name('a field'))) })
    const { choice } = await change('add-choice-to-field', { field, name: 'Three', after: 'One' })
    await change('change-choice-of-field', { field, choice, isOffered: false })
    await change('take-field-from-project', { project, field })
  })
  await part(async () => {
    const { team } = pick(await read('list-teams', {}), always, 'a team')
    await read('list-people-of-team', { team })
  })
  await part(async () => {
    const { template } = pick(await read('find-templates', {}), always, 'a template')
    await read('read-template', { template })
  })
  await part(async () => {
    await read('list-periods', {}, { limit: 5 })
    const goals = await read('find-goals', {})
    await read('read-goal', { goal: pick(await choices('goal'), always, 'a goal').value })
    // the number that is there already is written once more
    const { goal, reached } = pick(goals, (one: any) => one.name === given('goal'), 'this goal')
    await make('change-goal', { goal, reached: reached ?? '0' }, { unnamed: 'the person has named this goal for the check, and its number stays the same' })
  })
}

export const asana: Round = {
  asks: {
    colleague: { title: { en: 'The mail address of somebody who may see a project of the check for a moment. Asana tells them', de: 'Die Mailadresse von jemandem, der ein Projekt der Prüfung kurz sehen darf. Asana sagt es der Person' }, example: 'mia@fabrikam.test' },
    goal: { title: { en: 'The name of a goal with a number that somebody writes by hand. The check writes the same number once more', de: 'Der Name eines Ziels mit einer Zahl, die jemand von Hand einträgt. Die Prüfung schreibt dieselbe Zahl noch einmal' }, example: 'Open five shops' },
  },
  back: {
    'make-task': ({ task }) => ['delete-task', { task }], 'copy-task': ({ task }) => ['delete-task', { task }], 'make-tag': ({ tag }) => ['delete-tag', { tag }], 'make-field': ({ field }) => ['delete-field', { field }],
    'make-project': ({ project }) => ['remove-project', { project }], 'copy-project': ({ project }) => ['remove-project', { project }],
    // the number of before, whatever has come over it meanwhile
    'change-goal': ({ goal, before }) => ['change-goal', { goal, reached: before?.reached ?? '0' }],
  },
  tidies: {
    // Asana takes a project away for good, so no agent gets this. https://developers.asana.com/reference/deleteproject
    'remove-project': { right: ['projects:delete'], input: { type: 'object', properties: { project: { type: 'string', maxLength: 30 } }, required: ['project'] }, request: { method: 'DELETE', path: '/projects/{project}' } },
  },
  async run(here) {
    const { account, read, make, change, start, choices, fields, refused, pick, part, name, day, file } = here
    const projects = await choices('project')
    const { value: project } = pick(projects, () => true, 'a project')
    const sections = await choices('section', { project })
    const { value: tag } = pick(await choices('tag'), () => true, 'a tag')
    await fields('task')
    await read('find-projects', {})
    await read('read-project', { project })
    await read('find-people', {})

    const { task } = await make('make-task', { project, title: name('a task'), text: 'Line one\n\n- **bold**', start: day(1), due: day(3) })
    await read('read-task', { task }, { has: { title: name('a task'), due: day(3), isDone: false } })
    await change('change-task', { task, title: name('a task, changed'), addText: 'One more line.', assignee: account.id })
    await read('read-task', { task }, { has: { title: name('a task, changed'), assignee: account.id, text: (text: string) => text.includes('**bold**') && text.includes('One more line.') } })

    await part(async () => {
      const { comment } = await change('write-comment', { task, text: name('a comment') })
      await read('read-comments', { task }, { has: about(comment, (all: any[]) => all.some((one) => one.comment === comment && one.text === name('a comment'))) })
      await start('comment-written', { project, alsoOwn: true }, { comment })
      await change('delete-comment', { comment })
    })
    await part(async () => {
      const added = await change('add-file', { task, file: file('Nexgile check.txt', 'text/plain', name('a file')) })
      await read('read-file', { file: added.file }, { holds: name('a file') })
      await change('remove-file', { file: added.file })
    })
    await part(async () => {
      await change('tag-task', { task, tag })
      await read('read-task', { task }, { has: { tags: (all: unknown[]) => all.length === 1 } })
      await change('untag-task', { task, tag })
    })
    await part(async () => {
      const part = await make('make-task', { parent: task, title: name('a part of it') })
      await change('move-task', { task: part.task, project, section: pick(sections, () => true, 'a section').value })
      await start('task-moved', { project, alsoOwn: true }, { task: part.task })
      await change('take-out-of-project', { task: part.task, project })
    })
    await read('find-tasks', { words: name('a task'), project }, { within: '2m', has: has('task', task) })
    await start('task-made', { project, alsoOwn: true }, { task })
    await start('task-changed', { project, alsoOwn: true }, { task })

    await part(async () => {
      const above = await make('make-task', { project, title: name('one above it') })
      await change('put-below-task', { task, parent: above.task })
      await read('read-task', { task }, { has: { parent: above.task } })
      await change('put-below-task', { task, parent: null })
      const { people } = await change('add-followers', { task: above.task, people: [account.id] })
      await change('remove-followers', { task: above.task, people: people?.length > 0 ? people : [account.id] })
      await make('copy-task', { task: above.task, name: name('a copy of a task') })
      await read('read-history-of-task', { task }, { has: (all: any[]) => all.some((one) => one.field === 'title') })
      await read('find-anything', { words: name('one above it'), kinds: ['task'] }, { within: '1m', has: has('number', above.task) })
    })
    await part(async () => ofWorkspace(here, await ofProject(here)))

    const gone = await make('make-task', { project, title: name('one that goes at once') })
    await change('delete-task', { task: gone.task })
    await refused('read-task', { task: gone.task }, 'not_found')
  },
}
