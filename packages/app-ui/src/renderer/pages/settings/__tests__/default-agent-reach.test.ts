import { describe, expect, it } from 'bun:test'
import { defaultAgentReach } from '../default-agent-reach'

const builtin = { id: 'default', scope: 'builtin' as const }
const own = { id: 'reviewer', scope: 'user' as const }
const ofFolder = { id: 'fees', scope: 'workspace' as const }

describe('which new chats start with the default agent', () => {
  it('a built-in agent and one of the person\'s own start every chat', () => {
    expect(defaultAgentReach([builtin, own, ofFolder], 'default')).toBe('everywhere')
    expect(defaultAgentReach([builtin, own, ofFolder], 'reviewer')).toBe('everywhere')
  })

  it('an agent of the folder starts only the chats of that folder', () => {
    expect(defaultAgentReach([builtin, own, ofFolder], 'fees')).toBe('folderOnly')
  })

  // The menu read "Select…", as if nobody had chosen, and each chat began without the agent
  it('in another folder the chosen agent is not there', () => {
    expect(defaultAgentReach([builtin, own], 'fees')).toBe('notHere')
  })

  it('says nothing while the agents are being read', () => {
    expect(defaultAgentReach([], 'fees')).toBe('everywhere')
  })
})
