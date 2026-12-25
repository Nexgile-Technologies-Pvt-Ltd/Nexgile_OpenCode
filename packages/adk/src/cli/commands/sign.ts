import { join, resolve } from 'node:path'
import { keySigner, RELEASE_LIMITS, signRelease, type Signer } from '@nexgile/agent-spec/release'
import { PersonSchema } from '@nexgile/agent-spec/schema'
import type { Command, Surroundings } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { checkFiles } from '../findings.ts'
import { readFolder, shown } from '../folder.ts'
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

export const sign: Command = {
  name: 'sign',
  summary: 'Check a package, sign it and pack it into one release',
  words: '[folder]',
  options: {
    'released-by': { value: '<person>', says: 'Who releases it, such as person:mia@acme.test. It is signed too.' },
    'key-file': { value: '<file>', says: `The private key. Without it, its text is in the variable ${KEY_VARIABLE}.` },
    report: { value: '<file>', says: 'The report of the tests. Without one, only an area for tests takes the release.' },
    out: { value: '<file>', says: `Where the release goes. Without it: ${BUILD_FOLDER}/<name>-<version>.release.tar.gz in the folder of the package.` },
  },
  more: 'The Runtime installs a package only from a release that somebody has signed whom it trusts.',
  examples: [
    { line: 'nexgile-agents sign --released-by person:mia@acme.test --key-file ~/keys/finance.pem', says: 'Signs the package in this folder.' },
    { line: `${KEY_VARIABLE}="$KEY" nexgile-agents sign refund --released-by person:mia@acme.test --json`, says: 'On a build server, with the key in a variable.' },
  ],
  exits: { 0: 'The release is written.', 1: 'The package has an error, the key is none, or a file cannot be read or written.', 2: 'Wrong use, no key, or a folder or file that does not exist.' },
  async run({ words, options }, around) {
    const show = (path: string) => shown(path, around.cwd)
    const by = options['released-by']
    if (by === undefined) throw wrongUse('Say who releases it: --released-by person:mia@acme.test.')
    if (!PersonSchema.safeParse(by).success) throw wrongUse('--released-by needs a person, written as person:mia@acme.test.')
    const { signer, notes } = await signerOf(options['key-file'], around)
    const report = options.report === undefined ? undefined : readNamed(options.report, around, 'the report of the tests', RELEASE_LIMITS.reportBytes).bytes

    const { folder, files, findings: unread, show: showFile } = readFolder(words[0], around)
    const { package: found, findings, hidden } = checkFiles(files, showFile, unread)
    if (!found) return { exit: EXIT.problem, json: {}, findings, hidden }
    const { name, version } = found.manifest
    const path = options.out === undefined ? join(folder, BUILD_FOLDER, `${name}-${version}.release.tar.gz`) : resolve(around.cwd, options.out)
    assertBeside(folder, path, around)

    const signed = await signRelease({ files, released_by: by, signers: [signer], ...(report ? { report } : {}) })
    // the checks above find everything that this refuses
    if (!signed.ok) throw new Error('A package without findings could not be signed')
    await writeWhole([{ path, bytes: signed.archive }], 'replace', show)
    const { digest, time } = signed.statement
    return {
      exit: EXIT.ok,
      json: { name, version, digest, time, released_by: by, test_report: report !== undefined, release: show(path), bytes: signed.archive.length },
      findings,
      hidden,
      lines: [show(path)],
      notes: [`${name} ${version}, digest ${digest}, released by ${by}${report ? '' : '. It has no test report, so only an area for tests takes it'}`, ...notes],
    }
  },
}
