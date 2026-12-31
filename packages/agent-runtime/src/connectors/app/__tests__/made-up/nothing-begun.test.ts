/**
 * A program can fall between the word "it begins" and the first call. What it finds then when it looks: these actions of Asana and Trello write down what is there before they change it, so without that
 * nothing can have happened. They say so at once and ask the system for nothing. Most of them say also that the same call can go out again at once: it goes on where it stands (ACT-10, #2144).
 */
import { expect, test } from 'bun:test'
import { YAML } from 'bun'
import { asanaToken, DEV_ASANA, DEV_TRELLO, trelloToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld } from './world.ts'

/** These wait first for an answer that is late, as every other action does. */
const WAIT: ReadonlySet<string> = new Set(['vote-for-card', 'take-vote-back', 'item-becomes-card', 'put-below-task', 'make-field', 'delete-field', 'make-tag'])
const AT_ONCE = {
  trello: ['make-board', 'copy-board', 'change-board', 'close-board', 'open-board-again', 'make-list', 'rename-list', 'archive-list', 'open-list-again', 'make-label', 'change-label', 'delete-label', 'make-own-field', 'delete-own-field',
    'add-choice-to-own-field', 'remove-choice-of-own-field', 'add-people-to-board', 'remove-people-from-board', 'vote-for-card', 'take-vote-back', 'item-becomes-card'],
  asana: ['make-project', 'copy-project', 'change-project', 'add-people-to-project', 'put-below-task', 'copy-task', 'make-field', 'delete-field', 'make-tag'],
} as const

for (const [app, secretOf, fields] of [['trello', trelloToken, { api_key: DEV_TRELLO.key }], ['asana', asanaToken, { workspace: DEV_ASANA.workspace }]] as const) {
  const world = madeUpWorld({ app, service: app, secretOf, person: 'olivia', fields })
  test(`${app}: nothing was begun, so nothing has happened, and nobody is asked`, async () => {
    const { actions } = YAML.parse(await Bun.file(`${import.meta.dir}/../../../../../../agent-connectors/apps/${app}/examples.yaml`).text()) as { actions: Record<string, ReadonlyArray<{ input: JsonObject }>> }
    const before = world.apps.log.length
    for (const action of AT_ONCE[app]) expect([action, await world.connector.findWrite!(world.call(action, actions[action]![0]!.input))]).toEqual([action, { kind: 'not_found', ...(!WAIT.has(action) && { goesOn: true }) }])
    // whose account it is, the connector asks once for all of them
    expect(world.apps.log.slice(before).filter(({ what }) => !what.endsWith('/members/me?fields=fullName'))).toEqual([])
  })
}
