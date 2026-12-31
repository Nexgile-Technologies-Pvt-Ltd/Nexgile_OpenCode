/**
 * The tests of a draft that somebody starts in Studio (STU-8, #1470, docs/agents/connect-studio.md), or here on the page of the models (CNX-2, #2010).
 * They run in a program of their own (studio-program.ts), which is this one with its command `test`.
 */
import { OrderFailed, type OrderInput, OrderLeft, type OrderRunner, type StudioLink, StudioRefused, type TestsEnd, type WantedTests } from '@nexgile/agent-runtime/studio-link'
import { readPackage } from '@nexgile/agent-spec/files'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { mainPart, modelsInTests, numbersOf, type TestReportFile, writeReport } from '@nexgile/agent-spec/test-report'
import { errorWords, type Log } from './log.ts'
import { endedWithout, type OrderPrograms } from './studio-program.ts'
import type { TestLine } from './test-command.ts'

/** So often it says that they still run. */
const SAYS_MS = 60_000

export interface StudioTestsOptions {
  programs: Pick<OrderPrograms, 'inTurn' | 'run'>
  log: Log
  /** The file of the release that the draft is compared with. */
  fileOf: StudioLink['fileForOrder']
  /** Those that somebody of an area here has asked for. */
  wanted: Pick<WantedTests, 'areaOf' | 'runs' | 'ended'>
}

export function createStudioTests({ programs, log, fileOf, wanted }: StudioTestsOptions): OrderRunner<'tests'> {
  const releaseOf = (release: NonNullable<OrderInput<'tests'>['order']['before']>, signal: AbortSignal): Promise<Uint8Array> =>
    fileOf(release, signal).catch((error: unknown) => {
      if (error instanceof StudioRefused && error.code === 'not_found') throw new OrderFailed('could_not_run', `Studio has no file of release ${release.version} any more, which the tests compare with. Start them again.`)
      throw error
    })

  async function runTests({ order, archive, ...signals }: OrderInput<'tests'>, withModelsOf: string | null): Promise<TestReportFile> {
    if (order.tests !== null) throw new OrderFailed('not_supported', 'This Runtime runs all tests of a draft, and not some of them alone.')
    // half of the tests are of no use to the next program: it begins again
    return await programs.inTurn(signals, async (put, over) => {
      const compared = order.before && (await releaseOf(order.before, over))
      const args = ['--package', await put('package', archive), '--release', '--runs', String(order.times), '--by', 'nexgile-studio']
      if (order.alone) args.push('--first-models')
      if (order.locked?.length) args.push('--locked', await put('locked.json', JSON.stringify(order.locked)))
      if (compared) args.push('--before', await put('before', compared))
      let runs = 0
      let answer = null as Extract<TestLine, { end: unknown } | { problem: string }> | null
      const code = await programs.run(order, ['test', ...args], {
        over, leaving: signals.leaving, ...(withModelsOf !== null && { withModelsOf }),
        take(told) {
          const line = told as TestLine
          if ('result' in line) runs++
          else if ('end' in line || 'problem' in line) answer = line
        },
      })
      log.info('studio_tests_ended', { order: order.id, area: order.area, code, runs })
      if (answer && 'problem' in answer) throw new OrderFailed('could_not_run', answer.problem)
      if (answer?.end.report) return answer.end.report
      throw endedWithout(code, `The tests ended without a report, after ${runs} runs.`)
    })
  }

  return async (input) => {
    const { order, stopped } = input
    const area = await wanted.areaOf(order.id)
    const answer = (report: TestReportFile) => ({ report: new TextDecoder().decode(writeReport(report)) })
    if (area === null) return answer(await runTests(input, null))
    // what the page shows is no reason to end the tests, or to lose their report
    const note = (noted: Promise<unknown>) => noted.catch((error: unknown) => log.warn('asked_tests_not_noted', { order: order.id, ...errorWords(error) }))
    const says = () => note(wanted.runs(area, order.id))
    // also while they wait for others of this Runtime: a program has them
    const timer = setInterval(says, SAYS_MS)
    const end = (how: TestsEnd) => note(wanted.ended(area, order.id, how))
    try {
      await says()
      const report = await runTests(input, area)
      await end(endOf(report, input.archive))
      return answer(report)
    } catch (error) {
      if (error instanceof OrderFailed) await end({ state: 'not_run', why: error.code, message: error.message })
      else if (error instanceof OrderLeft && stopped.aborted) await end({ state: 'not_run', why: 'stopped', message: null })
      throw error
    } finally {
      clearInterval(timer)
    }
  }
}

function endOf(report: TestReportFile, archive: Uint8Array): TestsEnd {
  const { models, decision } = mainPart(report)
  const { version, digest } = report.package
  const { tests, right } = numbersOf(report)
  const unpacked = unpackPackage(archive)
  const read = unpacked.ok ? readPackage(unpacked.files) : null
  return { state: decision.result === 'failed' ? 'failed' : 'passed', testedVersion: version, testedDigest: digest, models, tests, testsRight: right, ...(read?.ok && { byModel: modelsInTests(report, read.package.model) }) }
}
