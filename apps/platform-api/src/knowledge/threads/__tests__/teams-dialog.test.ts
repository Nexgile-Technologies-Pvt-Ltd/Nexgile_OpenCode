/**
 * SRC-13 (#916): the dialogs of **Save to Specs** in Microsoft Teams, within what Teams takes
 * (https://learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/create-task-module). The made-up
 * Teams looks at each answer as Teams does (`shown`).
 */
import { describe, expect, test } from 'bun:test'
import { TeamsAnswer } from '@nexgile/platform-client'
import { createFakeGraph } from '../../../../test/fakes/fake-graph.ts'
import { createFakeTeams } from '../../../../test/fakes/fake-teams.ts'
import type { Offer } from '../save.ts'
import { cardOf, pickedIn, problemDialog, projectDialog, savedDialog, type Carried } from '../teams/dialog.ts'
import type { DialogProblem } from '../words.ts'

const teams = createFakeTeams(createFakeGraph())
const shown = (answer: unknown) => teams.shown(TeamsAnswer.parse(answer))
const carried: Carried = {
  connectionId: '01a2273d-97a2-7000-9e62-918f72541c90',
  id: { team: '7c1d5f0e-0000-4000-a000-0000000000aa', channel: '19:561fbdbbfca848a484f0a6f00ce9dbbd@thread.tacv2', message: '1616989510408' },
  url: 'https://teams.microsoft.com/l/message/19%3A561fbdbbfca848a484f0a6f00ce9dbbd%40thread.tacv2/1616989510408',
}
const offer = (n: number, over: Partial<Offer> = {}): Offer => ({ userId: 'u', more: false, last: null, projects: Array.from({ length: n }, (_, i) => ({ id: `01a2273d-97a2-7000-9e62-${String(i).padStart(12, '0')}`, name: `Project ${i + 1}`, key: `P${i + 1}` })), ...over })

describe('the dialog that asks for the project', () => {
  test('offers the projects with their keys, and carries the thread', () => {
    const { words, projects, buttons } = shown(projectDialog(offer(2), carried))
    expect(projects.map((p) => p.title)).toEqual(['Project 1 (P1)', 'Project 2 (P2)'])
    expect(buttons).toEqual(['Save'])
    expect(words).toContain('people named by their initials')
    expect(words).toContain('Who sees this channel and is in the project can read the file.')
    const [button] = cardOf(projectDialog(offer(2), carried)).actions as Array<{ data: Record<string, unknown> }>
    expect(pickedIn({ ...button!.data, project: 'p-1' })).toEqual({ projectId: 'p-1', carried })
  })
  test('chooses the project of the last time, or the only one; no other', () => {
    const first = (o: Offer) => shown(projectDialog(o, carried)).chosen
    const three = offer(3)
    expect(first(three)).toBeNull()
    expect(first({ ...three, last: three.projects[1]!.id })).toBe(three.projects[1]!.id)
    expect(first({ ...three, last: crypto.randomUUID() })).toBeNull()
    expect(first(offer(1))).toBe(offer(1).projects[0]!.id)
  })
  test('lists as many as a card may hold, and says how many', () => {
    expect(shown(projectDialog(offer(3), carried)).words).not.toContain('are listed')
    const some = shown(projectDialog(offer(150), carried))
    expect(some.projects).toHaveLength(150)
    const many = offer(500)
    many.projects = many.projects.map((p) => ({ ...p, name: `${'Ä'.repeat(118)} "${p.name}"` }))
    // the one of the last time is not among them: nothing is chosen that nobody sees
    const { projects, words, chosen } = shown(projectDialog({ ...many, last: many.projects[499]!.id }, { ...carried, url: `https://teams.microsoft.com/${'x'.repeat(2000)}` }))
    expect(projects.length).toBeGreaterThan(50)
    expect(projects.length).toBeLessThan(500)
    expect(words).toContain(`The newest ${projects.length} projects are listed.`)
    expect(chosen).toBeNull()
  })
})

test('what was picked, and nothing from a dialog that is not ours', () => {
  const { id, connectionId, url } = carried
  const data = { connectionId, ...id, url, project: 'p-1' }
  expect(pickedIn(data)).toEqual({ projectId: 'p-1', carried })
  expect(pickedIn({ ...data, url: null })?.carried.url).toBeNull()
  for (const bad of [{}, { ...data, project: undefined }, { ...data, project: {} }, { ...data, project: '' }, { ...data, connectionId: undefined }, { ...data, team: 'x' }, { ...data, channel: '19:x@evil.test' }, { ...data, message: '../1' }]) expect(pickedIn(bad)).toBeNull()
})

describe('the dialog that says what became of it', () => {
  const said = (saved: { again?: boolean; waits?: boolean; name?: string }) => shown(savedDialog({ project: { id: 'p', name: saved.name ?? 'Shop', key: 'SHOP' }, again: saved.again ?? false, waits: saved.waits ?? false }, 'https://specs.test/o/acme/specs/SHOP/knowledge'))
  test('says where it is, and leads there', () => {
    expect(said({})).toMatchObject({ words: 'Saved in Shop. The file is there in about a minute.', buttons: ["Open the project's files"], link: 'https://specs.test/o/acme/specs/SHOP/knowledge' })
    expect(said({ again: true }).words).toBe('This thread is in Shop already. It is read again now.')
    expect(said({ waits: true }).words).toContain('Copying from Microsoft Teams is paused there')
  })
  test('a name of ours stands where no sign in it means anything', () => {
    const name = '**x** [y](https://x.test) <at>z</at>'
    expect(said({ name }).words).toContain(`Saved in ${name}.`)
    // a TextBlock would read Markdown
    const { body } = cardOf(savedDialog({ project: { id: 'p', name, key: 'X' }, again: false, waits: false }, 'https://specs.test/')) as { body: Array<{ type: string }> }
    expect(body.map((b) => b.type)).toEqual(['RichTextBlock'])
    const texts = (cardOf(projectDialog({ ...offer(1), projects: [{ id: 'p', name, key: 'X' }] }, carried)).body as Array<{ type: string; text?: string }>).filter((b) => b.type === 'TextBlock')
    expect(JSON.stringify(texts)).not.toContain('**x**')
  })
  test('each problem has its words, and Teams shows them', () => {
    const all: Record<DialogProblem, true> = { switched_off: true, not_a_member: true, no_address: true, other_workspace: true, no_project: true, may_not_add: true, direct_message: true, not_in_channel: true, thread_gone: true, connection_paused: true, connection_gone: true, over_day: true, project_full: true, chat_full: true, deleted_for_good: true, failed: true }
    const texts = new Set<string>()
    for (const problem of Object.keys(all) as DialogProblem[]) {
      const { words, buttons } = shown(problemDialog(problem))
      texts.add(words)
      expect(buttons).toEqual([])
      // a sentence of Teams has no Markdown
      expect(words).not.toMatch(/Slack|[*`_]/)
    }
    expect(texts.size).toBe(Object.keys(all).length)
  })
})
