/**
 * What a new contract starts with (DSI-1) when no file is given: a small valid description of an API with one example
 * route (one message in AsyncAPI) to change, and a line that says how a route names the requirement it covers
 * (`x-requirements`).
 *
 * Pure: no Node imports, no `@nexgile/*` imports (see `package-boundary.test.ts`).
 */
import { contractLanguage, type ContractFormat } from './files.ts';

/** The text of a new contract `name`, titled `title`. It passes its standard's checks. */
export function starterContract(name: string, title: string, format: ContractFormat = 'openapi'): string {
  const info = { title: title.replace(/\s+/g, ' ').trim() || 'API', version: '0.1.0' };
  const paths = {
    '/examples/{id}': {
      get: {
        operationId: 'readExample',
        summary: 'Read one example',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'The example' } },
      },
    },
  };
  const channels = {
    exampleCreated: { address: 'example.created', messages: { exampleCreated: { summary: 'An example was created', payload: { type: 'object', properties: { id: { type: 'string' } } } } } },
  };
  const operations = { sendExampleCreated: { action: 'send', channel: { $ref: '#/channels/exampleCreated' } } };
  if (contractLanguage(name) === 'json') return `${JSON.stringify(format === 'openapi' ? { openapi: '3.1.0', info, paths } : { asyncapi: '3.0.0', info, channels, operations }, null, 2)}\n`;
  const head = ['info:', `  title: ${JSON.stringify(info.title)}`, `  version: ${info.version}`];
  const note = '# Name the requirements a route covers with x-requirements, for example x-requirements: ["1.2", "2.1"].';
  if (format === 'openapi') return ['openapi: 3.1.0', ...head, note, 'paths:', ...yamlLines(paths, 1), ''].join('\n');
  return ['asyncapi: 3.0.0', ...head, note, 'channels:', ...yamlLines(channels, 1), 'operations:', ...yamlLines(operations, 1), ''].join('\n');
}

type Example = string | boolean | { [key: string]: Example } | Example[];

/** The example in YAML, two spaces a level; strings and keys are quoted where YAML would read them as something else. */
function yamlLines(value: { [key: string]: Example }, level: number): string[] {
  const pad = '  '.repeat(level);
  const word = (text: string) => (/^[A-Za-z/$][\w/.{} -]*$/.test(text) && text.trim() === text ? text : JSON.stringify(text));
  return Object.entries(value).flatMap(([key, child]) => {
    if (Array.isArray(child)) return [`${pad}${word(key)}:`, ...child.flatMap((item) => yamlLines(item as { [key: string]: Example }, level + 2).map((line, i) => (i === 0 ? `${pad}  - ${line.trimStart()}` : line)))];
    if (typeof child === 'object') return [`${pad}${word(key)}:`, ...yamlLines(child, level + 1)];
    return [`${pad}${word(key)}: ${typeof child === 'string' ? word(child) : String(child)}`];
  });
}
