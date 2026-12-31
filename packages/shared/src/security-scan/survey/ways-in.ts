/**
 * Where something from outside comes into a program (SCN-2): the routes of the usual frameworks, messages, uploads, command lines. A search for
 * weaknesses begins at these places and follows the data from there. By patterns, line by line: a hit is a place to begin at, no proof of anything,
 * and what no pattern knows is still found from its dangerous places (dangerous.ts).
 */
import type { SurveyLanguage } from './languages.ts'

export const WAY_KINDS = ['http', 'socket', 'message', 'page', 'command', 'cloud'] as const
/** `message`: a queue, a schedule, another program. `page`: what a browser hands to a script. `cloud`: a function that a cloud service calls. */
export type WayKind = (typeof WAY_KINDS)[number]

export interface WayIn {
  line: number
  how: WayKind
  /** `GET /orders/:id`, or the first signs of the line when there is no address. */
  name: string
}

interface WayRule {
  how: WayKind
  pattern: RegExp
  /** From the match: the method and the address. */
  name?: (m: RegExpExecArray) => string
}

const upper = (m: string | undefined): string => (m ?? '').toUpperCase()
const route = (method: number, path: number) => (m: RegExpExecArray): string => `${upper(m[method])} ${m[path] ?? ''}`.trim()

const TYPESCRIPT: WayRule[] = [
  { how: 'http', pattern: /\bcreateRoute\(\s*\{/ },
  { how: 'http', pattern: /(?<![\w$.])(?!axios\b|http\b|https\b|client\b|request\b|fetch\b|cy\b|page\b|mock\w*\b|nock\b)([\w$]+(?:\.[\w$]+)?)\.(get|post|put|patch|delete|all|head|options|route)\(\s*(['"`])(\/[^'"`]*|\*)\3/i, name: route(2, 4) },
  { how: 'http', pattern: /@(Get|Post|Put|Patch|Delete|All|Sse)\(\s*(?:['"`]([^'"`]*)['"`])?/, name: route(1, 2) },
  { how: 'http', pattern: /^\s*export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/, name: (m) => upper(m[1]) },
  { how: 'http', pattern: /^\s*['"]use server['"]/ },
  { how: 'http', pattern: /\bmethod\s*:\s*['"](GET|POST|PUT|PATCH|DELETE)['"]\s*,\s*(?:url|path|handler)\s*:\s*(?:['"`]([^'"`]*)['"`])?/, name: route(1, 2) },
  { how: 'http', pattern: /\bcreateServer\s*\(\s*(?:async\s*)?(?:\(|function|[\w$]+\s*=>|\{)|\bBun\.serve\s*\(|\bDeno\.serve\s*\(/ },
  { how: 'http', pattern: /\.(?:query|mutation|subscription)\(\s*(?:async\s*)?\(\s*\{|@(Query|Mutation|Resolver)\(/ },
  { how: 'socket', pattern: /\bnew\s+(?:WebSocketServer|WebSocket\.Server)\b|\b(?:io|socket|ws|wss)\.on\(\s*['"`](?:connection|message|[\w:-]+)['"`]|@SubscribeMessage\(/ },
  { how: 'message', pattern: /\bnew\s+Worker\(\s*['"`]|\.(?:consume|process|subscribe)\(\s*['"`]|@(?:MessagePattern|EventPattern|Process|Cron)\(/ },
  { how: 'cloud', pattern: /\bexports?\.handler\s*=|^\s*export\s+(?:const|async\s+function|function)\s+handler\b|\bonRequest\(/ },
  { how: 'page', pattern: /\b(?:window\.)?location\.(?:hash|search|href)\b(?!\s*=)|addEventListener\(\s*['"`]message['"`]|\bdocument\.referrer\b/ },
  { how: 'command', pattern: /\bprocess\.argv\b|\bparseArgs\(|\bBun\.argv\b/ },
]
const PYTHON: WayRule[] = [
  { how: 'http', pattern: /^\s*@\w+(?:\.\w+)*\.(route|get|post|put|patch|delete|websocket|api_route)\(\s*(?:r|f)?['"]([^'"]*)['"]/, name: route(1, 2) },
  { how: 'http', pattern: /(?<![\w.])(?:re_)?path\(\s*r?['"]([^'"]*)['"]\s*,|(?<![\w.])url\(\s*r?['"]([^'"]*)['"]\s*,/, name: (m) => `/${m[1] ?? m[2] ?? ''}` },
  { how: 'http', pattern: /\badd_url_rule\(\s*['"]([^'"]*)['"]|\bweb\.(?:get|post|put|patch|delete)\(\s*['"]([^'"]*)['"]|\bRoute\(\s*['"]([^'"]*)['"]/, name: (m) => m[1] ?? m[2] ?? m[3] ?? '' },
  { how: 'http', pattern: /^\s*(?:async\s+)?def\s+(get|post|put|patch|delete|do_GET|do_POST|do_PUT|do_DELETE)\(\s*self\b/i, name: (m) => upper(m[1]?.replace(/^do_/i, '')) },
  { how: 'http', pattern: /^\s*(?:async\s+)?def\s+(\w+)\(\s*request\b/, name: (m) => m[1] ?? '' },
  { how: 'http', pattern: /^\s*@(?:api_view|action|require_http_methods)\(/ },
  { how: 'message', pattern: /^\s*@(?:shared_task|\w+\.task|\w+\.on_event|\w+\.agent)\b|\bbasic_consume\(|\bKafkaConsumer\(/ },
  { how: 'cloud', pattern: /^\s*def\s+(?:lambda_handler|handler)\(\s*event\b/ },
  { how: 'socket', pattern: /^\s*@\w+\.on\(\s*['"]/ },
  { how: 'command', pattern: /\bsys\.argv\b|\bArgumentParser\(|^\s*@click\.(?:command|argument)|^\s*@\w+\.command\(|(?<![\w.])input\(/ },
]
const JAVA: WayRule[] = [
  { how: 'http', pattern: /@(Get|Post|Put|Patch|Delete|Request)Mapping\b(?:\([^"]*"([^"]*)")?/, name: (m) => `${m[1] === 'Request' ? '' : upper(m[1])} ${m[2] ?? ''}`.trim() },
  { how: 'http', pattern: /^\s*@(GET|POST|PUT|PATCH|DELETE)\s*(?:\(|$)/, name: (m) => m[1] ?? '' },
  { how: 'http', pattern: /^\s*@Path\(\s*"([^"]*)"/, name: (m) => m[1] ?? '' },
  { how: 'http', pattern: /\bvoid\s+do(Get|Post|Put|Delete)\s*\(|\bvoid\s+service\s*\(\s*(?:final\s+)?HttpServletRequest/, name: (m) => upper(m[1]) },
  { how: 'http', pattern: /(?<![\w.])(?:get|post|put|patch|delete)\(\s*"(\/[^"]*)"/, name: (m) => m[1] ?? '' },
  { how: 'message', pattern: /^\s*@(?:KafkaListener|RabbitListener|JmsListener|SqsListener|Scheduled|EventListener)\b/ },
  { how: 'socket', pattern: /^\s*@(?:MessageMapping|OnMessage|ServerEndpoint)\b/ },
  { how: 'cloud', pattern: /\bimplements\s+RequestHandler</ },
  { how: 'command', pattern: /\bpublic\s+static\s+void\s+main\s*\(|\bfun\s+main\s*\(/ },
]
const CSHARP: WayRule[] = [
  { how: 'http', pattern: /\[Http(Get|Post|Put|Patch|Delete)(?:\(\s*"([^"]*)")?/, name: route(1, 2) },
  { how: 'http', pattern: /\.Map(Get|Post|Put|Patch|Delete|Methods)\(\s*"([^"]*)"/, name: route(1, 2) },
  { how: 'http', pattern: /\bpublic\s+(?:async\s+)?(?:virtual\s+)?[\w<>[\]?]+\s+On(Get|Post|Put|Delete)\w*\s*\(/, name: (m) => upper(m[1]) },
  { how: 'http', pattern: /\[Route\(\s*"([^"]*)"/, name: (m) => m[1] ?? '' },
  { how: 'http', pattern: /\bvoid\s+ProcessRequest\s*\(\s*HttpContext|\bRequest\.(?:QueryString|Form|Params|Cookies)\s*\[/ },
  { how: 'socket', pattern: /\.MapHub<|:\s*Hub(?:<|\b)/ },
  { how: 'message', pattern: /:\s*(?:IConsumer|IHandleMessages|INotificationHandler)<|\[(?:QueueTrigger|ServiceBusTrigger|TimerTrigger)/ },
  { how: 'cloud', pattern: /\[Function(?:Name)?\(/ },
  { how: 'command', pattern: /\bstatic\s+(?:async\s+)?(?:void|int|Task(?:<int>)?)\s+Main\s*\(/ },
]
const GO: WayRule[] = [
  { how: 'http', pattern: /\.(?:HandleFunc|Handle)\(\s*["`]([^"`]*)["`]/, name: (m) => m[1] ?? '' },
  { how: 'http', pattern: /\.(GET|POST|PUT|PATCH|DELETE|Any|Get|Post|Put|Patch|Delete)\(\s*["`](\/[^"`]*|)["`]\s*,/, name: route(1, 2) },
  { how: 'http', pattern: /^func\s+(?:\([^)]*\)\s*)?(\w+)\(\s*\w+\s+http\.ResponseWriter\b/, name: (m) => m[1] ?? '' },
  { how: 'socket', pattern: /\bupgrader\.Upgrade\(|\bwebsocket\.Accept\(|\bnet\.Listen\(/ },
  { how: 'message', pattern: /\bRegister\w+Server\(|\.(?:Consume|Subscribe|ReadMessage)\(/ },
  { how: 'cloud', pattern: /\blambda\.Start\(/ },
  { how: 'command', pattern: /\bos\.Args\b|\bflag\.(?:Parse|String|Int|Bool)\w*\(|&cobra\.Command\{/ },
]
const PHP: WayRule[] = [
  { how: 'http', pattern: /\bRoute::(get|post|put|patch|delete|any|match)\(\s*(?:\[[^\]]*\]\s*,\s*)?['"]([^'"]*)['"]/, name: route(1, 2) },
  { how: 'http', pattern: /(?:#\[|@)Route\(\s*(?:path:\s*)?['"]([^'"]*)['"]/, name: (m) => m[1] ?? '' },
  { how: 'http', pattern: /\$(?:app|router|group|r)->(get|post|put|patch|delete|any|map)\(\s*(?:\[[^\]]*\]\s*,\s*)?['"]([^'"]*)['"]/, name: route(1, 2) },
  { how: 'http', pattern: /\$_(?:GET|POST|REQUEST|COOKIE|FILES)\b|\bfilter_input\(|\bphp:\/\/input\b/ },
  { how: 'http', pattern: /\badd_action\(\s*['"]wp_ajax_\w+|\bregister_rest_route\(/ },
  { how: 'message', pattern: /\bimplements\s+ShouldQueue\b|\bbasic_consume\(/ },
  { how: 'command', pattern: /\$argv\b|\bgetopt\(|\bextends\s+Command\b/ },
]
const RULES: Readonly<Record<SurveyLanguage, readonly WayRule[]>> = { typescript: TYPESCRIPT, python: PYTHON, java: JAVA, csharp: CSHARP, go: GO, php: PHP }

const LINE_MAX_CHARS = 600
const NAME_MAX_CHARS = 120
const COMMENT = /^\s*(?:\/\/|\/?\*(?!\/)|<!--)/
const PYTHON_COMMENT = /^\s*#/
export const isCommentLine = (line: string, language: SurveyLanguage | 'page'): boolean => (language === 'python' ? PYTHON_COMMENT.test(line) : COMMENT.test(line) || (language === 'php' && /^\s*#(?!\[)/.test(line)))

const short = (text: string): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= NAME_MAX_CHARS ? one : `${[...one].slice(0, NAME_MAX_CHARS - 1).join('')}…`
}

/** The ways into a file, one for each line at most. */
export function waysIn(lines: readonly string[], language: SurveyLanguage, max = 200): WayIn[] {
  const found: WayIn[] = []
  const rules = RULES[language]
  for (let i = 0; i < lines.length && found.length < max; i++) {
    const text = lines[i]!.slice(0, LINE_MAX_CHARS)
    if (isCommentLine(text, language)) continue
    for (const { how, pattern, name } of rules) {
      const m = pattern.exec(text)
      if (!m) continue
      found.push({ line: i + 1, how, name: short(name?.(m) || text) })
      break
    }
  }
  return found
}
