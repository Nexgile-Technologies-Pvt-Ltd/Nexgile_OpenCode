#!/usr/bin/env bun
/**
 * Supervisor of one host service of the local cloud stack (OPS-01 step 3).
 *
 *   bun scripts/cloud-dev/run-service.ts <pid file> <log file> -- <command...>
 *
 * cloud:dev starts one supervisor per host service, with the service's working folder and
 * environment. The supervisor
 * - starts the command in its own process group, so stopping it also stops what it started
 *   (`bun run dev` starts a second bun, a watcher may start more);
 * - writes every output line to the log file and to its own stdout, except the secrets: a line
 *   `NEXGILE_SERVER_TOKEN=...` (the stand-in runner prints it) is dropped, and the values of the
 *   files named in NEXGILE_DEV_REDACT_FILES are replaced by `[redacted]` wherever they appear;
 * - writes the pid file, and removes it when it ends;
 * - on SIGTERM or SIGINT stops the process group (SIGTERM, then SIGKILL after 4 s);
 * - in foreground mode (NEXGILE_DEV_SUPERVISOR_PARENT set) also stops when cloud:dev is gone, so
 *   a killed cloud:dev leaves no orphan service behind.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createLineFilter } from './log-filter.ts'

const [pidFile, logFile, separator, ...command] = process.argv.slice(2)
if (!pidFile || !logFile || separator !== '--' || command.length === 0) {
  console.error('usage: bun scripts/cloud-dev/run-service.ts <pid file> <log file> -- <command...>')
  process.exit(2)
}

const secrets: string[] = []
for (const file of (process.env.NEXGILE_DEV_REDACT_FILES ?? '').split(',').filter(Boolean)) {
  try {
    const value = readFileSync(file, 'utf8').trim()
    if (value.length >= 8) secrets.push(value)
  } catch { /* the file may not exist yet */ }
}
const childEnv = { ...process.env }
delete childEnv.NEXGILE_DEV_REDACT_FILES
delete childEnv.NEXGILE_DEV_SUPERVISOR_PARENT

// When cloud:dev is gone its end of the stdout pipe is closed: the write fails later (EPIPE, as an
// 'error' event), so stop writing there and keep logging to the file until the service has stopped.
let stdoutOpen = true
process.stdout.on('error', () => { stdoutOpen = false })
process.on('SIGPIPE', () => { stdoutOpen = false })
const emit = (line: string) => {
  try { appendFileSync(logFile, `${line}\n`) } catch { /* the data folder was deleted (cloud:reset) */ }
  if (!stdoutOpen) return
  try { process.stdout.write(`${line}\n`) } catch { stdoutOpen = false }
}
const filter = createLineFilter(secrets, emit)

const child = spawn(command[0]!, command.slice(1), { cwd: process.cwd(), env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
child.stdout.on('data', (chunk: Buffer) => filter.write(chunk))
child.stderr.on('data', (chunk: Buffer) => filter.write(chunk))

writeFileSync(pidFile, JSON.stringify({ supervisorPid: process.pid, childPid: child.pid, command, cwd: process.cwd(), startedAt: new Date().toISOString(), parentPid: process.env.NEXGILE_DEV_SUPERVISOR_PARENT ? Number(process.env.NEXGILE_DEV_SUPERVISOR_PARENT) : null }, null, 2))

let stopping = false
const killGroup = (signal: NodeJS.Signals) => {
  if (child.pid === undefined) return
  try { process.kill(-child.pid, signal) } catch { try { child.kill(signal) } catch { /* already gone */ } }
}
const stop = () => {
  if (stopping) return
  stopping = true
  killGroup('SIGTERM')
  setTimeout(() => killGroup('SIGKILL'), 4000).unref()
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
process.on('SIGHUP', stop)

const parent = Number(process.env.NEXGILE_DEV_SUPERVISOR_PARENT ?? 0)
if (parent > 0) {
  setInterval(() => {
    try { process.kill(parent, 0) } catch { stdoutOpen = false; stop() }
  }, 1000).unref()
}

child.on('error', (error) => {
  filter.flush()
  emit(`[cloud:dev] could not start ${command.join(' ')}: ${error.message}`)
  if (existsSync(pidFile)) rmSync(pidFile, { force: true })
  process.exit(127)
})
child.on('exit', (code, signal) => {
  filter.flush()
  // Whatever the service started in its group goes with it.
  killGroup('SIGKILL')
  emit(`[cloud:dev] ${stopping ? 'stopped' : 'exited'}${code !== null ? ` with code ${code}` : ''}${signal ? ` (${signal})` : ''}`)
  if (existsSync(pidFile)) rmSync(pidFile, { force: true })
  process.exit(stopping ? 0 : (code ?? 1))
})
