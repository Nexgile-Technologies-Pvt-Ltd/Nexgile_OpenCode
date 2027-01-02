/**
 * PLT-15 step 8: the allow-list of platform services that may call a cloud runner (`PLATFORM_SERVICES`, which both
 * platform-api's `callRunner` and the runner check) and the claims of the token such a call carries
 * (`PlatformCallClaims`, `actingForSubject`).
 */
import { describe, expect, test } from 'bun:test'
import {
  actingForSubject,
  AUTOMATION_ID,
  PLATFORM_CALL_MAX_LIFETIME_SECONDS,
  PLATFORM_CALL_TOKEN_TYP,
  PLATFORM_SERVICE_NAME,
  PLATFORM_SERVICES,
  PlatformCallClaims,
  platformServiceEntry,
  RUNNER_TOKEN_MAX_LIFETIME_SECONDS,
} from '../../src/internal/index.ts'

const WS = '0193a000-0000-7000-8000-000000000003'
const ORG = '0193a000-0000-7000-8000-000000000002'
const RID = '0193a000-0000-7000-8000-000000000004'
const USER = '0193a000-0000-7000-8000-000000000005'

const claims = {
  iss: 'https://platform.example.com',
  aud: `nexgile-runner:${WS}`,
  sub: 'platform:test',
  act: { sub: USER },
  org: ORG,
  ws: WS,
  rid: RID,
  scope: 'platform_call' as const,
  jti: '0193a000-0000-7000-8000-000000000006',
  iat: 1_800_000_000,
  exp: 1_800_000_060,
}

describe('PLATFORM_SERVICES', () => {
  test('ships the test entry (test:echo to call, test:tick to receive), WEB-16\'s source-oauth, OPS-07\'s privacy-export, SAG-01\'s specs-agent (AGT-8\'s web reader too), SAG-07\'s code-index, HND-02\'s handoff, DOR-1\'s cowork-doors and SAG-03\'s skills and SHW-1\'s previews and AUT-1\'s task-starts, EVR-1\'s push and SHW-6\'s web-editor', () => {
    expect(PLATFORM_SERVICES).toEqual({
      test: { channels: ['test:echo'], pushes: ['test:tick'] },
      'source-oauth': { channels: ['oauth:completeHosted', 'cloud-workspace:list-sources'], pushes: [] },
      'privacy-export': { channels: ['sessions:get', 'sessions:export'], pushes: [] },
      'specs-agent': {
        channels: [
          'workspaces:get',
          'specs:runAgentJob',
          'specs:cancelAgentJob',
          'specs:agentChatSend',
          'specs:agentChatCancel',
          'specs:agentChatSteer',
          'specs:agentChatLimits',
          'specs:agentChatHelperStop',
          'specs:runTestExecution',
          'specs:cancelTestExecution',
          'specs:testExecutionEvidence',
          'specs:releaseTestExecutionEvidence',
          'specs:closeTestRun',
          'specs:agentWebOpen',
          'specs:testAccountsFile',
          'codeReading:open',
          'codeReading:status',
          'codeReading:search',
          'codeReading:again',
          'codeRelease:open',
          'codeRelease:status',
          'codeRelease:search',
          'codeRelease:compare',
          'codeHistory:lines',
          'codeHistory:merged',
          'security:surveyRepository',
          'security:readCode',
        ],
        pushes: ['specs:agentJobFinished', 'specs:agentChatEvent', 'specs:testExecutionFinished'],
      },
      'code-index': { channels: ['workspaces:get', 'codebaseIndex:status', 'codebaseIndex:refresh', 'codebaseIndex:search', 'codebaseIndex:apiCalls', 'codebaseIndex:pack', 'codebaseIndex:packRead', 'codeGraph:uses', 'codeGraph:reach', 'codeGraph:settingTables', 'codeGraph:flagReads', 'codeGraph:unused', 'codeGraph:jobs'], pushes: [] },
      environments: { channels: ['workspaces:get', 'environmentBuild:start', 'environmentBuild:status', 'environmentBuild:stop'], pushes: [] },
      handoff: { channels: ['workspaces:get', 'threads:startWorkItemThread', 'threads:stopThread', 'threads:getProject', 'threads:sendToThread'], pushes: [] },
      'cowork-doors': { channels: ['workspaces:get', 'threads:startOutsideThread', 'threads:sendToOutsideThread', 'threads:readOutsideThread', 'threads:stopThread', 'threads:getProject'], pushes: [] },
      'cowork-chat': { channels: ['workspaces:get', 'threads:answerOutsideAsk'], pushes: [] },
      'cowork-workstreams': { channels: ['workspaces:get', 'threads:outsideWorkstream'], pushes: [] },
      skills: { channels: ['workspaces:get', 'skills:exportBundle', 'skills:syncLibrary'], pushes: [] },
      'thread-machines': { channels: ['machine:hold', 'machine:release', 'machine:load', 'machine:thread', 'machine:home'], pushes: [] },
      previews: { channels: ['previews:describe', 'previews:apps', 'previews:start', 'previews:comment', 'previews:link'], pushes: [] },
      publications: { channels: ['publications:make', 'publications:piece'], pushes: [] },
      'all-work': { channels: ['allWork:answer', 'allWork:tell'], pushes: [] },
      'shared-chats': { channels: ['sharedChats:follow', 'sharedChats:look', 'sharedChats:say', 'sharedChats:answer'], pushes: [] },
      'chat-moves': { channels: ['chatMoves:prepare', 'chatMoves:take', 'chatMoves:drop', 'chatMoves:look', 'chatMoves:give', 'chatMoves:gone'], pushes: [] },
      'task-starts': { channels: ['workspaces:get', 'automations:startTasks', 'automations:checkStarts'], pushes: [] },
      push: { channels: ['workspaces:get', 'threads:getWait', 'threads:answerWait'], pushes: [] },
      'web-editor': { channels: ['webEditor:open', 'webEditor:state', 'webEditor:close'], pushes: [] },
    })
  })

  test('DOR-1: nothing that a person decides in the app can be done from outside: no approval, no budget, no merge, no message as the person', () => {
    for (const channel of ['threads:prAction', 'threads:setPrSwitch', 'threads:cardAction', 'threads:answerBudget', 'threads:sendToThread']) {
      expect(PLATFORM_SERVICES['cowork-doors'].channels).not.toContain(channel)
    }
  })

  test('HND-02: handoff has no channel that merges a pull request', () => {
    expect(PLATFORM_SERVICES.handoff.channels).not.toContain('threads:prAction')
    expect(PLATFORM_SERVICES.handoff.channels).not.toContain('threads:setPrSwitch')
  })

  test('EVR-1: push cannot allow a command, a folder or a secret', () => {
    expect(PLATFORM_SERVICES.push.channels.filter((c) => /ask|permission|approve|folder|secret|send/i.test(c))).toEqual([])
  })

  test('every entry has a service name the token can carry and distinct channel names', () => {
    for (const [service, entry] of Object.entries(PLATFORM_SERVICES)) {
      expect(service).toMatch(PLATFORM_SERVICE_NAME)
      expect(`platform:${service}`).toMatch(/^platform:[a-z-]+$/)
      for (const list of [entry.channels, entry.pushes] as const) {
        expect(new Set(list).size).toBe(list.length)
        for (const channel of list) {
          expect(channel.length).toBeGreaterThan(2)
          expect(channel.length).toBeLessThanOrEqual(100)
          expect(channel).toMatch(/^[^\s:]+:[^\s]+$/)
        }
      }
    }
  })

  test('platformServiceEntry looks at the map own keys only', () => {
    expect(platformServiceEntry('test')).toBe(PLATFORM_SERVICES.test)
    expect(platformServiceEntry('specs-agent')).toBe(PLATFORM_SERVICES['specs-agent'])
    expect(platformServiceEntry('code-index')).toBe(PLATFORM_SERVICES['code-index'])
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'Test', 'test ', '', 'Specs-Agent', 'Code-Index', 'code_index']) {
      expect(platformServiceEntry(name)).toBeUndefined()
    }
  })
})

describe('PlatformCallClaims', () => {
  test('takes the claims callRunner signs', () => {
    expect(PlatformCallClaims.parse(claims)).toEqual(claims)
    expect(PlatformCallClaims.parse({ ...claims, act: { sub: 'automation:nightly-digest' } }).act.sub).toBe('automation:nightly-digest')
  })

  test.each([
    ['an extra claim', { ...claims, role: 'admin' }],
    ['an extra field in act', { ...claims, act: { sub: USER, name: 'x' } }],
    ['no act', { ...claims, act: undefined }],
    ['a person as sub', { ...claims, sub: USER }],
    ['an upper-case service', { ...claims, sub: 'platform:Test' }],
    ['a service with a digit', { ...claims, sub: 'platform:test2' }],
    ['another audience', { ...claims, aud: 'nexgile-gateway' }],
    ['another scope', { ...claims, scope: 'runner' }],
    ['a long act.sub', { ...claims, act: { sub: 'a'.repeat(201) } }],
    ['a workspace that is not a uuid', { ...claims, ws: 'ws-1' }],
    ['a runner instance that is not a uuid', { ...claims, rid: 'r' }],
    ['a jti that is not a uuid', { ...claims, jti: 'x' }],
    ['an issuer that is not a URL', { ...claims, iss: 'platform' }],
    ['a fractional exp', { ...claims, exp: 1.5 }],
  ])('refuses %s', (_name, value) => {
    expect(PlatformCallClaims.safeParse(value).success).toBe(false)
  })

  test('the token type and lifetime the runner checks', () => {
    expect(PLATFORM_CALL_TOKEN_TYP).toBe('nexgile-platform-call+jwt')
    expect(PLATFORM_CALL_MAX_LIFETIME_SECONDS).toBe(60)
    expect(PLATFORM_CALL_MAX_LIFETIME_SECONDS).toBe(RUNNER_TOKEN_MAX_LIFETIME_SECONDS)
  })
})

describe('actingForSubject', () => {
  test('a person is their user id in lower case; an automation is automation:<id>', () => {
    expect(actingForSubject({ userId: USER.toUpperCase() })).toBe(USER)
    expect(actingForSubject({ automation: 'nightly-digest' })).toBe('automation:nightly-digest')
    expect(actingForSubject({ automation: 'ops-07:export.v2_1' })).toBe('automation:ops-07:export.v2_1')
    const longest = `a${'b'.repeat(179)}`
    expect(longest).toMatch(AUTOMATION_ID)
    expect(PlatformCallClaims.safeParse({ ...claims, act: { sub: actingForSubject({ automation: longest }) } }).success).toBe(true)
  })

  test.each([
    [{ userId: 'not-a-uuid' }],
    [{ userId: '' }],
    [{ automation: '' }],
    [{ automation: '-starts-with-a-dash' }],
    [{ automation: 'has space' }],
    [{ automation: 'a'.repeat(181) }],
    [{ automation: 'new\nline' }],
    [{ automation: 42 as unknown as string }],
  ])('refuses %o', (actingFor) => {
    expect(() => actingForSubject(actingFor)).toThrow(TypeError)
  })
})
