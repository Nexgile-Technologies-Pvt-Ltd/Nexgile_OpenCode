/** What `scripts/build.ts` packs: the window and the engine in one file. A checkout starts `main.ts` and `engine/process.ts` by themselves. */
import { ENGINE, INSTALL } from './engine/name'

if (process.argv[2] === ENGINE) await import('./engine/process')
else if (process.argv[2] === INSTALL) (await import('./commands/install')).installHere(process.argv.slice(3))
else await import('./main')
