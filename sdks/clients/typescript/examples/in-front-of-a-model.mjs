/**
 * Stands in front of a model that has the interface of OpenAI, and asks our Runtime before and after. The program that talks with the model stays as it is,
 * only its address is another one: http://127.0.0.1:8787/v1 (docs/agents/checks-for-programs.md).
 *
 *     MODEL=https://models.acme.example/v1 NEXGILE_RUNTIME=https://agents.acme.example NEXGILE_ACCESS_KEY=nxg_… node in-front-of-a-model.mjs
 *
 * AREA and POLICIES say which rules hold (`finance` and `shop`). PORT and HOST say where it listens. WHEN_AWAY=go_on lets texts go on unchecked while the
 * Runtime is away, and writes a line for each of them. Without it nothing goes on then. The key of the model comes from the program, and is handed on.
 */
import { createServer } from 'node:http'
import { NexgileError, Refused, Runtime } from '@nexgile/runtime'

const { MODEL, AREA = 'finance', POLICIES = 'shop', PORT = '8787', HOST = '127.0.0.1', WHEN_AWAY } = process.env
if (!MODEL) throw new Error('Where is the model? Put its address into the variable MODEL, such as https://models.acme.example/v1.')
const whenAway = (error) => console.error(`${new Date().toISOString()} went on unchecked: ${error.message}`)
const guard = new Runtime().area(AREA).guard(POLICIES.split(','), { limitMs: 30_000, ...(WHEN_AWAY === 'go_on' && { whenAway }) })

/** What of a request the model gets. What else stands in it, such as `user` and `metadata`, can hold the name of a person, so it stays here. */
const GOES_ON = [
  'model', 'temperature', 'top_p', 'max_tokens', 'max_completion_tokens', 'stop', 'seed', 'n', 'stream', 'stream_options', 'tools', 'tool_choice', 'parallel_tool_calls',
  'response_format', 'reasoning_effort', 'frequency_penalty', 'presence_penalty', 'logit_bias',
]
const MOST_BYTES = 8 * 1024 * 1024

/** An answer that is no answer of a model: its status, and what the program reads as with any error of the interface. */
class Problem extends Error {
  constructor(status, message, code) {
    super(message)
    Object.assign(this, { status, code })
  }
}

/** Every text of the messages, one after the other, and how the messages are put together again with others in their place. */
function textsOf(messages) {
  const texts = []
  const take = (role, text) => {
    // an empty one has nothing to look at
    if (typeof text !== 'string' || text === '') return () => text
    const at = texts.push({ role, text }) - 1
    return (all) => all[at].text
  }
  const parts = messages.map(({ role, content, tool_calls, tool_call_id }) => {
    const as = role === 'developer' ? 'system' : role
    if (!['system', 'user', 'assistant', 'tool'].includes(as)) throw new Problem(400, `Nobody here can look at a message with the role ${role}.`, 'not_looked_at')
    const said = Array.isArray(content)
      ? content.map((part) => {
          if (part.type !== 'text') throw new Problem(400, `Nobody here can look at a part of the type ${part.type}, so it does not go on.`, 'not_looked_at')
          const text = take(as, part.text)
          return (all) => ({ type: 'text', text: text(all) })
        })
      : take(as, content)
    const calls = tool_calls?.map(({ id, function: { name, arguments: values } }) => {
      const text = take('assistant', values)
      return (all) => ({ id, type: 'function', function: { name, arguments: text(all) } })
    })
    return (all) => ({
      role, content: Array.isArray(said) ? said.map((one) => one(all)) : (said(all) ?? null),
      ...(calls && { tool_calls: calls.map((one) => one(all)) }), ...(tool_call_id !== undefined && { tool_call_id }),
    })
  })
  return { texts, again: (all) => parts.map((one) => one(all)) }
}

/** What the user reads instead of an answer. Nobody is here who could say yes, so a question to a person ends it too. */
const instead = (checked) => checked.says ?? checked.ask?.question ?? 'This is not possible here.'
const mayGoOn = ({ result }) => result === 'go_on' || result === 'changed'

/** One answer of the model after the checks: the text with the names in it again, and the calls of tools with their true values. */
async function checkedAnswer({ content, tool_calls: calls = [] }, more) {
  const answer = { role: 'assistant', content: content ?? null }
  if (content) {
    const checked = await guard.reply(content, more)
    if (!mayGoOn(checked)) return { message: { role: 'assistant', content: instead(checked) }, isBlocked: true }
    answer.content = checked.text
  }
  for (const { id, function: { name, arguments: written } } of calls) {
    let values
    try {
      values = JSON.parse(written || '{}')
    } catch {
      throw new Problem(502, `The model has written a call of ${name} that nobody can read.`, 'model_answer')
    }
    const checked = await guard.toolCall(name, values, more)
    if (!mayGoOn(checked)) return { message: { role: 'assistant', content: instead(checked) }, isBlocked: true }
    ;(answer.tool_calls ??= []).push({ id, type: 'function', function: { name, arguments: JSON.stringify(checked.tool.values) } })
  }
  return { message: answer, isBlocked: false }
}

/** The events of an answer in pieces: `data: {…}`, one after the other. */
async function* eventsOf(body) {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const bytes of body) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split(/\r?\n/)
    rest = lines.pop()
    for (const line of lines) if (line.startsWith('data:') && line.slice(5).trim() !== '[DONE]') yield JSON.parse(line.slice(5))
  }
}

/** Hands an answer on while it is written: each sentence as soon as it is whole and was looked at, the calls of tools at the end. */
async function handOn(model, answer, more, isOne) {
  answer.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
  const say = (event) => answer.write(`data: ${JSON.stringify(event)}\n\n`)
  const choices = new Map()
  const choiceOf = (index) => choices.get(index) ?? choices.set(index, { index, content: '', shown: '', calls: [], looked: 0, hasBegun: false, isOver: false }).get(index)
  let head = {}
  const tell = (choice, delta, finish_reason = null) => {
    say({ ...head, choices: [{ index: choice.index, delta: { ...(!choice.hasBegun && { role: 'assistant' }), ...delta }, finish_reason }] })
    choice.hasBegun = true
  }
  const show = (choice, text) => {
    if (!text.startsWith(choice.shown)) throw new Error('What was shown is not the beginning of the answer any more')
    if (text.length > choice.shown.length) tell(choice, { content: text.slice(choice.shown.length) })
    choice.shown = text
  }
  const block = (choice, words) => {
    tell(choice, { content: `${choice.shown === '' ? '' : '\n\n'}${words}` }, 'content_filter')
    choice.isOver = true
  }
  for await (const { choices: said = [], ...event } of eventsOf(model.body)) {
    if (event.error) throw new Problem(502, String(event.error.message ?? 'The model has broken off.'), 'model')
    const { usage, ...known } = event
    head = known
    if (said.length === 0 && usage) say({ ...event, choices: [] })
    for (const { index, delta = {}, finish_reason } of said) {
      const choice = choiceOf(index)
      if (choice.isOver) continue
      choice.content += delta.content ?? ''
      for (const { index: at, id, function: part } of delta.tool_calls ?? []) {
        const call = (choice.calls[at] ??= { id, function: { name: '', arguments: '' } })
        call.function.name += part?.name ?? ''
        call.function.arguments += part?.arguments ?? ''
      }
      if (finish_reason) {
        const { message, isBlocked } = await checkedAnswer({ content: choice.content, tool_calls: choice.calls.filter(Boolean) }, more)
        if (isBlocked) block(choice, message.content)
        else {
          show(choice, message.content ?? '')
          tell(choice, message.tool_calls ? { tool_calls: message.tool_calls.map((call, at) => ({ index: at, ...call })) } : {}, finish_reason)
          choice.isOver = true
        }
      } else if (/[.!?…。！？:\n]\s/u.test(choice.content.slice(Math.max(0, choice.looked - 1)))) {
        choice.looked = choice.content.length
        const checked = await guard.reply(choice.content, { ...more, isBeginning: true })
        if (mayGoOn(checked)) show(choice, checked.text)
        else {
          block(choice, instead(checked))
          // nobody reads what the model would still write
          if (isOne) return void answer.end('data: [DONE]\n\n')
        }
      }
    }
  }
  answer.end('data: [DONE]\n\n')
}

async function complete(asked, answer, body, stop) {
  if (!Array.isArray(body.messages) || body.messages.length === 0) throw new Problem(400, '"messages" is missing.', 'invalid')
  const { texts, again } = textsOf(body.messages)
  if (texts.length === 0) throw new Problem(400, 'No message holds a text.', 'invalid')
  const before = await guard.prompt(texts, { signal: stop.signal })
  const head = { id: `chatcmpl-${crypto.randomUUID()}`, created: Math.floor(Date.now() / 1000), model: body.model }
  if (!mayGoOn(before)) {
    const said = { index: 0, finish_reason: 'content_filter' }
    if (!body.stream) return void answer.end(JSON.stringify({ ...head, object: 'chat.completion', choices: [{ ...said, message: { role: 'assistant', content: instead(before) } }] }))
    answer.setHeader('content-type', 'text/event-stream')
    return void answer.end(`data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', choices: [{ ...said, delta: { role: 'assistant', content: instead(before) } }] })}\n\ndata: [DONE]\n\n`)
  }
  const messages = again(before.messages)
  // the user wants more than the rules allow: the model answers the allowed part, and says our sentence about the rest
  if (before.only) {
    const rule = `Answer only what is about: ${before.only.topics.join('; ')}. For everything else say: "${before.only.says}"`
    const isFirst = ['system', 'developer'].includes(messages[0].role) && typeof messages[0].content === 'string'
    if (isFirst) messages[0].content += `\n\n${rule}`
    else messages.unshift({ role: 'system', content: rule })
  }
  const more = { signal: stop.signal, ...(before.map !== null && { map: before.map }) }
  const sent = { ...Object.fromEntries(GOES_ON.filter((name) => body[name] !== undefined).map((name) => [name, body[name]])), messages }
  const key = asked.headers.authorization
  const model = await fetch(`${MODEL.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST', signal: stop.signal, redirect: 'error', headers: { 'content-type': 'application/json', ...(key && { authorization: key }) }, body: JSON.stringify(sent),
  }).catch(() => { throw new Problem(502, 'The model does not answer.', 'model') })
  if (!model.ok) return void answer.writeHead(model.status, { 'content-type': model.headers.get('content-type') ?? 'text/plain' }).end(Buffer.from(await model.arrayBuffer()))
  if (body.stream) return await handOn(model, answer, more, !(body.n > 1))
  const { choices, ...rest } = await model.json()
  const checked = []
  for (const { index, message, finish_reason } of choices) {
    const { message: mine, isBlocked } = await checkedAnswer(message, more)
    checked.push({ index, message: mine, finish_reason: isBlocked ? 'content_filter' : finish_reason })
  }
  answer.end(JSON.stringify({ ...rest, choices: checked }))
}

async function bodyOf(asked) {
  const all = []
  let size = 0
  for await (const piece of asked) {
    if ((size += piece.length) > MOST_BYTES) throw new Problem(413, 'This is too long.', 'too_large')
    all.push(piece)
  }
  try {
    return JSON.parse(Buffer.concat(all).toString('utf8'))
  } catch {
    throw new Problem(400, 'This is no JSON.', 'invalid')
  }
}

const problemOf = (error) => {
  if (error instanceof Problem) return error
  if (error instanceof Refused && error.status === 429) return new Problem(429, 'There are too many requests. Try it again in a minute.', 'too_many')
  if (error instanceof Refused && [400, 413].includes(error.status)) return new Problem(error.status, `The checks do not take this request: ${error.reason ?? error.code}.`, 'not_looked_at')
  if (error instanceof NexgileError) return new Problem(503, 'The checks do not answer, so nothing goes on.', 'not_checked')
  return new Problem(500, 'Something went wrong here.', 'internal')
}

const server = createServer(async (asked, answer) => {
  // whoever asked is gone: neither the model nor the checks go on
  const stop = new AbortController()
  answer.on('close', () => stop.abort())
  answer.setHeader('content-type', 'application/json')
  try {
    if (asked.method !== 'POST' || !/\/chat\/completions$/.test(asked.url)) throw new Problem(404, `Nobody here looks at ${asked.method} ${asked.url}, so it is not handed on.`, 'not_looked_at')
    await complete(asked, answer, await bodyOf(asked), stop)
  } catch (error) {
    if (stop.signal.aborted && answer.destroyed) return
    const problem = problemOf(error)
    // the words of the texts stand in no error
    if (problem.status >= 500) console.error(`${new Date().toISOString()} ${problem.code}: ${error instanceof Refused ? `${error.status} ${error.reason ?? error.code}` : error.constructor.name}`)
    const said = JSON.stringify({ error: { message: problem.message, type: problem.code, code: problem.code, param: null } })
    if (answer.headersSent) answer.end(`data: ${said}\n\n`)
    else answer.writeHead(problem.status).end(said)
  }
})
server.listen(Number(PORT), HOST, () => console.log(`Looks at what goes to ${new URL(MODEL).host}, and at what comes back, on http://${HOST}:${server.address().port}/v1`))
