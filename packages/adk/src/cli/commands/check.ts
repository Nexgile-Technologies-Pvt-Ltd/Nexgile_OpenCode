import type { Command } from '../command.ts'
import { EXIT } from '../exit.ts'
import { countFindings } from '../findings.ts'
import { checkFolder, openPackage } from '../folder.ts'

export const check: Command = {
  name: 'check',
  summary: 'Check a package and name every mistake with its file and line',
  words: '[folder]',
  more: 'Each finding is a line "file:line:column code place: what is wrong", and below it stands what to write. Editors make links of them.\nThe codes are explained in docs/agents/checks.md. The folder is the one in which agent-package.yaml stands. Without it, the current one.\nIt can be a project in TypeScript, whose package.json names the file that exports the package: "nexgile": { "entry": "src/index.ts" }.\nNames that begin with a dot are no part of a package.',
  examples: [
    { line: 'nexgile-agents check', says: 'Checks the package in this folder.' },
    { line: 'nexgile-agents check packages/refund --json', says: 'The findings as JSON.' },
  ],
  exits: { 0: 'No finding is an error.', 1: 'At least one finding is an error, or the folder cannot be read.', 2: 'Wrong use, or there is no such folder.' },
  async run({ words }, around) {
    const read = await openPackage(words[0], around)
    const { files } = read
    const { package: found, findings, hidden } = checkFolder(read)
    if (!found) return { exit: EXIT.problem, json: { files: files.size }, findings, hidden }
    const { name, version } = found.manifest
    return { exit: EXIT.ok, json: { name, version, files: files.size }, findings, hidden, lines: [`${name} ${version}: ${files.size} files, ${countFindings(findings, hidden)}.`] }
  },
}
