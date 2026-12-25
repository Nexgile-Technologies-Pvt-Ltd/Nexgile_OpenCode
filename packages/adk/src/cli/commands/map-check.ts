import type { Command } from '../command.ts'
import { CommandError, EXIT } from '../exit.ts'

export const mapCheck: Command = {
  name: 'map check',
  summary: 'Check the business map against real data. This part is not there yet',
  words: '[folder]',
  more: 'It will ask a database or a service of tests whether every entry holds there.',
  examples: [{ line: 'nexgile-agents map check shop', says: 'Says that this part is not there yet.' }],
  exits: { 1: 'This part is not there yet.' },
  async run() {
    throw new CommandError(EXIT.problem, 'not_there_yet', 'Checking the map against real data is not there yet: it comes with issue #1391. "nexgile-agents check" finds what is wrong in the files.')
  },
}
