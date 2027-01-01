import { version } from '../package.json' with { type: 'json' }

/** The program and its engine are one release; the packages carry it in as `NEXGILE_VERSION` (scripts/build.ts). */
export const VERSION: string = version
