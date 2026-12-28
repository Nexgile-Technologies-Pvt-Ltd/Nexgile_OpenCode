/** What `dev` and `test` start in the same way: a Runtime as a program or an image, and Docker when one of the two needs it. */
import type { Call, Option, Surroundings } from '../command.ts'
import { wrongUse } from '../exit.ts'
import type { Finding } from '../findings.ts'
import { Boxes } from './boxes.ts'
import { DATABASE_VARIABLE, serverOf } from './database.ts'
import { openDocker, type Docker, type DockerNeed } from './docker.ts'
import { imageLauncher, imageOf, IMAGE_OPTIONS } from './image.ts'
import type { Place } from './place.ts'
import { bunLauncher, openProgram, PROGRAM_OPTIONS, PROGRAM_VARIABLE, type Program, type WrongSetting } from './program.ts'
import { DEV_FILE, MODEL_OPTIONS, type DevFile } from './settings.ts'

/** Everything that says where a package runs. */
export const LAUNCH_OPTIONS: Record<string, Option> = {
  ...MODEL_OPTIONS,
  settings: { value: '<file>', says: `Models and business systems. Without it: ${DEV_FILE} in the folder, if it is there.` },
  database: { value: '<variable>', says: `The name of the variable with the address of a PostgreSQL 16. Without it: ${DATABASE_VARIABLE}, or else a container of Docker.` },
  ...IMAGE_OPTIONS,
  ...PROGRAM_OPTIONS,
}

export interface Launch {
  program: Program
  /** The address of the server that the person has. Null: the database is a container of Docker. */
  server: string | null
  /** Null as long as nothing needs it. */
  docker: Docker | null
  /** Finds Docker when the database or the Runtime is a container, or when scripts need a sealed box. */
  findDocker(tell: (line: string) => void, stop: AbortSignal, needsBoxes?: boolean): Promise<void>
  /** Sealed boxes for the scripts of the package. Null as long as nothing needs one. Whoever takes them starts and stops them. */
  boxes: Boxes | null
}

/** Checks the options. Nothing is started. */
export function launchOf({ options }: Pick<Call, 'options'>, place: Place, around: Surroundings): Launch {
  if (options.program !== undefined && options.image !== undefined) throw wrongUse('--image and --program both say which Runtime starts. Take one of the two.')
  const own = options.program ?? (options.image === undefined ? around.env[PROGRAM_VARIABLE] : undefined)
  const image = own ? null : imageOf(options.image, around)
  const launcher = image === null ? bunLauncher(own!, place, around) : imageLauncher(image, () => launch.docker!, place, around)
  const launch: Launch = {
    program: openProgram(launcher, place),
    server: serverOf(options.database, around),
    docker: null,
    boxes: null,
    async findDocker(tell, stop, needsBoxes = false) {
      const needs: DockerNeed[] = [...(launch.server === null ? ['database' as const] : []), ...(image === null ? [] : ['runtime' as const]), ...(needsBoxes ? ['boxes' as const] : [])]
      if (needs.length > 0) launch.docker ??= await openDocker(place.keys.id, around.env, tell, stop, needs)
      if (needsBoxes) launch.boxes ??= new Boxes(launcher, launch.docker!, place, around)
    },
  }
  return launch
}

/** What the Runtime does not take, at its place in the file of the person. */
export const inTheirFile = (wrong: readonly WrongSetting[], file: DevFile): Finding[] =>
  wrong.map(({ field, message }) => file.findingFor(field, message) ?? { file: file.name, code: 'wrong_setting', severity: 'error', place: field, message })
