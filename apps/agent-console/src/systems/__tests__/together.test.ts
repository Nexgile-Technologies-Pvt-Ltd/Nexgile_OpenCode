import { describe, expect, test } from 'bun:test'
import { hasApp, loadApp } from '@nexgile/agent-connectors/late'
import { filesOfReady, READY } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import { factsOf } from '../pages/Facts.tsx'
import { firstSentence } from '../pages/SideBySide.tsx'
import { projectAt, TOGETHER, togetherWith } from '../together.ts'

describe('what several systems do together', () => {
  test.each(TOGETHER.filter(({ title }) => title !== null))('$id is in the app store under this title, and works with exactly these actions', async ({ id: project, title, uses }) => {
    const one = READY.find(({ id }) => id === project)!
    expect(one.title).toBe(title!)
    const opened = readPackage(await filesOfReady(one.id))
    if (!opened.ok) throw new Error('it cannot be read')
    const { connections, reads, actions } = opened.package.model
    const appOf = (name: string): string | undefined => connections?.connections[name]?.app
    const used = new Map<string, Set<string>>()
    for (const { connection, call } of [...Object.values(reads), ...Object.values(actions)]) {
      const app = connection === undefined ? undefined : appOf(connection)
      if (app === undefined || !('action' in call)) continue
      used.set(app, (used.get(app) ?? new Set()).add(call.action))
    }
    expect(uses.map(({ app, actions: of }) => [app, [...of].sort()]).sort()).toEqual([...used].map(([app, of]) => [app, [...of].sort()]).sort())
  })
  test.each([...TOGETHER])('$id names systems and actions that are there', async ({ id: page, title, uses }) => {
    // else its page would say that it belongs to a ready project, or the other way round
    expect(READY.some(({ id }) => id === page)).toBe(title !== null)
    for (const { app, name, actions: of } of uses) {
      expect(hasApp(app)).toBe(true)
      const description = (await loadApp(app))!
      expect(description.name).toBe(name)
      for (const id of of) expect(Object.keys(description.actions)).toContain(id)
    }
  })
  test('a system knows its projects, and most have none', () => {
    expect(togetherWith('apollo').map(({ id }) => id)).toEqual(['prepare-visit'])
    for (const app of ['x', 'youtube', 'instagram', 'instantly']) expect(togetherWith(app).map(({ id }) => id)).toEqual(['answer-comments'])
    for (const app of ['asana', 'trello']) expect(togetherWith(app).map(({ id }) => id)).toEqual(['set-up-project'])
    for (const app of ['n8n', 'contentful', 'algolia', 'arxiv', 'hacker-news']) expect(togetherWith(app).map(({ id }) => id)).toEqual(['contents'])
    expect(togetherWith('jira')).toEqual([])
  })
  test('each action says in one sentence what it is, in both languages, and an action that says nothing has none', async () => {
    for (const { app, actions } of TOGETHER.find(({ id }) => id === 'set-up-project')!.uses) {
      const description = (await loadApp(app))!
      for (const id of actions) for (const language of ['en', 'de'] as const) expect([id, firstSentence(description.actions[id]!.about?.[language]).length > 0]).toEqual([id, true])
    }
    expect(firstSentence('New, or from a template. Asana then moves every date.')).toBe('New, or from a template.')
    expect(firstSentence('Version 2.1 of it. More.')).toBe('Version 2.1 of it.')
    expect(firstSentence('No end here')).toBe('No end here')
    expect(firstSentence(undefined)).toBe('')
  })
  test('the address in Studio, whether the settings end with a slash or not', () => {
    for (const studio of ['https://studio.example.test', 'https://studio.example.test/']) expect(projectAt(studio, 'prepare-visit')).toBe('https://studio.example.test/ready-projects/prepare-visit')
  })
})

describe('what a system is like', () => {
  const of = async (app: string) => factsOf((await loadApp(app))!)
  test('how one signs in, each way once, and what a person decides', async () => {
    expect(await of('linkedin')).toEqual({ signIn: ['connections.facts.signIn.person'], first: ['public', 'deletes'] })
    expect(await of('apollo')).toEqual({ signIn: ['connections.facts.signIn.key'], first: ['costs', 'starts'] })
    expect(await of('google-maps')).toEqual({ signIn: ['connections.facts.signIn.key'], first: [] })
    expect((await of('slack')).signIn).toEqual(['connections.facts.signIn.person', 'connections.facts.signIn.key'])
    expect((await of('salesforce')).signIn).toEqual(['connections.facts.signIn.person', 'connections.facts.signIn.program'])
  })
})
