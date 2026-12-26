/**
 * The process that compares two releases. Their archives come one behind the other over the standard input, with the length of the first
 * one and whether each is a draft as arguments. What is different goes to the standard output as JSON, and null when one cannot be read.
 * `compare.ts` starts it and ends it when it takes too long or too much memory.
 */
import type { Version } from '@nexgile/agent-spec/changes'
import { PackageMemory, readPackage, tidiesUp } from '@nexgile/agent-spec/files'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { asTried } from '../tries/draft.ts'
import { changesBetween } from './changes.ts'

tidiesUp(() => process.memoryUsage.rss(), () => Bun.gc(true))
const [length, isDraftBefore, isDraftAfter] = process.argv.slice(2)
const bytes = new Uint8Array(await Bun.stdin.arrayBuffer())

/** Most files are the same in both, and those are read once. */
const memory = new PackageMemory()

function open(archive: Uint8Array, isDraft: boolean): Version | null {
  const unpacked = unpackPackage(archive)
  const read = unpacked.ok ? readPackage(memory.known(unpacked.files), memory) : unpacked
  if (!read.ok) return null
  return isDraft ? { ...read.package, model: asTried(read.package.model) } : read.package
}

const [before, after] = [open(bytes.subarray(0, Number(length)), isDraftBefore === 'true'), open(bytes.subarray(Number(length)), isDraftAfter === 'true')]
await Bun.write(Bun.stdout, JSON.stringify(before && after ? changesBetween(before, after) : null))
