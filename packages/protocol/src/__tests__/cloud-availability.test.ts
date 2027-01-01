/**
 * RUN-10: every RPC channel has one reviewed cloud decision, and each decision is well formed.
 * The counts are in the suite's name, so a reviewer sees them change.
 */
import { describe, expect, it } from 'bun:test'
import { getAllChannelValues } from '../channels'
import {
  CLOUD_CHANNELS,
  CLOUD_CLIENT_CAPABILITIES,
  CLOUD_HOST_LABEL,
  PLAN_ISSUE_ID,
  cloudChannel,
  isAvailableOnRunner,
  roleAtLeast,
  type CloudChannelEntry,
} from '../cloud-availability'
import { CLOUD_RIGHTS } from '../cloud-rights'

const FIX = 'Add it to CLOUD_CHANNELS in packages/protocol/src/cloud-availability.ts'
const channels = getAllChannelValues()
const entries = Object.entries(CLOUD_CHANNELS) as Array<[string, CloudChannelEntry]>

function summary(): string {
  const count = (host: string, status?: string) => entries.filter(([, e]) => e.host === host && (!status || e.status === status)).length
  return `${entries.length} entries: runner ${count('runner', 'available')} available + ${count('runner', 'planned')} planned, ` +
    `web ${count('web', 'available')} available + ${count('web', 'planned')} planned, ` +
    `platform ${count('platform', 'available')} available + ${count('platform', 'planned')} planned, none ${count('none')}`
}

/** Problems as readable lines, so a failure names the channel and what to do. */
const problems = (check: (channel: string, e: CloudChannelEntry) => string | undefined) =>
  entries.flatMap(([channel, e]) => {
    const problem = check(channel, e)
    return problem ? [`${channel}: ${problem}`] : []
  })

describe(`CLOUD_CHANNELS (${summary()})`, () => {
  it('has an entry for every channel of RPC_CHANNELS', () => {
    const missing = channels.filter(channel => !cloudChannel(channel)).map(channel => `${channel}: no cloud entry. ${FIX}`)
    expect(missing).toEqual([])
  })

  it('has no entry for a channel that does not exist', () => {
    const known = new Set(channels)
    const stale = entries.filter(([channel]) => !known.has(channel))
      .map(([channel]) => `${channel}: not a channel of RPC_CHANNELS; remove it from CLOUD_CHANNELS in packages/protocol/src/cloud-availability.ts`)
    expect(stale).toEqual([])
  })

  it('has exactly one entry per channel (RPC_CHANNELS names each value once)', () => {
    expect(new Set(channels).size).toBe(channels.length)
    expect(entries.length).toBe(channels.length)
  })

  it('names the rights of every call that is more than looking, and only of these (CTL-3)', () => {
    expect(problems((_c, e) => {
      const isWork = e.host === 'runner' && e.kind === 'invoke' && e.callers !== 'platform' && (e.minRole === 'editor' || e.minRole === 'owner')
      if (isWork && !e.rights) return 'no rights: say what somebody needs beside their place in the workspace (docs/cloud/roles.md#in-a-workspace)'
      if (!isWork && e.rights) return 'rights are for a call of the runner that is more than looking'
      const unknown = e.rights?.flat().filter(right => !CLOUD_RIGHTS.includes(right))
      return unknown?.length ? `unknown rights: ${unknown.join(', ')}` : undefined
    })).toEqual([])
    // what is read or followed is noted for whoever works there: nothing is changed by it
    expect(entries.filter(([, e]) => e.rights?.length === 0).map(([channel]) => channel).sort()).toEqual(['artifacts:setWatched', 'sessions:markAllRead', 'threads:markRead'])
  })

  it('names a plan issue for every planned entry, and plans only for a host that will serve it', () => {
    expect(problems((_c, e) => {
      if (e.status === 'planned' && e.host === 'none') return 'planned entries need host runner, web or platform'
      if (e.status === 'planned' && !e.issue) return `planned without an issue. ${FIX}`
      if (e.issue && !PLAN_ISSUE_ID.test(e.issue)) return `issue "${e.issue}" is not an ID of the platform plan (#367)`
      return undefined
    })).toEqual([])
  })

  it('says in its note why a channel is not offered, and every entry has a note', () => {
    expect(problems((_c, e) => (e.note.trim() ? undefined : `${e.host === 'none' ? 'not offered without a reason' : 'no note'}. ${FIX}`))).toEqual([])
  })

  it('gives every runner call a minimum role, and pushes none', () => {
    expect(problems((_c, e) => {
      if (e.kind === 'push' && e.minRole) return 'a push has no minRole (it is sent, never called)'
      if (e.host !== 'runner' && e.minRole) return 'minRole is for runner entries only'
      if (e.host === 'runner' && e.kind === 'invoke' && e.callers !== 'platform' && !e.minRole) return `runner call without minRole. ${FIX}`
      return undefined
    })).toEqual([])
  })

  it('looks entries up by the table\'s own keys only', () => {
    expect(cloudChannel('constructor')).toBeUndefined()
    expect(cloudChannel('__proto__')).toBeUndefined()
    expect(cloudChannel('sessions:get')?.host).toBe('runner')
    expect(isAvailableOnRunner('sessions:sendMessage')).toBe(true)
    // A planned runner entry: taken from the table, since each one becomes available in its turn
    const planned = entries.find(([, e]) => e.host === 'runner' && e.status === 'planned')?.[0]
    if (planned) expect(isAvailableOnRunner(planned)).toBe(false)
    expect(isAvailableOnRunner('skills:openFinder')).toBe(false) // none
    expect(isAvailableOnRunner('test:nothing')).toBe(false)
  })

  it('orders roles viewer < editor < owner, and an unknown role is below all of them', () => {
    expect(roleAtLeast('owner', 'editor')).toBe(true)
    expect(roleAtLeast('editor', 'editor')).toBe(true)
    expect(roleAtLeast('viewer', 'editor')).toBe(false)
    expect(roleAtLeast('platform', 'viewer')).toBe(false)
    expect(roleAtLeast('', 'viewer')).toBe(false)
  })

  it('shows a viewer the pages of a workspace, and lets only an editor run their actions', () => {
    // Without a render lease a page is drawn as its source; a page's calls are sorted by what they do (viewOnly)
    for (const channel of ['pages:getOne', 'pages:getData', 'pages:createLease', 'pages:releaseLease', 'artifacts:capabilityCall'] as const) {
      expect(`${channel} ${CLOUD_CHANNELS[channel]?.minRole}`).toBe(`${channel} viewer`)
    }
    expect(CLOUD_CHANNELS['pages:executeAction']?.minRole).toBe('editor')
    expect(CLOUD_CHANNELS['pages:issueGrant']?.minRole).toBe('owner')
    expect(CLOUD_CHANNELS['artifacts:setCapabilityGrant']?.minRole).toBe('owner')
  })

  it('keeps the decisions the acceptance criteria name', () => {
    expect(CLOUD_CHANNELS['sessions:sendMessage']).toMatchObject({ host: 'runner', status: 'available', minRole: 'editor' })
    expect(CLOUD_CHANNELS['LLM_Connection:save']).toMatchObject({ host: 'runner', status: 'available', minRole: 'owner' })
    expect(CLOUD_CHANNELS['LLM_Connection:getApiKey']?.minRole).toBe('owner')
    expect(CLOUD_CHANNELS['skills:openFinder']?.host).toBe('none')
    // The tab loads that workspace's page itself (WEB-02); the runner still refuses the channel
    expect(CLOUD_CHANNELS['window:openWorkspace']?.host).toBe('web')
    expect(isAvailableOnRunner('window:openWorkspace')).toBe(false)
    expect(CLOUD_CHANNELS['menu:quit']?.host).toBe('none')
    expect(CLOUD_CHANNELS['theme:setWorkspaceColorTheme']?.minRole).toBe('owner')
    expect(CLOUD_CHANNELS['appearance:setRichToolDescriptions']?.minRole).toBe('owner')
    expect(CLOUD_CHANNELS['window:switchWorkspace']?.minRole).toBe('viewer')
    expect(CLOUD_CHANNELS['file:readUserAttachment']).toMatchObject({ host: 'runner', minRole: 'editor' })
    expect(CLOUD_CHANNELS['browserCookies:list-sources' as never]).toBeUndefined() // values, not keys
    expect(CLOUD_CHANNELS['browser-cookies:list-sources']?.host).toBe('none')
  })

  it("lets everybody look at the workspace's screen and phones, an editor use them, and the owner alone say what agents may use (MCH-7, MCH-8)", () => {
    const calls = (part: string, role: string) => entries.filter(([channel, e]) => channel.includes(part) && e.kind === 'invoke' && e.minRole === role).map(([channel]) => channel.split(':')[1]!).sort()
    expect({ viewer: calls('screen:', 'viewer'), editor: calls('screen:', 'editor'), owner: calls('screen:', 'owner') }).toEqual({
      viewer: ['frame-ack', 'state', 'unwatch', 'watch'],
      editor: ['copy', 'input', 'set-size', 'start', 'stop', 'takeover'],
      owner: [],
    })
    // MCH-8: the same for its phones
    expect({ viewer: calls('phone:', 'viewer'), editor: calls('phone:', 'editor'), owner: calls('phone:', 'owner') }).toEqual({
      viewer: ['frame-ack', 'state', 'unwatch', 'watch'],
      editor: ['do', 'input', 'start', 'stop', 'takeover'],
      owner: [],
    })
    expect({ viewer: calls('ComputerUse', 'viewer'), editor: calls('ComputerUse', 'editor'), owner: calls('ComputerUse', 'owner') }).toEqual({
      viewer: ['getComputerUseSettings', 'getComputerUseStatus'], editor: [], owner: ['setComputerUseSettings'],
    })
  })
})

describe('CLOUD_CLIENT_CAPABILITIES', () => {
  it('names what the web app answers for each client capability', () => {
    expect(Object.keys(CLOUD_CLIENT_CAPABILITIES).sort()).toEqual([
      'client:browser:invoke', 'client:confirmDialog', 'client:openExternal', 'client:openFileDialog', 'client:openPath', 'client:showItemInFolder',
    ])
    expect(CLOUD_CLIENT_CAPABILITIES['client:browser:invoke']?.providedBy).toBe('none')
    for (const [, c] of Object.entries(CLOUD_CLIENT_CAPABILITIES)) expect(c.note.length).toBeGreaterThan(0)
  })

  it('labels every host with the plan\'s words', () => {
    expect(CLOUD_HOST_LABEL).toEqual({ runner: 'served by runner', web: 'served by web host', platform: 'served by platform-api', none: 'not offered' })
  })
})
