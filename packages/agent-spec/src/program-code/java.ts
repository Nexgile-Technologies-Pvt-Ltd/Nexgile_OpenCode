/** The examples in Java (TLK-3): one class with `main`, which `java <name>.java` runs without a build. */
import { type AgentCall, type Call, CHOICES_HEADER, choicesText, nameOfFile, offerName, pascal, PORT, sentBeside, type WorkflowCall } from './call.ts'
import type { ExampleFile, ObjectTree } from './values.ts'
import { double, type FileWords, writeObject } from './write.ts'

const indent = (text: string, by = '    '): string => text.replaceAll('\n', `\n${by}`)
const written = (tree: ObjectTree, file: FileWords = () => '""'): string => writeObject(tree, 'java', file)
export const javaClass = (call: Call): string => `Use${pascal(call.name)}`

/** What a line uses, and where it is from. */
const IMPORTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bArea\./, 'com.nexgile.runtime.Area'], [/\bAgent\./, 'com.nexgile.runtime.Agent'], [/\bApi\./, 'com.nexgile.runtime.Api'], [/\bNexgileException\b/, 'com.nexgile.runtime.NexgileException'], [/\bNexgileRuntime\b/, 'com.nexgile.runtime.NexgileRuntime'], [/\bWebhook\./, 'com.nexgile.runtime.Webhook'],
  [/\bHttpServer\b/, 'com.sun.net.httpserver.HttpServer'],
  [/\bMcpClient\b/, 'io.modelcontextprotocol.modern.client.McpClient'], [/\bHttpClientMcpTransport\b/, 'io.modelcontextprotocol.modern.client.transport.HttpClientMcpTransport'], [/\bMcpHttpRequestCustomizer\b/, 'io.modelcontextprotocol.modern.client.transport.McpHttpRequestCustomizer'],
  [/\bInetSocketAddress\b/, 'java.net.InetSocketAddress'], [/\bFiles\./, 'java.nio.file.Files'], [/\bPath\./, 'java.nio.file.Path'], [/\bArrays\./, 'java.util.Arrays'], [/\bBase64\./, 'java.util.Base64'], [/\bHashMap\b/, 'java.util.HashMap'],
  [/\bList\b/, 'java.util.List'], [/\bMap\b/, 'java.util.Map'], [/\bLinkedBlockingQueue\b/, 'java.util.concurrent.LinkedBlockingQueue'],
]

export function javaCode(call: Call): string {
  const lines = call.way === 'mcp' ? toolCode(call) : call.way === 'told' ? toldCode(call) : call.kind === 'workflow' ? workflowCode(call) : agentCode(call)
  // a word in a text is no class
  const bare = lines.join('\n').replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
  const imports = IMPORTS.filter(([uses]) => uses.test(bare)).map(([, name]) => `import ${name};`)
  return [
    ...imports, '', `public class ${javaClass(call)} {`, '    public static void main(String[] args) throws Exception {',
    ...lines.map((one) => (one === '' ? '' : `        ${indent(one, '        ')}`)), '    }', '}', '',
  ].join('\n')
}

const chosen = ({ connections }: Call): string => `Map.of(${connections.flatMap((one) => one.map(double)).join(', ')})`
const offerOf = (call: Call): string => `agent(${double(offerName(call))}${call.connections.length === 0 ? '' : `, ${chosen(call)}`})`
const areaOf = ({ address, area }: Call): string => `NexgileRuntime.with().address(${double(address)}).build().area(${double(area)})`
function filesOf(files: readonly ExampleFile[]): string[] {
  const lines = files.flatMap((file) => {
    const name = nameOfFile(files, file, 'example')
    const { bytes } = file
    return [
      `var ${name} = Path.of(${double(file.name)}); // ${bytes === null ? 'put a file of yours here' : 'or a file of yours'}`,
      ...(bytes === null ? [] : [`if (!Files.exists(${name})) ${'text' in bytes ? `Files.writeString(${name}, ${double(bytes.text)})` : `Files.write(${name}, Base64.getDecoder().decode(${double(bytes.base64)}))`};`]),
    ]
  })
  return files.length === 0 ? [] : [...lines, '']
}
const startOf = (call: WorkflowCall, webhook?: string): string => {
  const input = written(call.input, (file, isRemark) => (isRemark ? `area.sendFile(Path.of(${double(file.name)}))` : nameOfFile(call.files, file, 'file')))
  const named = call.packageName !== null || call.trigger !== null || webhook !== undefined || call.connections.length > 0
  const text = (one: string | null): string => (one === null ? 'null' : double(one))
  // key, package, trigger, webhook, headers, connections
  const how = `new Area.Start(null, ${text(call.packageName)}, ${text(call.trigger)}, ${webhook === undefined ? 'null' : `new Api.StartRequestWebhook(${webhook}, List.of("run.done", "run.failed"))`}, Map.of()${call.connections.length === 0 ? '' : `, ${chosen(call)}`})`
  return `area.start(${[double(call.name), input, ...(named ? [how] : [])].join(', ')})`
}
const handIn = (call: WorkflowCall): string[] => call.files.map((file) => `var ${nameOfFile(call.files, file, 'file')} = area.sendFile(${nameOfFile(call.files, file, 'example')});`)
const inputFile = (field: string, name: string): string => `new Agent.InputFile(${double(field)}, ${name}.getFileName().toString(), Files.readAllBytes(${name}))`

function workflowCode(call: WorkflowCall): string[] {
  const start = [...filesOf(call.files), `var area = ${areaOf(call)};`]
  if (call.way === 'answer' || call.way === 'a2a') {
    const files = sentBeside(call.files)
    const how = files.length === 0 ? '' : `, new Agent.Send(null, null, List.of(${files.map((file) => inputFile(file.field, nameOfFile(call.files, file, 'example'))).join(', ')}), null)`
    return [
      ...start, ...call.optionalFiles.map((field) => `// Optional, after the fields: new Agent.Send(null, null, List.of(new Agent.InputFile(${double(field)}, "example.pdf", bytes)), null)`),
      `var task = area.${offerOf(call)}.send(${written(call.input)}${how});`,
      ...(call.way === 'a2a' ? [] : ['if (task.question() != null) {', '    System.out.println(task.question().get("question"));', `    task = task.answer(${indent(written(call.answer))});`, '}']),
      'System.out.println(task.state() + " " + task.text() + " " + task.data());',
    ]
  }
  return [
    ...start, ...handIn(call), `var run = ${startOf(call)};`,
    ...(call.way === 'stream' ? ['try (var events = run.events()) {', '    events.forEach(event -> System.out.println(event.name() + " " + event.data().getOrDefault("step", "")));', '}'] : []),
    'System.out.println(run.result().output());',
  ]
}

function agentCode(call: AgentCall): string[] {
  const start = [...(call.way === 'file' ? filesOf([call.file]) : []), `var agent = ${areaOf(call)}.${offerOf(call)};`]
  const pieces = (said: string): string[] => [`for (var piece : ${said}) System.out.print(piece);`, 'System.out.println();']
  switch (call.way) {
    case 'stream': return [...start, 'var talk = agent.talk(); // it remembers what was said in it', ...pieces(`talk.stream(${double(call.text)})`)]
    case 'file': return [...start, ...pieces(`agent.talk().stream(${double(call.text)}, List.of(${inputFile('files', 'example')}), null)`)]
    case 'answer': return [...start, 'var talk = agent.talk();', `System.out.println(talk.say(${double(call.text)}).text());`, '// Your answer goes into the same conversation', `System.out.println(talk.say(${double(call.reply)}).text());`]
    case 'a2a': return [...start, `var task = agent.send(${double(call.text)});`, 'System.out.println(task.id() + " " + task.state() + " " + task.text());']
    default: return [...start, `System.out.println(agent.talk().say(${double(call.text)}).text());`]
  }
}

function toldCode(call: Call): string[] {
  return [
    ...(call.kind === 'workflow' ? filesOf(call.files) : []),
    `// Your web server passes what comes to ${call.hook.replace(/^https:\/\//, '')} on to this port`,
    `var server = HttpServer.create(new InetSocketAddress("127.0.0.1", Integer.parseInt(System.getenv().getOrDefault("PORT", "${PORT}"))), 0);`,
    'var calls = new LinkedBlockingQueue<Map<String, Object>>();',
    'server.createContext("/", exchange -> {',
    '    try {',
    '        calls.add(Webhook.check(exchange.getRequestBody().readAllBytes(), exchange.getRequestHeaders()::getFirst, System.getenv("NEXGILE_WEBHOOK_SECRET")));',
    '        exchange.sendResponseHeaders(204, -1);',
    '    } catch (NexgileException.WrongSignature wrong) {',
    '        exchange.sendResponseHeaders(401, -1);',
    '    }',
    '    exchange.close();',
    '});', 'server.start();', '',
    ...(call.kind === 'workflow'
      ? [
          `var area = ${areaOf(call)};`, ...handIn(call), `var run = ${startOf(call, double(call.hook))};`,
          '// A case that had its run before is not started again, and nobody calls', 'var isOver = !run.started().callsWebhook();',
          'while (!isOver) isOver = calls.take().get("data") instanceof Map<?, ?> data && run.id().equals(data.get("run"));', 'server.stop(0);', 'System.out.println(run.result().output());',
        ]
      : [
          `var agent = ${areaOf(call)}.${offerOf(call)};`, `var task = agent.begin(${double(call.text)}, new Agent.Send(), ${double(call.hook)});`,
          'while (List.of("submitted", "working").contains(task.state())) {', '    calls.take();', '    task = agent.task(task.id());', '}', 'server.stop(0);', 'System.out.println(task.text());',
        ]),
  ]
}

function toolCode(call: Call): string[] {
  const values = call.kind === 'agent' ? `Map.of("message", ${double(call.text)})` : written(call.input, (file, isRemark) => (isRemark ? '"<the number of a file>"' : `${nameOfFile(call.files, file, 'file')}.id()`))
  const files = call.kind === 'workflow' && call.files.length > 0 ? [...filesOf(call.files), `var area = ${areaOf(call)};`, ...handIn(call), ''] : []
  return [
    ...files, 'var key = System.getenv("NEXGILE_ACCESS_KEY");',
    `var transport = HttpClientMcpTransport.builder(${double(call.tool)})`,
    call.connections.length === 0
      ? '    .requestCustomizer(McpHttpRequestCustomizer.fromSync((request, headers, context) -> headers.set("Authorization", "Bearer " + key)))'
      : `    .requestCustomizer(McpHttpRequestCustomizer.fromSync((request, headers, context) -> headers.set("Authorization", "Bearer " + key).set(${double(CHOICES_HEADER)}, ${double(choicesText(call))})))`, '    .build();',
    `var answer = McpClient.sync(transport).build().tool(${double(call.name)}).arguments(${values}).call();`, 'System.out.println(answer.structuredContent());',
  ]
}
