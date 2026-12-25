import { join, relative, resolve, sep } from 'node:path'
import { digestPackage, packPackage } from '@nexgile/agent-spec/release'
import type { Command } from '../command.ts'
import { EXIT, wrongUse } from '../exit.ts'
import { checkFiles } from '../findings.ts'
import { readFolder, shown } from '../folder.ts'
import { writeWhole } from '../whole-file.ts'

/** Where archives go without `--out`. The dot keeps them out of the next package. */
export const BUILD_FOLDER = '.nexgile'

export const build: Command = {
  name: 'build',
  summary: 'Check a package and pack it into one file',
  words: '[folder]',
  options: { out: { value: '<file>', says: `Where the archive goes. Without it: ${BUILD_FOLDER}/<name>-<version>.tar.gz in the folder of the package.` } },
  more: 'The same package gives the same bytes on every system. The digest stands for the whole package: a signature covers it.',
  examples: [
    { line: 'nexgile-agents build', says: `Makes ${BUILD_FOLDER}/refund-1.0.0.tar.gz of the package in this folder.` },
    { line: 'nexgile-agents build refund --out dist/refund.tar.gz', says: 'Writes it to a place of your choice.' },
  ],
  exits: { 0: 'The archive is written.', 1: 'The package has an error, or the file cannot be written.', 2: 'Wrong use, or there is no such folder.' },
  async run({ words, options }, around) {
    const { folder, files, findings: unread, show } = readFolder(words[0], around)
    const { package: found, findings } = checkFiles(files, show, unread)
    if (!found) return { exit: EXIT.problem, json: {}, findings }
    const { name, version } = found.manifest
    const path = options.out === undefined ? join(folder, BUILD_FOLDER, `${name}-${version}.tar.gz`) : resolve(around.cwd, options.out)
    const inside = relative(folder, path)
    if (!inside.startsWith('..') && !inside.split(sep).some((part) => part.startsWith('.'))) throw wrongUse(`${shown(path, around.cwd)} is in the folder of the package, so the archive would become a part of the package. Choose a place beside it, or one below a name with a dot.`)
    const [digest, packed] = [await digestPackage(files), packPackage(files)]
    // the check above finds everything that these two refuse
    if (!digest.ok || !packed.ok) throw new Error('A package without findings could not be packed')
    await writeWhole([{ path, bytes: packed.archive }], 'replace', (to) => shown(to, around.cwd))
    const archive = shown(path, around.cwd)
    return { exit: EXIT.ok, json: { name, version, digest: digest.digest, archive, bytes: packed.archive.length }, findings, lines: [archive], notes: [`${name} ${version}, ${files.size} files, digest ${digest.digest}`] }
  },
}
