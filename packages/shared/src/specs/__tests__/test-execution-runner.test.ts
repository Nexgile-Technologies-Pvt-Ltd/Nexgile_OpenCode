/**
 * TST-4.1: the test agent's runner request and its parts, as both sides check them (`test-execution-runner.ts`).
 */
import { describe, expect, it } from 'bun:test'
import {
  checkSpecTestExecutionEvidenceRead,
  checkSpecTestExecutionRef,
  checkSpecTestExecutionRequest,
  isSpecTestExecutionRecordTool,
  SPEC_TEST_EXECUTION_PROMPT_MAX_CHARS,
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
