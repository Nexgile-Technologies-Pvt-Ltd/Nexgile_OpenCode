/**
 * The tests of a draft that somebody starts in Studio (STU-8, #1470, docs/agents/connect-studio.md). They run in a program of their own
 * (studio-program.ts), which is this one with its command `test`.
 */
import { OrderFailed, type OrderInput, type OrderRunner, type StudioLink, StudioRefused } from '@nexgile/agent-runtime/studio-link'
import { writeReport } from '@nexgile/agent-spec/test-report'
import type { Log } from './log.ts'
import { endedWithout, type OrderPrograms } from './studio-program.ts'
import type { TestLine } from './test-command.ts'

export interface StudioTestsOptions {
  programs: Pick<OrderPrograms, 'inTurn' | 'run'>
  log: Log
  /** The file of the release that the draft is compared with. */
  fileOf: StudioLink['fileForOrder']
}

export function createStudioTests({ programs, log, fileOf }: StudioTestsOptions): OrderRunner<'tests'> {
  const releaseOf = (release: NonNullable<OrderInput<'tests'>['order']['before']>, signal: AbortSignal): Promise<Uint8Array> =>
    fileOf(release, signal).catch((error: unknown) => {
      if (error instanceof StudioRefused && error.code === 'not_found') throw new OrderFailed('could_not_run', `Studio has no file of release ${release.version} any more, which the tests compare with. Start them again.`)
      throw error
    })

  return async ({ order, archive, ...signals }) => {
    if (order.tests !== null) throw new OrderFailed('not_supported', 'This Runtime runs all tests of a draft, and not some of them alone.')
    // half of the tests are of no use to the next program: it begins again
    return await programs.inTurn(signals, async (put, over) => {
      const compared = order.before && (await releaseOf(order.before, over))
      const args = ['--package', await put('package', archive), '--release', '--runs', String(order.times), '--by', 'nexgile-studio']
      if (order.locked?.length) args.push('--locked', await put('locked.json', JSON.stringify(order.locked)))
      if (compared) args.push('--before', await put('before', compared))
      let runs = 0
      let answer = null as Extract<TestLine, { end: unknown } | { problem: string }> | null
      const code = await programs.run(order, ['test', ...args], {
        over, leaving: signals.leaving,
        take(told) {
          const line = told as TestLine
          if ('result' in line) runs++
          else if ('end' in line || 'problem' in line) answer = line
        },
      })
      log.info('studio_tests_ended', { order: order.id, area: order.area, code, runs })
      if (answer && 'problem' in answer) throw new OrderFailed('could_not_run', answer.problem)
      if (answer?.end.report) return { report: new TextDecoder().decode(writeReport(answer.end.report)) }
      throw endedWithout(code, `The tests ended without a report, after ${runs} runs.`)
    })
  }
}
