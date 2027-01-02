import { startOf } from '@nexgile/agent-spec/cut'
import { basename, join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { GIT_ATTRIBUTES, type PackageFiles } from '@nexgile/agent-spec/files'
import { idProblem } from '@nexgile/agent-spec/schema'
import { isTemplateId, newPackage, TEMPLATE_IDS, templateFiles, TEMPLATES } from '@nexgile/agent-spec/templates'
import type { Command } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { shown } from '../folder.ts'
import { AGENT_TEMPLATE } from '../templates.ts'
import { columns } from '../text.ts'
import { writeWhole } from '../whole-file.ts'

/** The name of a folder as the name of a package: "My Agent" is `my-agent`. */
const nameFrom = (folder: string): string =>
  basename(folder)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/** The files of a new package, by their paths in it, with the two that Git reads. */
async function filesOf(template: string | undefined, name: string): Promise<PackageFiles> {
  if (template !== undefined && !isTemplateId(template)) throw wrongUse(`There is no template "${startOf(template, 80)}". Choose one of these: ${TEMPLATE_IDS.join(', ')}.`)
  const files = new Map(template === undefined ? newPackage(AGENT_TEMPLATE, '{{name}}', name) : await templateFiles(template, name))
  for (const [path, text] of [['.gitignore', AGENT_TEMPLATE['.gitignore']!], [GIT_ATTRIBUTES.path, GIT_ATTRIBUTES.text]] as const) files.set(path, new TextEncoder().encode(text))
  return files
}

export const init: Command = {
  name: 'init',
  summary: 'Write a package that works, to begin with',
  words: '[folder]',
  options: {
    name: { value: '<name>', says: 'The name of the package. Without it, the name of the folder.' },
    template: { value: '<template>', says: 'A whole process with its business map, rules and tests, in place of the smallest package.' },
  },
  more: `Without --template it writes one agent that reads a letter, a workflow that calls it, and a test. A file that is there already is never changed.

The templates, and when to take each. When two of them fit, take the one that stands higher: it has fewer agents.

${columns(TEMPLATES.map(({ id, when }) => [`  ${id}`, when])).join('\n')}

docs/agents/templates.md explains them, and when not to take them.`,
  examples: [
    { line: 'nexgile-agents init my-agent', says: 'Makes the folder my-agent with a package in it.' },
    { line: 'nexgile-agents init new-suppliers --template maker-reviewer', says: 'One agent makes something, and another one compares it with the source.' },
  ],
  exits: { 0: 'The package is written.', 1: 'A file is there already, or cannot be written. Nothing was changed.', 2: 'Wrong use, or a template that is not there, or a name that a package cannot have.' },
  async run({ words, options }, { cwd, ask }) {
    const folder = resolve(cwd, words[0] ?? '.')
    let name = options.name ?? nameFrom(folder)
    if (options.name === undefined && ask) name = (await ask(`Name of the package [${name}]: `)).trim() || name
    const problem = idProblem(name)
    if (problem) throw wrongUse(`"${startOf(name, 80)}" cannot be the name of a package. ${problem} Give one with --name.`)
    const inPackage = await filesOf(options.template, name)
    const files = [...inPackage].map(([path, bytes]) => ({ path: join(folder, path), bytes }))
    const there = files.find(({ path }) => existsSync(path))
    if (there) throw new CommandError(EXIT.problem, 'exists', `${shown(there.path, cwd)} is there already. Choose an empty folder.`)
    await writeWhole(files, 'refuse', (path) => shown(path, cwd))
    const where = shown(folder, cwd)
    return {
      exit: EXIT.ok,
      json: { name, folder: where, files: [...inPackage.keys()] },
      lines: files.map(({ path }) => shown(path, cwd)),
      notes: [`The package "${name}" is ready. Next: nexgile-agents check${where === '.' ? '' : ` ${/^[\w./-]+$/.test(where) ? where : JSON.stringify(where)}`}`],
    }
  },
}
