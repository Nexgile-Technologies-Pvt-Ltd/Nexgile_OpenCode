import { startOf } from '@nexgile/agent-spec/cut'
import { join, resolve } from 'node:path'
import { keySigner, RELEASE_LIMITS, signRelease, type Signer } from '@nexgile/agent-spec/release'
import { PersonSchema } from '@nexgile/agent-spec/schema'
import { ExceptionSchema, mainPart, readReport, RULES, type Rule, type TestReportFile, withException, writeReport } from '@nexgile/agent-spec/test-report'
import type { Command, Surroundings } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { MEMORY } from '../findings.ts'
import { checkFolder, openPackage, shown } from '../folder.ts'
import { readNamed } from '../named-file.ts'
import { writeWhole } from '../whole-file.ts'
import { assertBeside, BUILD_FOLDER } from './build.ts'

const KEY_VARIABLE = 'NEXGILE_SIGNING_KEY'

/** The private key from the file or the variable, and what a person should know about it. */
async function signerOf(file: string | undefined, around: Surroundings): Promise<{ signer: Signer; notes: string[] }> {
  const variable = around.env[KEY_VARIABLE]
  if (file === undefined && !variable) throw wrongUse(`Give the private key: --key-file <file>, or its text in the variable ${KEY_VARIABLE}. "nexgile-agents keygen" makes one.`)
  const from = file === undefined ? null : readNamed(file, around, 'the file of a private key', 10_000)
  const key = await keySigner(from ? new TextDecoder().decode(from.bytes) : variable!)
  if (!key.ok) throw new CommandError(EXIT.problem, 'wrong_key', `${from ? from.name : KEY_VARIABLE}: ${key.message}`)
  return { signer: key.signer, notes: from?.openToOthers ? [`Others on this machine may read ${from.name}. Make it yours alone: chmod 600 ${from.name}`] : [] }
}

/** The report with an exception from each of these rules, in the name of whoever releases it. */
function allowed(report: TestReportFile, rules: readonly string[], { by, reason, until }: { by: string; reason: string | undefined; until: string | undefined }): TestReportFile {
  if (reason === undefined || until === undefined) throw wrongUse('--allow needs a reason and a last day: --reason "It answers in a third of the time" --until 2027-03-31. Everybody who gets the release can read them.')
  return rules.reduce((before, rule) => {
    const exception = ExceptionSchema.omit({ cases: true }).safeParse({ rule, person: by, reason: reason.trim(), until })
    if (!(RULES as readonly string[]).includes(rule)) throw wrongUse(`There is no rule "${startOf(rule, 80)}". The report names those that are broken.`)
    if (!exception.success) throw wrongUse(exception.error.issues[0]!.path[0] === 'until' ? '--until needs a day, such as 2027-03-31.' : '--reason needs a sentence of at most 2,000 characters.')
    try {
      return withException(before, exception.data)
    } catch (error) {
      if (error instanceof RangeError) throw new CommandError(EXIT.problem, 'not_allowed', `${rule}: ${error.message}`)
      throw error
    }
  }, report)
}
const brokenIn = (report: TestReportFile): Rule[] => mainPart(report).decision.rules.filter(({ outcome }) => outcome === 'broken').map(({ rule }) => rule)

export const sign: Command = {
  name: 'sign',
  summary: 'Check a package, sign it and pack it into one release',
  words: '[folder]',
  options: {
    'released-by': { value: '<person>', says: 'Who releases it, such as person:mia@acme.test. It is signed too.' },
    'key-file': { value: '<file>', says: `The private key. Without it, its text is in the variable ${KEY_VARIABLE}.` },
    report: { value: '<file>', says: 'The report of the tests. Without one, only an area for tests takes the release.' },
    allow: { value: '<rule>', many: true, says: 'Release it although the tests broke this rule. The release says who allowed it, why and until when.' },
    reason: { value: '<text>', says: 'Why, for --allow.' },
    until: { value: '<day>', says: 'The last day on which it counts, for --allow, such as 2027-03-31.' },
    out: { value: '<file>', says: `Where the release goes. Without it: ${BUILD_FOLDER}/<name>-<version>.release.tar.gz in the folder of the package.` },
  },
  more: 'The Runtime installs a package only from a release that somebody has signed whom it trusts.',
  examples: [
    { line: 'nexgile-agents sign --released-by person:mia@acme.test --key-file ~/keys/finance.pem', says: 'Signs the package in this folder.' },
    { line: 'nexgile-agents sign --released-by person:mia@acme.test --report r.json --allow better_than_one_agent --reason "It is faster" --until 2027-03-31', says: 'A team of agents that is not better than one agent.' },
    { line: `${KEY_VARIABLE}="$KEY" nexgile-agents sign refund --released-by person:mia@acme.test --json`, says: 'On a build server, with the key in a variable.' },
  ],
  exits: { 0: 'The release is written.', 1: 'The package has an error, the key is none, the report does not take the exception, or a file cannot be read or written.', 2: 'Wrong use, no key, or a folder or file that does not exist.' },
  async run({ words, options, lists }, around) {
    const show = (path: string) => shown(path, around.cwd)
    const by = options['released-by']
    if (by === undefined) throw wrongUse('Say who releases it: --released-by person:mia@acme.test.')
    if (!PersonSchema.safeParse(by).success) throw wrongUse('--released-by needs a person, written as person:mia@acme.test.')
    const { signer, notes } = await signerOf(options['key-file'], around)
    let report = options.report === undefined ? undefined : readNamed(options.report, around, 'the report of the tests', RELEASE_LIMITS.reportBytes).bytes
    const allow = lists.allow && [...new Set(lists.allow)]
    if (!allow && (options.reason !== undefined || options.until !== undefined)) throw wrongUse('--reason and --until belong to --allow.')
    if (allow) {
      if (!report) throw wrongUse('--allow needs the report of the tests: --report <file>.')
      const read = readReport(report)
      if (!read.ok) throw new CommandError(EXIT.problem, 'not_a_report', `${options.report}: ${read.message}`)
      const after = allowed(read.report, allow, { by, reason: options.reason, until: options.until })
      const left = brokenIn(after)
      if (left.length > 0) throw new CommandError(EXIT.problem, 'tests_failed', `The tests broke other rules too, and no Runtime activates this release: ${left.join(', ')}.`)
      report = writeReport(after)
    }

    const read = await openPackage(words[0], around)
    const { folder, files, project } = read
    const { package: found, findings, hidden } = checkFolder(read)
    if (!found) return { exit: EXIT.problem, json: {}, findings, hidden }
    const { name, version } = found.manifest
    const path = options.out === undefined ? join(folder, BUILD_FOLDER, `${name}-${version}.release.tar.gz`) : resolve(around.cwd, options.out)
    if (!project) assertBeside(folder, path, around)

    const signed = await signRelease({ files, released_by: by, signers: [signer], memory: MEMORY, ...(report ? { report } : {}) })
    // the checks above find everything that this refuses
    if (!signed.ok) throw new Error('A package without findings could not be signed')
    await writeWhole([{ path, bytes: signed.archive }], 'replace', show)
    const { digest, time } = signed.statement
    return {
      exit: EXIT.ok,
      json: { name, version, digest, time, released_by: by, test_report: report !== undefined, ...(allow && { allowed: { rules: allow, reason: options.reason, until: options.until } }), release: show(path), bytes: signed.archive.length },
      findings,
      hidden,
      lines: [show(path)],
      notes: [`${name} ${version}, digest ${digest}, released by ${by}${report ? '' : '. It has no test report, so only an area for tests takes it'}`, ...(allow ? [`Allowed until ${options.until}: ${allow.join(', ')}`] : []), ...notes],
    }
  },
}
