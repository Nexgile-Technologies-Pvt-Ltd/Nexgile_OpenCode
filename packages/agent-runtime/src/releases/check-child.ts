/**
 * The process that checks one package: its archive comes over the standard input, and its problems go to the standard output as JSON.
 * `check-archive.ts` starts it and ends it when it takes too long or too much memory.
 */
import { readPackage, tidiesUp } from '@nexgile/agent-spec/files'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { problemsOf } from './check.ts'
import type { ReleaseProblem } from './types.ts'

tidiesUp(() => process.memoryUsage.rss(), () => Bun.gc(true))
const unpacked = unpackPackage(new Uint8Array(await Bun.stdin.arrayBuffer()))
const read = unpacked.ok ? readPackage(unpacked.files) : unpacked
const problems: ReleaseProblem[] = read.ok ? problemsOf(read.package) : read.problems
await Bun.write(Bun.stdout, JSON.stringify(problems))
