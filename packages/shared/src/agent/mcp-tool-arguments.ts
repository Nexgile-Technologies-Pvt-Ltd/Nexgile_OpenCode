/**
 * What a connector's tool is told to do. A name such as `query` or `fetch` says that a tool reads, and its arguments may say the
 * opposite: a statement that deletes rows, a GraphQL mutation, a request with `method: "DELETE"`. Such a call is not read-only.
 *
 * A `select` may call a function that changes something. Nobody can see that in the statement: a source for reading has an account that only reads.
 */

const METHOD_ARGUMENT = /^(?:http_?)?(?:method|verb)$/i;
const CHANGING_METHOD = /^\s*(?:post|put|patch|delete)\s*$/i;

/** Arguments that hold statements and nothing else: what does not begin like a read changes something. */
const STATEMENT_ARGUMENT = /^(?:sql|statements?|sql_?(?:query|queries|statement|statements|text|command)|(?:raw|db|database)_?(?:query|sql)|mutation|ddl|dml)$/i;
/** Arguments that may hold a statement, an operation of GraphQL or a question in words. */
const QUERY_ARGUMENT = /^(?:q|query|queries|script|command|commands|text|document|operation|operations)$/i;
/** A tool that searches gets words: "delete from the cart" is what somebody looks for. */
const SEARCH_WORDS = new Set(['search', 'find']);

/** How a statement begins that reads, in SQL, GraphQL and the languages of other databases. */
const READS = new Set([
  'select', 'with', 'show', 'describe', 'desc', 'explain', 'values', 'table', 'pragma', 'use', 'from', 'list', 'help', '(',
  '{', 'query', 'subscription', 'fragment', 'match', 'optional', 'return', 'unwind', 'search',
]);
/** What is made, changed and dropped. */
const OBJECTS = new Set([
  'table', 'tables', 'view', 'index', 'database', 'schema', 'column', 'function', 'procedure', 'proc', 'trigger', 'user', 'role', 'group', 'type', 'domain', 'sequence', 'extension',
  'policy', 'publication', 'subscription', 'tablespace', 'aggregate', 'operator', 'rule', 'server', 'cast', 'collation', 'warehouse', 'stage', 'pipe', 'stream', 'task',
  'keyspace', 'dictionary', 'materialized', 'temp', 'temporary', 'unlogged', 'unique', 'clustered', 'nonclustered', 'fulltext', 'foreign', 'external', 'global', 'local',
  'transient', 'virtual', 'recursive', 'secure', 'event', 'login', 'synonym', 'package', 'model', 'system', 'session', 'if', 'or', 'constraint', 'partition',
]);

/** Whether the words from `at` on are an order to change something. `next` keeps a sentence of a person apart from it ("update on the order"). */
function changesFrom(words: readonly string[], at: number): boolean {
  const next = words[at + 1] ?? '';
  const soon = (...wanted: string[]) => words.slice(at + 1, at + 12).some(word => wanted.includes(word));
  switch (words[at]) {
    case 'insert': return ['into', 'overwrite', 'ignore', 'or', 'all', 'first'].includes(next);
    case 'update': return words[at - 1] !== 'for' && soon('set');
    case 'delete': return next === 'from' || words[at + 2] === 'from' || words[at + 2] === ',' || words[at - 1] === 'detach';
    case 'merge': case 'replace': return next === 'into';
    case 'drop': case 'create': case 'alter': return OBJECTS.has(next);
    case 'truncate': return next === 'table' || (next !== '' && words.length - at <= 4);
    case 'grant': case 'revoke': case 'deny': return soon('on', 'to', 'from');
    case 'exec': case 'execute': return next !== '';
    case 'call': return soon('(');
    case 'do': return next.startsWith('$') || next === 'language' || next === TEXT;
    case 'copy': case 'unload': case 'load': return soon('from', 'to', 'into', 'data', '(');
    case 'refresh': return next === 'materialized';
    case 'optimize': case 'rename': case 'lock': case 'reindex': case 'repair': return ['table', 'tables', 'index', 'database', 'schema', 'system'].includes(next);
    case 'vacuum': case 'undrop': return true;
    case 'attach': case 'detach': return next === 'database' || next === TEXT;
    case 'comment': return next === 'on';
    case 'set': return ['global', 'password', 'role', 'persist', 'session'].includes(next);
    case 'kill': return /^\d/.test(next) || next === 'query' || next === 'connection';
    default: return false;
  }
}

/** Stands for a text or a name in quotation marks: no word of it is an order. */
const TEXT = '\'\'';

const WORD = /[\p{L}_$@#][\p{L}\p{N}_$@#]*|\p{N}+/uy;
/** The words and signs of some statements. `\'` ends a text in one database and goes on with it in another one (`goesOn`). */
function wordsOf(text: string, goesOn: boolean): string[] {
  const words: string[] = [];
  const upTo = (end: number, length: number) => (end < 0 ? text.length : end + length);
  for (let at = 0; at < text.length;) {
    const sign = text[at]!;
    if (sign === '\'' || sign === '"' || sign === '`') {
      for (at++; at < text.length && (text[at] !== sign || text[at + 1] === sign); at++) if (text[at] === sign || (goesOn && text[at] === '\\')) at++;
      at++;
      words.push(TEXT);
    } else if (text.startsWith('/*!', at)) {
      // MySQL runs what stands in such a comment
      at += 3;
      while (/\d/.test(text[at] ?? '')) at++;
    } else if (text.startsWith('/*', at)) {
      at = upTo(text.indexOf('*/', at + 2), 2);
    } else if (text.startsWith('--', at) && /\s/.test(text[at + 2] ?? '\n')) {
      // Without a blank after it, it is a comment for some databases only
      at = upTo(text.indexOf('\n', at), 1);
    } else {
      WORD.lastIndex = at;
      const word = WORD.exec(text)?.[0];
      if (word) words.push(word.toLowerCase());
      else if (/\S/.test(sign)) words.push(sign);
      at += word?.length ?? 1;
    }
  }
  return words;
}

function statementChanges(words: readonly string[], isStatement: boolean): boolean {
  const first = words[0];
  if (first === undefined) return false;
  // `explain` shows a plan, `explain analyze` runs what it explains
  if (first === 'explain' && !words.some(word => word === 'analyze' || word === 'analyse')) return false;
  if (first === 'pragma') return words.includes('=') || words.includes('(') && !/info|list|check/.test(words[1] ?? '');
  if (READS.has(first)) {
    if ((first === 'select' || first === 'with') && words.includes('into')) return true;
    return words.some((_, at) => changesFrom(words, at));
  }
  // Blocks, and databases that need no semicolon between two statements
  if (first === 'begin' || first === 'start' || first === 'declare' || first === 'if') return words.some((_, at) => at > 0 && changesFrom(words, at));
  return changesFrom(words, 0) || (isStatement && !['commit', 'rollback', 'end', 'set'].includes(first));
}

/** Whether GraphQL holds an operation that changes something, the first one or a later one. */
function hasMutation(text: string): boolean {
  if (!/mutation/.test(text)) return false;
  const words: string[] = text.replace(/"(?:[^"\\\n]|\\.)*"|#[^\n]*/g, ' ').match(/[\w$]+|\S/g) ?? [];
  const last = words.lastIndexOf('{');
  const opens = (word: string | undefined) => word === '{' || word === '(' || word === '@';
  let depth = 0;
  return words.some((word, at) => {
    if (word === '{') depth++;
    else if (word === '}') depth--;
    // Inside of braces it is the name of a field
    return word === 'mutation' && depth <= 0 && at < last && (opens(words[at + 1]) || opens(words[at + 2]));
  });
}

/** Whether some statements change something. `isStatement`: whether the text can be nothing else than statements. */
export function changesByStatement(text: string, isStatement: boolean): boolean {
  return hasMutation(text) || [false, true].some(goesOn => {
    const words = wordsOf(text, goesOn);
    let from = 0;
    for (let at = 0; at <= words.length; at++) {
      if (at < words.length && words[at] !== ';') continue;
      if (statementChanges(words.slice(from, at), isStatement)) return true;
      from = at + 1;
    }
    return false;
  });
}

const textsOf = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(textsOf) : value && typeof value === 'object' ? textsOf(Object.values(value)) : [];

/** Whether the arguments of a tool whose name says that it reads tell it to change something. `words`: the words of its name. */
export function argumentsChange(words: readonly string[], input: unknown): boolean {
  if (!input || typeof input !== 'object') return false;
  const isSearch = words.some(word => SEARCH_WORDS.has(word));
  return Object.entries(input).some(([name, value]) => {
    if (METHOD_ARGUMENT.test(name)) return typeof value === 'string' && CHANGING_METHOD.test(value);
    const isStatement = STATEMENT_ARGUMENT.test(name);
    if (!isStatement && (isSearch || !QUERY_ARGUMENT.test(name))) return false;
    return textsOf(value).some(text => changesByStatement(text, isStatement));
  });
}
