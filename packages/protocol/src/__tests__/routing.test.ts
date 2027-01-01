import { describe, test, expect } from 'bun:test'
import { getAllChannelValues, RPC_CHANNELS } from '../channels'
import { CLOUD_CHANNELS } from '../cloud-availability'
import { isLocalOnly, isRemoteEligible, LOCAL_ONLY_CHANNELS, REMOTE_ELIGIBLE_CHANNELS } from '../routing'

describe('channel routing exhaustiveness', () => {
  const all = getAllChannelValues()

  test('every channel is classified exactly once', () => {
    for (const ch of all) {
      const inLocal = LOCAL_ONLY_CHANNELS.has(ch)
      const inRemote = REMOTE_ELIGIBLE_CHANNELS.has(ch)

      if (!inLocal && !inRemote) {
        throw new Error(`Channel "${ch}" is not classified in LOCAL_ONLY or REMOTE_ELIGIBLE. Add it to one set in routing.ts.`)
      }
      if (inLocal && inRemote) {
        throw new Error(`Channel "${ch}" is in BOTH LOCAL_ONLY and REMOTE_ELIGIBLE. It must be in exactly one.`)
      }
    }
  })

  test('no extra channels in LOCAL_ONLY', () => {
    for (const ch of LOCAL_ONLY_CHANNELS) {
      expect(all).toContain(ch)
    }
  })

  test('no extra channels in REMOTE_ELIGIBLE', () => {
    for (const ch of REMOTE_ELIGIBLE_CHANNELS) {
      expect(all).toContain(ch)
    }
  })

  test('sets are non-empty', () => {
    expect(LOCAL_ONLY_CHANNELS.size).toBeGreaterThan(0)
    expect(REMOTE_ELIGIBLE_CHANNELS.size).toBeGreaterThan(0)
  })

  test('total classified equals total channels', () => {
    expect(LOCAL_ONLY_CHANNELS.size + REMOTE_ELIGIBLE_CHANNELS.size).toBe(all.length)
  })
})

describe('channel routing behavior', () => {
  test('LOCAL_ONLY and REMOTE_ELIGIBLE have zero intersection', () => {
    const intersection: string[] = []
    for (const ch of LOCAL_ONLY_CHANNELS) {
      if (REMOTE_ELIGIBLE_CHANNELS.has(ch)) {
        intersection.push(ch)
      }
    }
    expect(intersection).toEqual([])
  })

  test('all server:* channels are REMOTE_ELIGIBLE', () => {
    const serverChannels = Object.values(RPC_CHANNELS.server)
    expect(serverChannels.length).toBeGreaterThan(0)

    for (const ch of serverChannels) {
      expect(REMOTE_ELIGIBLE_CHANNELS.has(ch)).toBe(true)
    }
  })

  test('no LOCAL_ONLY channel starts with server:', () => {
    for (const ch of LOCAL_ONLY_CHANNELS) {
      if (ch.startsWith('server:')) {
        throw new Error(`server:* channel "${ch}" must be REMOTE_ELIGIBLE, not LOCAL_ONLY`)
      }
    }
  })
})

describe('specs agent job channels (SAG-01)', () => {
  // platform-api reaches these on the project's agent runner through PLT-15's callRunner, so they must be
  // remote-eligible; a local-only classification would refuse every agent job on a cloud runner.
  const channels = [
    RPC_CHANNELS.specs.RUN_AGENT_JOB,
    RPC_CHANNELS.specs.CANCEL_AGENT_JOB,
    RPC_CHANNELS.specs.AGENT_JOB_FINISHED,
  ]

  test('the three channels have the names platform-api calls', () => {
    expect(channels).toEqual(['specs:runAgentJob', 'specs:cancelAgentJob', 'specs:agentJobFinished'])
  })

  test('each is remote-eligible and not local-only', () => {
    for (const ch of channels) {
      expect(isRemoteEligible(ch)).toBe(true)
      expect(isLocalOnly(ch)).toBe(false)
    }
  })
})

describe('Ask the agent channels (SAG-09)', () => {
  // platform-api reaches these on the project's agent runner through PLT-15's callRunner and subscribeRunner
  const channels = [RPC_CHANNELS.specs.AGENT_CHAT_SEND, RPC_CHANNELS.specs.AGENT_CHAT_CANCEL, RPC_CHANNELS.specs.AGENT_CHAT_EVENT]

  test('the three channels have the names platform-api calls', () => {
    expect(channels).toEqual(['specs:agentChatSend', 'specs:agentChatCancel', 'specs:agentChatEvent'])
  })

  test('each is remote-eligible and not local-only', () => {
    for (const ch of channels) {
      expect(isRemoteEligible(ch)).toBe(true)
      expect(isLocalOnly(ch)).toBe(false)
    }
  })
})

describe('test agent channels (TST-4)', () => {
  // platform-api reaches these on the project's agent runner through PLT-15's callRunner and subscribeRunner
  const channels = [
    RPC_CHANNELS.specs.RUN_TEST_EXECUTION,
    RPC_CHANNELS.specs.CANCEL_TEST_EXECUTION,
    RPC_CHANNELS.specs.TEST_EXECUTION_FINISHED,
    RPC_CHANNELS.specs.TEST_EXECUTION_EVIDENCE,
    RPC_CHANNELS.specs.RELEASE_TEST_EXECUTION_EVIDENCE,
    RPC_CHANNELS.specs.CLOSE_TEST_RUN,
    RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE,
  ]

  test('the seven channels have the names platform-api calls (#793 adds the browser file read)', () => {
    expect(channels).toEqual([
      'specs:runTestExecution',
      'specs:cancelTestExecution',
      'specs:testExecutionFinished',
      'specs:testExecutionEvidence',
      'specs:releaseTestExecutionEvidence',
      'specs:closeTestRun',
      'specs:testAccountsFile',
    ])
  })

  test('each is remote-eligible and not local-only', () => {
    for (const ch of channels) {
      expect(isRemoteEligible(ch)).toBe(true)
      expect(isLocalOnly(ch)).toBe(false)
    }
  })
})

describe('the Ask the agent steer channel (AGT-9)', () => {
  // platform-api's chat service reaches it on the project's agent runner through PLT-15's callRunner
  test('it has the name platform-api calls, is remote-eligible and not local-only', () => {
    expect(RPC_CHANNELS.specs.AGENT_CHAT_STEER).toBe('specs:agentChatSteer')
    expect(isRemoteEligible(RPC_CHANNELS.specs.AGENT_CHAT_STEER)).toBe(true)
    expect(isLocalOnly(RPC_CHANNELS.specs.AGENT_CHAT_STEER)).toBe(false)
  })
})

describe('the Ask the agent limits channel (#1346)', () => {
  // platform-api gives a running turn more time through PLT-15's callRunner
  test('it has the name platform-api calls, is remote-eligible and not local-only', () => {
    expect(RPC_CHANNELS.specs.AGENT_CHAT_LIMITS).toBe('specs:agentChatLimits')
    expect(isRemoteEligible(RPC_CHANNELS.specs.AGENT_CHAT_LIMITS)).toBe(true)
    expect(isLocalOnly(RPC_CHANNELS.specs.AGENT_CHAT_LIMITS)).toBe(false)
    // LIV-3: ends one helper of the turn, the same way
    expect(RPC_CHANNELS.specs.AGENT_CHAT_HELPER_STOP).toBe('specs:agentChatHelperStop')
    expect(isRemoteEligible(RPC_CHANNELS.specs.AGENT_CHAT_HELPER_STOP)).toBe(true)
    expect(isLocalOnly(RPC_CHANNELS.specs.AGENT_CHAT_HELPER_STOP)).toBe(false)
  })
})

describe('the Specs agent web channel (AGT-8)', () => {
  // platform-api's search_web and read_web_page reach it on the project's agent runner through PLT-15's callRunner
  test('it has the name platform-api calls, is remote-eligible and not local-only', () => {
    expect(RPC_CHANNELS.specs.AGENT_WEB_OPEN).toBe('specs:agentWebOpen')
    expect(isRemoteEligible(RPC_CHANNELS.specs.AGENT_WEB_OPEN)).toBe(true)
    expect(isLocalOnly(RPC_CHANNELS.specs.AGENT_WEB_OPEN)).toBe(false)
  })
})

describe('hosted code index channels (SAG-07)', () => {
  // platform-api's code-index service reaches these on the workspace's runner through PLT-15's callRunner
  const channels = [RPC_CHANNELS.codebaseIndex.STATUS, RPC_CHANNELS.codebaseIndex.REFRESH, RPC_CHANNELS.codebaseIndex.SEARCH, RPC_CHANNELS.codebaseIndex.API_CALLS, RPC_CHANNELS.codebaseIndex.PACK, RPC_CHANNELS.codebaseIndex.PACK_READ, RPC_CHANNELS.codeGraph.USES, RPC_CHANNELS.codeGraph.REACH, RPC_CHANNELS.codeGraph.SETTING_TABLES, RPC_CHANNELS.codeGraph.FLAG_READS, RPC_CHANNELS.codeGraph.UNUSED, RPC_CHANNELS.codeGraph.JOBS]

  test('the channels have the names platform-api calls', () => {
    expect(channels).toEqual(['codebaseIndex:status', 'codebaseIndex:refresh', 'codebaseIndex:search', 'codebaseIndex:apiCalls', 'codebaseIndex:pack', 'codebaseIndex:packRead', 'codeGraph:uses', 'codeGraph:reach', 'codeGraph:settingTables', 'codeGraph:flagReads', 'codeGraph:unused', 'codeGraph:jobs'])
  })

  test('each is remote-eligible and not local-only', () => {
    for (const ch of channels) {
      expect(isRemoteEligible(ch)).toBe(true)
      expect(isLocalOnly(ch)).toBe(false)
    }
  })

  test('the cloud table serves them on the runner to platform services only', () => {
    for (const ch of channels) {
      expect(CLOUD_CHANNELS[ch]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
    }
  })
})

describe('channels of the repositories an agent opens on demand (RPO-5.1)', () => {
  test('they are remote-eligible, and the cloud table serves them on the runner to platform services only', () => {
    const channels = [RPC_CHANNELS.codeReading.OPEN, RPC_CHANNELS.codeReading.STATUS]
    expect(channels).toEqual(['codeReading:open', 'codeReading:status'])
    for (const ch of channels) {
      expect(isRemoteEligible(ch)).toBe(true)
      expect(isLocalOnly(ch)).toBe(false)
      expect(CLOUD_CHANNELS[ch]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
    }
  })
})

describe("channels of the code of a project's releases (RPO-10)", () => {
  test('they are remote-eligible, and the cloud table serves them on the runner to platform services only', () => {
    const { OPEN, STATUS, SEARCH, COMPARE } = RPC_CHANNELS.codeRelease
    const channels = [OPEN, STATUS, SEARCH, COMPARE]
    expect(channels).toEqual(['codeRelease:open', 'codeRelease:status', 'codeRelease:search', 'codeRelease:compare'])
    for (const ch of channels) {
      expect(isRemoteEligible(ch)).toBe(true)
      expect(isLocalOnly(ch)).toBe(false)
      expect(CLOUD_CHANNELS[ch]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
    }
  })
})

describe('the channels of the history of lines (DBR-3.2) and of what was merged (PAS-1)', () => {
  test('they are remote-eligible, and the cloud table serves them on the runner to platform services only', () => {
    const { LINES, MERGED } = RPC_CHANNELS.codeHistory
    expect([LINES, MERGED]).toEqual(['codeHistory:lines', 'codeHistory:merged'])
    for (const channel of [LINES, MERGED]) {
      expect(isRemoteEligible(channel)).toBe(true)
      expect(isLocalOnly(channel)).toBe(false)
      expect(CLOUD_CHANNELS[channel]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
    }
  })
})

describe('the channels of a thread\'s machine (MCH-1, MCH-2)', () => {
  test('they are remote-eligible, and the cloud table serves them on the runner to platform services only', () => {
    const { HOLD, RELEASE, LOAD, THREAD, HOME } = RPC_CHANNELS.machine
    expect([HOLD, RELEASE, LOAD, THREAD, HOME]).toEqual(['machine:hold', 'machine:release', 'machine:load', 'machine:thread', 'machine:home'])
    for (const channel of [HOLD, RELEASE, LOAD, THREAD, HOME]) {
      expect(isRemoteEligible(channel)).toBe(true)
      expect(isLocalOnly(channel)).toBe(false)
      expect(CLOUD_CHANNELS[channel]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
    }
  })
})

describe('work item thread channel (HND-02)', () => {
  // platform-api's handoff service starts a work item's thread on the workspace's runner through PLT-15's callRunner;
  // in the threads group, it is remote-eligible like the rest
  const channel = RPC_CHANNELS.threads.START_WORK_ITEM_THREAD

  test('has the name platform-api and HND-03 call', () => {
    expect(channel).toBe('threads:startWorkItemThread')
  })

  test('is remote-eligible and not local-only', () => {
    expect(isRemoteEligible(channel)).toBe(true)
    expect(isLocalOnly(channel)).toBe(false)
  })

  test('the cloud table serves it on the runner to platform services only', () => {
    expect(CLOUD_CHANNELS[channel]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
  })
})

describe('the wait of a thread (EVR-1)', () => {
  // platform-api's push service asks and answers it for a message on a phone; no page of the app calls either
  const channels = [RPC_CHANNELS.threads.GET_WAIT, RPC_CHANNELS.threads.ANSWER_WAIT]

  test('two channels, on the runner, for services of the platform only', () => {
    expect(channels).toEqual(['threads:getWait', 'threads:answerWait'])
    for (const channel of channels) {
      expect(isRemoteEligible(channel)).toBe(true)
      expect(isLocalOnly(channel)).toBe(false)
      expect(CLOUD_CHANNELS[channel]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
    }
  })
})

describe('threads from outside the app (DOR-1)', () => {
  // platform-api's cowork-doors service calls them on the workspace's runner, for the person who wrote outside the app
  const { START_OUTSIDE_THREAD, SEND_TO_OUTSIDE_THREAD, READ_OUTSIDE_THREAD, ANSWER_OUTSIDE_ASK, OUTSIDE_WORKSTREAM } = RPC_CHANNELS.threads

  test('have the names platform-api calls', () => {
    expect([START_OUTSIDE_THREAD, SEND_TO_OUTSIDE_THREAD, READ_OUTSIDE_THREAD, ANSWER_OUTSIDE_ASK, OUTSIDE_WORKSTREAM]).toEqual(['threads:startOutsideThread', 'threads:sendToOutsideThread', 'threads:readOutsideThread', 'threads:answerOutsideAsk', 'threads:outsideWorkstream'])
  })

  test.each([START_OUTSIDE_THREAD, SEND_TO_OUTSIDE_THREAD, READ_OUTSIDE_THREAD, ANSWER_OUTSIDE_ASK, OUTSIDE_WORKSTREAM])('%s is remote-eligible, and the cloud table serves it to platform services only', (channel) => {
    expect([isRemoteEligible(channel), isLocalOnly(channel)]).toEqual([true, false])
    expect(CLOUD_CHANNELS[channel]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
  })
})

describe('Nexgile Cloud channels on the desktop (HND-03)', () => {
  // The desktop's own cloud sign-in and work items: its browser, loopback callback and credential store
  const groups = ['cloudSpecs', 'cloudAccount', 'workItems'] as const
  const channels = groups.flatMap((group) => Object.values((RPC_CHANNELS as Record<string, Record<string, string> | undefined>)[group] ?? {}))

  test('every cloudSpecs:*, cloudAccount:* and workItems:* channel is local only', () => {
    expect(channels.length).toBeGreaterThan(0)
    for (const ch of channels) {
      expect(isLocalOnly(ch)).toBe(true)
      expect(isRemoteEligible(ch)).toBe(false)
    }
  })

  test('the cloud table says the web app has none of them', () => {
    for (const ch of channels) expect(CLOUD_CHANNELS[ch]).toMatchObject({ host: 'none', status: 'available' })
  })
})

describe('Skills Library channels (SAG-03)', () => {
  // Publish to organisation: the desktop's own cloud sign-in sends the tar; the web host calls the platform's route
  const channel = RPC_CHANNELS.skills.PUBLISH_TO_LIBRARY

  test('skills:publishToLibrary is local only', () => {
    expect(channel).toBe('skills:publishToLibrary')
    expect(isLocalOnly(channel)).toBe(true)
    expect(isRemoteEligible(channel)).toBe(false)
  })

  test('the cloud table says the web host answers it (never the runner)', () => {
    expect(CLOUD_CHANNELS[channel]).toMatchObject({ host: 'web', status: 'available', kind: 'invoke' })
  })

  // A cloud workspace's skill for publishing, and a sync after a change: platform-api's skills service, on the runner
  const runnerChannels = [RPC_CHANNELS.skills.EXPORT_BUNDLE, RPC_CHANNELS.skills.SYNC_LIBRARY]

  test('skills:exportBundle and skills:syncLibrary are remote-eligible', () => {
    expect(runnerChannels).toEqual(['skills:exportBundle', 'skills:syncLibrary'])
    for (const ch of runnerChannels) {
      expect(isRemoteEligible(ch)).toBe(true)
      expect(isLocalOnly(ch)).toBe(false)
    }
  })

  test('the cloud table serves them on the runner to platform services only', () => {
    for (const ch of runnerChannels) expect(CLOUD_CHANNELS[ch]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
  })
})
