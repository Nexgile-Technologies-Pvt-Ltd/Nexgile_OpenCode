/** Every command, in the order in which somebody needs them. A new one: a file here, a line below, and its calls in the test of the exit codes. */
import type { Command } from '../command.ts'
import { build } from './build.ts'
import { check } from './check.ts'
import { init } from './init.ts'
import { version } from './version.ts'

export const COMMANDS: readonly Command[] = [init, check, build, version]
