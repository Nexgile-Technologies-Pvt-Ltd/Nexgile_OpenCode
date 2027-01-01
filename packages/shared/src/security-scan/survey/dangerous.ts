/**
 * Places where data from outside does harm when nobody checked it, and settings that are weak by themselves (SCN-2). A place to look at, no
 * finding: most of them are used rightly, and only an agent that followed the way to it says whether this one is not.
 *
 * The patterns are wide on purpose. What they miss is still read on the way from an input; what they find too much costs one look.
 */
import type { WeaknessKind } from '../weakness-kinds.ts'
import { CREDENTIAL_CODE_RULES } from '../credential-rules.ts'
import type { SurveyLanguage } from './languages.ts'
import { isCommentLine } from './ways-in.ts'

export interface DangerousPlace {
  line: number
  kind: WeaknessKind
}

type Rule = readonly [kind: WeaknessKind, pattern: RegExp]

const SQL_WORDS = String.raw`(?:select\s.{0,200}?\sfrom\s|insert\s+into\s|update\s+[\w."\x60[\]]+\s+set\s|delete\s+from\s|\border\s+by\s|\bwhere\s)`

/** In every language. */
const ANY: Rule[] = [
  // a statement that is put together: something is put into the text, or goes on after it
  ['sql_injection', new RegExp(String.raw`${SQL_WORDS}[^\n]*(?:\$\{|\$[A-Za-z_]|\{\$|\{\w|["'\x60]\s*(?:\+|\.|%|\|\|)|%[svd]|#\{)`, 'i')],
  ['sql_injection', new RegExp(String.raw`(?:f|\$@?|@\$)["'][^\n]*${SQL_WORDS}[^\n]*\{`, 'i')],
  ['insecure_connection', /\brejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED|\bverify\s*=\s*False\b|\bInsecureSkipVerify\s*:\s*true|CURLOPT_SSL_VERIFY(?:PEER|HOST)\s*,\s*(?:false|0)|ServerCertificate(?:Custom)?Validation|checkServerTrusted|ALLOW_ALL_HOSTNAME|NoopHostnameVerifier|_create_unverified_context/i],
  ['weak_cryptography', /(?<![a-z])(?:md5|sha-?1|des|3des|tripledes|rc4|rc2|blowfish|ecb)(?![a-z])/i],
  ['insecure_setting', /Access-Control-Allow-Origin|\bcors\s*\(|allow_origins|AllowAnyOrigin|@CrossOrigin|\bdebug\s*[:=]\s*true\b|httpOnly\s*:\s*false|0o?777\b/i],
  ['weak_sign_in', /\b(?:jwt|jsonwebtoken|jose)\b.*\b(?:decode|verify|parse)|\balgorithms?\s*[:=]\s*\[?\s*['"]none['"]|verify_signature["']?\s*:\s*False|ParseUnverified|setAllowedClockSkew|\bpassword\w*\s*(?:===?|!==?|\.equals\()/i],
]

const TYPESCRIPT: Rule[] = [
  ['command_injection', /(?<![\w.$])(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|fork)\s*\(|\bchild_process\b.*\.(?:exec|spawn)|\bexeca\w*\s*\(|\bshell\s*:\s*true|\bBun\.spawn/],
  ['code_injection', /(?<![\w.$])eval\s*\(|\bnew\s+Function\s*\(|\bvm\.(?:run|Script|compile)|\bsetTimeout\s*\(\s*['"`]/],
  ['sql_injection', /\$queryRawUnsafe|\$executeRawUnsafe|\b(?:knex|sequelize|db|trx|sql)\.(?:raw|unsafe|literal)\s*\(|\.whereRaw\s*\(|\.orderByRaw\s*\(|\$where\b/],
  ['sql_injection', /\.(?:find|findOne|findOneAndUpdate|updateOne|deleteOne|countDocuments)\(\s*(?:req\.|ctx\.|body\b|query\b|\{[^}]*(?:req\.|ctx\.|body\.|query\.))/],
  ['path_traversal', /\b(?:readFile|writeFile|appendFile|createReadStream|createWriteStream|unlink|rm|rmdir|readdir|rename|copyFile|open)(?:Sync)?\s*\(|\.(?:sendFile|download)\s*\(|\bBun\.file\s*\(|\bpath\.(?:join|resolve)\s*\([^)]*(?:req|params|query|body|name|file)/],
  ['request_forgery', /(?<![\w.$])fetch\s*\(\s*(?!['"])|\baxios(?:\.\w+)?\s*\(\s*(?!['"])|\b(?:got|request|needle|superagent)(?:\.\w+)?\s*\(\s*(?!['"])|\bhttps?\.(?:get|request)\s*\(\s*(?!['"])/],
  ['cross_site_scripting', /\.innerHTML\s*\+?=(?!=)|\.outerHTML\s*=(?!=)|\binsertAdjacentHTML\s*\(|\bdangerouslySetInnerHTML\b|\bdocument\.write|\bv-html\b|\{@html\b|\bbypassSecurityTrust|<%-|\bres\.send\(\s*[`'"]\s*</],
  ['unsafe_deserialization', /\bunserialize\s*\(|\bnode-serialize\b|\byaml\.load\s*\(|\bv8\.deserialize\s*\(/],
  ['xml_entities', /\bnoent\s*:\s*true|\blibxml/],
  ['open_redirect', /\.redirect\s*\(\s*(?!\d+\s*,\s*['"`]\/|['"`]\/)|\blocation(?:\.href)?\s*=\s*(?!['"])|['"]Location['"]\s*[:,]/],
  ['unsafe_upload', /\bmulter\s*\(|\bformidable\b|\breq\.files?\b|\bbusboy\b/],
  ['prototype_pollution', /\b(?:merge|extend|defaultsDeep|deepMerge|setValue|set)\s*\([^)]*(?:req\.|body|JSON\.parse)|\[\s*(?:key|k|prop|name|path\[)[^\]]*\]\s*=|Object\.assign\([^)]*(?:req\.|body)|\.\.\.(?:req\.body|body|input)\b/],
  ['weak_cryptography', /\bMath\.random\s*\(|\bcreateCipher\s*\(|\bcreateHash\s*\(|\bpbkdf2(?:Sync)?\s*\(/],
  ['resource_exhaustion', /\bnew\s+RegExp\s*\(\s*(?!['"/])/],
  ['race_condition', /^(?:export\s+)?(?:const|let)\s+\w+\s*(?::[^=]+)?=\s*new\s+(?:Map|Set|WeakMap|LRUCache)\b|^(?:export\s+)?let\s+\w+\s*(?::[^=]+)?=\s*(?:0|\{\}|\[\]|false|null)\s*;?\s*$/],
  ['data_exposed', /\b(?:res|c|ctx|reply)\.(?:json|send|status\([^)]*\)\.(?:json|send))\([^)]*(?:err|error|e)\.(?:stack|message)|console\.\w+\([^)]*(?:password|token|secret|req\.body|headers)/i],
  ['cross_site_request', /\bsameSite\s*:\s*['"]?none/i],
]
const PYTHON: Rule[] = [
  ['command_injection', /\bos\.(?:system|popen|exec\w*|spawn\w*)\s*\(|\bsubprocess\.\w+\s*\(|\bshell\s*=\s*True|\bcommands\.getoutput/],
  ['code_injection', /(?<![\w.])(?:eval|exec|compile)\s*\(|\brender_template_string\s*\(|\bTemplate\s*\(\s*(?!['"])|\b__import__\s*\(|\bimportlib\.import_module\s*\(/],
  ['sql_injection', /\.(?:execute|executemany|raw|extra)\s*\(\s*(?:f['"]|['"][^'"]*['"]\s*(?:%|\+|\.format)|\w+\s*\)|\w+\s*%)|\btext\s*\(\s*f['"]/],
  ['path_traversal', /(?<![\w.])open\s*\(\s*(?!['"])|\bsend_file\s*\(|\bsend_from_directory\s*\(|\bos\.path\.join\s*\(|\bshutil\.\w+\s*\(|\bos\.(?:remove|unlink|rename|listdir)\s*\(|\bextractall\s*\(|\bFileResponse\s*\(|\bPath\s*\(\s*(?!['"])/],
  ['request_forgery', /\b(?:requests|httpx|session|aiohttp)\.(?:get|post|put|patch|delete|head|request|stream)\s*\(\s*(?!['"])|\burlopen\s*\(|\burlretrieve\s*\(/],
  ['cross_site_scripting', /\bmark_safe\s*\(|\|\s*safe\b|\bMarkup\s*\(|\bautoescape\s*=?\s*(?:False|false|off)|\bHttpResponse\s*\(\s*f?['"]\s*</],
  ['unsafe_deserialization', /\bpickle\.loads?\s*\(|\bcPickle\b|\bmarshal\.loads?\s*\(|\bshelve\.open\s*\(|\byaml\.(?:load|unsafe_load|full_load)\s*\(|\bjsonpickle\b|\bdill\.loads?\b|\btorch\.load\s*\(|\bjoblib\.load\s*\(/],
  ['xml_entities', /\betree\.(?:parse|fromstring|XMLParser)\s*\(|\bminidom\.parse|\bxml\.sax\b|\bresolve_entities\s*=\s*True/],
  ['open_redirect', /\b(?:redirect|HttpResponseRedirect|RedirectResponse)\s*\(\s*(?!['"]|url_for|reverse)/],
  ['unsafe_upload', /\brequest\.(?:files|FILES)\b|\bUploadFile\b/],
  ['prototype_pollution', /\bsetattr\s*\(|\*\*(?:request|data|body|payload|kwargs)\b|\b__dict__\.update\s*\(/],
  ['weak_cryptography', /\brandom\.(?:random|randint|choice|choices|getrandbits|randrange)\s*\(|\bhashlib\.\w+\s*\(|\bMODE_(?:ECB|CBC)\b/],
  ['resource_exhaustion', /\bre\.(?:compile|match|search|fullmatch|sub)\s*\(\s*(?!r?['"])/],
  ['race_condition', /^\w+\s*(?::\s*[\w[\], ]+)?=\s*(?:\{\}|\[\]|set\(\)|dict\(\)|defaultdict\(|0)\s*$|\bos\.path\.exists\s*\(/],
  ['data_exposed', /\btraceback\.format_exc\s*\(|\bstr\(\s*(?:e|err|exc|error)\s*\)|\b(?:print|log(?:ger|ging)?\.\w+)\([^)]*(?:password|token|secret)/i],
  ['cross_site_request', /\bcsrf_exempt\b|\bWTF_CSRF_ENABLED\s*=\s*False/],
  ['insecure_setting', /\bALLOWED_HOSTS\s*=\s*\[\s*['"]\*|\bapp\.run\([^)]*debug\s*=\s*True|\bDEBUG\s*=\s*True/],
]
const JAVA: Rule[] = [
  ['command_injection', /\bRuntime\.getRuntime\(\)\.exec\s*\(|\bnew\s+ProcessBuilder\s*\(/],
  ['code_injection', /\bScriptEngine\b|\.eval\s*\(|\bSpelExpressionParser\b|\bparseExpression\s*\(|\bOgnl\b|\bGroovyShell\b|\bClass\.forName\s*\(\s*(?!")/],
  ['sql_injection', /\b(?:createStatement|createQuery|createNativeQuery|prepareStatement|executeQuery|executeUpdate|jdbcTemplate\.\w+|queryForObject|queryForList)\s*\((?:[^)"]*\w\s*[),]|\s*"[^"]*"\s*\+|\s*String\.format)/],
  ['path_traversal', /\bnew\s+(?:File|FileInputStream|FileOutputStream|FileReader|FileWriter|RandomAccessFile)\s*\(|\bPaths\.get\s*\(|\bPath\.of\s*\(|\bFiles\.\w+\s*\(|\bgetResourceAsStream\s*\(\s*(?!")|\bZipEntry\b/],
  ['request_forgery', /\bnew\s+URL\s*\(\s*(?!")|\bURI\.create\s*\(\s*(?!")|\bRestTemplate\b.*\.\w+\s*\(|\bWebClient\b|\bHttpClient\b|\.openConnection\s*\(|\brestTemplate\.\w+\s*\(\s*(?!")/],
  ['cross_site_scripting', /\bth:utext\b|\bgetWriter\(\)\.(?:print|write|append)|<%=|\bescapeXml\s*=\s*"false"|\bHtmlUtils\b/],
  ['unsafe_deserialization', /\bObjectInputStream\b|\.readObject\s*\(|\bXMLDecoder\b|\bXStream\b|\benableDefaultTyping\b|\bactivateDefaultTyping\b|\bnew\s+Yaml\s*\(\s*\)|\bSerializationUtils\.deserialize/],
  ['xml_entities', /\bDocumentBuilderFactory\b|\bSAXParserFactory\b|\bXMLInputFactory\b|\bSAXReader\b|\bSAXBuilder\b|\bTransformerFactory\b|\bXMLReader\b/],
  ['open_redirect', /\.sendRedirect\s*\(\s*(?!")|["']redirect:["']\s*\+|\bnew\s+RedirectView\s*\(\s*(?!")/],
  ['unsafe_upload', /\bMultipartFile\b|\.transferTo\s*\(|\bgetPart\s*\(/],
  ['prototype_pollution', /\bBeanUtils\.(?:copyProperties|populate)\s*\(|@ModelAttribute\b/],
  ['weak_cryptography', /\bnew\s+Random\s*\(|\bMath\.random\s*\(|\bMessageDigest\.getInstance\s*\(|\bCipher\.getInstance\s*\(|\bNoOpPasswordEncoder\b|\bIvParameterSpec\s*\(/],
  ['race_condition', /\b(?:private|public|protected)?\s*static\s+(?!final\s+(?:String|int|long|Logger))[\w<>, ]*(?:Map|List|Set|int|long|Integer|Long|SimpleDateFormat)\b/],
  ['data_exposed', /\.printStackTrace\s*\(|\be(?:x|rr)?\.getMessage\s*\(\)|\blog(?:ger)?\.\w+\([^)]*(?:password|token|secret)/i],
  ['insecure_setting', /\.csrf\([^)]*disable|\.csrf\(\)\.disable|\bpermitAll\s*\(|\bWebSecurityConfigurer|\bmanagement\.endpoints/],
]
const CSHARP: Rule[] = [
  ['command_injection', /\bProcess\.Start\s*\(|\bProcessStartInfo\b/],
  ['code_injection', /\bCSharpScript\b|\bCompileAssemblyFromSource\b|\bActivator\.CreateInstance\s*\(|\bAssembly\.Load/],
  ['sql_injection', /\bFromSqlRaw\s*\(|\bExecuteSqlRaw(?:Async)?\s*\(|\bSqlQueryRaw\b|\bnew\s+\w*(?:Sql|Npgsql|MySql|Sqlite|OleDb)Command\s*\(|\bCommandText\s*=|\.(?:Query|Execute)\w*\s*(?:<[^>]*>)?\(\s*\$"/],
  ['path_traversal', /\bPath\.Combine\s*\(|\bFile\.\w+\s*\(|\bPhysicalFile\s*\(|\bnew\s+FileStream\s*\(|\bDirectory\.\w+\s*\(|\bExtractToFile\s*\(|\bServer\.MapPath\s*\(/],
  ['request_forgery', /\bHttpClient\b|\.Get(?:Async|StringAsync|StreamAsync|ByteArrayAsync)\s*\(\s*(?!")|\bWebRequest\.Create\s*\(|\bnew\s+WebClient\b/],
  ['cross_site_scripting', /\bHtml\.Raw\s*\(|\bMarkupString\b|\bHtmlString\s*\(|\bResponse\.Write\s*\(|\bContent\(\s*\$?"\s*</],
  ['unsafe_deserialization', /\bBinaryFormatter\b|\bNetDataContractSerializer\b|\bLosFormatter\b|\bSoapFormatter\b|\bTypeNameHandling\.(?!None)|\bJavaScriptSerializer\b/],
  ['xml_entities', /\bXmlDocument\b|\bXmlTextReader\b|\bDtdProcessing\.Parse\b|\bXmlResolver\b|\bXmlReaderSettings\b/],
  ['open_redirect', /(?<!Local)\bRedirect(?:Permanent)?\s*\(\s*(?!")|\bResponse\.Redirect\s*\(\s*(?!")/],
  ['unsafe_upload', /\bIFormFile\b|\.SaveAs\s*\(|\bCopyTo(?:Async)?\s*\(/],
  ['prototype_pollution', /\bTryUpdateModelAsync\b|\bUpdateModel\s*\(|\.CurrentValues\.SetValues\s*\(/],
  ['weak_cryptography', /\bnew\s+Random\s*\(|\bRandom\.Shared\b|\b(?:MD5|SHA1|DES|TripleDES|RC2)\b(?:\.Create|CryptoServiceProvider)?|\bCipherMode\.ECB\b/],
  ['race_condition', /\bstatic\s+(?!readonly\s+(?:string|int|ILogger))(?=([\w<>, ]*?(?:Dictionary|List|HashSet|int|long|decimal)\b))\1[^(]*[=;]/],
  ['data_exposed', /\bex(?:ception)?\.(?:ToString\(\)|StackTrace|Message)|\bUseDeveloperExceptionPage\b|\b_?log(?:ger)?\.\w+\([^)]*(?:password|token|secret)/i],
  ['missing_access_check', /\[AllowAnonymous\]/],
  ['cross_site_request', /\bIgnoreAntiforgeryToken\b/],
]
const GO: Rule[] = [
  ['command_injection', /\bexec\.Command(?:Context)?\s*\(/],
  ['code_injection', /\bplugin\.Open\s*\(|\btemplate\.New\([^)]*\)\.Parse\s*\(\s*(?!["`])/],
  ['sql_injection', /\.(?:Query|QueryRow|Exec|Raw|Where|Order)(?:Context)?\s*\([^)]*(?:fmt\.Sprintf|["`]\s*\+)|\bfmt\.Sprintf\s*\(\s*["`]\s*(?:select|insert|update|delete)\b/i],
  ['path_traversal', /\bos\.(?:Open|OpenFile|ReadFile|WriteFile|Create|Remove|RemoveAll|Rename|MkdirAll)\s*\(|\bioutil\.(?:ReadFile|WriteFile)\s*\(|\bhttp\.ServeFile\s*\(|\bfilepath\.Join\s*\(|\bzip\.OpenReader\s*\(|\btar\.NewReader\s*\(/],
  ['request_forgery', /\bhttp\.(?:Get|Post|Head|PostForm|NewRequest(?:WithContext)?)\s*\(\s*(?!["`])|\bnet\.Dial\w*\s*\(/],
  ['cross_site_scripting', /\btemplate\.(?:HTML|JS|URL|HTMLAttr)\s*\(|"text\/template"|\bfmt\.Fprintf?\s*\(\s*w\s*,/],
  ['unsafe_deserialization', /\bgob\.NewDecoder\s*\(|\byaml\.Unmarshal\s*\(/],
  ['open_redirect', /\bhttp\.Redirect\s*\(|\.Redirect\s*\(/],
  ['unsafe_upload', /\.FormFile\s*\(|\.MultipartForm\b|\.SaveUploadedFile\s*\(/],
  ['weak_cryptography', /"math\/rand(?:\/v2)?"|\brand\.(?:Int|Intn|Read|Seed)\s*\(|\b(?:md5|sha1|des|rc4)\.New/],
  ['race_condition', /^var\s+\w+\s*(?:=\s*)?(?:make\()?map\[|\bgo\s+func\s*\(|^\s*(?:var\s+)?\w+\s*=\s*make\(map\[/],
  ['resource_exhaustion', /\b(?:io|ioutil)\.ReadAll\s*\(\s*r\.Body|\bmake\(\[\]\w+,\s*(?!\d)/],
  ['data_exposed', /\bhttp\.Error\s*\(\s*w\s*,\s*err\.Error\(\)|\blog\.\w+\([^)]*(?:password|token|secret)/i],
  ['weak_sign_in', /\bsubtle\b|\bcookie\b.*\bSecure\b|\bHttpOnly\s*:\s*false/i],
]
const PHP: Rule[] = [
  ['command_injection', /(?<![\w>:])(?:exec|shell_exec|system|passthru|popen|proc_open|pcntl_exec)\s*\(|`[^`]*\$/],
  ['code_injection', /(?<![\w>:])(?:eval|assert|create_function)\s*\(|\bpreg_replace\s*\(\s*['"][^'"]*\/e|\bcall_user_func\w*\s*\(|\$\w+\s*\(\s*\$_/],
  ['path_traversal', /\b(?:include|require)(?:_once)?\b[^;'"$]{0,200}\$|\b(?:file_get_contents|file_put_contents|fopen|readfile|unlink|file|copy|rename|scandir|glob)\s*\(\s*(?!['"][^$]*['"]\s*\))|\bextractTo\s*\(/],
  ['sql_injection', /\b(?:mysqli?_query|pg_query|sqlite_query)\s*\(|->(?:query|exec|whereRaw|selectRaw|orderByRaw|prepare)\s*\(\s*(?:"[^"]*\$|[^)"']*\.|\$)|\bDB::(?:raw|select|statement|unprepared)\s*\(/],
  ['request_forgery', /\bcurl_(?:init|setopt)\s*\(|\bfsockopen\s*\(|\bHttp::(?:get|post)\s*\(\s*(?!['"])|->request\s*\(\s*['"]\w+['"]\s*,\s*\$/],
  ['cross_site_scripting', /\b(?:echo|print|printf)\b[^;]*\$(?!\w*->?e\()|<\?=\s*(?!htmlspecialchars|e\()|\{!!/],
  ['unsafe_deserialization', /\bunserialize\s*\(|phar:\/\//],
  ['xml_entities', /\bsimplexml_load_\w+\s*\(|\bDOMDocument\b|\blibxml_disable_entity_loader\s*\(\s*false|\bLIBXML_NOENT\b/],
  ['open_redirect', /\bheader\s*\(\s*['"]Location:|\bredirect\s*\(\s*\$/i],
  ['unsafe_upload', /\bmove_uploaded_file\s*\(|\$_FILES\b|->store(?:As)?\s*\(/],
  ['prototype_pollution', /\bextract\s*\(|\bparse_str\s*\(|\$\$\w+|::create\(\s*\$request->all\(\)|\$guarded\s*=\s*\[\s*\]|->fill\(\s*\$request->all\(\)/],
  ['weak_cryptography', /\b(?:rand|mt_rand|uniqid|lcg_value)\s*\(|\b(?:md5|sha1|crypt)\s*\(|\bmcrypt_/],
  ['weak_sign_in', /\bstrcmp\s*\(|(?:password|token|hash)\w*\s*==\s*\$|\$\w*(?:password|token|hash)\w*\s*(?:[)\]]\s*)?==(?!=)/i],
  ['data_exposed', /\b(?:phpinfo|var_dump|print_r|debug_backtrace)\s*\(|\bdisplay_errors\b|->getTraceAsString\s*\(|->getMessage\s*\(/],
]
const PAGE: Rule[] = [
  ['cross_site_scripting', /\|\s*(?:safe|raw)\b|\bautoescape\s+(?:false|off)|\{\{\{|<%-|\{!!|\bth:utext\b|\?no_esc|\bv-html\b|\.innerHTML\s*=/],
  ['cross_site_request', /<form\b[^>]*\bmethod\s*=\s*["']?post/i],
]

const RULES: Readonly<Record<SurveyLanguage | 'page', readonly Rule[]>> = {
  typescript: [...ANY, ...TYPESCRIPT], python: [...ANY, ...PYTHON], java: [...ANY, ...JAVA], csharp: [...ANY, ...CSHARP], go: [...ANY, ...GO], php: [...ANY, ...PHP], page: PAGE,
}

const LINE_MAX_CHARS = 1_000

/** The dangerous places of a file: each kind once in a line. A language of its own patterns, or null for those that every language has. */
export function dangerousPlaces(lines: readonly string[], language: SurveyLanguage | 'page' | null, max = 300): DangerousPlace[] {
  const rules = language === null ? ANY : RULES[language]
  const found: DangerousPlace[] = []
  for (let i = 0; i < lines.length && found.length < max; i++) {
    const text = lines[i]!.slice(0, LINE_MAX_CHARS)
    if (text.trim() === '') continue
    const kinds = new Set<WeaknessKind>()
    // a key stands in a comment as well as anywhere else
    if (CREDENTIAL_CODE_RULES.some((rule) => rule.pattern.test(text))) kinds.add('secret_in_code')
    if (language === null || !isCommentLine(text, language)) for (const [kind, pattern] of rules) if (!kinds.has(kind) && pattern.test(text)) kinds.add(kind)
    for (const kind of kinds) found.push({ line: i + 1, kind })
  }
  return found
}
