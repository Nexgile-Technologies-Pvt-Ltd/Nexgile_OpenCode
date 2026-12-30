/**
 * The files of API contracts (DSI-1): an OpenAPI or AsyncAPI description that is a part of a spec. A contract keeps
 * the name of its file (`orders.openapi.yaml`), is written to `<specs root>/<spec>/api/<file>` in a repository, and
 * may refer to another contract of its project by that path (`./items.openapi.yaml#/components/schemas/Item`,
 * `../../checkout/api/orders.openapi.yaml#/...`).
 *
 * Pure: no Node imports, no `@nexgile/*` imports (see `package-boundary.test.ts`).
 */
import { plainLetters } from '../plain-letters.ts';
import { besideDeviceNames } from '../spec-names.ts';

/** The most contracts one spec holds. */
export const MAX_CONTRACTS_PER_SPEC = 10;
/** The most bytes (UTF-8) of one contract. */
export const MAX_CONTRACT_BYTES = 2 * 1024 * 1024;
/** The most characters of a contract's file name. */
export const MAX_CONTRACT_NAME_CHARS = 100;
/** The folder of a spec's contracts, in its own folder. */
export const CONTRACT_FOLDER = 'api';

/** A file name: letters, digits, `.`, `-` and `_`, starting with a letter or digit, and `.yaml`, `.yml` or `.json`. */
export const CONTRACT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,93}\.(?:yaml|yml|json)$/;

export type ContractFormat = 'openapi' | 'asyncapi';
export type ContractLanguage = 'yaml' | 'json';

export function isContractName(name: string): boolean {
  return name.length <= MAX_CONTRACT_NAME_CHARS && CONTRACT_NAME_PATTERN.test(name) && !name.includes('..');
}

/** JSON for a `.json` file, else YAML. */
export function contractLanguage(name: string): ContractLanguage {
  return name.toLowerCase().endsWith('.json') ? 'json' : 'yaml';
}

/** `Orders API` and `openapi` give `orders-api.openapi.yaml`; an empty string when the title has no letter or digit. */
export function contractNameFor(title: string, format: ContractFormat, language: ContractLanguage = 'yaml'): string {
  const stem = plainLetters(title)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|(?<!-)-+$/g, '')
    .slice(0, 60)
    .replace(/(?<!-)-+$/, '');
  return stem ? `${besideDeviceNames(stem)}.${format}.${language}` : '';
}

/** The path a contract has among the contracts of its project: `<spec>/api/<file>`. */
export function contractPath(spec: string, name: string): string {
  return `${spec}/${CONTRACT_FOLDER}/${name}`;
}

/** Where a `$ref` leads: the same document, another file (its path among the project's contracts), or the network. */
export type ContractRef =
  | { kind: 'local'; pointer: string }
  | { kind: 'file'; path: string; pointer: string }
  | { kind: 'network' }
  | { kind: 'invalid' };

/** `http:`, `file:`, `urn:` and the like, `//host/...`, and a Windows drive (never a path inside the project). */
const ADDRESS = /^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/\/|\\\\)/;

function decode(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/**
 * Reads a `$ref` of the contract at `from`. Everything with a scheme or a host is `network`: such a reference is
 * refused, and nothing is ever fetched. A path that leaves the folder of the project's specs is `invalid`.
 */
export function readContractRef(ref: string, from: string): ContractRef {
  const text = ref.trim();
  if (text === '') return { kind: 'invalid' };
  if (ADDRESS.test(text)) return { kind: 'network' };
  const hash = text.indexOf('#');
  const file = hash === -1 ? text : text.slice(0, hash);
  const pointer = decode(hash === -1 ? '' : text.slice(hash + 1));
  if (pointer === null) return { kind: 'invalid' };
  if (file === '') return { kind: 'local', pointer };
  const decoded = decode(file);
  if (decoded === null || decoded.startsWith('/') || decoded.includes('\\')) return { kind: 'invalid' };
  const parts = from.split('/').slice(0, -1);
  for (const part of decoded.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return { kind: 'invalid' };
      parts.pop();
    } else parts.push(part);
  }
  const path = parts.join('/');
  return path === from ? { kind: 'local', pointer } : { kind: 'file', path, pointer };
}

/** The keys of a JSON pointer (`/components/schemas/Order`); null when it is not one (an anchor name). */
export function pointerKeys(pointer: string): string[] | null {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) return null;
  return pointer
    .slice(1)
    .split('/')
    .map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~'));
}

export function toPointer(keys: readonly (string | number)[]): string {
  return keys.map((key) => `/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');
}

/**
 * The format a text names, read from its first 64 KB without a parse: what a list or an import needs to know. null when
 * no line starts with `openapi:` or `asyncapi:` (JSON: `"openapi":`).
 */
export function sniffContractFormat(text: string): ContractFormat | null {
  const match = /(?:^\uFEFF?|[{,])[ \t]*["']?(openapi|asyncapi)["']?[ \t]*:/m.exec(text.slice(0, 65_536));
  return match ? (match[1] as ContractFormat) : null;
}
