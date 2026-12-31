/**
 * The makers of models that an organisation can choose only while the switch `studio.gaps.mdl` is on for it (BLD-1): without it the server knows them no more
 * than before they were there, and a connection that somebody made in the meantime goes on. Run by `bun run test:platform ai-settings`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { ORG_MAKER_PRESETS } from '@nexgile/shared/config/provider-presets'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'

setDefaultTimeout(60_000)
let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
}, 120_000)
afterAll(async () => {
  await w?.close()
})

type App = Pick<OrgsWorld, 'call'>
const SHAPE = { nvidia: { providerType: 'pi' }, together: { providerType: 'pi' }, cohere: { providerType: 'pi_compat', models: ['command-a-plus-05-2026'] } } as const
const add = (app: App, who: Person, org: string, presetId: string, more: object = {}) =>
  app.call(who, 'POST', `/api/v1/orgs/${org}/ai-connections`, { slug: `${presetId}-one`, name: presetId, presetId, workspaceScope: 'all', apiKey: guardedValue(), ...more })
const UNKNOWN = [{ path: 'body.presetId', message: 'cloud.ai.unknownProvider' }]

test('three more makers with the switch, and none of them without', async () => {
  const c = await twoOrgs(w, 'mk1')
  const [A, owner, viewer] = [c.orgA.id, c.members.A.owner, c.members.A.viewer]
  const appWith = async (allowOrgs: string[]) => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['studio.gaps.mdl', { enabled: allowOrgs.length > 0, allowOrgs }]])), logger: w.deps.logger, refreshMs: 3_600_000 })
    await flags.refresh()
    return w.app({ deps: { flags } })
  }
  const [on, off] = [await appWith([A]), await appWith([])]
  expect(ORG_MAKER_PRESETS.map(({ key }) => key).sort()).toEqual(Object.keys(SHAPE).sort())
  for (const [preset, shape] of Object.entries(SHAPE)) {
    const refused = await add(off, owner, A, preset, shape)
    expect([refused.status, refused.body.error.details]).toEqual([400, UNKNOWN])
    // the other organisation does not have the switch
    expect((await add(on, c.members.B.owner, c.orgB.id, preset, shape)).status).toBe(400)
    expect((await add(on, viewer, A, preset, shape)).status).toBe(403)
    const made = await add(on, owner, A, preset, shape)
    expect(made.status).toBe(201)
    // the switch goes off again: what is there can be changed and taken away, and no other one becomes it
    const { id, version } = made.body.connection
    const renamed = await off.call(owner, 'PATCH', `/api/v1/orgs/${A}/ai-connections/${id}`, { name: `${preset} of the lab`, expectedVersion: version })
    expect([renamed.status, renamed.body.connection?.presetId]).toEqual([200, preset])
  }
  // a maker that names no models needs them from the organisation
  expect((await add(on, owner, A, 'cohere', { slug: 'cohere-two', providerType: 'pi_compat' })).body.error.details).toEqual([{ path: 'body.models', message: 'web.settings.ai.modelRequired' }])
  const plain = await add(off, owner, A, 'groq', { providerType: 'pi' })
  const turned = (app: App) => app.call(owner, 'PATCH', `/api/v1/orgs/${A}/ai-connections/${plain.body.connection.id}`, { presetId: 'nvidia', expectedVersion: plain.body.connection.version })
  const refused = await turned(off)
  expect([refused.status, refused.body.error.details]).toEqual([400, UNKNOWN])
  expect((await turned(on)).status).toBe(200)
})
