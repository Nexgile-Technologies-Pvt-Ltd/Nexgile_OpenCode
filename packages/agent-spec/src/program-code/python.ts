/** The examples in Python (TLK-3). */
import { type AgentCall, type Call, CHOICES_HEADER, choicesText, nameOfFile, offerName, PORT, sentBeside, type WorkflowCall } from './call.ts'
import type { ExampleFile, ObjectTree } from './values.ts'
import { double, type FileWords, writeObject } from './write.ts'

const indent = (text: string, by = '    '): string => text.replaceAll('\n', `\n${by}`)
const written = (tree: ObjectTree, file: FileWords = () => '""'): string => writeObject(tree, 'python', file)

export const pythonCode = (call: Call): string => `${(call.way === 'mcp' ? toolCode(call) : call.way === 'told' ? toldCode(call) : call.kind === 'workflow' ? workflowCode(call) : agentCode(call)).join('\n')}\n`

/** `{"supplier": "south"}` */
const chosen = ({ connections }: Call): string => `{${connections.map((one) => one.map(double).join(': ')).join(', ')}}`
const offerOf = (call: Call): string => `agent(${double(offerName(call))}${call.connections.length === 0 ? '' : `, connections=${chosen(call)}`})`
const areaOf = ({ address, area }: Call): string => `Runtime(${double(address)}).area(${double(area)})`
/** Makes the small files of the example, when they are not there. */
function filesOf(files: readonly ExampleFile[]): { imports: string[]; lines: string[] } {
  const lines = files.flatMap((file) => {
    const name = nameOfFile(files, file, 'example')
    const { bytes } = file
    return [
      `${name} = Path(${double(file.name)})  # ${bytes === null ? 'put a file of yours here' : 'or a file of yours'}`,
      ...(bytes === null ? [] : [`if not ${name}.exists():`, 'text' in bytes ? `    ${name}.write_text(${double(bytes.text)}, encoding="utf-8")` : `    ${name}.write_bytes(base64.b64decode(${double(bytes.base64)}))`]),
    ]
  })
  return { imports: files.length === 0 ? [] : [...(files.some(({ bytes }) => bytes !== null && 'base64' in bytes) ? ['import base64'] : []), 'from pathlib import Path'], lines: files.length === 0 ? [] : [...lines, ''] }
}
const isBase64 = (one: string): boolean => one === 'import base64'
const head = (more: readonly string[], from: string): string[] => [...more, ...(more.length > 0 ? [''] : []), from, '']

/** `area.start("refund", {…}, package="refund")` */
const startOf = (call: WorkflowCall, webhook?: string): string => {
  const named = [
    ...(call.packageName === null ? [] : [`package=${double(call.packageName)}`]), ...(call.trigger === null ? [] : [`trigger=${double(call.trigger)}`]),
    ...(call.connections.length === 0 ? [] : [`connections=${chosen(call)}`]),
    ...(webhook === undefined ? [] : [`webhook={"address": ${webhook}, "events": ["run.done", "run.failed"]}`]),
  ]
  return `area.start(${[double(call.name), written(call.input, (file, isRemark) => (isRemark ? `area.send_file(${double(file.name)})` : nameOfFile(call.files, file, 'file'))), ...named].join(', ')})`
}
const handIn = (call: WorkflowCall): string[] => call.files.map((file) => `${nameOfFile(call.files, file, 'file')} = area.send_file(${nameOfFile(call.files, file, 'example')})`)
const besides = (call: WorkflowCall): string => {
  const files = sentBeside(call.files)
  return files.length === 0 ? '' : `, files={${files.map((file) => `${double(file.field)}: ${nameOfFile(call.files, file, 'example')}`).join(', ')}}`
}

function workflowCode(call: WorkflowCall): string[] {
  const files = filesOf(call.files)
  const start = [...head(files.imports, 'from nexgile_runtime import Runtime'), ...files.lines, `area = ${areaOf(call)}`]
  if (call.way === 'answer' || call.way === 'a2a') {
    return [
      ...start, ...call.optionalFiles.map((field) => `# Optional, after the fields: files={${double(field)}: "example.pdf"}`),
      `task = area.${offerOf(call)}.send(${written(call.input)}${besides(call)})`,
      ...(call.way === 'a2a' ? [] : ['if task.question:', '    print(task.question["question"])', `    task = task.answer(${indent(written(call.answer))})`]),
      'print(task.state, task.text, task.data)',
    ]
  }
  return [...start, ...handIn(call), `run = ${startOf(call)}`, ...(call.way === 'stream' ? ['for event in run.events():', '    print(event.name, event.data.get("step", ""))'] : []), 'print(run.result().output)']
}

function agentCode(call: AgentCall): string[] {
  const files = call.way === 'file' ? filesOf([call.file]) : filesOf([])
  const start = [...head(files.imports, 'from nexgile_runtime import Runtime'), ...files.lines, `agent = ${areaOf(call)}.${offerOf(call)}`]
  const pieces = (said: string): string[] => [`answer = ${said}`, 'for piece in answer:', '    print(piece, end="", flush=True)', 'print()']
  switch (call.way) {
    case 'stream': return [...start, 'talk = agent.talk()  # it remembers what was said in it', ...pieces(`talk.stream(${double(call.text)})`)]
    case 'file': return [...start, ...pieces(`agent.talk().stream(${double(call.text)}, files={"files": example})`)]
    case 'answer': return [...start, 'talk = agent.talk()', `print(talk.say(${double(call.text)}).text)`, '# Your answer goes into the same conversation', `print(talk.say(${double(call.reply)}).text)`]
    case 'a2a': return [...start, `task = agent.send(${double(call.text)})`, 'print(task.id, task.state, task.text)']
    default: return [...start, `print(agent.talk().say(${double(call.text)}).text)`]
  }
}

/** Listens, begins the work, and ends when the Runtime has called with its end. */
function toldCode(call: Call): string[] {
  const files = filesOf(call.kind === 'workflow' ? call.files : [])
  return [
    ...files.imports.filter(isBase64), 'import os', 'from http.server import BaseHTTPRequestHandler, HTTPServer', ...files.imports.filter((one) => !isBase64(one)), '',
    'from nexgile_runtime import Runtime, WrongSignature, check_webhook', '', ...files.lines, 'calls = []', '', '',
    'class Listens(BaseHTTPRequestHandler):',
    '    def do_POST(self) -> None:',
    '        body = self.rfile.read(int(self.headers["Content-Length"]))',
    '        try:',
    '            calls.append(check_webhook(body, dict(self.headers), os.environ["NEXGILE_WEBHOOK_SECRET"]))',
    '            self.send_response(204)',
    '        except WrongSignature:',
    '            self.send_response(401)',
    '        self.end_headers()', '', '',
    `# Your web server passes what comes to ${call.hook.replace(/^https:\/\//, '')} on to this port`,
    `server = HTTPServer(("127.0.0.1", int(os.environ.get("PORT", "${PORT}"))), Listens)`,
    ...(call.kind === 'workflow'
      ? [
          `area = ${areaOf(call)}`, ...handIn(call), `run = ${startOf(call, double(call.hook))}`,
          '# A case that had its run before is not started again, and nobody calls', 'while run.started["callsWebhook"] and run.id not in [call["data"]["run"] for call in calls]:', '    server.handle_request()', 'print(run.result().output)',
        ]
      : [
          `agent = ${areaOf(call)}.${offerOf(call)}`, `task = agent.begin(${double(call.text)}, webhook=${double(call.hook)})`,
          'while task.state in ("submitted", "working"):', '    server.handle_request()', '    task = agent.task(task.id)', 'print(task.text)',
        ]),
  ]
}

function toolCode(call: Call): string[] {
  const values = call.kind === 'agent' ? `{"message": ${double(call.text)}}` : indent(written(call.input, (file, isRemark) => (isRemark ? '"<the number of a file>"' : `${nameOfFile(call.files, file, 'file')}.id`)), '            ')
  const files = filesOf(call.kind === 'workflow' ? call.files : [])
  const hasFiles = call.kind === 'workflow' && call.files.length > 0
  return [
    'import asyncio', ...files.imports.filter(isBase64), 'import json', 'import os', ...files.imports.filter((one) => !isBase64(one)), '',
    'import httpx2', 'from mcp import Client', 'from mcp.client.streamable_http import streamable_http_client', ...(hasFiles ? ['from nexgile_runtime import Runtime'] : []), '', ...files.lines,
    ...(hasFiles ? [`area = ${areaOf(call)}`, ...handIn(call), ''] : ['']),
    'async def main() -> None:',
    '    headers = {"Authorization": f"Bearer {os.environ[\'NEXGILE_ACCESS_KEY\']}"}',
    ...(call.connections.length === 0 ? [] : [`    headers[${double(CHOICES_HEADER)}] = ${double(choicesText(call))}`]),
    '    async with httpx2.AsyncClient(headers=headers, timeout=60) as http:',
    `        async with Client(streamable_http_client(${double(call.tool)}, http_client=http)) as client:`,
    `            answer = await client.call_tool(${double(call.name)}, ${values})`,
    '            print(json.dumps(answer.structured_content, ensure_ascii=False, indent=2))', '', '',
    'asyncio.run(main())',
  ]
}
