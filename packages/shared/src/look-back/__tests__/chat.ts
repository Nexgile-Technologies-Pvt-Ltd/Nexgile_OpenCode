/** Chats for the tests of the look back, written step by step with their times and costs. */
import type { StepRecord } from '@nexgile/core/types'
import type { RecordMessage } from '../types.ts'

const START = Date.UTC(2026, 11, 28, 9, 0, 0)

export class Chat {
  readonly messages: RecordMessage[] = []
  private at: number
  /** What the turn that runs has cost so far, and what the chat has. */
  private told = 0
  total = 0

  /** `isKept`: the times and costs of the steps are on the messages, as while the look back is on. */
  constructor(private readonly isKept = true, start = START) {
    this.at = start
  }

  get now(): number {
    return this.at
  }

  private push(message: Omit<RecordMessage, 'id' | 'timestamp' | 'content'> & { content?: string }, at = this.at): RecordMessage {
    const made: RecordMessage = { content: '', ...message, id: `m${this.messages.length + 1}`, timestamp: at }
    this.messages.push(made)
    return made
  }

  wait(seconds: number): this {
    this.at += seconds * 1000
    return this
  }

  says(text: string, more: Partial<RecordMessage> = {}): this {
    this.push({ role: 'user', content: text, ...more })
    return this
  }

  /** A step: the model thinks for `thinks` seconds, the tool runs for `runs`, of which it waits `waits` for a person, and the request costs `usd`. */
  tool(name: string, input: Record<string, unknown>, { thinks = 5, runs = 5, waits = 0, usd = 0.01, result = 'ok', failed = false, refused = false, more = {} }: {
    thinks?: number; runs?: number; waits?: number; usd?: number; result?: string; failed?: boolean; refused?: boolean; more?: Partial<RecordMessage>
  } = {}): this {
    this.at += thinks * 1000
    this.told += usd
    const took: StepRecord = { ms: (runs + waits) * 1000, spentUsd: this.told, ...(waits ? { waitedMs: waits * 1000 } : {}), ...(refused ? { refused: true } : {}) }
    this.push({ role: 'tool', toolName: name, toolInput: input, toolResult: result, toolStatus: failed || refused ? 'error' : 'completed', isError: failed || refused, ...(this.isKept ? { took } : {}), ...more })
    this.at += (runs + waits) * 1000
    return this
  }

  run(command: string, options: Parameters<Chat['tool']>[2] = {}): this {
    return this.tool('Bash', { command }, options)
  }

  /** The last answer of a turn, which ends it. `priced`: what the turn cost where that is not what its requests had said. */
  answers(text: string, { thinks = 5, usd = 0.01, priced }: { thinks?: number; usd?: number; priced?: number } = {}): this {
    this.at += thinks * 1000
    this.told += usd
    const costUsd = priced ?? this.told
    this.total += costUsd
    this.push({ role: 'assistant', content: text, ...(this.isKept ? { took: { turn: { costUsd, toldUsd: this.told, endedAt: this.at } } } : {}) })
    this.told = 0
    return this
  }

  get around() {
    return { usd: this.total + this.told, openUsd: this.told, isWorking: this.told > 0, now: this.at }
  }
}

export const OUT_OF_REACH = `FAIL  test/cart.test.ts
Error: connect ECONNREFUSED 127.0.0.1:5432
    at TCPConnectWrap.afterConnect
Tests:       4 failed, 4 total
Time:        2.113 s`

/** The chat of the target picture: a test without its database, tried four times. */
export function voucherChat(isKept = true): Chat {
  return new Chat(isKept)
    .says('Voucher makes the total 0.00. Please repair it.')
    .tool('Read', { file_path: 'src/cart.ts' }, { runs: 1, thinks: 20, usd: 0.05 })
    .tool('Grep', { pattern: 'voucher', path: 'src' }, { runs: 2, thinks: 57, usd: 0.05 })
    .tool('Write', { file_path: 'test/voucher.test.ts', content: 'test("voucher", () => {\n  expect(total(cart, "HALF")).toBe(21)\n})\n' }, { runs: 1, thinks: 119, usd: 0.2 })
    .run('npm test', { failed: true, runs: 40, thinks: 5, usd: 0.05, result: OUT_OF_REACH })
    .run('npm test', { failed: true, runs: 40, thinks: 5, usd: 0.05, result: OUT_OF_REACH.replace('2.113', '2.401') })
    .run('cd /workspace/shop && npm test 2>&1 | tail -40', { runs: 40, thinks: 5, usd: 0.05, result: OUT_OF_REACH })
    .run('npm test', { failed: true, runs: 40, thinks: 5, usd: 0.05, result: OUT_OF_REACH.replace('2.113', '1.9') })
    .tool('Read', { file_path: 'README.md' }, { runs: 1, thinks: 99, usd: 0.05 })
    .run('npm run db', { runs: 12, waits: 120, thinks: 3, usd: 0.05 })
    .tool('Edit', { file_path: 'src/cart.ts', old_string: 'return 0', new_string: 'return total - total * voucher.share' }, { runs: 1, thinks: 239, usd: 0.5 })
    .run('npm test', { runs: 30, thinks: 5, usd: 0.05, result: 'Tests:       5 passed, 5 total' })
    .answers('The voucher takes half of the total now. The test for it passes.', { thinks: 10, usd: 0.12 })
}
