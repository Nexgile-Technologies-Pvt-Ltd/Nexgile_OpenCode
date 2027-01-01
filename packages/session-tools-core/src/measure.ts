/**
 * SCN-5: what `measure` takes: which number of a repair is to be kept. A file of its own, as `incident-report.ts` is. The number itself is no field: the runner reads
 * it from what a program said (`packages/server-core/src/threads/measures.ts`).
 */
import { z } from 'zod/v3';

export const MeasureSchema = z.object({
  finding: z.number().int().min(1).describe('The number of the finding, as the text that came along names it: 2 for "Finding 2 of 3"'),
  moment: z.enum(['before', 'after']).describe('"before" your repair, on the code as you found it, or "after" it'),
  way: z.enum(['command', 'coverage', 'page', 'checks']).describe('"command": the last command that printed a line `MEASURED <number> <unit>`; "coverage": a coverage file that a tool wrote; "page": your last check-accessibility with browser_tool; "checks": your last run of the tests or the build'),
  of: z.string().optional().describe('What was counted, in a few words that people understand, such as "one page of 50 orders"'),
  file: z.string().optional().describe('With "coverage": the path of the coverage file, such as coverage/lcov.info'),
  code: z.string().optional().describe('With "coverage": the path of the file with the code whose coverage counts, from the root of the repository'),
  missing: z.string().optional().describe('Only when it cannot be measured: what was missing, in one sentence, such as "The program does not build: package x is not in the registry" or "The page wants a sign-in and the repository has no made-up account"'),
});
export type MeasureToolInput = z.input<typeof MeasureSchema>;
