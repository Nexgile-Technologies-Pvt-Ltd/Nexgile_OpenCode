import { PACKAGE_FORMAT } from '@nexgile/agent-spec'
import type { Command } from '../command.ts'
import { EXIT } from '../exit.ts'
import { VERSION } from '../version.ts'

export const version: Command = {
  name: 'version',
  summary: 'Say which version this is, and which format of packages it reads',
  examples: [{ line: 'nexgile-agents version --json', says: 'The two as JSON, for a script that wants a certain version.' }],
  exits: { 0: 'Always, when it is called correctly.', 2: 'Wrong use.' },
  run: async () => ({ exit: EXIT.ok, json: { version: VERSION, format: PACKAGE_FORMAT }, lines: [`nexgile-agents ${VERSION}, packages of the format ${PACKAGE_FORMAT}`] }),
}
