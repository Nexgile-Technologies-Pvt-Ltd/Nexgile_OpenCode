#!/usr/bin/env bun
/**
 * Measures the code index of a large repository (RPO-6): how many of its files the machine has room for, how long they
 * take, and the memory and disk they need. It writes a made-up repository (`made-up-repository.ts`, the same for the same
 * number), indexes it in a process of its own, starts again from the kept copy, and prints a table in Markdown: the one
 * of docs/cloud/code-index.md, "Memory and time".
 *
 * Usage: bun apps/cloud-runner/scripts/measure-code-index.ts --files 20000,50000,100000 [--memory 2048] [--tree <folder>] [--all]
 *
 * `--memory` is the workspace's memory in MB (its cgroup's limit without it), `--all` takes every file whatever the room.
 * Run it with a workspace's CPUs and memory:
 *
 *   docker run --rm --cpus 1 --memory 2g --memory-swap 2g -v "$PWD:/repo:ro" -v /tmp/tree:/tree --entrypoint bun \
 *     nexgile/cloud-runner:dev /repo/apps/cloud-runner/scripts/measure-code-index.ts --files 100000 --tree /tree
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { budgetOf, codeIndexRoom, runnerIndexRoom } from '@nexgile/server-core/services/code-index'
import { CodebaseIndex } from '@nexgile/shared/codebase-index'
import { madeUpFile } from '../../../packages/shared/src/codebase-index/__tests__/made-up-repository.ts'

interface Measured {
  indexed: number
  files: number
  seconds: number
  /** Memory the process has on top of what it started with, after the work and at its highest. */
  heldMb: number
  peakMb: number
  /** What the index reckons that it needs. */
  reckonedMb: number
}

const MB = 1024 * 1024
const args = process.argv.slice(2)
const value = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const memoryMb = value('--memory') ? Number(value('--memory')) : undefined

/** Writes the first `files` files below `root`, those that are not there yet. */
function writeTree(root: string, files: number): void {
  const made = new Set<string>()
  for (let i = 0; i < files; i++) {
    const file = madeUpFile(i)
    const path = join(root, file.path)
    if (existsSync(path)) continue
    if (!made.has(dirname(path))) mkdirSync(dirname(path), { recursive: true })
    made.add(dirname(path))
    writeFileSync(path, file.text)
  }
}

/** One start of the index, in this process. */
async function measure(root: string, cacheDir: string): Promise<Measured> {
  Bun.gc(true)
  const before = process.memoryUsage.rss()
  let peak = before
  const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage.rss())), 20)
  const started = performance.now()
  const index = new CodebaseIndex(root, {
    cacheDir,
    watch: false,
    tracked: true,
    limits: { maxFiles: 500_000, maxDirs: 200_000 },
    ...(args.includes('--all') ? {} : { budget: budgetOf(memoryMb ? codeIndexRoom(memoryMb) : runnerIndexRoom(cacheDir), 1, []) }),
  })
  await index.ensureReady()
  const seconds = (performance.now() - started) / 1000
  await index.save()
  Bun.gc(true)
  // What was freed goes back to the system a moment later
  await Bun.sleep(1500)
  Bun.gc(true)
  clearInterval(timer)
  const status = index.status()
  return { indexed: status.fileCount, files: status.fileTotal, seconds, heldMb: (process.memoryUsage.rss() - before) / MB, peakMb: (peak - before) / MB, reckonedMb: index.memoryBytes / MB }
}

const child = value('--measure')
if (child) {
  console.log(JSON.stringify(await measure(child, value('--cache')!)))
  process.exit(0)
}

const counts = (value('--files') ?? '20000').split(',').map(Number)
if (counts.some(n => !Number.isInteger(n) || n < 1)) {
  console.error('Usage: bun apps/cloud-runner/scripts/measure-code-index.ts --files <n>[,<n>…] [--memory <MB>] [--tree <folder>] [--all]')
  process.exit(2)
}
const number = (n: number) => Math.round(n).toLocaleString('en-US')
const time = (s: number) => (s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`)
console.log('| Files | Indexed | First index | After a restart | Memory | At its highest | Reckoned | Kept copy |\n|---|---|---|---|---|---|---|---|')
for (const files of counts) {
  const base = value('--tree') ?? mkdtempSync(join(tmpdir(), 'measure-code-index-'))
  const root = join(base, String(files))
  const cache = mkdtempSync(join(tmpdir(), 'measure-code-index-kept-'))
  try {
    writeTree(root, files)
    const run = async (): Promise<Measured> => {
      const process_ = Bun.spawn([process.execPath, import.meta.path, ...args, '--measure', root, '--cache', cache], { stdout: 'pipe', stderr: 'inherit' })
      const text = await new Response(process_.stdout).text()
      if ((await process_.exited) !== 0) throw new Error(`The index of ${files} files ended with ${process_.signalCode ?? process_.exitCode}.`)
      return JSON.parse(text) as Measured
    }
    const first = await run()
    const kept = readdirSync(cache).reduce((sum, name) => sum + statSync(join(cache, name)).size, 0)
    const again = await run()
    console.log(`| ${number(first.files)} | ${number(first.indexed)} | ${time(first.seconds)} | ${time(again.seconds)} | ${number(first.heldMb)} MB | ${number(Math.max(first.peakMb, again.peakMb))} MB | ${number(first.reckonedMb)} MB | ${number(kept / MB)} MB |`)
  } finally {
    rmSync(cache, { recursive: true, force: true })
    if (!value('--tree')) rmSync(base, { recursive: true, force: true })
  }
}
