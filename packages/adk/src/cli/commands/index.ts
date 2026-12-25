/** Every command, in the order in which somebody needs them. A new one: a file here, a line below, and its calls in the test of the exit codes. */
import type { Command } from '../command.ts'
import { build } from './build.ts'
import { check } from './check.ts'
import { diff } from './diff.ts'
import { init } from './init.ts'
import { keygen } from './keygen.ts'
import { mapApprovals } from './map-approvals.ts'
import { mapApprove } from './map-approve.ts'
import { mapCheck } from './map-check.ts'
import { mapDraft } from './map-draft.ts'
import { mapTypes } from './map-types.ts'
import { runs } from './runs.ts'
import { sign } from './sign.ts'
import { verify } from './verify.ts'
import { version } from './version.ts'

export const COMMANDS: readonly Command[] = [init, check, build, diff, mapDraft, mapCheck, mapApprove, mapApprovals, mapTypes, keygen, sign, verify, runs, version]
