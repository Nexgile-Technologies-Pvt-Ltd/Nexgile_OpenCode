/** What `scripts/build.ts` packs: the window and the engine in one file. A checkout starts `main.ts` and `engine/process.ts` by themselves. */
import { ENGINE } from './engine/name'

if (process.argv[2] === ENGINE) await import('./engine/process')
else await import('./main')
