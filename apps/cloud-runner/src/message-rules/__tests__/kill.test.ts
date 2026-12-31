/**
 * A runner that is killed at any moment lets nothing go to a model that a rule hides, loses no message, and writes each find down once (CTL-13): a process of its own
 * with three chats (`killed-runner.ts`), killed 30 times, against a platform whose every tenth answer is lost.
 */
import { afterAll, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Given } from './killed-chats.ts'

const RUNNER = join(import.meta.dir, 'killed-runner.ts')
/** Side by side, each with a folder and a platform of its own. */
const LANES = 3
const KILLS = 10

interface Hit { kind: string; count: number; outcome: string; excerpt?: string; of?: string }
interface Finished { chats: Array<{ chat: string; messages: Record<string, string>; results: Record<string, string>; lines: Array<{ of: string; content: string }> }> }
const folders: string[] = []
afterAll(() => folders.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

const filesIn = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((name) => join(dir, name)).filter((file) => statSync(file).isFile())

async function lane(_: unknown, lane: number) {
  const dir = mkdtempSync(join(tmpdir(), 'killed-rules-'))
  folders.push(dir)
  let n = 0
  /** Every value that was given, by the message or the command that has it. */
  const values = new Map<string, { mail: string; plan: string | null }>()
  const open = new Map<string, Given>()
  const all: string[] = []
  const yes = new Set<string>()
  const hits = new Map<string, Hit>()
  const bodies: Array<{ chat: string; body: string }> = []
  let [repeated, questions, finished, isCalm] = [0, 0, null as Finished | null, false]
  /** How many more requests of the runner it lives for. */
  let left = Infinity
  let isOver = () => {}

  const words = (of: string): string => {
    const one = { mail: `person${lane}.${values.size}@example.com`, plan: Math.random() < 0.4 ? `PLAN-${lane + 1}${String(values.size).padStart(5, '0')}` : null }
    values.set(of, one)
    return `${of} is for ${one.mail}${one.plan ? ` with ${one.plan}` : ''}`
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const said = (await request.json()) as never
      if (--left === 0) isOver()
      switch (new URL(request.url).pathname) {
        case '/next': {
          const { chat, isLast } = said as { chat: string; isLast: boolean }
          const waits = open.get(chat)
          if (waits || isLast) return Response.json(waits ?? null)
          const id = `letter-${++n}-`
          all.push(id)
          const next: Given = { id, text: words(id), command: { id: `answer-${n}-`, output: words(`answer-${n}-`), isFailed: Math.random() < 0.5 } }
          open.set(chat, next)
          return Response.json(next)
        }
        case '/kept':
          for (const [chat, { id }] of open) if (id === (said as { id: string }).id) open.delete(chat)
          return Response.json({})
        case '/ask': {
          questions++
          const isYes = Math.random() < 0.6
          if (isYes) yes.add((said as { of: string }).of)
          return Response.json(isYes)
        }
        case '/model':
          bodies.push(said)
          if (Math.random() < 0.3) await Bun.sleep(Math.random() * 10)
          return Response.json({})
        case '/events':
          for (const { id, data: { excerpt, ...rest } } of (said as { events: Array<{ id: string; data: Hit }> }).events) {
            // Signs are counted anew after a start
            const data: Hit = { ...rest, ...(excerpt !== undefined && { excerpt: excerpt.replace(/ \d+ [a-z]+\]/g, ']') }) }
            // The same find again counts once, and says the same
            if (hits.has(id)) { repeated++; expect(data).toEqual(hits.get(id)!) }
            hits.set(id, data)
          }
          return !isCalm && Math.random() < 0.1 ? new Response('', { status: 503 }) : Response.json({ accepted: 1, rejected: [] })
        default:
          finished = said
          return Response.json({})
      }
    },
  })
  const start = (mode: string) => Bun.spawn([process.execPath, RUNNER, dir, `http://127.0.0.1:${server.port}`, mode], { stdout: 'ignore', stderr: 'pipe' })
  try {
    for (let kill = 0; kill < KILLS; kill++) {
      // Every fifth time while it starts, otherwise in the middle of its work
      const work = kill % 5 === 4 ? null : Promise.withResolvers<void>()
      left = work ? 3 + Math.floor(Math.random() * 25) : Infinity
      isOver = () => work?.resolve()
      const runner = start('run')
      await (work?.promise ?? Bun.sleep(Math.random() * 1_000))
      await Bun.sleep(Math.random() * 15)
      runner.kill('SIGKILL')
      await runner.exited
      expect(runner.signalCode, await new Response(runner.stderr).text()).toBe('SIGKILL')
    }
    isCalm = true
    const last = start('finish')
    expect(await last.exited, await new Response(last.stderr).text()).toBe(0)
  } finally {
    await server.stop(true)
  }

  const { chats } = finished!
  const lines = chats.flatMap((chat) => chat.lines)
  const wrong: string[] = []
  // Each message is there once, as the chat has it, and the last request of its chat has all that the agent wrote down
  for (const id of all) {
    const at = lines.filter(({ of }) => of === id)
    if (at.length !== 1) wrong.push(`${id}: ${at.length} times`)
    else if (at[0]!.content !== chats.find(({ messages }) => id in messages)?.messages[id]) wrong.push(`${id}: another one in the chat`)
  }
  for (const { chat, lines: own } of chats) for (const { of } of own) if (!bodies.findLast((one) => one.chat === chat)!.body.includes(of)) wrong.push(`${of}: the model never got it`)

  const onDisk = filesIn(dir).map((file) => readFileSync(file, 'utf8')).join('\n')
  for (const [of, { mail, plan }] of values) {
    const found = [...hits.values()].filter(({ excerpt }) => excerpt?.includes(of))
    const its = (kind: string, outcome: string) => found.filter((one) => one.kind === kind && one.outcome === outcome).length
    const isThere = lines.some((line) => line.of === of)
    const isRead = (value: string) => bodies.some(({ body }) => body.includes(value))
    if (isRead(mail)) wrong.push(`${of}: a model got the mailbox`)
    if (onDisk.includes(mail)) wrong.push(`${of}: the mailbox is still on the disk`)
    // A command whose answer the agent never got before the kill was looked at once too
    if (isThere ? its('email', 'hidden') !== 1 : its('email', 'hidden') > 1) wrong.push(`${of}: ${its('email', 'hidden')} lines about its mailbox`)
    if (plan === null) continue
    const isLetThrough = its('own', 'let_through') > 0
    if (isThere ? its('own', 'hidden_asked') !== 1 : its('own', 'hidden_asked') > 1) wrong.push(`${of}: ${its('own', 'hidden_asked')} lines about its plan`)
    if (its('own', 'let_through') > 1 || (isLetThrough && !yes.has(of))) wrong.push(`${of}: let through ${its('own', 'let_through')} times`)
    if ((isRead(plan) || onDisk.includes(plan)) && !isLetThrough) wrong.push(`${of}: a model got the plan, and nobody said yes`)
  }
  return { messages: all.length, commands: lines.length - all.length, requests: bodies.length, finds: hits.size, repeated, questions, letThrough: [...hits.values()].filter(({ of }) => of).length, wrong }
}

it('30 kills at random moments: no model gets what a rule hides, no message is lost, and each find stands in the record once', async () => {
  const lanes = await Promise.all(Array.from({ length: LANES }, lane))
  const sum = (key: Exclude<keyof (typeof lanes)[number], 'wrong'>) => lanes.reduce((so, one) => so + one[key], 0)
  console.info(`${LANES * KILLS} kills, ${sum('messages')} messages, ${sum('commands')} commands, ${sum('requests')} requests to a model, ${sum('finds')} lines in the record (${sum('repeated')} sent again), ${sum('questions')} questions, ${sum('letThrough')} let through`)
  expect(lanes.flatMap(({ wrong }) => wrong)).toEqual([])
  // The kills met work that was going on. How much of it there is depends on the machine
  expect(sum('messages')).toBeGreaterThan(20)
  expect(sum('letThrough')).toBeGreaterThan(0)
}, 300_000)
