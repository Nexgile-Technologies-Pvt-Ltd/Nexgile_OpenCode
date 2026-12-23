/** SRC-13 (#916): the dialogs of **Save to Specs** in Slack, within what Slack takes (https://docs.slack.dev/surfaces/modals). */
import { describe, expect, test } from 'bun:test'
import { createFakeSlack } from '../../../../test/fakes/fake-slack.ts'
import type { Offer } from '../save.ts'
import { pickedIn, problemDialog, projectDialog, savedDialog, type Carried } from '../slack/dialog.ts'
import type { DialogProblem } from '../words.ts'

const slack = createFakeSlack()
const carried: Carried = { connectionId: '01a2273d-97a2-7000-9e62-918f72541c90', channel: 'C0PAYMENTS', ts: '1482960137.003543', url: 'https://fabrikam.slack.com/archives/C0PAYMENTS/p1482960137003543' }
const offer = (n: number, over: Partial<Offer> = {}): Offer => ({ userId: 'u', more: false, last: null, projects: Array.from({ length: n }, (_, i) => ({ id: `01a2273d-97a2-7000-9e62-${String(i).padStart(12, '0')}`, name: `Project ${i + 1}`, key: `P${i + 1}` })), ...over })
/** Slack's own check of a dialog, as the made-up Slack has it. */
async function taken(view: object): Promise<unknown> {
  const app = slack.app('Specs')
  const [mia, channel] = [slack.person('Mia', 'mia@fabrikam.test'), slack.channel('x', { members: [app] })]
  const payload = JSON.parse(new URLSearchParams(slack.action(app, mia, channel, channel.post(mia, 'x')).body).get('payload')!)
  const res = await slack.handle({ method: 'POST', host: 'slack.com', url: new URL('https://slack.com/api/views.open'), headers: { authorization: `Bearer ${app.token}`, 'content-type': 'application/json; charset=utf-8' }, body: new TextEncoder().encode(JSON.stringify({ trigger_id: payload.trigger_id, view })) })
  const { ok, error, response_metadata } = res.body as Record<string, unknown>
  return ok === true ? 'taken' : { error, response_metadata }
}

describe('the dialog that asks for the project', () => {
  test('offers the projects with their keys, and carries the thread', async () => {
    const view = projectDialog(offer(2), carried)
    expect(slack.optionsOf(view).map((o) => o.text)).toEqual(['Project 1 (P1)', 'Project 2 (P2)'])
    expect(JSON.parse(view.private_metadata as string)).toEqual(carried)
    expect(slack.wordsOf(view)).toContain('people named by their initials')
    expect(await taken(view)).toBe('taken')
  })
  test('chooses the project of the last time, or the only one; no other', () => {
    const first = (o: Offer) => ((projectDialog(o, carried).blocks as any[])[1].element.initial_option?.value ?? null) as string | null
    const three = offer(3)
    expect(first(three)).toBeNull()
    expect(first({ ...three, last: three.projects[1]!.id })).toBe(three.projects[1]!.id)
    expect(first({ ...three, last: crypto.randomUUID() })).toBeNull()
    expect(first(offer(1))).toBe(offer(1).projects[0]!.id)
  })
  test('more than a hundred come in groups; the longest names and 500 of them are taken by Slack', async () => {
    expect(await taken(projectDialog(offer(100), carried))).toBe('taken')
    const many = offer(500, { more: true })
    many.projects = many.projects.map((p) => ({ ...p, name: `${'Ä'.repeat(118)} ${p.name}` }))
    const view = projectDialog({ ...many, last: many.projects[499]!.id }, { ...carried, url: `https://fabrikam.slack.com/${'x'.repeat(2000)}` })
    expect(slack.optionsOf(view)).toHaveLength(500)
    expect(slack.wordsOf(view)).toContain('The newest 500 projects are listed.')
    expect(await taken(view)).toBe('taken')
  })
})

test('what was picked, and nothing from a dialog that is not ours', () => {
  const view = projectDialog(offer(2), carried)
  const state = (value: unknown) => ({ ...view, state: { values: { project: { project: { selected_option: { value } } } } } })
  expect(pickedIn(state('p-1'))).toEqual({ projectId: 'p-1', carried })
  for (const bad of [{}, view, state(undefined), state(7), { ...state('p-1'), private_metadata: 'x' }, { ...state('p-1'), private_metadata: '{}' }, { ...state('p-1'), private_metadata: 'null' }]) expect(pickedIn(bad)).toBeNull()
})

describe('the dialog that says what became of it', () => {
  const words = (saved: { again?: boolean; waits?: boolean; name?: string }) => slack.wordsOf(savedDialog({ project: { id: 'p', name: saved.name ?? 'Shop', key: 'SHOP' }, again: saved.again ?? false, waits: saved.waits ?? false }, 'https://specs.test/o/acme/specs/SHOP/knowledge'))
  test('says where it is, and leads there', async () => {
    expect(words({})).toBe("Saved in *Shop*. The file is there in about a minute.\n<https://specs.test/o/acme/specs/SHOP/knowledge|Open the project's files>")
    expect(words({ again: true })).toContain('is in *Shop* already. It is read again now.')
    expect(words({ waits: true })).toContain('Copying from Slack is paused there')
  })
  test('a name of ours cannot become a link or a call to everybody', () => {
    expect(words({ name: '<!channel> & <https://x.test|y>' })).toContain('*&lt;!channel&gt; &amp; &lt;https://x.test|y&gt;*')
  })
  test('each problem has its words, and Slack takes them', async () => {
    const all: Record<DialogProblem, true> = { switched_off: true, not_a_member: true, no_address: true, other_workspace: true, no_project: true, may_not_add: true, direct_message: true, not_in_channel: true, thread_gone: true, connection_paused: true, connection_gone: true, over_day: true, project_full: true, chat_full: true, deleted_for_good: true, failed: true }
    const texts = new Set<string>()
    for (const problem of Object.keys(all) as DialogProblem[]) {
      const view = problemDialog(problem)
      texts.add(slack.wordsOf(view))
      expect([problem, await taken(view)]).toEqual([problem, 'taken'])
      expect(view.submit).toBeUndefined()
    }
    expect(texts.size).toBe(Object.keys(all).length)
  })
})
