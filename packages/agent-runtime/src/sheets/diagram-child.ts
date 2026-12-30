/** The process that draws one diagram: its text comes over the standard input, and what was drawn goes over the standard output (`diagram.ts`). */
import { draw } from './draw.ts'

process.stdout.write(JSON.stringify(draw(await new Response(Bun.stdin.stream()).text())))
