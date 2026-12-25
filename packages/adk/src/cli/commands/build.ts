import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { digestPackage, packPackage } from '@nexgile/agent-spec/release'
import type { Command, Surroundings } from '../command.ts'
import { EXIT, wrongUse } from '../exit.ts'
import { checkFolder, openPackage, shown } from '../folder.ts'
import { writeWhole } from '../whole-file.ts'

/** Where archives go without `--out`. The dot keeps them out of the next package. */
export const BUILD_FOLDER = '.nexgile'

/** Refuses a place where the archive would be a file of the package itself. */
export function assertBeside(folder: string, path: string, { cwd }: Surroundings, what = 'the archive'): void {
  const inside = relative(folder, path)
  if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside) || inside.split(sep).some((part) => part.startsWith('.'))) return
  throw wrongUse(`${shown(path, cwd)} is in the folder of the package, so ${what} would become a part of the package. Choose a place beside it, or one below a name with a dot.`)
}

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
    const read = await openPackage(words[0], around)
    const { folder, files, project } = read
    const { package: found, findings, hidden } = checkFolder(read)
    if (!found) return { exit: EXIT.problem, json: {}, findings, hidden }
    const { name, version } = found.manifest
    const path = options.out === undefined ? join(folder, BUILD_FOLDER, `${name}-${version}.tar.gz`) : resolve(around.cwd, options.out)
    if (!project) assertBeside(folder, path, around)
    const [digest, packed] = [await digestPackage(files), packPackage(files)]
    // the check above finds everything that these two refuse
    if (!digest.ok || !packed.ok) throw new Error('A package without findings could not be packed')
    await writeWhole([{ path, bytes: packed.archive }], 'replace', (to) => shown(to, around.cwd))
    const archive = shown(path, around.cwd)
    return { exit: EXIT.ok, json: { name, version, digest: digest.digest, archive, bytes: packed.archive.length }, findings, hidden, lines: [archive], notes: [`${name} ${version}, ${files.size} files, digest ${digest.digest}`] }
  },
}
