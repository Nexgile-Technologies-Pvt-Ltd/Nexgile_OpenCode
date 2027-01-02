/** Every round against the made-up copy of its system (RDY-3): it tries all that the catalogue offers, everything is as it should be, and it takes away what it made. */
import { APPS } from '@nexgile/agent-connectors/all'
import { copyOf, Recorder, sayRecord } from '@nexgile/agent-connectors/proof'
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import { afterAll, describe, expect, test } from 'bun:test'
import { COPIES } from '../../../infra/dev/connection-copies/accounts.ts'
import { copyWorld } from './copies-world.ts'

/** What the check cannot take away, because nobody can. The report names it. */
const STAYS: Readonly<Record<string, readonly string[]>> = {
  // Apollo lets no program delete what is saved, and a credit that was used does not come back
  apollo: ['enrich-company', 'enrich-many', 'enrich-person', 'enrich-person', 'find-companies', 'make-account', 'make-contact', 'make-deal', 'make-task', 'write-down-call'],
  // deleting a space needs a right in the cloud that no agent gets, so no connection has it
  confluence: ['make-space'],
  // no program deletes a post or a message on Instagram
  instagram: ['answer-message', 'write-post'],
  // a mail that went out is there for whoever got it, and a credit that was used does not come back
  instantly: ['answer-mail', 'check-address'],
  'instantly-at-night': ['answer-mail', 'check-address'],
  // nobody takes back what a workflow does
  n8n: ['start-workflow'],
  // a message is there for whoever got it
  x: ['write-message'],
  // only an administrator of Microsoft 365 deletes a chat or a team
  'microsoft-365': ['make-chat', 'make-team'],
  // a person has made them at the word of the check
  intercom: ['conversation'], shopify: ['order', 'order', 'product'], stripe: ['payment', 'payment'],
}
/** Nobody can bring these about, so they are only asked, and tell nothing. */
const ONLY_ASKED: Readonly<Record<string, readonly string[]>> = {
  'sap-s4hana': ['purchase-order-changed'], github: ['workflow-run-failed'], 'github-server': ['workflow-run-failed'], dynamics: ['mail-came', 'records-merged'], salesforce: ['mail-came', 'records-merged'], hubspot: ['records-merged'], stripe: ['refund-failed', 'dispute-opened'],
}
/** Microsoft lets a program neither open a workbook nor write in Teams: https://learn.microsoft.com/en-us/graph/api/resources/excel */
const ONLY_A_PERSON = /^(find-in-site|list-recent-files)$|cell|sheet|table|chart|row|column|calculate|named-ranges|notes-in-workbook|to-do|channel|chat|team|message|member|meeting|answers$|thread|reaction/
/** SharePoint's own interface takes a program only with a certificate, so the one with a secret tries none of these: https://learn.microsoft.com/en-us/sharepoint/dev/solution-guidance/security-apponly-azuread */
const ONLY_WITH_CERTIFICATE = /thrown-away|bring-back-file|who-may-open|inherit|give-right|right-away|rights-back|below$|unpublish|in-list$|item-file|^(make|change|delete)-list$|put-list-back|list-column$|list-column-back|list-columns|list-item-came/
/** The bot of Slack may not search, a personal token of Notion never sees who the people are, and Adam has no goal in Asana. */
const NOT_FOR: Readonly<Record<string, (name: string) => boolean>> = { slack: (name) => name === 'find-messages', 'asana-in-one-team': (name) => name === 'change-goal', 'asana-without-teams': (name) => name === 'list-people-of-team', notion: (name) => name === 'list-people', 'microsoft-365-program': (name) => ONLY_A_PERSON.test(name) || ONLY_WITH_CERTIFICATE.test(name), 'microsoft-365-certificate': (name) => ONLY_A_PERSON.test(name) }

/** What a check that only reads finds nothing for in the made-up account. */
const NOT_THERE: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(['asana', 'asana-in-one-team', 'asana-without-teams', 'clickup', 'confluence', 'confluence-data-center', 'dropbox', 'dynamics', 'jira', 'jira-data-center', 'linear', 'notion', 'notion-connection', 'salesforce'].map((name) => [name, ['read-file']])),
  apollo: ['read-mobile-phone'], 'box-program': ['read-file-facts', 'read-file'], github: ['read-release-file', 'read-artifact'], 'github-server': ['read-release-file', 'read-artifact'],
  'microsoft-365': ['find-row', 'read-chart-as-picture', 'row-added'], successfactors: ['read-request'], workday: ['read-request'],
  // Telegram keeps an answer for a day, and nobody has asked anything here
  telegram: ['read-poll', 'read-choice'], 'telegram-group': ['read-poll', 'read-choice'],
}

const world = await copyWorld()
afterAll(() => world.stop())

test('there is a round and a record of the copy for every system of the catalogue', () => {
  const all = Object.keys(APPS).sort()
  expect([Object.keys(ROUNDS).sort(), Object.keys(COPY_RECORDS).sort()]).toEqual([all, all])
  expect(all.filter((id) => !Object.entries(COPIES).some(([name, { system = name }]) => system === id))).toEqual([])
})

describe.each(Object.keys(APPS).sort())('%s', (id) => {
  const app = APPS[id]!
  const recorder = new Recorder()
  const worked = new Set<string>()
  test.each(Object.entries(COPIES).filter(([name, { system = name }]) => system === id).map(([name]) => name))('%s: everything works, and is gone afterwards', async (name) => {
    world.reset()
    const { run } = await world.check(name, { recorder, copy: copyOf(await COPY_RECORDS[id]!()) })
    const { report } = await run()
    const said = ({ kind, name, state, why, about, differences }: (typeof report.results)[number]) => ({ kind, name, state, why, about, differences })
    expect(report.results.filter((one) => one.state !== 'works' && !NOT_FOR[name]?.(one.name)).map(said)).toEqual([])
    expect(report.results.filter(({ state, name: action }) => state === 'differs' && NOT_FOR[name]?.(action))).toEqual([])
    expect(report.left.map(({ action, isForGood }) => (isForGood ? action : `${action}, which could go`)).sort()).toEqual([...(STAYS[name] ?? [])].sort())
    expect(report.takenAway).toBe(report.made - report.left.length)
    expect(report.results.filter(({ isOnlyAsked }) => isOnlyAsked).map(({ name }) => name).sort()).toEqual([...(ONLY_ASKED[name] ?? [])].sort())
    for (const { kind, name, state } of report.results) if (state === 'works') worked.add(`${kind} ${name}`)
  }, 20_000)
  test.each(Object.entries(COPIES).filter(([name, { system = name }]) => system === id).map(([name]) => name))('%s: a second check finds what the first one found, and takes its own away too', async (name) => {
    const report = await world.again(name, { recorder, copy: copyOf(await COPY_RECORDS[id]!()) })
    expect(report.results.filter((one) => one.state !== 'works' && !NOT_FOR[name]?.(one.name)).map((one) => [one.name, one.state, one.why, one.differences])).toEqual([])
    expect(report.left.map(({ action, isForGood }) => (isForGood ? action : `${action}, which could go`)).sort()).toEqual([...(STAYS[name] ?? [])].sort())
  }, 20_000)
  // some starts tell a change only when it comes some time after what was made
  test.each(Object.entries(COPIES).filter(([name, { system = name }]) => system === id).map(([name]) => name))('%s answers at once, or needs a second and a half for everything: that is no difference', async (name) => {
    world.reset()
    // how many calls a minute allows is tried elsewhere
    world.apps.limits(false)
    for (const takesMs of [1, 1_500]) {
      const { report } = await (await world.check(name, { takesMs, copy: copyOf(await COPY_RECORDS[id]!()) })).run()
      expect([takesMs, report.results.filter((one) => one.state !== 'works' && !NOT_FOR[name]?.(one.name)).map((one) => [one.name, one.state, one.why, one.differences])]).toEqual([takesMs, []])
      world.reset()
    }
    world.apps.limits(true)
  }, 20_000)
  test.each(Object.entries(COPIES).filter(([name, { system = name }]) => system === id).map(([name]) => name))('%s: a check that only reads looks at what is there, and changes nothing', async (name) => {
    const { report, hasChanged } = await world.look(name, { recorder, copy: copyOf(await COPY_RECORDS[id]!()) })
    expect([hasChanged, report.made, report.left]).toEqual([false, 0, []])
    const [changes, reads] = [report.results.filter(({ kind, name: action }) => kind === 'action' && app.actions[action]!.changes), report.results.filter(({ kind, name: action }) => kind !== 'action' || !app.actions[action]!.changes)]
    expect(changes.filter(({ state, why }) => state !== 'not_tried' || why !== 'not_allowed')).toEqual([])
    expect(reads.filter(({ state }) => state === 'differs').map(({ name: action, differences }) => [action, differences])).toEqual([])
    expect(reads.filter(({ state, name: action }) => state !== 'works' && !NOT_FOR[name]?.(action)).map(({ name: action, why }) => `${action}: ${why}`)).toEqual((NOT_THERE[name] ?? []).map((action) => `${action}: thing_missing`))
  }, 20_000)
  test.each(Object.entries(COPIES).filter(([name, { system = name }]) => system === id).map(([name]) => name))('%s: a check that only reads, where people have worked and no check was before, finds no difference', async (name) => {
    const { results } = await world.asItIs(name, { recorder, copy: copyOf(await COPY_RECORDS[id]!()) })
    expect(results.filter(({ state }) => state === 'differs').map(({ name: action, differences }) => [action, differences])).toEqual([])
  }, 20_000)
  test('nothing of the catalogue is left out', () => {
    const all = [...Object.keys(app.actions).map((name) => `action ${name}`), ...Object.keys(app.starts ?? {}).map((name) => `start ${name}`), ...Object.keys(app.choices ?? {}).map((name) => `choice ${name}`)]
    expect(all.filter((one) => !worked.has(one))).toEqual([])
  })
  test('the copy answers as its record says: after a change of the copy, `bun run connection:copies` writes it again', async () => {
    expect(sayRecord(recorder.record)).toBe(await Bun.file(new URL(`../../../packages/agent-connectors/src/proof/copies/${id}.json`, import.meta.url)).text())
  })
})
