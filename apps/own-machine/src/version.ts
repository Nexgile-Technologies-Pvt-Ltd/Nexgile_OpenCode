import { version } from '../package.json'

/** The tests build a second version of the program with this name in it (scripts/build.ts). */
declare const NEXGILE_MACHINE_VERSION: string | undefined

export const VERSION: string = typeof NEXGILE_MACHINE_VERSION === 'string' ? NEXGILE_MACHINE_VERSION : version
