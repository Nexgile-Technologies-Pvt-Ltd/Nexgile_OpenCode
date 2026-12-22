/**
 * What a new contract starts with (DSI-1) when no file is given: the smallest valid description of an API, with a
 * line that says how a route names the requirement it covers (`x-requirements`).
 *
 * Pure: no Node imports, no `@nexgile/*` imports (see `package-boundary.test.ts`).
 */
import { contractLanguage, type ContractFormat } from './files.ts';

/** The text of a new contract `name`, titled `title`. It passes its standard's checks. */
export function starterContract(name: string, title: string, format: ContractFormat = 'openapi'): string {
  const info = { title: title.replace(/\s+/g, ' ').trim() || 'API', version: '0.1.0' };
  if (contractLanguage(name) === 'json') {
    const file = format === 'openapi' ? { openapi: '3.1.0', info, paths: {} } : { asyncapi: '3.0.0', info, channels: {}, operations: {} };
    return `${JSON.stringify(file, null, 2)}\n`;
  }
  const head = [`info:`, `  title: ${JSON.stringify(info.title)}`, `  version: ${info.version}`];
  const note = '# Name the requirements a route covers with x-requirements, for example x-requirements: ["1.2", "2.1"].';
  if (format === 'openapi') return ['openapi: 3.1.0', ...head, note, 'paths: {}', ''].join('\n');
  return ['asyncapi: 3.0.0', ...head, note, 'channels: {}', 'operations: {}', ''].join('\n');
}
