/**
 * TST-4.1: the test agent's runner request and its parts, as both sides check them (`test-execution-runner.ts`).
 */
import { describe, expect, it } from 'bun:test'
import {
  checkSpecTestAccounts,
  checkSpecTestAccountsFileRequest,
  checkSpecTestExecutionEvidenceRead,
  checkSpecTestExecutionRef,
  checkSpecTestExecutionRequest,
  isSpecTestExecutionRecordTool,
  SPEC_PROGRAM_LIMITS,
  SPEC_PROGRAM_PAGES_FILE,
  SPEC_PROGRAM_TOOLS,
  SPEC_TEST_ACCOUNTS_FILE_LIMITS,
  SPEC_TEST_EXECUTION_PROMPT_MAX_CHARS,
  specProgramPictureFile,
  specTestAccountsFileOf,
  specTestEvidenceContentType,
  specTestExecutionResultOf,
  specTestExecutionToolPatterns,
  specTestRunSourceSlug,
} from '../test-execution-runner'

const RUN = '0193B000-0000-7000-8000-0000000000AA'
const EXECUTION = '0193b000-0000-7000-9000-0000000000aa'
const TOKEN = ['nxa', 'testrun', 'token', '0123456789'].join('_')
const valid = {
  runId: RUN,
  executionId: EXECUTION,
  prompt: 'p',
  followUp: 'f',
  environmentUrl: 'http://127.0.0.1:4173/shop',
  mcp: { url: 'https://platform.example.test/mcp', token: TOKEN },
  maxCostUsd: 1,
  timeoutMs: 600_000,
}

describe('a turn that goes through a program whose source is lost (DBR-10)', () => {
  const program = { blocked: ['live.acme.test', '*.example.com'] }
  it('keeps the marked addresses, and refuses anything else in the field', () => {
    expect(checkSpecTestExecutionRequest({ ...valid, program }).program).toEqual(program)
    expect(checkSpecTestExecutionRequest({ ...valid, program: { blocked: [] } }).program).toEqual({ blocked: [] })
    expect(checkSpecTestExecutionRequest(valid)).not.toHaveProperty('program')
    const L = SPEC_PROGRAM_LIMITS
    for (const [value, why] of [
      [null, 'program must be an object'],
      [[], 'program must be an object'],
      [{ ...program, extra: 1 }, 'program has an unknown field: extra'],
      [{}, 'program.blocked must be at most 3,000 addresses'],
      [{ blocked: [''] }, 'program.blocked'],
      [{ blocked: [7] }, 'program.blocked'],
      [{ blocked: Array.from({ length: L.blocked + 1 }, () => 'a.test') }, 'program.blocked'],
      [{ blocked: ['a'.repeat(L.blockedChars + 1)] }, 'program.blocked'],
    ] as const) expect(() => checkSpecTestExecutionRequest({ ...valid, program: value })).toThrow(why)
  })

  it('has its own four tools, and hands back its pictures and pages', () => {
    const patterns = specTestExecutionToolPatterns({ program: true }).map((p) => new RegExp(p))
    const allowed = (name: string) => patterns.some((p) => p.test(`mcp__specs-test-x__${name}`))
    expect(SPEC_PROGRAM_TOOLS.every(allowed)).toBe(true)
    for (const other of ['record_test_result', 'get_test_case', 'file_bug', 'record_screens', 'update_document']) expect([other, allowed(other)]).toEqual([other, false])
    const read = (name: string) => checkSpecTestExecutionEvidenceRead({ runId: RUN, executionId: EXECUTION, name, offset: 0 }).name
    const picture = 'a1'.repeat(16)
    for (const name of [specProgramPictureFile(picture), specProgramPictureFile(picture, 'jpeg'), SPEC_PROGRAM_PAGES_FILE]) expect(read(name)).toBe(name)
    for (const name of ['shot-../../x.png', `shot-${picture}.svg`, 'shot-1.png', 'pages.json.bak', '../pages.json']) expect(() => read(name)).toThrow()
    expect(specTestEvidenceContentType('json')).toBe('application/json')
  })
})

describe('checkSpecTestExecutionRequest', () => {
  it('keeps a valid request, ids in lower case, optional fields only when given', () => {
    expect(checkSpecTestExecutionRequest(valid)).toEqual({ ...valid, runId: RUN.toLowerCase() })
    const full = { ...valid, fileBugs: true, workingDirectory: '/data/workspace', recording: 'gif' as const, llmConnection: 'org-shared', model: 'deepseek-chat', idleMs: 60_000 }
    expect(checkSpecTestExecutionRequest(full)).toEqual({ ...full, runId: RUN.toLowerCase() })
  })

  it('refuses each bad field by name', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ prompt: 'x'.repeat(SPEC_TEST_EXECUTION_PROMPT_MAX_CHARS + 1) }, 'prompt must be 1 to 200,000 characters'],
      [{ followUp: '' }, 'followUp must be'],
      [{ environmentUrl: 'file:///etc/passwd' }, 'environmentUrl must be an http(s) address'],
      [{ environmentUrl: `https://shop.test/${'a'.repeat(2048)}` }, 'environmentUrl must be an http(s) address'],
      [{ environmentUrl: 'not a url' }, 'environmentUrl must be an http(s) address'],
      [{ mcp: { url: 'https://p.test/mcp', token: TOKEN, extra: 1 } }, 'mcp has an unknown field: extra'],
      [{ mcp: { url: 'https://user:pw@p.test/mcp', token: TOKEN } }, 'mcp.url must be an http(s) address'],
      [{ mcp: [] }, 'mcp must be an object'],
      [{ maxCostUsd: 101 }, 'maxCostUsd must be above 0 and at most 100'],
      [{ maxCostUsd: Number.NaN }, 'maxCostUsd'],
      [{ timeoutMs: 3_600_001 }, 'timeoutMs must be a whole number'],
      [{ timeoutMs: 1000.5 }, 'timeoutMs must be a whole number'],
      [{ workingDirectory: 'relative/path' }, 'workingDirectory must be an absolute path'],
      [{ workingDirectory: '/a\0b' }, 'workingDirectory must be an absolute path'],
      [{ model: '' }, 'model must be 1 to 200 characters'],
      [{ idleMs: 1_800_001 }, 'idleMs must be a whole number from 1,000 to 1,800,000'],
    ]
    for (const [extra, message] of cases) expect(() => checkSpecTestExecutionRequest({ ...valid, ...extra })).toThrow(message)
    expect(() => checkSpecTestExecutionRequest(null)).toThrow('must be an object')
    expect(() => checkSpecTestExecutionRequest([valid])).toThrow('must be an object')
  })
})

describe('evidence reads and refs', () => {
  it('takes only the names the runner gives evidence files', () => {
    const read = { runId: RUN, executionId: EXECUTION, offset: 0 }
    for (const name of ['recording.webm', 'recording.gif', 'recording-2.gif', 'recording-5.webm', 'final-screenshot.png', 'final-screenshot.jpg']) {
      expect(checkSpecTestExecutionEvidenceRead({ ...read, name }).name).toBe(name)
    }
    for (const name of ['recording-1.webm', 'recording-10.webm', 'recording.mp4', 'final-screenshot.jpeg', '../recording.webm', 'recording.webm.json', 'Recording.webm', '']) {
      expect(() => checkSpecTestExecutionEvidenceRead({ ...read, name })).toThrow('name must be an evidence file name')
    }
    expect(checkSpecTestExecutionEvidenceRead({ ...read, name: 'recording.webm', maxBytes: 1 })).toEqual({ runId: RUN.toLowerCase(), executionId: EXECUTION, name: 'recording.webm', offset: 0, maxBytes: 1 })
    expect(() => checkSpecTestExecutionEvidenceRead({ ...read, name: 'recording.webm', offset: 1.5 })).toThrow('offset')
    expect(() => checkSpecTestExecutionEvidenceRead({ ...read, name: 'recording.webm', maxBytes: 0 })).toThrow('maxBytes')
    expect(checkSpecTestExecutionRef({ runId: RUN, executionId: EXECUTION })).toEqual({ runId: RUN.toLowerCase(), executionId: EXECUTION })
    expect(() => checkSpecTestExecutionRef({ runId: RUN, executionId: EXECUTION, name: 'x' })).toThrow('unknown field: name')
  })
})

describe('the run\'s source', () => {
  it('is named by the run id\'s random part and allows the two tools by exact name, file_bug only when asked', () => {
    expect(specTestRunSourceSlug(RUN)).toBe('specs-testrun-0000000000aa')
    expect(() => specTestRunSourceSlug('../x')).toThrow('runId must be a UUID')
    expect(specTestExecutionToolPatterns()).toEqual(['(?<=__)get_test_case$', '(?<=__)record_test_result$'])
    expect(specTestExecutionToolPatterns({ fileBugs: true })).toEqual(['(?<=__)get_test_case$', '(?<=__)record_test_result$', '(?<=__)file_bug$'])
    expect(isSpecTestExecutionRecordTool('mcp__specs-testrun-0000000000aa__record_test_result', 'specs-testrun-0000000000aa')).toBe(true)
    expect(isSpecTestExecutionRecordTool('mcp__other__record_test_result', 'specs-testrun-0000000000aa')).toBe(false)
    expect(isSpecTestExecutionRecordTool('mcp__specs-testrun-0000000000aa__record_test_results', 'specs-testrun-0000000000aa')).toBe(false)
  })

  it('reads a pushed result, and names each evidence format\'s content type', () => {
    const result = { runId: RUN, executionId: EXECUTION, sessionId: 's1', kind: 'done', recorded: true, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0, toolCalls: 0 }, evidence: [] }
    expect(specTestExecutionResultOf(['ws-1', result])).toEqual(result as never)
    expect(specTestExecutionResultOf(result)).toEqual(result as never)
    expect(specTestExecutionResultOf({ ...result, kind: 'delta' })).toBeNull()
    expect(specTestExecutionResultOf({ ...result, evidence: undefined })).toBeNull()
    expect(specTestExecutionResultOf('x')).toBeNull()
    expect(['webm', 'gif', 'png', 'jpeg'].map((f) => specTestEvidenceContentType(f as 'webm'))).toEqual(['video/webm', 'image/gif', 'image/png', 'image/jpeg'])
  })
})

describe('test accounts (#793)', () => {
  const DIGEST = 'ab'.repeat(32)

  it('keeps a valid testAccounts, either part alone, and a value of 4,096 bytes with emoji', () => {
    const big = '🔑'.repeat(1024) // 4 bytes each
    const accounts = { approvedDigest: DIGEST, secrets: { 'staging-admin': 'pw', 'a.b_c-1': big } }
    const kept = checkSpecTestExecutionRequest({ ...valid, testAccounts: accounts }).testAccounts!
    expect(kept.approvedDigest).toBe(DIGEST)
    expect({ ...kept.secrets }).toEqual(accounts.secrets)
    expect(checkSpecTestAccounts({ approvedDigest: DIGEST })).toEqual({ approvedDigest: DIGEST })
    expect({ ...checkSpecTestAccounts({ secrets: { k: 'v' } }).secrets }).toEqual({ k: 'v' })
    expect(checkSpecTestAccounts({})).toEqual({})
    // a key named __proto__ is an ordinary key: it does not reach the record's prototype
    const proto = checkSpecTestAccounts(JSON.parse('{"secrets":{"__proto__":"v"}}'))
    expect(Object.getPrototypeOf(proto.secrets)).toBeNull()
    expect(proto.secrets!['__proto__']).toBe('v')
  })

  it('refuses each bad part by name, never with the value', () => {
    const cases: Array<[unknown, string]> = [
      [[], 'testAccounts must be an object'],
      ['x', 'testAccounts must be an object'],
      [{ approvedDigest: DIGEST.toUpperCase() }, 'approvedDigest must be a sha256 digest'],
      [{ approvedDigest: 'ab'.repeat(31) }, 'approvedDigest must be a sha256 digest'],
      [{ approvedDigest: null }, 'approvedDigest must be a sha256 digest'],
      [{ secrets: [] }, 'testAccounts.secrets must be an object'],
      [{ secrets: null }, 'testAccounts.secrets must be an object'],
      [{ secrets: { 'a/b': 'SECRET-VALUE' } }, 'has a key that is not 1 to 100'],
      [{ secrets: { '../x': 'SECRET-VALUE' } }, 'has a key that is not 1 to 100'],
      [{ secrets: { 'a b': 'SECRET-VALUE' } }, 'has a key that is not 1 to 100'],
      [{ secrets: { ['k'.repeat(101)]: 'SECRET-VALUE' } }, 'has a key that is not 1 to 100'],
      [{ secrets: { '': 'SECRET-VALUE' } }, 'has a key that is not 1 to 100'],
      [{ secrets: { k: '' } }, 'testAccounts.secrets.k must be 1 to 4,096 bytes'],
      [{ secrets: { k: 7 } }, 'testAccounts.secrets.k must be 1 to 4,096 bytes'],
      [{ secrets: { k: `${'🔑'.repeat(1024)}x` } }, 'testAccounts.secrets.k must be 1 to 4,096 bytes'],
      [{ secrets: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`k${i}`, 'v'])) }, 'holds at most 200 values'],
      [{ secrets: {}, token: 'SECRET-VALUE' }, 'testAccounts has an unknown field: token'],
    ]
    for (const [testAccounts, message] of cases) {
      let thrown: Error | null = null
      try {
        checkSpecTestExecutionRequest({ ...valid, testAccounts })
      } catch (error) {
        thrown = error as Error
      }
      expect(thrown?.message).toContain(message)
      expect(thrown?.message).not.toContain('SECRET-VALUE')
    }
    expect(Object.keys(checkSpecTestAccounts({ secrets: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, 'v'])) }).secrets!)).toHaveLength(200)
  })

  it('checks the file question: the checkouts folder only', () => {
    expect(checkSpecTestAccountsFileRequest({ workingDirectory: '/data/workspace' })).toEqual({ workingDirectory: '/data/workspace' })
    for (const [value, message] of [
      [null, 'must be an object'],
      [[], 'must be an object'],
      [{}, 'workingDirectory must be an absolute path'],
      [{ workingDirectory: 'data' }, 'workingDirectory must be an absolute path'],
      [{ workingDirectory: '/a\0b' }, 'workingDirectory must be an absolute path'],
      [{ workingDirectory: `/${'a'.repeat(1000)}` }, 'workingDirectory must be an absolute path'],
      [{ workingDirectory: '/data', folder: '/etc' }, 'unknown field: folder'],
    ] as Array<[unknown, string]>) expect(() => checkSpecTestAccountsFileRequest(value)).toThrow(message)
  })

  it('answers the described file within its limits, and never echoes an entry that is not a valid ref', () => {
    const L = SPEC_TEST_ACCOUNTS_FILE_LIMITS
    const described = {
      exists: true,
      digest: DIGEST,
      errors: Array.from({ length: 60 }, (_, i) => `error ${i} ${'e'.repeat(600)}`),
      warnings: ['w'],
      sites: ['staging.example.test'],
      block: [],
      environments: [
        {
          name: 'staging',
          kind: 'staging',
          url: 'https://staging.example.test',
          sites: [],
          siteSignIn: true,
          accounts: [{
            name: 'admin',
            fields: [
              { field: 'email', ref: 'admin@example.test', source: 'literal', fillName: 'STAGING_ADMIN_EMAIL' },
              { field: 'password', ref: 'hunter2-written-by-mistake', source: 'invalid', fillName: 'STAGING_ADMIN_PASSWORD' },
              { field: 'authenticator', ref: 'secret:staging-totp', source: 'secret', fillName: 'STAGING_ADMIN_OTP' },
              { field: 'cookie', ref: 'x', source: 'secret', fillName: 'X' },
              { field: 'password', ref: 'x', source: 'keychain', fillName: 'Y' },
            ],
          }],
        },
        { name: 'odd', kind: 'mainframe', sites: [], siteSignIn: false, accounts: [] },
      ],
      commands: ['bun run seed'],
    }
    const answer = specTestAccountsFileOf(described, { repository: 'acme/shop', path: '.nexgile/browser.json' })
    expect(answer).toMatchObject({ repository: 'acme/shop', path: '.nexgile/browser.json', exists: true, digest: DIGEST, warnings: ['w'], commands: ['bun run seed'] })
    expect(answer.errors).toHaveLength(L.messages)
    expect(answer.errors[0]!.length).toBe(L.messageChars)
    expect(answer.errors[0]!.endsWith('…')).toBe(true)
    expect(answer.environments.map((e) => e.name)).toEqual(['staging'])
    expect(answer.environments[0]!.accounts[0]!.fields).toEqual([
      { field: 'email', source: 'literal', ref: 'admin@example.test', fillName: 'STAGING_ADMIN_EMAIL' },
      { field: 'password', source: 'invalid', ref: null, fillName: 'STAGING_ADMIN_PASSWORD' },
      { field: 'authenticator', source: 'secret', ref: 'secret:staging-totp', fillName: 'STAGING_ADMIN_OTP' },
    ])
    expect(JSON.stringify(answer)).not.toContain('hunter2')
    // a digest that is not one is dropped, and no repository is null
    expect(specTestAccountsFileOf({ ...described, digest: 'nope' }, { path: 'x' })).not.toHaveProperty('digest')
    expect(specTestAccountsFileOf({ ...described, digest: undefined }, { path: 'x' }).repository).toBeNull()
  })
})
