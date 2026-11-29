#!/usr/bin/env bun
/**
 * The local development stack for the cloud and specs products (OPS-01).
 * Root scripts: cloud:dev, cloud:down, cloud:reset, cloud:status, cloud:doctor.
 * Docs: docs/cloud/local-stack.md. Helpers live in scripts/cloud-dev/.
 */
import { FlagError, HELP, parseFlags } from './cloud-dev/flags.ts'
import { doctorCommand, downCommand, resetCommand, statusCommand, upCommand } from './cloud-dev/stack.ts'

async function main(argv: string[]): Promise<number> {
  let flags
  try {
    flags = parseFlags(argv)
  } catch (error) {
    if (error instanceof FlagError) {
      process.stderr.write(`cloud:dev: ${error.message}\n`)
      return 2
    }
    throw error
  }
  switch (flags.command) {
    case 'help': console.log(HELP); return 0
    case 'doctor': return doctorCommand(flags)
    case 'up': return upCommand(flags)
    case 'down': return downCommand(flags)
    case 'reset': return resetCommand(flags)
    case 'status': return statusCommand(flags)
    case 'webhook':
      process.stderr.write('cloud:dev webhook: the fake GitHub is not part of the stack yet (OPS-01 M3).\n')
      return 1
  }
}

// Exit as soon as the command is done: detached supervisors and stopped children hold no work here.
process.exit(await main(process.argv.slice(2)))
