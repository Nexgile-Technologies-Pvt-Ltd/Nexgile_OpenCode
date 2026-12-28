/**
 * A round of simulated users that somebody starts in Studio (QUA-4, docs/agents/simulated-users.md), in a program of its own (studio-program.ts),
 * which is this one with its command `simulate`. Studio hears of each conversation as soon as it is over and keeps it. So whoever goes on with the
 * order, because this program ends, is told what is there already, and only has the rest to do.
 */
import { OrderFailed, type OrderRunner } from '@nexgile/agent-runtime/studio-link'
import { type RoundProgress, RoundReportSchema } from '@nexgile/agent-spec/simulate'
import type { Log } from './log.ts'
import type { SimulateLine } from './simulate-command.ts'
import { endedWithout, type OrderPrograms } from './studio-program.ts'

export interface StudioRoundsOptions {
  programs: Pick<OrderPrograms, 'inTurn' | 'run'>
  log: Log
}

export const createStudioRounds = ({ programs, log }: StudioRoundsOptions): OrderRunner<'simulate'> => async ({ order, archive, tell, ...signals }) =>
  await programs.inTurn(signals, async (put, over) => {
    let answer = null as Extract<SimulateLine, { end: unknown } | { problem: string }> | null
    let talks = 0
    const teller = new Teller(tell, order.round.spentUsd)
    const args = ['--package', await put('package', archive), '--round', await put('round.json', JSON.stringify(order.round))] as const
    const ran = programs.run(order, ['simulate', ...args], {
      over, leaving: signals.leaving,
      take(told) {
        const line = told as SimulateLine
        if ('end' in line || 'problem' in line) answer = line
        else {
          if ('talk' in line) talks++
          teller.add(line)
        }
      },
    })
    // also when it was stopped: what is over is not to be done again by the next program
    await ran.catch(() => {}).then(() => teller.end())
    const code = await ran
    log.info('studio_round_ended', { order: order.id, area: order.area, code, talks })
    if (answer && 'problem' in answer) throw new OrderFailed('could_not_run', answer.problem)
    if (answer) return RoundReportSchema.parse(answer.end)
    throw endedWithout(code, `The round ended before its end, after ${talks} conversations.`)
  })

/** Tells Studio what is new, one request after the other. What comes while one is under way goes out with the next. */
class Teller {
  private next: RoundProgress | null = null
  private spentUsd: string
  private work: Promise<void> | null = null
  private problem: { error: unknown } | null = null

  constructor(private readonly tell: (progress: RoundProgress) => Promise<void>, spentUsd = '0') {
    this.spentUsd = spentUsd
  }

  add(line: Exclude<SimulateLine, { end: unknown } | { problem: string }>): void {
    if ('spentUsd' in line) this.spentUsd = line.spentUsd
    this.next ??= { spentUsd: this.spentUsd, talks: [] }
    this.next.spentUsd = this.spentUsd
    if ('expected' in line) this.next.expectedUsd = line.expected.usd
    if ('talk' in line) this.next.talks.push(line.talk)
    this.work ??= this.send()
  }

  private async send(): Promise<void> {
    try {
      while (this.next) {
        const now = this.next
        this.next = null
        await this.tell(now)
      }
    } catch (error) {
      // it tries again by itself as long as Studio is away: nobody waits for this order any more
      this.problem = { error }
    } finally {
      this.work = null
    }
  }

  /** Studio has all of it. */
  async end(): Promise<void> {
    while (this.work) await this.work
    if (this.problem) throw this.problem.error
  }
}
