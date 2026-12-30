import type { Round } from '../round.ts'
import { always, has } from './help.ts'

export const linear: Round = {
  back: { 'make-issue': ({ issue }) => ['delete-issue', { issue }] },
  async run({ account, isProgram, read, make, change, start, choices, pick, part, name, day, wait }) {
    const { value: team } = pick(await choices('team'), always, 'a team')
    const states = await choices('state', { team })
    const { value: label } = pick(await choices('label', { team }), always, 'a label')
    await choices('project', { team })
    await read('find-teams', {})
    await read('read-team', { team })
    await read('find-people', { team })
    await read('find-projects', { team })

    const { issue } = await make('make-issue', { team, title: name('an issue'), text: 'A **bold** word.', priority: 'high', due: day(3), labels: [label] })
    const there = await read('read-issue', { issue }, { has: { title: name('an issue'), priority: 'high', due: day(3), isInTrash: false } })
    await change('change-issue', { issue, title: name('an issue, changed'), addText: 'One more line.', priority: 'low', ...(!isProgram && { assignee: account.id }) })
    await read('read-issue', { issue }, { has: { title: name('an issue, changed'), priority: 'low' } })
    await change('move-issue', { issue, to: pick(states, (one: any) => one.value !== there.state, 'a second state').value })
    await part(async () => {
      const { comment } = await change('write-comment', { issue, text: name('a comment') })
      await read('read-comments', { issue }, { has: has('comment', comment) })
      await start('comment-written', { team, alsoOwn: true }, { comment })
      await change('delete-comment', { comment })
    })
    await part(async () => {
      const { number } = await change('add-link', { issue, link: 'https://example.com/', title: name('a link') })
      await change('remove-link', { number })
      const other = await make('make-issue', { team, title: name('a second issue') })
      const { relation } = await change('relate-issues', { issue, kind: 'related', to: other.issue })
      await read('read-issue', { issue })
      await change('unrelate-issues', { issue, relation })
    })
    // what is changed in the first three minutes belongs to the new issue, and nothing tells it
    await wait(190)
    const { state } = await read('read-issue', { issue })
    await change('change-issue', { issue, title: name('an issue, changed again') })
    await change('move-issue', { issue, to: pick(states, (one: any) => one.value !== state, 'a second state').value })
    await start('issue-made', { team, alsoOwn: true }, { issue })
    await start('issue-changed', { team, alsoOwn: true }, { issue })
    await start('issue-moved', { team, alsoOwn: true }, { issue })
    const all = await read('find-issues', { team }, { limit: 200 })
    await read('read-file', { link: pick(all.flatMap((one: any) => /https:\/\/uploads\.linear\.app\/[^\s)"]+/.exec(one.text ?? '') ?? []), always, 'an issue with a file in its text') })
    await read('find-issues', { words: name('an issue'), team }, { within: '2m', has: has('issue', issue) })
    await change('delete-issue', { issue })
    await read('read-issue', { issue }, { has: { isInTrash: true } })
    await change('restore-issue', { issue })
  },
}
