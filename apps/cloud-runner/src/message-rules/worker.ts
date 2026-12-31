/**
 * Looks at the texts of this workspace before a model gets them (CTL-13), on a thread of its own: a text of a megabyte takes a third of a second, and nothing
 * else of the runner waits for it. Here alone is known which value a sign stands for. Nothing of a text or a value goes into an error or a log, and what was
 * found leaves this thread as digests.
 */
import { createHmac } from 'node:crypto'
import { checkText, processMeaningFinder, readyCheck, type ReadyCheck, ruleOfFile, type ServiceAnswer, SignsHere } from '@nexgile/agent-runtime/content-checks/messages'
import type { Answer, Ask, Call, CheckedHere } from './protocol.ts'

declare const self: Worker

const signs = new SignsHere()
const meanings = processMeaningFinder()
const lists = new Map<string, ReadyCheck>()
const running = new Map<number, AbortController>()
const calls = new Map<number, (value: unknown) => void>()
const LONG_MS = 1_000
let secret = ''
let lastCall = 0

const say = (answer: Answer): void => self.postMessage(answer)
const idOf = (key: string): string => createHmac('sha256', secret).update(key).digest('base64url').slice(0, 22)

function call(of: number, asks: Call): Promise<unknown> {
  const id = ++lastCall
  return new Promise((resolve) => {
    calls.set(id, resolve)
    say({ of, call: id, asks })
  })
}

async function check({ id, rules, what }: Extract<Ask, { do: 'check' }>, signal: AbortSignal): Promise<CheckedHere[]> {
  const all = lists.get(rules)
  if (!all) throw new Error('these rules are not known here')
  const ready = what.isByProgram ? { ...all, subjects: [], services: [] } : all
  const through = new Set(what.through)
  const out: CheckedHere[] = []
  // whoever let the first text wait in vain is not waited for once more with each of the others
  const gone = new Map<string, unknown>()
  const ask = async (who: string, asks: Call, isAway: (value: unknown) => boolean): Promise<unknown> => {
    if (gone.has(who)) return gone.get(who)
    const from = performance.now()
    const value = await call(id, asks)
    if (isAway(value) && performance.now() - from > LONG_MS) gone.set(who, value)
    return value
  }
  for (const [i, text] of what.texts.entries()) {
    signal.throwIfAborted()
    const { text: next, found, asked, passed: _, ...rest } = await checkText(text, ready, {
      signs,
      meanings,
      isGiven: what.isGiven,
      isPrinted: what.isPrinted?.[i] ?? false,
      excerpt: what.excerpt,
      signal,
      ...(through.size > 0 && { isLetThrough: (key: string) => through.has(idOf(key)) }),
      askSubjects: async (subjects, words) => {
        const said = (await ask('subjects', { kind: 'subjects', rules: subjects.map((one) => one.id), text: words }, (value) => value === null)) as string[] | null
        if (said === null) throw new Error('no model answered')
        return said
      },
      askService: async (rule, words) => (await ask(rule.id, { kind: 'service', rule: rule.id, text: words }, (value) => (value as ServiceAnswer).said === 'away')) as ServiceAnswer,
    })
    out.push({ ...rest, text: next === text ? null : next, asked: asked.map(idOf), found: found.map(({ keys, ...one }) => ({ ...one, ids: keys.map(idOf) })) })
  }
  return out
}

async function answer(ask: Extract<Ask, { id: number }>, signal: AbortSignal): Promise<unknown> {
  switch (ask.do) {
    case 'check':
      return check(ask, signal)
    case 'file': {
      const ready = lists.get(ask.rules)
      return ready ? ruleOfFile(ready, ask.path) : null
    }
    case 'signs':
      return signs.givenIn(ask.text)
    case 'put_back':
      // a value goes only where it is already
      return signs.putBack(ask.text, (_, value) => ask.holder.includes(value))
    case 'stop':
      return null
  }
}

self.onmessage = ({ data: ask }: MessageEvent<Ask>) => {
  switch (ask.do) {
    case 'start':
      secret = ask.secret
      return
    case 'rules':
      lists.set(ask.list.key, readyCheck(ask.list.rules, ask.list.exceptions))
      return
    case 'forget':
      lists.delete(ask.key)
      return
    case 'stop':
      running.get(ask.id)?.abort()
      return
    case 'said':
      calls.get(ask.call)?.(ask.value)
      calls.delete(ask.call)
      return
  }
  const stop = new AbortController()
  running.set(ask.id, stop)
  void answer(ask, stop.signal)
    // the message of an error could repeat a piece of what was looked at
    .then((value) => say({ id: ask.id, value }), (error: unknown) => say({ id: ask.id, error: error instanceof Error ? error.name : 'unknown' }))
    .finally(() => running.delete(ask.id))
}
