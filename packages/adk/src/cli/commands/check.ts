import type { Command } from '../command.ts'
import { EXIT } from '../exit.ts'
import { checkFiles, countFindings } from '../findings.ts'
import { readFolder } from '../folder.ts'

export const check: Command = {
  name: 'check',
  summary: 'Check a package and name every mistake with its file and line',
  words: '[folder]',
  more: 'Each finding is a line "file:line:column code place: what is wrong", and below it stands what to write. Editors make links of them.\nThe codes are explained in docs/agents/checks.md. The folder is the one in which agent-package.yaml stands; without it, the current one.\nNames that begin with a dot are no part of a package.',
  examples: [
    { line: 'nexgile-agents check', says: 'Checks the package in this folder.' },
    { line: 'nexgile-agents check packages/refund --json', says: 'The findings as JSON.' },
  ],
  exits: { 0: 'No finding is an error.', 1: 'At least one finding is an error, or the folder cannot be read.', 2: 'Wrong use, or there is no such folder.' },
  async run({ words }, around) {
    const { files, findings: unread, show } = readFolder(words[0], around)
    const { package: found, findings, hidden } = checkFiles(files, show, unread)
    if (!found) return { exit: EXIT.problem, json: { files: files.size }, findings, hidden }
    const { name, version } = found.manifest
    return { exit: EXIT.ok, json: { name, version, files: files.size }, findings, hidden, lines: [`${name} ${version}: ${files.size} files, ${countFindings(findings, hidden)}.`] }
  },
}
