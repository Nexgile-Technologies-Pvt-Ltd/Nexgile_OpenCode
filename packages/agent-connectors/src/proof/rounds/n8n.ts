import type { Round } from '../round.ts'
import { has } from './help.ts'

/** No program makes a workflow there, so a person names one that they have made for it. It is started once, and goes off and on again. */
export const n8n: Round = {
  asks: {
    workflow: {
      title: {
        en: 'The name of a workflow with a Webhook node (POST, JWT Auth) that is on. The check starts it once, and turns it off and on again',
        de: 'Der Name eines Workflows mit Webhook-Knoten (POST, JWT Auth), der an ist. Die Prüfung startet ihn einmal und schaltet ihn aus und wieder ein',
      },
      example: 'Nexgile check',
    },
  },
  there: { 'read-workflow': ({ workflow }) => (workflow === undefined ? null : { workflow }), 'read-run': ({ run }) => (run === undefined ? null : { run }) },
  // what the workflow does nobody takes back
  lasts: ['start-workflow'],
  back: { 'turn-off': ({ workflow, version }) => ['turn-on', { workflow, version }] },
  async run({ given, read, make, change, gone, choices, refused, part, name }) {
    const { workflow, starts } = await read('read-workflow', { workflow: given('workflow') }, { has: { name: given('workflow'), isOn: true } })
    await choices('workflow', {}, { has: has('value', workflow) })
    await read('list-workflows', { words: given('workflow'), isOn: true }, { has: has('workflow', workflow) })
    await part(async () => {
      const [{ webhook }] = starts
      const { run } = await make('start-workflow', { workflow, webhook, values: [{ name: 'check', value: name('a start') }] })
      await read('read-run', { run }, { has: { run, workflow, startedBy: 'address' } })
      await read('read-run', { run, untilItIsOver: true }, { within: '2m', has: { run, workflow } })
      await read('list-runs', { workflow, most: 20 }, { has: has('run', run) })
    })
    await part(async () => {
      const off = await make('turn-off', { workflow }, { unnamed: 'a workflow has the name that the person has given it' })
      await read('read-workflow', { workflow: off.workflow }, { has: { isOn: false } })
      const on = await change('turn-on', { workflow: off.workflow, version: off.version })
      await gone(off)
      await read('read-workflow', { workflow: on.workflow }, { has: { isOn: true } })
    })
    await refused('read-run', { run: '999999999' }, 'not_found')
  },
}
