/** What a made-up program of `support/release.ts` does with `__install`: the end of an installation, from the source. */
import { join } from 'node:path'
import { installHere } from '../../src/commands/install'

const [program = '', ...rest] = process.argv.slice(2)
installHere(rest, join(program, '..', '..', 'lib'))
