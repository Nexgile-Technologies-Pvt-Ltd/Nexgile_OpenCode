/**
 * The one table of file types (CIX-1): for each extension or file name, its language, what it is for, and who can read
 * it: the code index (`index`, this folder) and the code graph engine (`graph`, the engine's own name of the language,
 * `packages/code-graph`). `file-rules.ts` makes the index's list from it, so a type is added here and nowhere else.
 *
 * - A type the index does not read stays in the table with `index: false` when the graph reads it: the index then counts
 *   it as `unknown_type`, and the agent can still ask the graph about it.
 * - `__tests__/file-types.test.ts` compares `graph` with the engine's own list both ways, so an engine update that adds
 *   or drops a type fails there until this table says the same.
 * - What is known not to be text (pictures, fonts, archives, compiled files) is not a type: `file-rules.ts` lists it.
 *
 * Browser-safe and free of Node imports.
 */

/** What a file of the type is for. */
export type FileGroup = 'source' | 'page' | 'data' | 'build' | 'document'

export interface FileType {
  /** The language or format as people write it. */
  language: string
  group: FileGroup
  /** Lower case, without the dot. */
  extensions: readonly string[]
  /** Whole file names, lower case (files with no extension, or whose extension says something else). */
  names?: readonly string[]
  /** Endings of two parts, lower case, without the first dot, for a last part that alone says nothing (`app.src`). */
  endings?: readonly string[]
  /** The code index reads it. */
  index: boolean
  /** The code graph engine reads it, under this name of the engine's; absent when it does not. */
  graph?: string
  /** The engine does not know these endings by itself: the graph's build tells it (`graphEndings`). */
  graphTold?: true
  /** Only the names in such a file are read, not what its code does (CIX-6): the page and the agent's tools say so. */
  namesOnly?: true
}

export const FILE_TYPES: readonly FileType[] = [
  // ── source ────────────────────────────────────────────────────────────────
  { language: 'TypeScript', group: 'source', extensions: ['ts', 'mts', 'cts'], index: true, graph: 'typescript' },
  { language: 'TypeScript', group: 'source', extensions: ['tsx'], index: true, graph: 'tsx' },
  { language: 'JavaScript', group: 'source', extensions: ['js', 'mjs', 'cjs'], index: true, graph: 'javascript' },
  { language: 'JavaScript', group: 'source', extensions: ['jsx'], index: true, graph: 'jsx' },
  { language: 'SAP HANA JavaScript', group: 'source', extensions: ['xsjs', 'xsjslib'], index: false, graph: 'javascript' },
  { language: 'ArkTS', group: 'source', extensions: ['ets'], index: false, graph: 'arkts' },
  { language: 'Vue', group: 'page', extensions: ['vue'], index: true, graph: 'vue' },
  { language: 'Svelte', group: 'page', extensions: ['svelte'], index: true, graph: 'svelte' },
  { language: 'Astro', group: 'page', extensions: ['astro'], index: true, graph: 'astro' },
  { language: 'Python', group: 'source', extensions: ['py'], index: true, graph: 'python' },
  { language: 'Python', group: 'source', extensions: ['pyi'], index: true },
  { language: 'Python', group: 'source', extensions: ['pyw'], index: false, graph: 'python' },
  { language: 'Go', group: 'source', extensions: ['go'], index: true, graph: 'go' },
  { language: 'Rust', group: 'source', extensions: ['rs'], index: true, graph: 'rust' },
  { language: 'Java', group: 'source', extensions: ['java'], index: true, graph: 'java' },
  { language: 'Kotlin', group: 'source', extensions: ['kt', 'kts'], index: true, graph: 'kotlin' },
  { language: 'C#', group: 'source', extensions: ['cs'], index: true, graph: 'csharp' },
  { language: 'Visual Basic', group: 'source', extensions: ['vb'], index: true, graph: 'vbnet' },
  { language: 'Visual Basic 6', group: 'source', extensions: ['bas', 'frm', 'ctl'], index: true, graph: 'vb6' },
  { language: 'Visual Basic 6', group: 'source', extensions: ['vbp'], index: false, graph: 'vb6' },
  // both languages end their classes so: what is in the file says which it is (`languageOfClass`, platform-code.ts)
  { language: 'Apex or Visual Basic 6', group: 'source', extensions: ['cls'], index: true, graph: 'vb6' },
  { language: 'F#', group: 'source', extensions: ['fs', 'fsx'], index: true },
  { language: 'Swift', group: 'source', extensions: ['swift'], index: true, graph: 'swift' },
  { language: 'Scala', group: 'source', extensions: ['scala'], index: true, graph: 'scala' },
  { language: 'Scala', group: 'source', extensions: ['sc'], index: false, graph: 'scala' },
  // The policies of Open Policy Agent: who may do what is written there, and nowhere else
  { language: 'Rego', group: 'source', extensions: ['rego'], index: true },
  { language: 'Dart', group: 'source', extensions: ['dart'], index: true, graph: 'dart' },
  { language: 'Groovy', group: 'source', extensions: ['groovy'], index: true, graph: 'groovy' },
  { language: 'Groovy', group: 'source', extensions: ['gvy'], index: false, graph: 'groovy' },
  { language: 'Ruby', group: 'source', extensions: ['rb', 'rake'], index: true, graph: 'ruby' },
  { language: 'PHP', group: 'source', extensions: ['php'], index: true, graph: 'php' },
  // Drupal keeps a module's hooks and its schema under these endings. Other programs use them too (a package's list of
  // files, a desktop's theme): the runner reads such a file only when it begins as PHP does (`isPhpFile`, symbols.ts)
  { language: 'PHP', group: 'source', extensions: ['module', 'install', 'theme'], index: true, graph: 'php' },
  { language: 'C', group: 'source', extensions: ['c'], index: true, graph: 'c' },
  // both languages end their headers so, and a file's name does not say which it is
  { language: 'C or C++ header', group: 'source', extensions: ['h'], index: true, graph: 'c' },
  { language: 'C with embedded SQL', group: 'source', extensions: ['sqc'], index: false, graph: 'c' },
  { language: 'C++', group: 'source', extensions: ['cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx'], index: true, graph: 'cpp' },
  { language: 'C++', group: 'source', extensions: ['h++', 'c++', 'inl', 'ipp', 'tcc', 'tpp', 'metal', 'cu', 'cuh', 'sqx'], index: false, graph: 'cpp' },
  { language: 'Objective-C', group: 'source', extensions: ['m', 'mm'], index: true, graph: 'objc' },
  { language: 'Lua', group: 'source', extensions: ['lua'], index: true, graph: 'lua' },
  { language: 'Luau', group: 'source', extensions: ['luau'], index: false, graph: 'luau' },
  { language: 'Perl', group: 'source', extensions: ['pl', 'pm'], index: true, graph: 'perl' },
  { language: 'Perl test', group: 'source', extensions: ['t'], index: false, graph: 'perl' },
  { language: 'R', group: 'source', extensions: ['r'], index: true, graph: 'r' },
  { language: 'Julia', group: 'source', extensions: ['jl'], index: true },
  { language: 'Elixir', group: 'source', extensions: ['ex', 'exs'], index: true, graph: 'elixir' },
  { language: 'Erlang', group: 'source', extensions: ['erl', 'hrl', 'escript'], index: true, graph: 'erlang' },
  // What an application is made of: what it needs, which processes it registers and its defaults
  { language: 'Erlang application', group: 'source', extensions: [], endings: ['app.src', 'app.src.script'], index: true },
  { language: 'Clojure', group: 'source', extensions: ['clj', 'cljs'], index: true },
  { language: 'Elm', group: 'source', extensions: ['elm'], index: true },
  { language: 'Haskell', group: 'source', extensions: ['hs'], index: true },
  { language: 'OCaml', group: 'source', extensions: ['ml', 'mli'], index: true },
  { language: 'Zig', group: 'source', extensions: ['zig'], index: true, graph: 'zig' },
  { language: 'Nim', group: 'source', extensions: ['nim'], index: true },
  { language: 'V or Verilog', group: 'source', extensions: ['v'], index: true },
  { language: 'Solidity', group: 'source', extensions: ['sol'], index: true, graph: 'solidity' },
  { language: 'Shell', group: 'source', extensions: ['sh', 'bash'], index: true, graph: 'bash' },
  { language: 'Shell', group: 'source', extensions: ['zsh', 'fish'], index: true },
  { language: 'PowerShell', group: 'source', extensions: ['ps1', 'psm1'], index: true, graph: 'powershell' },
  { language: 'PowerShell', group: 'source', extensions: ['psd1'], index: false, graph: 'powershell' },
  { language: 'Windows batch', group: 'source', extensions: ['bat', 'cmd'], index: true },
  { language: 'Pascal and Delphi', group: 'source', extensions: ['pas', 'dpr', 'dpk', 'lpr'], index: true, graph: 'pascal' },
  // Puppet writes what a server is made of under the same ending
  { language: 'Pascal and Delphi', group: 'source', extensions: ['pp'], index: false, graph: 'pascal' },
  // The windows of Delphi and Lazarus: their parts, what each event calls, and the queries behind them
  { language: 'Delphi form', group: 'page', extensions: ['dfm', 'fmx', 'lfm', 'xfm'], index: true, graph: 'pascal' },
  // Mainframes and IBM i (mainframe-code.ts). A member of a library has no ending: its content says what it is. So it does
  // of the endings that others use too: `.prc` can be JCL, `.inc` PL/I, `.mac` anybody's, `.dds` a picture, and `.s` the
  // assembler of any machine
  { language: 'COBOL', group: 'source', extensions: ['cbl', 'cob', 'cobol', 'cpy'], index: true, graph: 'cobol' },
  { language: 'JCL', group: 'source', extensions: ['jcl'], index: true, graph: 'jcl' },
  { language: 'PL/I', group: 'source', extensions: ['pli', 'pl1'], index: true, graph: 'pli' },
  { language: 'RPG', group: 'source', extensions: ['rpg', 'rpgle', 'sqlrpgle', 'rpgleinc'], index: true, graph: 'rpg' },
  { language: 'RPG', group: 'source', extensions: ['rpginc'], index: true, graph: 'rpg', graphTold: true },
  { language: 'IBM i CL', group: 'source', extensions: ['clle', 'clp'], index: true },
  // The scripts of a mainframe: what installs a system, prepares its jobs and changes many members at once
  { language: 'REXX', group: 'source', extensions: ['rexx', 'rex'], index: true },
  // What a service program offers to others: the names of its procedures, and nothing else
  { language: 'IBM i binder language', group: 'source', extensions: ['bnd', 'binder'], index: true },
  { language: 'Assembler', group: 'source', extensions: ['asm', 'hlasm', 'mac'], index: true, namesOnly: true },
  { language: 'BMS', group: 'source', extensions: ['bms'], index: true },
  { language: 'Include file', group: 'source', extensions: ['inc'], index: true, graph: 'php' },
  { language: 'ABAP', group: 'source', extensions: ['abap'], index: true, graph: 'abap' },
  { language: 'ABAP CDS', group: 'source', extensions: ['asddls', 'asdcls', 'asbdef', 'srvdsrv'], index: true },
  { language: 'Apex', group: 'source', extensions: ['apex', 'trigger'], index: true, graph: 'apex' },
  // Rules that people draw or fill in as tables (readers/): the index shows them in words. BPMN and DMN are kept as `.xml`
  // too, and Drools' tables in workbooks: the runner says of those whether they are any (`readRules`)
  { language: 'BPMN', group: 'source', extensions: ['bpmn', 'bpmn2'], index: true },
  { language: 'DMN', group: 'source', extensions: ['dmn'], index: true },
  { language: 'Drools', group: 'source', extensions: ['drl', 'dslr'], index: true },
  // How a figure is computed (readers/, CIX-10): loads, reports, statistics and notebooks. Their outputs are never read
  { language: 'SSIS', group: 'source', extensions: ['dtsx'], index: true },
  { language: 'SSRS', group: 'source', extensions: ['rdl', 'rdlc'], index: true },
  { language: 'SAS', group: 'source', extensions: ['sas'], index: true },
  { language: 'Jupyter', group: 'source', extensions: ['ipynb'], index: true },
  { language: 'Thrift', group: 'source', extensions: ['thrift'], index: false, graph: 'thrift' },
  { language: 'Protocol Buffers', group: 'source', extensions: ['proto'], index: true, graph: 'protobuf' },
  // The messages of a standard (S1AP, LDAP, X.509), and what a device says over SNMP
  { language: 'ASN.1', group: 'source', extensions: ['asn1', 'asn', 'mib'], index: true },
  { language: 'GraphQL', group: 'source', extensions: ['graphql', 'gql', 'graphqls', 'gqls'], index: true },
  // ── pages ─────────────────────────────────────────────────────────────────
  { language: 'HTML', group: 'page', extensions: ['html', 'htm'], index: true, graph: 'html' },
  { language: 'HTML template', group: 'page', extensions: ['tmpl', 'gohtml'], index: false, graph: 'html' },
  { language: 'JSP', group: 'page', extensions: ['jsp', 'jspx', 'jspf', 'tag', 'tagx', 'tagf'], index: true },
  // The pages of Grails
  { language: 'GSP', group: 'page', extensions: ['gsp'], index: true },
  { language: 'JSP tag library', group: 'page', extensions: ['tld'], index: true },
  { language: 'Facelets', group: 'page', extensions: ['xhtml'], index: true },
  { language: 'FreeMarker', group: 'page', extensions: ['ftl', 'ftlh', 'ftlx'], index: true, graph: 'html' },
  // `.vm` is a template only when it reads as one (`isVelocity`, template-symbols.ts): the runner says so
  { language: 'Velocity', group: 'page', extensions: ['vm', 'vtl'], index: true },
  { language: 'ERB', group: 'page', extensions: ['erb'], index: true, graph: 'html' },
  { language: 'EJS', group: 'page', extensions: ['ejs'], index: true, graph: 'html' },
  { language: 'Haml', group: 'page', extensions: ['haml'], index: true },
  { language: 'Slim', group: 'page', extensions: ['slim'], index: true },
  { language: 'Pug', group: 'page', extensions: ['pug'], index: true },
  { language: 'Handlebars', group: 'page', extensions: ['hbs', 'handlebars'], index: true, graph: 'html' },
  { language: 'Mustache', group: 'page', extensions: ['mustache'], index: true, graph: 'html' },
  { language: 'Jinja', group: 'page', extensions: ['j2', 'jinja', 'jinja2', 'njk'], index: true, graph: 'html' },
  { language: 'Twig', group: 'page', extensions: ['twig'], index: true, graph: 'twig' },
  { language: 'Liquid', group: 'page', extensions: ['liquid'], index: true, graph: 'liquid' },
  { language: 'ASP.NET Web Forms', group: 'page', extensions: ['aspx', 'ascx', 'master', 'asax', 'ashx', 'asmx', 'svc'], index: true },
  { language: 'Razor', group: 'page', extensions: ['cshtml', 'razor'], index: true, graph: 'razor' },
  { language: 'Razor', group: 'page', extensions: ['vbhtml'], index: true },
  { language: 'XAML', group: 'page', extensions: ['xaml'], index: true },
  { language: 'ColdFusion', group: 'page', extensions: ['cfm', 'cfc'], index: true, graph: 'cfml' },
  { language: 'ColdFusion script', group: 'source', extensions: ['cfs'], index: false, graph: 'cfscript' },
  // Other programs use these endings too: the runner says of each file whether it is one (`isPlatformFile`, platform-code.ts)
  { language: 'Visualforce', group: 'page', extensions: ['page', 'component'], index: true, graph: 'visualforce' },
  { language: 'Aura', group: 'page', extensions: ['cmp', 'evt', 'intf'], index: true, graph: 'aura' },
  { language: 'Aura', group: 'page', extensions: ['app'], index: true },
  { language: 'CSS', group: 'page', extensions: ['css', 'scss', 'sass', 'less'], index: true },
  { language: 'SVG', group: 'page', extensions: ['svg'], index: true },
  // ── data ──────────────────────────────────────────────────────────────────
  { language: 'SQL', group: 'data', extensions: ['sql'], index: true, graph: 'sql' },
  { language: 'SQL', group: 'data', extensions: ['ddl'], index: true, graph: 'sql' },
  // Exports of Oracle's tools (views, data changes, tables, synonyms) and the files of other databases. The engine's
  // reader of PL/SQL takes them all, and says of a routine which tables it writes where its reader of SQL does not
  { language: 'SQL', group: 'data', extensions: ['vw', 'dml', 'tab', 'syn', 'psql', 'pgsql', 'tsql', 'db2', 'hql'], index: true, graph: 'plsql', graphTold: true },
  { language: 'PL/SQL', group: 'data', extensions: ['pks', 'pkb', 'pck', 'pls', 'plb', 'prc', 'fnc', 'trg', 'tps', 'tpb'], index: true, graph: 'plsql' },
  { language: 'PL/SQL', group: 'data', extensions: ['pkg', 'typ'], index: true, graph: 'plsql', graphTold: true },
  { language: 'Prisma', group: 'data', extensions: ['prisma'], index: true },
  { language: 'XML', group: 'data', extensions: ['xml'], index: true, graph: 'xml' },
  { language: 'XML Schema', group: 'data', extensions: ['xsd'], index: true },
  { language: 'JSON', group: 'data', extensions: ['json', 'jsonc', 'json5'], index: true },
  { language: 'YAML', group: 'data', extensions: ['yaml', 'yml'], index: true, graph: 'yaml' },
  { language: 'TOML', group: 'data', extensions: ['toml'], index: true },
  { language: 'Settings file', group: 'data', extensions: ['ini', 'cfg', 'conf', 'cnf', 'env'], index: true },
  { language: '.NET settings', group: 'data', extensions: ['config', 'settings'], index: true },
  { language: '.NET resources', group: 'data', extensions: ['resx'], index: true },
  { language: 'Entity Framework model', group: 'data', extensions: ['edmx'], index: true },
  { language: 'Java properties', group: 'data', extensions: ['properties'], index: true, graph: 'properties' },
  // Which classes Spring starts by itself (`spring.factories`, `….AutoConfiguration.imports`) and which ones the client of AWS runs
  // around each call: nothing in the code names these classes. The files of `META-INF/services` say the same without an
  // extension (`file-rules.ts`)
  { language: 'Java registration', group: 'data', extensions: ['factories', 'imports'], names: ['execution.interceptors'], index: true },
  {
    language: 'Salesforce metadata',
    group: 'data',
    extensions: [
      'object', 'flow', 'workflow', 'approvalprocess', 'assignmentrules', 'escalationrules', 'autoresponserules', 'duplicaterule',
      'matchingrule', 'sharingrules', 'custompermission', 'globalvalueset', 'labels',
    ],
    index: true,
    graph: 'sfmeta',
  },
  {
    language: 'Salesforce metadata',
    group: 'data',
    extensions: ['permissionset', 'permissionsetgroup', 'mutingpermissionset', 'profile', 'standardvalueset', 'restrictionrule', 'entitlementprocess'],
    index: true,
  },
  // no rule is in these (`isMetadataWithoutRules`, metadata-symbols.ts)
  {
    language: 'Salesforce metadata',
    group: 'data',
    extensions: ['flexipage', 'quickaction', 'layout', 'email', 'queue', 'namedcredential', 'externalcredential', 'pathassistant'],
    index: false,
    graph: 'sfmeta',
  },
  // ── build and infrastructure ──────────────────────────────────────────────
  { language: 'Gradle', group: 'build', extensions: ['gradle'], index: true, graph: 'groovy' },
  // `Directory.Packages.props` holds the version of every package of a system, `Directory.Build.props` what every project shares
  { language: '.NET project', group: 'build', extensions: ['csproj', 'vbproj', 'fsproj', 'sqlproj', 'props', 'targets', 'sln', 'slnx', 'slnf'], index: true },
  { language: 'CMake', group: 'build', extensions: ['cmake'], names: ['cmakelists.txt'], index: true },
  { language: 'Make', group: 'build', extensions: ['mk'], names: ['makefile', 'justfile'], index: true },
  // `lz4.BUILD` describes a library from elsewhere; `meson.build` and NAnt's files end so too
  { language: 'Bazel', group: 'build', extensions: ['bazel', 'bzl', 'build'], names: ['build', 'workspace'], index: true },
  { language: 'Go module', group: 'build', extensions: [], names: ['go.mod', 'go.work'], index: true },
  { language: 'sbt', group: 'build', extensions: ['sbt'], index: true },
  { language: 'Dockerfile', group: 'build', extensions: ['dockerfile'], names: ['dockerfile', 'containerfile'], index: true },
  { language: 'systemd unit', group: 'build', extensions: ['service', 'timer', 'socket'], index: true },
  // Helm's, Smarty's, and files that a script fills in when it installs something
  { language: 'Text template', group: 'build', extensions: ['tpl', 'template'], index: true },
  { language: 'Terraform', group: 'build', extensions: ['tf'], index: true, graph: 'terraform' },
  { language: 'Terraform', group: 'build', extensions: ['tfvars', 'tofu'], index: false, graph: 'terraform' },
  { language: 'HCL', group: 'build', extensions: ['hcl'], index: true },
  { language: 'Nix', group: 'build', extensions: ['nix'], index: true, graph: 'nix' },
  { language: 'Ruby build file', group: 'build', extensions: [], names: ['rakefile', 'gemfile', 'vagrantfile', 'brewfile'], index: true },
  { language: 'Jenkins pipeline', group: 'build', extensions: [], names: ['jenkinsfile'], index: true },
  { language: 'Procfile', group: 'build', extensions: [], names: ['procfile'], index: true },
  // ── documents ─────────────────────────────────────────────────────────────
  { language: 'Markdown', group: 'document', extensions: ['md', 'mdx', 'markdown'], index: true },
  { language: 'reStructuredText', group: 'document', extensions: ['rst'], index: true },
  { language: 'AsciiDoc', group: 'document', extensions: ['adoc'], index: true },
  { language: 'Org', group: 'document', extensions: ['org'], index: true },
  { language: 'LaTeX', group: 'document', extensions: ['tex'], index: true },
  { language: 'Text', group: 'document', extensions: ['txt'], names: ['readme', 'license'], index: true },
]

const BY_EXTENSION = new Map<string, FileType>()
const BY_NAME = new Map<string, FileType>()
const BY_ENDING = FILE_TYPES.flatMap(type => (type.endings ?? []).map(ending => [`.${ending}`, type] as const))
for (const type of FILE_TYPES) {
  for (const e of type.extensions) BY_EXTENSION.set(e, type)
  for (const n of type.names ?? []) BY_NAME.set(n, type)
}

/** The endings the graph's build tells the engine, each with its dot and the engine's name of the language. */
export function graphEndings(): Record<string, string> {
  return Object.fromEntries(FILE_TYPES.filter(t => t.graph && t.graphTold).flatMap(t => t.extensions.map(e => [`.${e}`, t.graph!] as const)))
}

/**
 * A build file with what it is for behind its name: `Dockerfile.mme`, `Makefile.am`, `Jenkinsfile.release`. Only names that no
 * other kind of file has: `build.xyz` and `license.xyz` say nothing.
 */
const NAMED_FOR_RE = /^(dockerfile|containerfile|makefile|jenkinsfile|vagrantfile|procfile)\../

/**
 * The type of a file by its base name in lower case and its extension (`fileExtension`); undefined when the table has none.
 * Its whole name counts first, then an ending of two parts, then the extension, then a name with something behind it.
 */
export function fileTypeOf(base: string, extension: string): FileType | undefined {
  return BY_NAME.get(base) ?? BY_ENDING.find(([ending]) => base.endsWith(ending))?.[1] ?? BY_EXTENSION.get(extension) ?? BY_NAME.get(NAMED_FOR_RE.exec(base)?.[1] ?? '')
}
