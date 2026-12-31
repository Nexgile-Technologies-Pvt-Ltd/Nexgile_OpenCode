/** The examples in C# (TLK-3): a `Program.cs` without a class, as `dotnet new console` makes it. The one that listens is a web program, `dotnet new web`. */
import { type AgentCall, type Call, CHOICES_HEADER, choicesText, nameOfFile, offerName, PORT, sentBeside, type WorkflowCall } from './call.ts'
import type { ExampleFile, ObjectTree } from './values.ts'
import { double, type FileWords, writeObject } from './write.ts'

const indent = (text: string, by = '    '): string => text.replaceAll('\n', `\n${by}`)
const written = (tree: ObjectTree, file: FileWords = () => '""'): string => writeObject(tree, 'csharp', file)

export const csharpCode = (call: Call): string => `${(call.way === 'mcp' ? toolCode(call) : call.way === 'told' ? toldCode(call) : call.kind === 'workflow' ? workflowCode(call) : agentCode(call)).join('\n')}\n`

/** `connections: new() { ["supplier"] = "south" }` */
const chosen = ({ connections }: Call): string[] => (connections.length === 0 ? [] : [`connections: new() { ${connections.map(([name, key]) => `[${double(name)}] = ${double(key)}`).join(', ')} }`])
const offerOf = (call: Call): string => `Agent(${[double(offerName(call)), ...chosen(call)].join(', ')})`
const areaOf = ({ address, area }: Call): string => `new NexgileRuntime(${double(address)}).Area(${double(area)})`
function filesOf(files: readonly ExampleFile[]): string[] {
  const lines = files.flatMap((file) => {
    const name = nameOfFile(files, file, 'example')
    const { bytes } = file
    return [
      `var ${name} = ${double(file.name)}; // ${bytes === null ? 'put a file of yours here' : 'or a file of yours'}`,
      ...(bytes === null ? [] : [`if (!File.Exists(${name})) ${'text' in bytes ? `await File.WriteAllTextAsync(${name}, ${double(bytes.text)})` : `await File.WriteAllBytesAsync(${name}, Convert.FromBase64String(${double(bytes.base64)}))`};`]),
    ]
  })
  return files.length === 0 ? [] : [...lines, '']
}
const startOf = (call: WorkflowCall, webhook?: string): string => {
  const input = written(call.input, (file, isRemark) => (isRemark ? `await area.SendFileAsync(${double(file.name)})` : nameOfFile(call.files, file, 'file')))
  const more = [
    ...(call.packageName === null ? [] : [`package: ${double(call.packageName)}`]), ...(call.trigger === null ? [] : [`trigger: ${double(call.trigger)}`]),
    ...chosen(call),
    ...(webhook === undefined ? [] : [`webhook: new() { Address = ${webhook}, Events = ["run.done", "run.failed"] }`]),
  ]
  return `await area.StartAsync(${[double(call.name), input, ...more].join(', ')})`
}
const handIn = (call: WorkflowCall): string[] => call.files.map((file) => `var ${nameOfFile(call.files, file, 'file')} = await area.SendFileAsync(${nameOfFile(call.files, file, 'example')});`)
const inputFiles = (files: ReadonlyArray<readonly [field: string, name: string]>): string => `new Dictionary<string, InputFile> { ${files.map(([field, name]) => `[${double(field)}] = new(${name}, await File.ReadAllBytesAsync(${name}))`).join(', ')} }`

function workflowCode(call: WorkflowCall): string[] {
  const start = ['using Nexgile.Runtime;', '', ...filesOf(call.files), `var area = ${areaOf(call)};`]
  if (call.way === 'answer' || call.way === 'a2a') {
    const files = sentBeside(call.files).map((file) => [file.field, nameOfFile(call.files, file, 'example')] as const)
    return [
      ...start, ...call.optionalFiles.map((field) => `// Optional, after the fields: new Dictionary<string, InputFile> { [${double(field)}] = new("example.pdf", bytes) }`),
      `var task = await area.${offerOf(call)}.SendAsync(${written(call.input)}${files.length === 0 ? '' : `, ${inputFiles(files)}`});`,
      ...(call.way === 'a2a' ? [] : ['if (task.Question is { } asked)', '{', '    Console.WriteLine(asked.GetProperty("question"));', `    task = await task.AnswerAsync(${indent(written(call.answer))});`, '}']),
      'Console.WriteLine($"{task.State} {task.Text} {task.Data}");',
    ]
  }
  return [
    ...start, ...handIn(call), `var run = ${startOf(call)};`,
    ...(call.way === 'stream' ? ['await foreach (var happened in run.EventsAsync())', '    Console.WriteLine($"{happened.Name} {(happened.Data.TryGetProperty("step", out var step) ? step.ToString() : "")}");'] : []),
    'Console.WriteLine((await run.ResultAsync()).Output);',
  ]
}

function agentCode(call: AgentCall): string[] {
  const start = ['using Nexgile.Runtime;', '', ...(call.way === 'file' ? filesOf([call.file]) : []), `var agent = ${areaOf(call)}.${offerOf(call)};`]
  const pieces = (said: string): string[] => [`await foreach (var piece in ${said}) Console.Write(piece);`, 'Console.WriteLine();']
  switch (call.way) {
    case 'stream': return [...start, 'var talk = agent.Talk(); // it remembers what was said in it', ...pieces(`talk.StreamAsync(${double(call.text)})`)]
    case 'file': return [...start, ...pieces(`agent.Talk().StreamAsync(${double(call.text)}, ${inputFiles([['files', 'example']])})`)]
    case 'answer': return [...start, 'var talk = agent.Talk();', `Console.WriteLine((await talk.SayAsync(${double(call.text)})).Text);`, '// Your answer goes into the same conversation', `Console.WriteLine((await talk.SayAsync(${double(call.reply)})).Text);`]
    case 'a2a': return [...start, `var task = await agent.SendAsync(${double(call.text)});`, 'Console.WriteLine($"{task.Id} {task.State} {task.Text}");']
    default: return [...start, `Console.WriteLine((await agent.Talk().SayAsync(${double(call.text)})).Text);`]
  }
}

function toldCode(call: Call): string[] {
  return [
    'using System.Text.Json;', 'using System.Threading.Channels;', 'using Nexgile.Runtime;', '', ...(call.kind === 'workflow' ? filesOf(call.files) : []),
    'var secret = Environment.GetEnvironmentVariable("NEXGILE_WEBHOOK_SECRET")!;', 'var calls = Channel.CreateUnbounded<JsonElement>();', 'var web = WebApplication.CreateSlimBuilder(args).Build();',
    'web.MapPost("/{**path}", async (HttpRequest request) =>', '{', '    using var body = new MemoryStream();', '    await request.Body.CopyToAsync(body);',
    '    try', '    {', '        calls.Writer.TryWrite(Webhook.Check(body.ToArray(), name => request.Headers[name], secret));', '        return Results.NoContent();', '    }',
    '    catch (WrongSignatureException)', '    {', '        return Results.Unauthorized();', '    }', '});',
    `// Your web server passes what comes to ${call.hook.replace(/^https:\/\//, '')} on to this port`,
    `web.Urls.Add($"http://127.0.0.1:{Environment.GetEnvironmentVariable("PORT") ?? "${PORT}"}");`, 'await web.StartAsync();', '',
    ...(call.kind === 'workflow'
      ? [
          `var area = ${areaOf(call)};`, ...handIn(call), `var run = ${startOf(call, double(call.hook))};`,
          '// A case that had its run before is not started again, and nobody calls', 'var isOver = run.Started?.CallsWebhook != true;',
          'while (!isOver) isOver = (await calls.Reader.ReadAsync()).GetProperty("data").GetProperty("run").GetString() == run.Id;', 'Console.WriteLine((await run.ResultAsync()).Output);',
        ]
      : [
          `var agent = ${areaOf(call)}.${offerOf(call)};`, `var task = await agent.BeginAsync(${double(call.text)}, new Uri(${double(call.hook)}));`,
          'while (task.State is "submitted" or "working")', '{', '    await calls.Reader.ReadAsync();', '    task = await agent.TaskAsync(task.Id);', '}', 'Console.WriteLine(task.Text);',
        ]),
  ]
}

function toolCode(call: Call): string[] {
  // the kit itself writes plain values alone, and names with a small letter
  const input = call.kind === 'agent' ? [] : [`var input = JsonSerializer.SerializeToElement(${written(call.input, (file, isRemark) => (isRemark ? '"<the number of a file>"' : `${nameOfFile(call.files, file, 'file')}.Id`))});`]
  const values = call.kind === 'agent' ? `new Dictionary<string, object?> { ["message"] = ${double(call.text)} }` : 'input.EnumerateObject().ToDictionary(one => one.Name, one => (object?)one.Value)'
  const hasFiles = call.kind === 'workflow' && call.files.length > 0
  return [
    ...(input.length > 0 ? ['using System.Text.Json;'] : []), 'using ModelContextProtocol.Client;', ...(hasFiles ? ['using Nexgile.Runtime;'] : []), '', ...(hasFiles ? [...filesOf(call.files), `var area = ${areaOf(call)};`, ...handIn(call), ''] : []),
    'var key = Environment.GetEnvironmentVariable("NEXGILE_ACCESS_KEY");', 'await using var client = await McpClient.CreateAsync(new HttpClientTransport(new()', '{',
    `    Endpoint = new Uri(${double(call.tool)}),`, `    AdditionalHeaders = new Dictionary<string, string> { ["Authorization"] = $"Bearer {key}"${call.connections.length === 0 ? '' : `, [${double(CHOICES_HEADER)}] = ${double(choicesText(call))}`} },`, '}));', ...input,
    `var answer = await client.CallToolAsync(${double(call.name)}, ${values});`, 'Console.WriteLine(answer.StructuredContent);',
  ]
}
