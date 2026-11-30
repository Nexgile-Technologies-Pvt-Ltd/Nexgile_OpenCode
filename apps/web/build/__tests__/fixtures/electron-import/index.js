// A web module that imports desktop-only code: the web build must refuse it (guards.test.ts)
import { ERR_ABORTED } from '../../../../../electron/src/main/renderer-load-recovery'

console.log(ERR_ABORTED)
