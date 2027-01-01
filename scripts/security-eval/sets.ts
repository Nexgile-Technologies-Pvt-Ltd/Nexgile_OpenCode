/** The made-up set of each kind of search: its programs, its places, and the folder that holds them. */
import { join } from 'node:path'
import type { CodeSearchKind } from '@nexgile/platform-client'
import { PROGRAMS_DIR } from './judge.ts'
import { type Place, PLACES, PROGRAMS } from './places.ts'
import { QUALITY_PLACES, QUALITY_PROGRAMS } from './quality/places.ts'

export interface EvalSet { programs: readonly string[]; places: readonly Place[]; root: string }

export const setOf = (search: CodeSearchKind): EvalSet =>
  search === 'weaknesses' ? { programs: PROGRAMS, places: PLACES, root: PROGRAMS_DIR } : { programs: QUALITY_PROGRAMS[search], places: QUALITY_PLACES[search], root: join(import.meta.dir, 'quality/programs') }
