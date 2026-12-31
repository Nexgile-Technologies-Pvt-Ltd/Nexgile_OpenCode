/** The examples in TypeScript and JavaScript (TLK-3). Nothing in them is only TypeScript, so Node runs them as they are. */
import { type AgentCall, type Call, CHOICES_HEADER, choicesText, nameOfFile, offerName, PORT, sentBeside, type WorkflowCall } from './call.ts'
import type { ExampleFile, ObjectTree } from './values.ts'
import { type FileWords, single, writeObject } from './write.ts'

const indent = (text: string, by = '  '): string => text.replaceAll('\n', `\n${by}`)
const written = (tree: ObjectTree, file: FileWords = () => "''"): string => writeObject(tree, 'typescript', file)

export const typescriptCode = (call: Call): string => `${(call.way === 'mcp' ? toolCode(call) : call.way === 'told' ? toldCode(call) : call.kind === 'workflow' ? workflowCode(call) : agentCode(call)).join('\n')}\n`

/** `connections: { supplier: 'south' }` */
const chosen = ({ connections }: Call): string[] => (connections.length === 0 ? [] : [`connections: { ${connections.map(([name, key]) => `${/^[a-z]+$/.test(name) ? name : single(name)}: ${single(key)}`).join(', ')} }`])
const offerOf = (call: Call): string => `agent(${[single(offerName(call)), ...chosen(call).map((one) => `{ ${one} }`)].join(', ')})`
const areaOf = ({ address, area }: Call): string => `new Runtime({ address: ${single(address)} }).area(${single(area)})`
function filesOf(files: readonly ExampleFile[]): { imports: string[]; lines: string[] } {
  if (files.length === 0) return { imports: [], lines: [] }
  const lines = files.flatMap((file) => {
    const { bytes } = file
    const name = single(file.name)
    return [
      `// ${bytes === null ? 'Put a file of yours beside this, and write its name here' : 'Or a file of yours'}`,
      ...(bytes === null ? [] : [`if (!existsSync(${name})) await writeFile(${name}, ${'text' in bytes ? single(bytes.text) : `Buffer.from(${single(bytes.base64)}, 'base64')`})`]),
      `const ${nameOfFile(files, file, 'example')} = new File([await readFile(${name})], ${name})`,
    ]
  })
  const isMade = files.some(({ bytes }) => bytes !== null)
  return { imports: [...(isMade ? ["import { existsSync } from 'node:fs'"] : []), `import { readFile${isMade ? ', writeFile' : ''} } from 'node:fs/promises'`], lines: [...lines, ''] }
}
const startOf = (call: WorkflowCall, webhook?: string): string => {
  const more = [
    ...(call.packageName === null ? [] : [`package: ${single(call.packageName)}`]), ...(call.trigger === null ? [] : [`trigger: ${single(call.trigger)}`]),
    ...chosen(call),
    ...(webhook === undefined ? [] : [`webhook: { address: ${webhook}, events: ['run.done', 'run.failed'] }`]),
  ]
  const input = written(call.input, (file, isRemark) => (isRemark ? `await area.sendFile(new File([await readFile(${single(file.name)})], ${single(file.name)}))` : nameOfFile(call.files, file, 'file')))
  return `await area.start(${[single(call.name), input, ...(more.length === 0 ? [] : [`{ ${more.join(', ')} }`])].join(', ')})`
}
const handIn = (call: WorkflowCall): string[] => call.files.map((file) => `const ${nameOfFile(call.files, file, 'file')} = await area.sendFile(${nameOfFile(call.files, file, 'example')})`)
const besides = (call: WorkflowCall): string => {
  const files = sentBeside(call.files)
  return files.length === 0 ? '' : `, { files: { ${files.map((file) => `${single(file.field)}: ${nameOfFile(call.files, file, 'example')}`).join(', ')} } }`
}

function workflowCode(call: WorkflowCall): string[] {
  const files = filesOf(call.files)
  const start = [...files.imports, "import { Runtime } from '@nexgile/runtime'", '', ...files.lines, `const area = ${areaOf(call)}`]
  if (call.way === 'answer' || call.way === 'a2a') {
    return [
      ...start, ...call.optionalFiles.map((field) => `// Optional, after the fields: { files: { ${single(field)}: new File([bytes], 'example.pdf') } }`),
      `${call.way === 'a2a' ? 'const' : 'let'} task = await area.${offerOf(call)}.send(${written(call.input)}${besides(call)})`,
      ...(call.way === 'a2a' ? [] : ['if (task.question) {', '  console.log(task.question.question)', `  task = await task.answer(${indent(written(call.answer))})`, '}']),
      'console.log(task.state, task.text, task.data)',
    ]
  }
  return [...start, ...handIn(call), `const run = ${startOf(call)}`, ...(call.way === 'stream' ? ["for await (const event of run.events()) console.log(event.name, event.data.step ?? '')"] : []), 'console.log((await run.result()).output)']
}

function agentCode(call: AgentCall): string[] {
  const files = call.way === 'file' ? filesOf([call.file]) : filesOf([])
  const start = [...files.imports, "import { Runtime } from '@nexgile/runtime'", '', ...files.lines, `const agent = ${areaOf(call)}.${offerOf(call)}`]
  const pieces = (said: string): string[] => [`for await (const piece of ${said}) process.stdout.write(piece)`, 'console.log()']
  switch (call.way) {
    case 'stream': return [...start, 'const talk = agent.talk() // it remembers what was said in it', ...pieces(`talk.stream(${single(call.text)})`)]
    case 'file': return [...start, ...pieces(`agent.talk().stream(${single(call.text)}, { files: { files: example } })`)]
    case 'answer': return [...start, 'const talk = agent.talk()', `console.log((await talk.say(${single(call.text)})).text)`, '// Your answer goes into the same conversation', `console.log((await talk.say(${single(call.reply)})).text)`]
    case 'a2a': return [...start, `const task = await agent.send(${single(call.text)})`, 'console.log(task.id, task.state, task.text)']
    default: return [...start, `console.log((await agent.talk().say(${single(call.text)})).text)`]
  }
}

function toldCode(call: Call): string[] {
  const files = filesOf(call.kind === 'workflow' ? call.files : [])
  /** Reads the calls until this is there. */
  const reads = (then: string): string[] => [
    'for await (const [request, response] of calls) {',
    '  const call = await checkWebhook(await buffer(request), request.headers, process.env.NEXGILE_WEBHOOK_SECRET).catch(() => null)',
    '  response.writeHead(call === null ? 401 : 204).end()', `  ${then}`, '}',
  ]
  return [
    "import { on } from 'node:events'", ...files.imports.slice(0, -1), ...files.imports.slice(-1), "import { createServer } from 'node:http'", "import { buffer } from 'node:stream/consumers'", "import { checkWebhook, Runtime } from '@nexgile/runtime'", '', ...files.lines,
    `// Your web server passes what comes to ${call.hook.replace(/^https:\/\//, '')} on to this port`,
    `const server = createServer().listen(Number(process.env.PORT ?? ${PORT}), '127.0.0.1')`, "const calls = on(server, 'request')", '',
    ...(call.kind === 'workflow'
      ? [
          `const area = ${areaOf(call)}`, ...handIn(call), `const run = ${startOf(call, single(call.hook))}`,
          '// A case that had its run before is not started again, and nobody calls', ...reads('if (call?.data.run === run.id) break').map((one, index) => (index === 0 ? `if (run.started.callsWebhook) ${one}` : one)),
          'server.close()', 'console.log((await run.result()).output)',
        ]
      : [
          `const agent = ${areaOf(call)}.${offerOf(call)}`, `let task = await agent.begin(${single(call.text)}, { webhook: ${single(call.hook)} })`,
          ...reads("task = await agent.task(task.id)\n  if (task.state !== 'submitted' && task.state !== 'working') break"), 'server.close()', 'console.log(task.text)',
        ]),
  ]
}

function toolCode(call: Call): string[] {
  const values = call.kind === 'agent' ? `{ message: ${single(call.text)} }` : written(call.input, (file, isRemark) => (isRemark ? "'<the number of a file>'" : `${nameOfFile(call.files, file, 'file')}.id`))
  const files = filesOf(call.kind === 'workflow' ? call.files : [])
  const hasFiles = call.kind === 'workflow' && call.files.length > 0
  return [
    ...files.imports, "import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'", ...(hasFiles ? ["import { Runtime } from '@nexgile/runtime'"] : []), '', ...files.lines,
    ...(hasFiles ? [`const area = ${areaOf(call)}`, ...handIn(call), ''] : []),
    "const client = new Client({ name: 'my-program', version: '1.0.0' })",
    `await client.connect(new StreamableHTTPClientTransport(new URL(${single(call.tool)}), {`,
    `  requestInit: { headers: { Authorization: \`Bearer \${process.env.NEXGILE_ACCESS_KEY}\`${call.connections.length === 0 ? '' : `, ${single(CHOICES_HEADER)}: ${single(choicesText(call))}`} } },`, '}))',
    `const answer = await client.callTool({ name: ${single(call.name)}, arguments: ${values} })`, 'console.log(JSON.stringify(answer.structuredContent, null, 2))', 'await client.close()',
  ]
}
