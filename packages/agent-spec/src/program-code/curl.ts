/** The examples as requests with cURL (TLK-3), for the shells of Linux and macOS and for PowerShell. */
import { type AgentCall, type Call, CHOICES_HEADER, choicesText, sentBeside, type WorkflowCall } from './call.ts'
import type { ExampleFile } from './values.ts'
import { double, forPowerShell, forSh, shellRemark, type ShellPart, writeJson } from './write.ts'

export type Shell = 'sh' | 'powershell'

interface Request {
  url: string
  headers?: string[]
  /** JSON, with variables in it. */
  body?: ShellPart[]
  /** A file that is sent as it is. */
  file?: string
  /** Files stand in it, and an argument of a program has a limit. */
  isLong?: boolean
  /** The answer comes in pieces. */
  isLine?: boolean
  /** Of a line only the last event is shown: its number, its name, its data and the empty line after it. */
  isLast?: boolean
}
/** What is different in the two of them. */
interface Words {
  request(request: Request): string
  /** Sends it, shows what comes back, and keeps one value of it as `name`. */
  keep(name: string, request: Request, path: Place): string
  /** A variable in a text in double quotes. Where nothing is in it, the shell says so and sends nothing. */
  use(name: string): string
  /** The same inside of JSON. */
  part(name: string): ShellPart
  /** Only when there is something in the variable. */
  when(name: string, then: string[]): string[]
  makeFile(file: ExampleFile): string
  /** Its bytes for JSON. */
  readFile(name: string, file: string): string
  /** Another one each time. */
  unique(stem: string): ShellPart[]
}

const AUTH = (key: string): string => `"Authorization: Bearer ${key}"`
const JSON_TYPE = '"Content-Type: application/json"'
const lineOf = (parts: string[], next: string): string => parts.join(` ${next}\n  `)
/** Where a value stands in an answer: before everything that somebody has written, so nothing of that is taken for it. */
const PLACES = {
  runId: '{"runId":"@"', id: '{"id":"@"', 'task.id': '{"task":{"id":"@"', 'task.contextId': '{"task":{"id":"[^"]*","contextId":"@"',
} as const
type Place = keyof typeof PLACES

const sh: Words = {
  request: ({ url, headers = [], body, isLong, file, isLine, isLast }) => `${isLong ? `printf '%s' ${forSh(body!)} | ` : ''}${lineOf([
    `curl -sS${isLine ? 'N' : ''} "${url}"`, `-H ${AUTH('$NEXGILE_ACCESS_KEY')}`, ...headers.map((one) => `-H ${one}`),
    ...(file !== undefined ? [`--data-binary @${file}`] : body === undefined ? [] : [isLong ? '--data-binary @-' : `-d ${forSh(body)}`]),
  ], '\\')}${isLast ? ' | tail -n 4' : ''}`,
  keep: (name, request, path) => `ANSWER=$(${sh.request(request)})\nprintf '%s\\n' "$ANSWER"\n${name}=$(printf '%s' "$ANSWER" | sed -n 's/^${PLACES[path].replace('@', '\\([^"]*\\)')}.*/\\1/p')`,
  use: (name) => `\${${name}:?}`,
  part: (name) => ({ variable: `\${${name}:?}` }),
  when: (_, then) => then,
  makeFile: ({ name, bytes }) => bytes === null ? `# Put a file of yours beside this and write its name here: ${name}` : `[ -e ${name} ] || ${'text' in bytes ? `printf '%s' ${forSh([bytes.text])}` : `printf '%s' '${bytes.base64}' | base64 --decode`} > ${name}`,
  readFile: (name, file) => `${name}=$(base64 < ${file} | tr -d '\\n')`,
  unique: (stem) => [`${stem}-`, { variable: '$(date +%s)' }],
}
const lower = (name: string): string => `$${name.toLowerCase()}`
const powershell: Words = {
  request: ({ url, headers = [], body, file, isLine, isLast }) => `${body === undefined ? '' : `${forPowerShell(body)} | `}${lineOf([
    `curl.exe -sS${isLine ? 'N' : ''} "${url}"`, `-H ${AUTH('$env:NEXGILE_ACCESS_KEY')}`, ...headers.map((one) => `-H ${one}`),
    ...(file !== undefined ? [`--data-binary "@${file}"`] : body === undefined ? [] : ['--data-binary "@-"']),
  ], '`')}${isLast ? ' | Select-Object -Last 4' : ''}`,
  keep: (name, request, path) => `$answer = ${powershell.request(request)}\n$answer\n${lower(name)} = ($answer | ConvertFrom-Json).${path}`,
  use: lower,
  part: (name) => ({ variable: lower(name) }),
  when: (name, then) => [`if (${lower(name)}) {`, ...then.map((one) => one.split('\n').map((line) => (line === '' ? line : `  ${line}`)).join('\n')), '}'],
  makeFile: ({ name, bytes }) => bytes === null ? `# Put a file of yours beside this and write its name here: ${name}` : `if (-not (Test-Path ${name})) { [IO.File]::${'text' in bytes ? `WriteAllText("$PWD/${name}", ${forPowerShell([bytes.text])})` : `WriteAllBytes("$PWD/${name}", [Convert]::FromBase64String('${bytes.base64}'))`} }`,
  readFile: (name, file) => `${lower(name)} = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD/${file}"))`,
  unique: (stem) => [`${stem}-`, { variable: '[guid]::NewGuid()' }],
}

/** JSON with the signs for its files as the parts of a text. */
const partsOf = (json: string, variables: ReadonlyMap<string, ShellPart>): ShellPart[] =>
  json.split(/(\0[^\0]+\0)/).filter((one) => one !== '').map((one) => (one.startsWith('\0') ? variables.get(one.slice(1, -1))! : one))
/** Puts texts that stand beside each other together, so that no quotes open for nothing. */
const joined = (parts: ShellPart[]): ShellPart[] => parts.reduce<ShellPart[]>((all, one) => {
  const last = all.at(-1)
  if (typeof one === 'string' && typeof last === 'string') all[all.length - 1] = last + one
  else all.push(one)
  return all
}, [])
const remarksOf = (remarks: readonly string[]): string[] => (remarks.length === 0 ? [] : [`# Optional, beside the others:`, ...remarks.map((one) => `#   ${shellRemark(one)}`)])

const A2A = '"A2A-Version: 1.0"'
const SSE = '"Accept: text/event-stream"'
const MCP = '"Accept: application/json, text/event-stream"'

export function curlCode(call: Call, shell: Shell): string {
  const words = shell === 'sh' ? sh : powershell
  return `${(call.kind === 'workflow' ? workflowCode(call, words) : agentCode(call, words)).join('\n')}\n`
}

/** For the ways that have no field for a choice. */
const chosen = (call: Call): string[] => (call.connections.length === 0 ? [] : [double(`${CHOICES_HEADER}: ${choicesText(call)}`)])
const messageOf = (words: Words, stem: string, inside: ShellPart[], parts: ShellPart[]): ShellPart[] => joined(['{"messageId": "', ...words.unique(stem), '", ', ...inside, '"role": "ROLE_USER", "parts": [', ...parts, ']}'])
/** Bytes beside the data, each with the field that it is for. */
const rawParts = (words: Words, files: readonly ExampleFile[]): { before: string[]; parts: ShellPart[] } => {
  const all = files.map((file, index) => ({ file, name: index === 0 ? 'RAW' : `RAW${index + 1}` }))
  return {
    before: all.flatMap(({ file, name }) => [words.makeFile(file), words.readFile(name, file.name)]),
    parts: all.flatMap(({ file, name }) => [`, {"raw": "`, { variable: words === sh ? `$${name}` : lower(name) }, `", "filename": ${double(file.name)}, "mediaType": ${double(file.type)}${file.field === null ? '' : `, "metadata": {"field": ${double(file.field)}}`}}`]),
  }
}

function workflowCode(call: WorkflowCall, words: Words): string[] {
  const base = `${call.address}/api/v1/areas/${call.area}`
  const { way } = call
  const nameOf = (file: ExampleFile): string => (call.files.indexOf(file) === 0 ? 'FILE' : `FILE${call.files.indexOf(file) + 1}`)

  if (way === 'answer' || way === 'a2a') {
    const { json, remarks } = writeJson(call.input, () => '""')
    const raw = rawParts(words, sentBeside(call.files))
    const more = remarksOf([...remarks, ...call.optionalFiles.map((field) => `{"raw": "<the file in base64>", "filename": "example.pdf", "metadata": {"field": ${double(field)}}} as one more of the "parts"`)])
    const parts: ShellPart[] = [`{"data": ${json}}`, ...raw.parts]
    if (way === 'a2a') {
      return [...raw.before, ...more, words.request({ url: call.offer, headers: [A2A, JSON_TYPE, ...chosen(call)], isLong: raw.parts.length > 0, body: joined(['{"jsonrpc": "2.0", "id": 1, "method": "SendMessage", "params": {"message": ', ...messageOf(words, 'ask', [], parts), '}}']) })]
    }
    const answer = writeJson(call.answer, () => '""')
    return [
      ...raw.before, ...more,
      words.keep('TASK', { url: `${call.offer}/message:send`, headers: [A2A, JSON_TYPE, ...chosen(call)], isLong: raw.parts.length > 0, body: joined(['{"message": ', ...messageOf(words, 'ask', [], parts), '}']) }, 'task.id'),
      '', '# It asks something. The answer names the task', ...remarksOf(answer.remarks),
      ...words.when('TASK', [words.request({ url: `${call.offer}/message:send`, headers: [A2A, JSON_TYPE], body: joined(['{"message": ', ...messageOf(words, 'answer', ['"taskId": "', words.part('TASK'), '", '], [`{"data": ${answer.json}}`]), '}']) })]),
    ]
  }

  const { json, remarks } = writeJson(call.input, (file, isRemark) => (isRemark ? '"<the number of a file>"' : `"\0${nameOf(file)}\0"`))
  const variables = new Map(call.files.map((file) => [nameOf(file), words.part(nameOf(file))]))
  const input = partsOf(json, variables)
  const before = call.files.flatMap((file) => [
    words.makeFile(file),
    words.keep(nameOf(file), { url: `${base}/files?name=${file.name}`, headers: ['"Content-Type: application/octet-stream"'], file: file.name }, 'id'),
    '',
  ])
  if (way === 'mcp') {
    return [...before, ...remarksOf(remarks), words.request({ url: call.tool, headers: [JSON_TYPE, MCP, ...chosen(call)], body: joined([`{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "${call.name}", "arguments": `, ...input, '}}']) })]
  }
  const start: Request = {
    url: `${base}/workflows/${call.name}/runs`, headers: [JSON_TYPE],
    body: joined([
      '{"input": ', ...input, call.packageName === null ? '' : `, "package": "${call.packageName}"`, call.trigger === null ? '' : `, "trigger": "${call.trigger}"`,
      call.connections.length === 0 ? '' : `, "connections": {${call.connections.map((one) => one.map(double).join(': ')).join(', ')}}`,
      way === 'told' ? `,\n "webhook": {"address": ${double(call.hook)}, "events": ["run.done", "run.failed"]}` : '', '}',
    ]),
  }
  if (way === 'told') {
    return [...before, '# The Runtime calls this address when the run is over. "callsWebhook" says whether it does:', '# a case that had its run before is not started again.', ...remarksOf(remarks), words.request(start)]
  }
  const events: Request = { url: `${base}/runs/${words.use('RUN')}/events`, headers: [SSE], isLine: true }
  return [
    ...before, ...remarksOf(remarks), words.keep('RUN', start, 'runId'), '',
    way === 'stream' ? '# Each step as it happens, until the run is over' : '# Wait until it is over. The last event has the result',
    ...words.when('RUN', [words.request({ ...events, isLast: way !== 'stream' })]),
  ]
}

function agentCode(call: AgentCall, words: Words): string[] {
  const { way, offer } = call
  const text = `{"text": ${double(call.text)}}`
  const headers = [A2A, JSON_TYPE, ...chosen(call)]
  const send = (parts: ShellPart[], more = '', inside: ShellPart[] = []): ShellPart[] => joined(['{"message": ', ...messageOf(words, 'ask', inside, parts), more, '}'])
  switch (way) {
    case 'stream': return [words.request({ url: `${offer}/message:stream`, headers: [...headers, SSE], body: send([text]), isLine: true })]
    case 'wait': return ['# It waits up to 50 seconds. After that, ask for the task by its id: /tasks/<id>', words.request({ url: `${offer}/message:send`, headers, body: send([text]) })]
    case 'told': return ['# The Runtime calls this address at each change, and with the whole answer', words.request({ url: `${offer}/message:send`, headers, body: send([text], `,\n "configuration": {"returnImmediately": true, "taskPushNotificationConfig": {"url": ${double(call.hook)}}}`) })]
    case 'file': {
      const raw = rawParts(words, [{ ...call.file, field: null }])
      return [...raw.before, words.request({ url: `${offer}/message:send`, headers, isLong: true, body: send([text, ...raw.parts]) })]
    }
    case 'answer': return [
      words.keep('TALK', { url: `${offer}/message:send`, headers, body: send([text]) }, 'task.contextId'), '', '# Your answer goes into the same conversation',
      ...words.when('TALK', [words.request({ url: `${offer}/message:send`, headers: [A2A, JSON_TYPE], body: joined(['{"message": ', ...messageOf(words, 'answer', ['"contextId": "', words.part('TALK'), '", '], [`{"text": ${double(call.reply)}}`]), '}']) })]),
    ]
    case 'a2a': return [words.request({ url: offer, headers, body: joined(['{"jsonrpc": "2.0", "id": 1, "method": "SendMessage", "params": {"message": ', ...messageOf(words, 'ask', [], [text]), '}}']) })]
    case 'mcp': return [words.request({ url: call.tool, headers: [JSON_TYPE, MCP, ...chosen(call)], body: [`{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "${call.name}", "arguments": {"message": ${double(call.text)}}}}`] })]
  }
}
