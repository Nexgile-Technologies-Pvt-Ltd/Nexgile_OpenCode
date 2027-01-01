/**
 * Where work grows with the data, or makes others wait (SCN-5, the search for slow places): a question to the database or a call in a loop, a loop in a loop, a list
 * that is loaded whole, a call that nobody else gets past. By patterns, line by line, with the loops that are open around each line.
 */
import type { SurveyLanguage } from './languages.ts'
import { Blocks, LINE_MAX_CHARS, type Mark, Marks } from './marks.ts'
import { isCommentLine } from './ways-in.ts'

type Rules = Readonly<Record<SurveyLanguage | 'other', RegExp>>

/** A line that begins a loop, or hands each entry of a list to something. */
const LOOPS: Rules = {
  typescript: /\b(?:for|while)\s*(?:await\s*)?\(|\.(?:forEach|map|flatMap|filter|reduce|reduceRight|some|every|find|findIndex|sort|toSorted)\(\s*(?:async\b|\(|[\w$]+\s*=>|function\b)|\{#each\b|\bv-for\b|\*ngFor\b/,
  python: /^\s*(?:async\s+)?(?:for|while)\b.*:|[[({,=][^\]})]{0,300}\bfor\s[\w, ()]{1,200}\sin\b/,
  java: /\b(?:for|while)\s*\(|\.(?:forEach|map|flatMap|filter|peek|mapToObj|mapToInt|anyMatch|allMatch|noneMatch|associateWith|sortedBy)\s*[({]/,
  csharp: /\b(?:for|foreach|while)\s*\(|\.(?:Select|SelectMany|Where|ForEach|Any|All|First|FirstOrDefault|OrderBy|Sum)\(\s*(?:async\s*)?\(?\w+\)?\s*=>/,
  go: /^\s*for\b/,
  php: /\b(?:for|foreach|while)\s*\(|\barray_(?:map|filter|walk|reduce)\s*\(|->(?:map|each|filter|transform)\s*\(|@foreach\b/,
  other: /^\s*(?:for|while|foreach|loop|until)\b|\.(?:each|map|for_each|iter)\b/,
}

/** By who is asked (`orderRepository.findById`), by what is called on it, or by the statement itself. */
const QUERY =
  /\b(?:\w*[Rr]epo(?:sitory|sitories|s)?|\w*[Dd]ao|\w*[Mm]apper|prisma|knex|sequelize|mongoose|db|DB|conn|connection|cursor|cur|session|tx|trx|pool|em|entityManager|jdbcTemplate|_?context|_db|sql)\b(?:\.\w+|->\w+)*(?:\.|->|::)\w+\s*[(<]|\bsql(?:<[^>]*>)?`|\.objects\.\w+\(|\.(?:findUnique|findFirst|findMany|findOne|findOneBy|findById|findByPk|findAll|aggregate|countDocuments|fetchone|fetchall|executeQuery|queryForObject|queryForList|QueryRow|QueryContext|ExecContext|FirstOrDefaultAsync|SingleOrDefaultAsync|ToListAsync|SaveChanges(?:Async)?|save_all|refresh_from_db)\s*[(<]|\b[A-Z]\w+::(?:find|where|first|all)\s*\(|["'`]\s*(?:select\s.{0,200}?\sfrom\s|insert\s+into\s|update\s+\w+\s+set\s|delete\s+from\s)/
const CALL =
  /(?<![\w.$])fetch\s*\(|\baxios\b|\b(?:requests|httpx)\.\w+\s*\(|\b(?:rest(?:Template|Client)|webClient|httpClient|HttpClient|_?client|http)\.\w+\s*(?:<[^>]*>)?\s*\(|\bcurl_exec\s*\(|\bHttp::\w+\(|\burlopen\s*\(|\b(?:readFile|writeFile|readdir|stat|access)(?:Sync)?\s*\(|\bBun\.file\(|\bfile_get_contents\s*\(|(?<![\w.])open\s*\(|\bFiles\.\w+\s*\(|\bFile\.\w+\s*\(|\bos\.(?:ReadFile|Open|Stat)\s*\(|\bexec\w*\s*\(|\bsendMail\s*\(|\.send(?:Async)?\s*\(/
/** Goes through a list again, or copies all of it. */
const AGAIN =
  /\.(?:includes|indexOf|lastIndexOf|find|findIndex|filter|some|every|concat|splice|unshift|shift|sort|toSorted|Contains|contains|IndexOf|Any|First|FirstOrDefault|Where|Count|count|index|remove|insert|anyMatch|removeAt|retainAll)\s*[({]|\bin_array\s*\(|\barray_(?:search|merge|unique|shift|unshift|diff|intersect)\s*\(|\bslices\.(?:Contains|Index|Sort)\w*\(|\b(?:not\s+)?in\s+\w+(?:_list|s)\b|\[\s*\.\.\.\w+|\{\s*\.\.\.\w+|\bsorted\s*\(|\bstrings\.Contains\(/
const HEAVY =
  /\bnew\s+(?:RegExp|Intl\.\w+|ObjectMapper|Gson|SimpleDateFormat|HttpClient|SqlConnection|XmlSerializer|Regex)\s*\(|\bre\.compile\s*\(|\bPattern\.compile\s*\(|\bregexp\.MustCompile\s*\(|\bJSON\.(?:parse|stringify)\s*\(|\bjson\.(?:loads|dumps)\s*\(|\bstructuredClone\s*\(|\b(?:copy\.)?deepcopy\s*\(|\bcloneDeep\s*\(|\btoLocale(?:Date|Time)?String\s*\(|\b(?:bcrypt|pbkdf2|scrypt|argon2)\w*[.(]|\bjson_(?:decode|encode)\s*\(|\.(?:connect|open|getConnection)\s*\(/

/** A list that comes whole: no limit stands in the same line. */
const WHOLE_LIST =
  /\.(?:findAll|find_all|fetchall|fetchAll|toArray|ToList|ToListAsync|readlines|ReadAllLines|readAllLines)\s*(?:<[^>]*>)?\(\s*\)|\.objects\.all\(\)|\.findMany\(\s*(?:\)|\{\s*(?:\}|$))|\.find\(\s*(?:\{\s*\})?\s*\)|\b[A-Z]\w+::all\(\)|\.(?:select|query)\([^)]*\)\.all\(\)|(?:["'`]|^)\s*select\s+(?!.*\b(?:limit|top|fetch\s+first|count\s*\(|max\s*\(|sum\s*\())[^;]*\bfrom\b(?!.*\bwhere\b.*\bid\s*=)/i
const WHOLE_TABLE = /\blike\s+['"]?%|\bilike\s+['"]?%|\border\s+by\s+(?:random|rand|newid)\s*\(|\boffset\s+[$:?@\w{]|\bwhere\s+(?:lower|upper|date|cast|coalesce|substr\w*)\s*\(|\bcount\s*\(\s*\*\s*\)|\$regex\b|__icontains\b|\bselect\s+distinct\b/i

/** While this works, nobody else gets on. */
const BLOCKS: Rules = {
  typescript: /(?<!\w)\w*(?:read|write|exec|spawn|pbkdf2|scrypt|gzip|deflate|random|exists|stat|readdir|append|unlink|copy|mk)\w*Sync\s*\(|\bAtomics\.wait\(/,
  python: /\btime\.sleep\s*\(|\bwith\s+\w*lock\w*\s*:|\.acquire\s*\(/i,
  java: /\bThread\.sleep\s*\(|\bsynchronized\b|\.(?:get|join|block)\(\s*\)(?=\s*;)|\.lock\(\)|\brunBlocking\b/,
  csharp: /\.Result\b(?!s)|\.Wait\(\s*\)|\bGetAwaiter\(\)\.GetResult\(\)|\bThread\.Sleep\s*\(|\block\s*\(/,
  go: /\btime\.Sleep\s*\(|\.Lock\(\)/,
  php: /(?<![\w>:])u?sleep\s*\(|\bflock\s*\(|\blockForUpdate\s*\(/,
  other: /\bsleep\s*\(|\bfor\s+update\b/i,
}
const LOCKS = /\bfor\s+update\b|\block\s+table\b|\bpg_advisory_(?:xact_)?lock\b/i

/** Names of routines that ask the database or call somebody, by what stands in them: a loop that calls one of them is marked too. */
function askers(lines: readonly string[], routineAt: ReadonlyArray<string | null>): Map<string, string> {
  const found = new Map<string, string>()
  const blocks = new Blocks()
  const names: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!.slice(0, LINE_MAX_CHARS)
    const name = routineAt[i] ?? null
    names.length = blocks.next(text, name !== null)
    if (name !== null) names.push(name)
    const kind = QUERY.test(text) ? 'query_in_loop' : CALL.test(text) ? 'call_in_loop' : null
    if (kind) for (const around of names) if (found.get(around) !== 'query_in_loop') found.set(around, kind)
  }
  return found
}

/** What a loop does in its own line: `rows.map((r) => db.one(r.id))`, `for (…) db.one(…)`, `[db.one(r) for r in rows]`. */
function bodyInLine(text: string, at: number): string {
  const arrow = /=>|(?<=[\w)]\s)->|\bfunction\b|\blambda\b/.exec(text.slice(at))
  if (arrow) return text.slice(at + arrow.index + 2)
  const each = /\sfor\s[\w, ()]+\sin\s/.exec(text)
  if (each && /[[({]/.test(text.slice(0, each.index))) return text.slice(0, each.index)
  const from = /^\W*(?:for|foreach|while)\s*(?:await\s*)?\(/.exec(text.slice(at))
  if (!from) return ''
  let [i, depth] = [at + from[0].length, 1]
  for (; i < text.length && depth > 0; i++) depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0
  return text.slice(i)
}

export function slowPlaces(lines: readonly string[], language: SurveyLanguage | 'page' | null, routineAt: ReadonlyArray<string | null>, max = 200): Mark[] {
  const marks = new Marks(max)
  const own = language === 'page' || language === null ? 'other' : language
  const [loop, block] = [LOOPS[own], BLOCKS[own]]
  const loops = new Blocks()
  const asks = askers(lines, routineAt)
  const calls = asks.size === 0 ? null : new RegExp(`(?<![\\w$])(${[...asks.keys()].filter((name) => name.length > 2).slice(0, 500).map((name) => name.replace(/[$?!]/g, '\\$&')).join('|') || '(?!)'})\\s*\\(`, 'g')
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!.slice(0, LINE_MAX_CHARS)
    if (text.trim() === '' || (own !== 'other' && isCommentLine(text, own))) continue
    const loopAt = loop.exec(text)
    const around = loops.next(text, loopAt !== null)
    const at = i + 1
    const within = around > 0 ? text : loopAt ? bodyInLine(text, loopAt.index) : ''
    if (within.trim() !== '') {
      if (QUERY.test(within)) marks.add(at, 'query_in_loop')
      else if (CALL.test(within)) marks.add(at, 'call_in_loop')
      if (calls && routineAt[i] === null) for (const [, name] of within.matchAll(calls)) marks.add(at, asks.get(name!)!)
      if ((around > 0 && loopAt) || AGAIN.test(within)) marks.add(at, 'work_in_loop')
      if (HEAVY.test(within)) marks.add(at, 'repeated_work')
    }
    if (WHOLE_LIST.test(text)) marks.add(at, 'large_answer')
    if (WHOLE_TABLE.test(text)) marks.add(at, 'whole_table_read')
    if (block.test(text) || LOCKS.test(text)) marks.add(at, 'blocking_work')
  }
  return marks.found
}
