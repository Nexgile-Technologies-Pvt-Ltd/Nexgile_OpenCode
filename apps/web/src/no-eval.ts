/**
 * The web app's policy allows no eval (`script-src` without `'unsafe-eval'`, WEB-10), and even a
 * probe for it (`new Function('')` in a try) is reported as a violation. `main.tsx` imports this
 * first, before any module makes a schema or opens a document, and turns off the three places of
 * the bundle that would compile code:
 *
 * - zod's object parser compiles a fast path unless `jitless` is set, and probes with
 *   `allowsEval` (one zod for the whole page: vite.config.ts dedupes the MCP SDK's own copy);
 * - session list views compile filtrex expressions: the interpreter reads the same language
 *   (`@nexgile/shared/views/eval-policy`);
 * - pdf.js compiles font outlines and probes for eval in the page and its worker
 *   (`@nexgile/ui/pdf-options`).
 *
 * The desktop renderer allows eval and keeps all three as they were.
 */
import { config } from 'zod'
import { compileViewsWithoutEval } from '@nexgile/shared/views/eval-policy'
import { openPdfsWithoutEval } from '@nexgile/ui/pdf-options'

config({ jitless: true })
compileViewsWithoutEval()
openPdfsWithoutEval()
