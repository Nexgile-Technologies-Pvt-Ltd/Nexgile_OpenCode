import { basename, join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { idProblem } from '@nexgile/agent-spec/schema'
import type { Command } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { shown } from '../folder.ts'
import { writeWhole } from '../whole-file.ts'
import { AGENT_TEMPLATE } from '../templates.ts'

/** The name of a folder as the name of a package: "My Agent" is `my-agent`. */
const nameFrom = (folder: string): string =>
  basename(folder)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

export const init: Command = {
  name: 'init',
  summary: 'Write a small package that works, to begin with',
  words: '[folder]',
  options: { name: { value: '<name>', says: 'The name of the package. Without it, the name of the folder.' } },
  more: 'It writes one agent that reads a letter, a workflow that calls it, and a test. A file that is there already is never changed.',
  examples: [{ line: 'nexgile-agents init my-agent', says: 'Makes the folder my-agent with a package in it.' }],
  exits: { 0: 'The package is written.', 1: 'A file is there already, or cannot be written. Nothing was changed.', 2: 'Wrong use, or a name that a package cannot have.' },
  async run({ words, options }, { cwd, ask }) {
    const folder = resolve(cwd, words[0] ?? '.')
    let name = options.name ?? nameFrom(folder)
    if (options.name === undefined && ask) name = (await ask(`Name of the package [${name}]: `)).trim() || name
    const problem = idProblem(name)
    if (problem) throw wrongUse(`"${name.slice(0, 80)}" cannot be the name of a package. ${problem} Give one with --name.`)
    const files = Object.entries(AGENT_TEMPLATE).map(([path, text]) => ({ path: join(folder, path), bytes: new TextEncoder().encode(text.replaceAll('{{name}}', name)) }))
    const there = files.find(({ path }) => existsSync(path))
    if (there) throw new CommandError(EXIT.problem, 'exists', `${shown(there.path, cwd)} is there already. Choose an empty folder.`)
    await writeWhole(files, 'refuse', (path) => shown(path, cwd))
    const where = shown(folder, cwd)
    return {
      exit: EXIT.ok,
      json: { name, folder: where, files: Object.keys(AGENT_TEMPLATE) },
      lines: files.map(({ path }) => shown(path, cwd)),
      notes: [`The package "${name}" is ready. Next: nexgile-agents check${where === '.' ? '' : ` ${/^[\w./-]+$/.test(where) ? where : JSON.stringify(where)}`}`],
    }
  },
}
