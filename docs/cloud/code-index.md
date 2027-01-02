# Code index

Status: SAG-07 (#397). The runner side is in `apps/cloud-runner/src/code-index.ts` and
`packages/server-core/src/services/code-index/`; the platform side in `apps/platform-api/src/code-index/`.

Each cloud workspace keeps a search index of the default branch of every repository it checks out, so that platform
features (today: agent drafts of a spec's design) and `#codebase` in a cloud session can quote the project's real code. The platform can
keep an index of its own that answers without a workspace: [code-index-on-the-platform.md](code-index-on-the-platform.md).

## What is indexed

- The default branch of each repository the workspace checks out (PLT-07's `workspace_repositories`), in a checkout of
  its own on the workspace volume (`<workspace root>/.index/<owner>__<repo>`, detached, hooks off). No session works
  in that folder, so what an agent or a person changes in their working copy is not in the index. A search over the whole
  workspace does not enter it (`<workspace root>/.ignore` names it, with the code graph's and the releases' folders);
  neither does the local index behind `#codebase`, which follows a `.ignore` as the searches do. The editor's explorer
  does not show it.
- The same files the desktop's `#codebase` indexes (`walkIndexableFiles`): text files, without the folders and files
  Git ignores, binaries, lock files, and without the copied libraries and generated files someone committed
  ([its own code](#which-files-are-the-repositorys-own-code)). How many files of a repository are
  in it depends on the workspace's memory, 20,000 at least ([large repositories](#large-repositories)). The rules of one path (the folders always skipped, the
  text formats, the [size limit](#large-files)) are `@nexgile/shared/codebase-index/file-rules`, those of a whole repository
  `…/codebase-index/repository-rules`; Specs' code coverage (BRN-2,
  [design-documents.md](../specs/design-documents.md#code-coverage)) and the drift checks' list of files without a
  document use the same two, so they speak of the same files. The formats are one table, `FILE_TYPES` (`file-types.ts`): each with its extensions and names, its language, its
  group (source, page, data, build or document) and whether the index and the code graph read it. A test compares it
  with the code graph's own list. A new format is a row there.
- Every file has one answer (CIX-1, `classifyPath`): the index takes it, or it is left out for one reason
  ([what is left out](#what-is-left-out)).
- The index is lexical: words, identifiers split at camelCase and snake_case, and symbol names. Indexing never sends
  code anywhere, and no model is involved. How it takes words that are not English: [below](#code-in-other-languages).
- The files of a database (CIX-4): `.sql`; Oracle's packages, procedures, functions, triggers and types (`.pks`, `.pkb`,
  `.pck`, `.pkg`, `.prc`, `.fnc`, `.trg`, `.typ`, `.tps`, `.tpb`, `.pls`, `.plb`); views, tables, synonyms, definitions
  and data changes (`.vw`, `.tab`, `.syn`, `.ddl`, `.dml`); PostgreSQL, SQL Server, Db2 and Hive (`.psql`, `.pgsql`,
  `.tsql`, `.db2`, `.hql`). How they are read: [below](#packages-triggers-and-tables).
- An older .NET system (CIX-2): Visual Basic (`.vb`); Web Forms pages, controls, handlers and services (`.aspx`, `.ascx`,
  `.master`, `.asax`, `.ashx`, `.asmx`, `.svc`); Razor (`.cshtml`, `.vbhtml`, `.razor`); `.xaml`; settings (`.config`,
  `.settings`); texts (`.resx`); models (`.edmx`); projects and solutions (`.csproj`, `.vbproj`, `.fsproj`, `.sqlproj`,
  `.sln`, `.slnx`, `.slnf`) and what they share (`.props`, `.targets`: the version of every package stands in
  `Directory.Packages.props`). How they are read: [below](#net-pages-their-code-and-settings).
- Pages and templates (CIX-3): JSP and its tag files and libraries (`.jsp`, `.jspx`, `.jspf`, `.tag`, `.tagx`, `.tagf`,
  `.tld`); the pages of Grails (`.gsp`); Facelets (`.xhtml`); FreeMarker (`.ftl`, `.ftlh`, `.ftlx`); Velocity (`.vm`, `.vtl`); of Ruby `.erb`, `.haml`
  and `.slim`; of JavaScript `.ejs`, `.pug`, `.hbs`, `.handlebars`, `.mustache` and `.njk`; `.twig`, `.blade.php`, `.j2`,
  `.jinja`, `.jinja2` and `.liquid`; ColdFusion (`.cfm`, `.cfc`). How they are read:
  [below](#pages-and-templates-the-rules-in-them).
- The code and the configuration of two platforms (CIX-7). SAP: `.abap`, the sources of its data models (`.asddls`,
  `.asdcls`, `.asbdef`, `.srvdsrv`) and the `.xml` files that abapGit writes beside them. Salesforce: Apex (`.cls`, `.trigger`,
  `.apex`), Visualforce (`.page`, `.component`), Aura (`.cmp`, `.app`, `.evt`, `.intf`), and its metadata: every
  `-meta.xml` file that can hold a rule, and the same types in the older format (`.object`, `.flow`, `.profile`,
  `.permissionset` …). Visual Basic 6 (`.cls`, `.bas`, `.frm`, `.ctl`), whose classes end as Apex's do. How they are
  read: [below](#sap-and-salesforce-the-rules-in-the-configuration).
- Processes and decision tables (CIX-8): BPMN (`.bpmn`, `.bpmn2`), DMN (`.dmn`), `.xml` files that hold either; rules of
  Drools (`.drl`, `.dslr`) and its decision tables in Excel (`.xlsx`, `.csv`). How they are read:
  [below](#processes-and-decision-tables-in-words).
- What computes a figure (CIX-10): load packages of SSIS (`.dtsx`), reports of SSRS (`.rdl`, `.rdlc`), programs of SAS (`.sas`) and
  notebooks of Jupyter (`.ipynb`). How they are read: [below](#loads-reports-programs-of-sas-and-notebooks-in-words).
- What was set up on the screens of a platform and exported (DBR-9): ServiceNow (`.xml`), Power Platform (a solution, `.zip`)
  and the contents of SAP's tables (`.tabu.json`). How they are read: [below](#exports-of-platforms-in-words).
- The policies of Open Policy Agent (`.rego`), where a system says who may do what: a package, a rule and a function are found
  by their names, a rule of several bodies once. Scala's methods are found by `def`, its `case class` and `object` as classes.
  Drupal's PHP files that do not end in `.php` (`.module`, `.install`, `.theme`) are read as PHP when they begin with
  `<?php`: a hook is a function (#1272).
- Pascal, Delphi and Lazarus (`.pas`, `.dpr`, `.dpk`, `.lpr`) and their windows (`.dfm`, `.lfm`, `.fmx`, `.xfm`). A routine is
  where it is written out, not where a class or the first half of a unit announces it. Of a window the index knows the
  parts, the routine that each event calls, and the queries. `.pp` is not read: Puppet uses it too
  (`pascal-symbols.ts`).
- What builds, starts and describes a system beside its programs: Bazel (`.bazel`, `.bzl`, `.build`, `BUILD`, `WORKSPACE`), `go.mod`,
  the builds of Scala (`.sbt`), `Dockerfile` and `Makefile` also with something behind the name (`Dockerfile.mme`), systemd's units (`.service`, `.timer`,
  `.socket`), templates of Helm and of install scripts (`.tpl`, `.template`), an application of Erlang (`.app.src`), and the messages of
  a standard in ASN.1 (`.asn1`, `.asn`, `.mib`). A target of Bazel, a message of ASN.1 and a function of Erlang are found by their names.
- What starts the classes of a Java system that no code names: Spring's `spring.factories` and `….AutoConfiguration.imports`, the files
  of `META-INF/services`, and `execution.interceptors` of AWS's client. And the schema of a GraphQL API, `.graphqls` and `.gqls` as
  `.graphql`.
- Mainframes and IBM i (CIX-6): COBOL (`.cbl`, `.cob`, `.cobol`, `.cpy`), JCL (`.jcl`, and `.prc` when it holds a procedure of
  jobs), PL/I (`.pli`, `.pl1`, and `.inc` when it holds PL/I), RPG (`.rpg`, `.rpgle`, `.sqlrpgle`, `.rpgleinc`,
  `.rpginc`), CL (`.clle`, `.clp`), REXX (`.rexx`, `.rex`), the exports of a service program (`.bnd`, `.binder`), assembler (`.asm`, `.hlasm`, `.mac`), the maps of CICS screens (`.bms`), IBM i's file descriptions (`.dds`), and
  members of a library that have no extension. How they are read: [below](#mainframes-and-ibm-i).

### What is left out

| reason | which files |
|---|---|
| `unknown_type` | a type not in the table, counted by extension (`.xyz`); a file whose ending another program uses too: a `.vm` file that is no template of Velocity, a `.module`, `.install` or `.theme` file that is no PHP, a `.cls`, `.page`, `.component`, `.app` or `.profile` file that is none of [these](#sap-and-salesforce-the-rules-in-the-configuration); a notebook that is damaged, for [what its cells printed](#loads-reports-programs-of-sas-and-notebooks-in-words) cannot be told from their code; a damaged [export of a platform](#exports-of-platforms-in-words), for the names of persons in it cannot be told from the rest; a `.mac` file that is no assembler; a file without an extension whose text is not that of [a mainframe's member](#mainframes-and-ibm-i) |
| `dependency` | a folder of downloaded libraries (`node_modules`, `bower_components`, `Pods`, `.venv` …) or of copied ones (`vendor`, `third_party` … with a sign of it), counted by folder; what `.gitattributes` calls vendored |
| `generated` | a folder of generated or built files (`dist`, `generated`, `.next` …), generated files by their name (`*.pb.go`, `*.min.js`) or by their first lines (not the texts that people type in an editor of Eclipse, which signs their files), and what `.gitattributes` calls generated; code that Oracle encoded, under the label `wrapped` ([below](#packages-triggers-and-tables)) |
| `binary` | pictures, fonts, archives (but for a [solution of Power Platform](#exports-of-platforms-in-words)), office files and other known binary types, and a file whose bytes are not text ([character sets](#character-sets)) |
| `lock_file` | a package manager's lock file, Helm's `Chart.lock` among them |
| `too_large` | source code, a database's files, page templates, the metadata of Salesforce, processes and decision tables, loads, reports, programs of SAS, notebooks and exports of platforms over 4 MB; every other file over 512 KB ([large files](#large-files)); a file of which Git holds only the pointer, under the label `Git LFS` ([below](#files-kept-in-git-lfs)) |
| `ignored` | named by a `.gitignore` or `.nexgileignore`, a tool's own folder or settings (`.git`, `.idea`, `.nexgile` …), ignore files and keys, also as a template (`.env.erb`, `server.key.j2`); metadata of Salesforce that holds no rule, under the label `metadata` ([below](#sap-and-salesforce-the-rules-in-the-configuration)) |
| `setting` | in a folder the project leaves out (**Leave this folder out**) |
| `over_limit` | more than the index has room for ([large repositories](#large-repositories)) |

A file that is in the index as plain text only is not left out, and is said apart (CIX-8): a process or a decision table
that [cannot be read as what it is](#processes-and-decision-tables-in-words), and a load or a report that cannot. `leftOut.asText`
has those by their type (`BPMN`, `DMN`, `SSIS`, `SSRS`), with `files`; the index dialog, the coverage and the agent's tools say "1 file is searched as plain
text only, because it is damaged" beside the numbers above. Assembler is there too (`Assembler`, CIX-6), with a sentence of
its own: its files "are found by the names in them: what their code does is not read".

The first reason that holds counts, in the order folder, name, type, size, so the numbers of a repository add up to its
files. Symbolic links are no files, and a submodule is another repository ([below](#submodules)). The runner counts them from Git's own list of the commit after each
refresh, and the status has them as `leftOut`: `files`, and `groups` with a `reason`, a `label` (an extension or a
folder) and `files`, the most first, at most 40 rows; what does not fit is added up per reason (`label` null). Only
numbers, extensions and folder names leave the runner, never a file's path. `leftOut` is null until a runner that
counts has reported.

The index is kept in `<config folder>/code-index` on the workspace volume (RUN-04). It is deleted with the workspace.

### Large files

Large systems have files of 10,000 lines and more. A file of source code, of a database, of page templates or of Salesforce's
metadata, where one file can hold an object with all its rules, is read up to 4 MB (`SOURCE_FILE_MAX_BYTES`), every other file (data, settings, documents, builds) up to 512 KB
(`INDEXED_FILE_MAX_BYTES`): an export of 3 MB of JSON would only make the search worse (CIX-9). The group of a type in
`FILE_TYPES` decides, and the code coverage uses the same limits.

- **A hit is a routine, not the file.** A file is cut at its routines, and a routine of more than 80 lines into windows
  of 60 lines that overlap, each with its own lines.
- **They do not hold the index up.** The files over 512 KB are read last, one at a time, so a search of the others does not
  wait for them. After each 200 KB of such a file the runner takes a turn for everything else it does.
- **Links to a line** of such a file are checked like those of every other
  ([design documents](../specs/design-documents.md#checking-code-links)).

Measured on 2026-12-22 on one CPU with ten made-up files of 4 MB each (`very-large-files-memory.ts`): Java 1.8 s, PL/SQL
3.3 s and Visual Basic 13.7 s, whose reader joins lines and tracks its blocks. The memory held afterwards grew by 24 MB,
22 MB and 19 MB. A test holds it under 100 MB.

### Submodules

A submodule is a commit of another repository at a folder of this one. A clone leaves that folder empty, and an agent that
finds it empty says that the product has no such part. So the checkouts of a cloud workspace have the submodules' files, and
whatever is not read is named (RPO-11).

- **Read** is a submodule whose repository is connected to the workspace too: for an agent's workspace, to the project. The
  runner checks it out at the pinned commit, after each fetch of the checkout and in each thread's worktree, and follows
  submodules of submodules three levels down. The first 100 of a repository are read or named (`SUBMODULE_LIMITS`).
- **Its files belong to its own repository.** The index of a repository holds its own files; a submodule's are in the index
  of the repository that it is, so nothing is indexed or counted twice. `#codebase` in a session reads the session's folder on the
  disk, submodules included. Links to a file in a submodule count for its repository as well
  ([design documents](../specs/design-documents.md#links-into-submodules)).
- **Not read** has one of these states in the status (`submodules`: `path`, `repository`, `host`, `state`):

| `state` | what it means |
|---|---|
| `not_connected` | its repository is on the same host and nobody connected it; also when it was renamed and `.gitmodules` still has the old name |
| `other_host` | it is on another Git host |
| `refused` | the address in `.gitmodules` is no repository that can be connected: a path, a command, another protocol |
| `no_address` | `.gitmodules` does not name the folder |
| `too_deep` | it is more than three levels down |
| `commit_missing` | the repository no longer has the commit |
| `unavailable` | it could not be fetched this time: the token was refused, the host did not answer, or the disk is nearly full |

The Code index dialog and the Design page list them, and `get_code_index_status`, `get_code_coverage` and the instructions
of a chat and of an agent job name them, so that no answer calls such a folder empty.

**`.gitmodules` is text that whoever can push wrote.** `git submodule` is never run on it. The runner reads which repository
an address means, and fetches only from the clone address of a connected repository, with that connection's own token. A
user or a password in an address is dropped. An address of SSH only names the repository, which is fetched over HTTPS like every
other. How: [the runner's README](../../apps/cloud-runner/README.md#submodules-and-large-files).

### Files kept in Git LFS

Of a file kept in Git LFS, Git holds a pointer of three lines. The index reads no pointer: it counts the file under
`too_large` with the label `Git LFS`, so the status says "12 large files kept in Git LFS, not read" (RPO-11). The code coverage
knows them from `filter=lfs` in `.gitattributes`, or once a workspace has seen the pointer.

In a cloud workspace the agent can fetch one such file when it needs it, with its tool `fetch_large_file`: source and documents
by their name, up to 50 MB (`LARGE_FILE_MAX_BYTES`). The content comes from the large file storage of the repository's own
host with the connection's token, and is kept only when its size and its checksum are the pointer's. The file stays in that folder
and Git goes on seeing the pointer, so nothing of it is committed. Pictures, archives and other types are refused, with the reason.

**The switch.** While `specs.submodules` is off, submodules stay as empty folders, no large file is fetched, and no submodule
is named ([kill switches](../runbooks/kill-switches.md#specssubmodules)). Pointers are still counted as large files.

### Character sets

`decodeSource` (`packages/shared/src/codebase-index/charset.ts`, CIX-9) works out the character set of a file from its bytes. The first of
these that holds decides:

1. **A byte order mark** of UTF-8 or UTF-16.
2. **Zero bytes**: UTF-16 without a mark, as older tools of Microsoft write it, when they stand where Latin letters have
   them and the text makes sense. Any other file with a zero byte in its first 8 KB is `binary`.
3. **Valid UTF-8**, which nearly no text in another set is.
4. **The repository's code page**, where the project named one and the file reads as a text with it (below). A file that
   looks like EBCDIC without a page is `binary`.
5. **A guess**: UTF-8 with a few broken bytes; GB18030, which has every character of GBK and GB2312, when the bytes are its
   pairs and nearly all the characters that Chinese uses most; Shift JIS, when they are its pairs and make Japanese text; else
   Windows-1252, or ISO 8859-1 for a byte that Windows-1252 does not have. With too many control characters the file is
   `binary`.

A hit says when its file is not in UTF-8, so that whoever changes the file keeps its character set. The runner's
answer has it as `charset` (such as `Windows-1252`), `#codebase` as a sentence above the passage, and an agent job as an
attribute of the passage. The index changes no file.

**Mainframe files.** Source copied from a mainframe without conversion is in EBCDIC, which has a code page for each
country, and its bytes do not say which. So it is never guessed: a project names the page of a repository under **Mainframe
files** ([repository.md](../specs/repository.md#mainframe-files)), and the runner hears it with its list of repositories
(`codePage`), as it does the folder choices. The nineteen pages of `CODE_PAGES` are those of Europe and America, each with its
twin that has the euro sign. A file without line ends is cut into the 80 columns of a mainframe's records. A workspace a person opened takes the page when all projects of the repository that named one
named the same. Files in UTF-8 and with a byte order mark are read as before, so a repository may have both. `#codebase` in a
session reads the session's folder with the same page.

**The switch.** While `specs.code_files` is off, every file over 512 KB is left out and every file is read as UTF-8, as before.
The page a project named is kept. A runner hears the switch with its heartbeat and goes through its indexes again.

### Packages, triggers and tables

`packages/shared/src/codebase-index/sql-symbols.ts` reads the files of a database statement by statement, past comments,
texts (`q'[…]'` and `$$ … $$` too) and the free text of `PROMPT` and `REM`:

- **Symbols.** Packages, procedures and functions (also inside a package or type body), triggers, types, tables, views,
  indexes, sequences and synonyms, under their own name without quotes and schema. `editionable`, `or alter`, quoted
  names, `[brackets]`, statements over several lines and units without `create` (as `all_source` has them) are known. In
  a body, a procedure that is only announced is skipped: the index has the line it is defined at.
- **A trigger names its table**: it is shown as `employees_bi on employees`, and a search for the table finds it. After
  `#codebase`, `payroll_api.net_salary` finds the function in that package.
- **Specification and body.** A hit in one half of a package or type names the other half's file and line (`related`):
  the one of the same schema where both name it, else the one in the same file, else in the nearest folder. `#codebase`
  shows it above the code; an agent's prompt has it as `other-half` on the passage.
- **Encoded code.** What Oracle's `wrap` wrote (`create or replace package body pay wrapped`, then lines of letters)
  cannot be read by anybody. A file that holds nothing else is left out as `generated` with the label `wrapped`, shown as
  "encoded by Oracle". In a file with a readable half, that half is searched and the encoded lines are not shown.
- **`.sql` files** are found as they always were, with the names they had (`hr.employees`). Only a `.sql` file of PL/SQL
  (it has a package or SQL*Plus's line of `/`) has its packages, triggers and type bodies on top, and an encoded one is
  still searched.

### .NET: pages, their code and settings

In an older .NET system the rules are spread over the page (`Order.aspx`), its code file (`Order.aspx.vb`) and
`Web.config`. `packages/shared/src/codebase-index/dotnet-symbols.ts` reads them:

- **Symbols.** Visual Basic's classes, modules, structures, interfaces, enums, properties, subs and functions, whatever
  case the words have. A page has its class (from its directive, or `x:Class`), its controls that have an ID, the
  handlers they name (`OnClick="btnSave_Click"`), and what the code inside it defines (`<script runat="server">`,
  `@code`, `@functions`). A settings file has the names of its settings and connection strings, a `.resx` those of its
  texts, a model its entities and stored procedures, a project what it builds.
- **A page and its code file name each other.** A hit in one has the other's file and line in `related`: at the routine
  that both name (the button's `btnSave_Click`), else at the class. They belong together by their names
  (`Order.aspx.vb`), or by the page's directive (`CodeBehind="~/App_Code/PriceService.vb"`).
- **What the designer writes** (`*.designer.cs`, `*.designer.vb`, `*.g.cs`, `*.g.i.cs`) is left out as `generated`.
- **`.resx` files** are read as names and texts. The schema that each repeats, a form's layout and embedded files are not
  shown.
- **Passwords.** `redactSecretsInMarkup` (`packages/shared/src/utils/redaction.ts`) masks them in the whole file before it
  is cut into passages, so also where the name of a setting is on the line above its value. A connection string keeps its
  server, database and user: `Data Source=sql1;User ID=shop;Password=[REDACTED]`. It knows `Password`, `Pwd` and the keys
  of storage accounts and message buses, in quotes and inside Entity Framework's strings; `<add key="SmtpPassword"
  value="…"/>` in either order; `<setting>`, `<machineKey>` and `<ClearTextPassword>`. A rule such as
  `PasswordMinLength` keeps its value. Neither the words the index keeps nor its file on disk have a masked value.

The code graph reads `.vb`, `.cshtml` and `.razor`, not the other pages and no settings.

### Pages and templates: the rules in them

"Only managers see the button" is often written in the page alone, not in the service behind it.
`packages/shared/src/codebase-index/template-symbols.ts` reads the pages of Java, Ruby, JavaScript, PHP, Python, Liquid
and ColdFusion:

- **A condition that is a rule** is a symbol of the kind `condition`, and its text is its name: `<sec:authorize
  access="hasRole('MANAGER')">`, `<shiro:hasRole name="manager">`, `<c:if test="${order.total > 5000}">`,
  `rendered="#{…}"`, `disabled="#{…}"`, `<#if …>`, `#if(…)`, `{% if … %}`, `{{#if …}}`, `@can(…)`, `<% if … %>`,
  `<cfif …>`. A hit shows it as `if hasRole('MANAGER')`. It is a rule when it asks for a role, a right or a limit, or
  compares with a value (`status == 'DRAFT'`). Whether there is something to show (`not empty orders`), which row of a
  list it is, which tab is open or which language the reader has is none, so a page without a rule adds nothing.
- **A form** is one symbol (kind `form`), by where it is sent (`form /orders/{order.id}/approve`), with the names of its
  fields: a search for a field finds the form.
- **What a page defines**: the methods of `<%! … %>`, macros, functions, mixins, the tags and functions of a `.tld`.
- What stands in comments is no symbol. What a page includes, and fields outside a form, are found as its other words.
- **Scoring.** A condition or form adds the weight of each word of the question that it holds, once for each file: a page
  that asks for the same role at twenty buttons is no stronger than one that asks once.
- **`.vm`** is also the ending of other files (code of a stack machine, settings of a computer). It is read when it has a
  directive of Velocity (`#set(`, `#if(`, `#foreach(` …) or a reference (`$order.total`); else it is left out as
  `unknown_type`. Only the runner can say so, and its report has these files (`unknownType`).
- **First lines.** In a template only a comment of the template's own language says that a tool wrote the file (`<%--`,
  `%{--`, `<%#`, `<#--`, `##`, `{#`, `{{!--`): `# Generated by Chef` in `nginx.conf.erb` is a line of the file that it makes. In
  JSP, GSP and Facelets an HTML comment counts too.
- Passwords are masked as in the pages of .NET; a template of a settings file (`app.properties.j2`) as settings are.

The code graph reads `.erb`, `.ejs`, `.hbs`, `.mustache`, `.njk`, `.j2` and `.ftl` as HTML, and `.twig`, `.liquid` and
ColdFusion as what they are; it has no parser for JSP, GSP, Velocity and Facelets.

### SAP and Salesforce: the rules in the configuration

On these platforms most rules are in no code: a validation rule, a flow and the values of a list are XML files, whose tags
say nothing to a search. `packages/shared/src/codebase-index/metadata-symbols.ts` reads them, and `platform-code.ts` the
code:

- **A rule is a symbol with a text.** Its kind is `rule` (or `field`, `type`, `setting`, `function` for a flow), and a hit shows it in
  words: `Discount_Needs_Reason (Order__c): AND( Discount__c > 0.15, ISBLANK(Discount_Reason__c) ) → "Please say why …"`, or
  `Amount greater than 10,000 (Order_Approval): Large order: $Record.Amount__c > 10000 → Ask the sales manager;
  otherwise Everyday order → Set to approved`. A long formula is cut so that its message still fits. A rule that is
  turned off says `(not active)`.
- **Salesforce:** validation rules; fields that have a formula, a default, a filter or a list of values, or are required
  or unique; record types and value sets; flows (when they start, decisions with what each outcome leads to, formulas,
  constants, screens' checks, own errors); workflow, approval, assignment, escalation and answer rules; duplicate, matching,
  sharing and restriction rules; service levels; permission sets and profiles (`rights on Order__c: may create, read`);
  custom metadata and labels. A type that is not known here still says its name, label and description.
- **SAP:** the texts of packages, classes and programs, the allowed values of a domain, a table's fields, the messages of
  a message class (`017(ZORDER): "Only the credit desk …"`), and function modules. In ABAP: classes, methods, forms, function
  modules, screens' modules, macros and selection screen events; in its data models: views, roles, behaviours and what they check.
- **Tags are no words.** Only the values are indexed: `fullName` finds no metadata file. The lines that say where the
  designer drew a step (`<locationX>`) are not shown.
- **Numbers.** In metadata and in a question a number is one word however it is written: `10,000`, `10.000`, `10 000` and
  `10000.0` are the same.
- **What holds no rule** is left out as `ignored` with the label `metadata`: page layouts, translations, tabs, list
  views, reports, e-mail templates, connected systems and the version file beside each class (`OrderService.cls-meta.xml`). The coverage does not
  count it either.
- **`.cls`** is a class of Apex or of Visual Basic 6. What is in the file says which (`languageOfClass`); one that is neither (LaTeX,
  ObjectScript, OpenEdge) is left out as `unknown_type`, in the coverage once a runner has reported it.
- **Secrets.** A field or constant whose name is a credential's (`Carrier_Api_Key__c`, `Api_Token`) has its value masked, in the
  text of its symbol too.

Settings that a team made inside SAP and did not export are in no file, so they are not in the index. The code graph reads
ABAP, Apex, Visualforce, Aura and most of the metadata too.

### Processes and decision tables: in words

A process or a decision table is XML whose elements stand in the order a modeller saved them, not in that of the steps.
`packages/shared/src/codebase-index/readers/` turns such a file into words, and those are what is searched and shown:

- **A process** (`bpmn.ts`): who takes part, then its steps in the order they are taken, numbered: `3. Decision: Large order?`,
  `If amount > 25000 ("Yes"): go to 4. Ask the manager`, `Otherwise ("No"): go to 7.`, `7. Wait: Time to pay, after 14 days
  (timer P14D)`. The steps of a part of the process are `4.1`, `4.2`; a step that nothing leads to is said to be one.
- **A decision** (`dmn.ts`): what it needs, how its rows work together ("the first rule that holds counts"), then the table, a line
  for each row. Other expressions, functions and allowed values too.
- **Drools** (`drools.ts`, `workbook.ts`): a `.drl` file keeps its own text, with each rule as a symbol. A decision table in Excel is
  read from the first sheet; a line is a row of the sheet. A `.xlsx` or `.csv` file is a decision table when it holds the word
  `RuleTable`, and only a file whose name says so (`returns.drl.xlsx`) or that lies in a project of Drools (below a folder with
  `META-INF/kmodule.xml`) is opened to look. Every other workbook stays `binary`. The older `.xls` cannot be read: it is `binary` too.
- **A hit** says that it is in words (`inWords`: `BPMN`, `DMN`, `Drools decision table`), and its lines are those of the file, so it opens the
  element in the XML. Two processes or decisions in one file are two entries, each with its name and its id.
- **Nothing is fetched.** The XML reader resolves no entity, reads at most 200 elements inside each other, and refuses a file that
  declares a document type: such a declaration can name other files and addresses.
- **A file that is damaged, too deep or refused** is searched as plain text, and counted as such ([what is left out](#what-is-left-out)).

An agent reads a whole file in words with [`read_code_file_as_rules`](../specs/mcp.md#read_code_file_as_rules) (kill switch
`specs.rule_files`), and a line of it can be the quote of a rule's [evidence](../specs/rule-evidence.md#a-line-in-words). Nothing
runs a process or changes one of these files.

### Loads, reports, programs of SAS and notebooks: in words

A figure on a report often comes from a load package and not from the program that shows it. The same readers say how it is
computed (CIX-10), with **Sources**, **Steps** and **Targets** in the order in which the rows pass:

- **Load packages of SSIS** (`.dtsx`, `ssis.ts`): the parameters, variables and connections; the tasks in the order in which they
  run, with what each waits for (`Only when 2. "Load payments" went well`), loops, SQL and scripts; then each data flow: its
  queries, filters, joins, lookups, computed columns with their expression, totals and tables. The format of SQL Server 2012 and
  later and the older one are both read. The layout and the types of the columns are left out. A package that is encrypted as a
  whole is found by its name only, and says so.
- **Reports of SSRS** (`.rdl`, `.rdlc`, `ssrs.ts`): the parameters, each data set with its query, filters and computed fields, and
  what the report works out itself: totals, groups, what is shown when, and its code. Not its looks, and not its pictures.
- **Programs of SAS** (`.sas`, `sas.ts`): a file keeps its own text in the search, with its data steps, procedures, macros and
  computed columns as symbols; `read_code_file_as_rules` gives it as sources, steps and targets.
- **Notebooks** (`.ipynb`, `notebook.ts`): the texts and the code of the cells in their order, for each language of a notebook.
  **What a cell printed is never read**: outputs often hold rows with customers. So a notebook that is damaged, or was left with the
  marks of a merge, is not even searched as plain text. It is counted as `unknown_type` with the label `.ipynb`.

- **Tables are symbols.** The tables and files that a part reads or writes are symbols of the kinds `source` and `target`
  (`sql-tables.ts` takes them from the queries), so a search for a table finds the package that fills it, the report that shows it and
  the program that compares it. A name in a comment, a text or a query that is put together at run time is none.
- **Passwords.** Of a connection only the server, the database or the file is kept, never the connection string. What a package marks
  as sensitive is never shown, and SAS's own options for passwords (`pw=`, `orapw=`, `read=`) are masked. The same holds for a
  package or report that is damaged and so searched as plain text.
- **Limits.** These are files of code, so the search takes each up to 4 MB ([large files](#large-files)), and the tool up to 5 MB. A
  package of 3 MB takes well under a second.

Not read: projects of SAS Enterprise Guide (`.egp`) and the connections that a project of SSIS keeps in files of their own
(`.conmgr`; a package names them, and that name is shown). Informatica and DataStage are not read either.

### Exports of platforms: in words

What a team set up on the screens of a platform is in no program. An administrator can export it and commit the file; how is
said in [their guide](platform-exports.md), which also has what each format holds. The readers are in
`packages/shared/src/codebase-index/readers/exports/` (DBR-9): an update set, a list or an application's files of **ServiceNow**,
a solution of **Power Platform**, and the contents of **SAP**'s tables from abapGit.

- **The words are the file's text.** An update set holds XML inside XML and a solution is an archive, so a line of the file says
  nothing. For the search, for `read_code_file_as_rules` and for the evidence of a rule the file *is* its words
  (`textOfFile`, `exports/words.ts`), and every line number is one of theirs. That is the difference to
  [processes](#processes-and-decision-tables-in-words), whose lines are those of the file. A link to the file therefore has no line. In an
  answer of the agent, where only the path is known, an `.xml` file is told by the name ServiceNow gives it (`sys_….xml`).
- **One paragraph for each object**, with a head such as `## Business rule "Stop large requests" on Purchase request
  (u_purchase_request) [custom, sys_script ab78ce56…]`, then `When:`, `Then:`, `Message:`, the steps of a workflow or a flow, and
  the program of a rule. The object is a symbol with the lines of its paragraph. In the brackets stand where it comes from
  (`standard`, `configured` or `custom`), its table and its id. The first line says of which day the export is.
- **What makes no rule** (layout, labels, translations, what is turned off) is counted or said, and never marked as one.
- **Nobody is named.** Who made and changed what, records of persons, their e-mail addresses and named approvers are left out before
  anything is indexed. So a damaged export is not searched as plain text either: it is counted as `unknown_type`.
- **Archives.** Only `.zip` files with a `solution.xml` and a `customizations.xml` are opened, in memory; what comes out is counted
  while it is unpacked, up to 32 MB for a part and 64 MB for a file (`readers/packed.ts`). Every other archive stays `binary`.

### Mainframes and IBM i

`packages/shared/src/codebase-index/mainframe-code.ts` reads the languages of a mainframe and of an IBM i line by line, for their
names have fixed places:

- **Symbols.** COBOL: programs, sections, paragraphs and the records of level 01. JCL: jobs, procedures and steps, each step with
  what it runs (`INTEREST (NIGHTPAY): PGM=INTCALC`), also when the program stands in the step's input
  (`RUN PROGRAM(FEECHECK)`). PL/I and RPG: programs, procedures and subroutines, and RPG's records. Assembler: sections (`CSECT`),
  entries, macros and labels. BMS: maps and their fields. DDS: records.
- **The columns of a card are no words.** In a fixed layout the numbers in columns 1 to 6 (COBOL) and 73 to 80 (COBOL, JCL, PL/I,
  assembler, BMS) count the lines. A search does not find them, and an excerpt shows the line as the file has it. COBOL in a
  free or variable layout is told by `>>SOURCE FORMAT` and by its text, and is read whole.
- **A name with hyphens is one name:** `2100-CALC-INTEREST` finds the paragraph, at the line it begins and not where it is
  performed.
- **Members without an extension.** On a mainframe a source file is a member of a library and has no extension. The runner reads
  the first 40 lines of each such file, and takes it when they are those of COBOL (`IDENTIFICATION DIVISION`, or the levels of a
  copybook), JCL (`//NAME JOB`), PL/I (`PROC OPTIONS`), assembler or BMS (`memberLanguageOf`). A script, a text or a list stays
  `unknown_type`. platform-api knows only names, so the runner reports the members it took (`members`, `namesOnly`), and the
  coverage counts the same files. The code graph's engine takes the same members (a test compares the two).
- **Endings that others use too.** `.prc` can be a procedure of Oracle or of JCL, `.inc` a part of PHP or of PL/I, `.mac` a macro
  of an assembler or of another program, `.dds` a picture, and `.s` the assembler of a mainframe or of any other machine:
  the text decides. The assembler of another machine stays `unknown_type`.
- **Assembler is found, not understood.** Its names are in the index, and no code graph reads it. The index dialog, the coverage
  and the agent's tools say so.
- **EBCDIC** is read as [above](#character-sets) for every other file, once the project named the code page. A member in EBCDIC
  is told by its text like any other.

**The switch.** While `specs.code_rules` is off, no file is told by its text: a member without an extension is an unknown type
again, as before. Files with an extension stay in the index.

### Which files are the repository's own code

A committed `vendor` folder with 15,000 files would use up the index and make a coverage figure meaningless. So copied
libraries and generated files are left out of the index, of the code coverage and of the drift lists (CIX-5), by one
pure function over the repository's list of files (`RepositoryRules`). The first of these that says something about a
file decides:

1. A folder nothing enters: `node_modules`, `.git` and the like.
2. **`.nexgileignore`** in the repository, with the syntax of `.gitignore`, in any folder. A pattern leaves a file out;
   `!pattern` takes it in, whatever the rules below say.
3. **The project's setting** ([Folders that are not counted](../specs/repository.md#folders-that-are-not-counted)): the
   deepest folder with a choice.
4. **`.gitattributes`**: `linguist-vendored` and `linguist-generated` leave a file out; `-linguist-generated` or
   `linguist-generated=false` keeps it in where a rule below would call it generated, and the same for vendored.
5. **The folder.** `vendor`, `third_party`, `third-party`, `external`, `extern`, `Godeps` and `jspm_packages` are copied
   libraries only with a sign of it, because a shop can have a module for its vendors: a package manager's list
   (`modules.txt`, `composer/installed.json`, `Godeps.json`), a licence or a package file in at least two of the folders
   inside, or minified files (at least one in ten). `build`, `bin`, `out` and `target` are left out only when they hold
   built files (at least two, and one in ten). `dist`, `generated`, `gen`, `__generated__` and `obj` are left out by
   their name.
6. **The file's name**: `*.pb.go`, `*_pb2.py`, `*.g.dart`, `*.generated.*`, `*.min.*`, `*.designer.*` of .NET, source
   maps, snapshots.
7. **Its first five lines**: a comment with "generated by", "auto-generated", "DO NOT EDIT" or `@generated`, said of the
   file itself. In Markdown and HTML only an HTML comment counts, in a template only
   [its own comments](#pages-and-templates-the-rules-in-them). A database's schema (`.sql`, PL/SQL, Rails'
   `schema.rb`) is never left out for such a line: every tool exports one with it, and it is what a reader needs.
8. Its type, size and first bytes, as above; and whether Oracle encoded it, which no choice and no rule above can undo.

At most 40 rule files of a repository are read (the ones nearest its root, 64 KB each).

**Who decides what.** platform-api reads the branch's file list and the two rule files from GitHub; only the runner has
the files themselves. After each refresh the runner reports what it alone can see, the files left out by their first
lines, their bytes or their real size, and the files whose ending another program uses too (`.vm`, `.cls` …): `POST /internal/v1/runner/code-index` (`runner.codeIndex.report`), at most 5,000
rows of a path and a reason, a folder standing for all its files. platform-api keeps them for the repository
(`workspace_repositories.index_content`) and the coverage counts with them from its next read. Until a runner has read
the repository, such a file is counted in the coverage. These paths stay in the database: none is logged.

**The setting in a workspace.** The project's agent workspace indexes with its project's choices; a workspace a person
opened belongs to no project, so it takes only the choices that all the projects of the repository share. The runner
hears them with its list of repositories (`GET /internal/v1/runner/workspace`, `codeFolders`), which it reads at its
start and after a heartbeat that says the list changed, and goes through an index again when they did.

**The switch.** While `specs.code_rules` is off, only what was left out before this rule is: 1, 2 (in the index), minified
files, source maps and snapshots, and 8. The choices are kept. A runner hears the switch with its heartbeat and goes
through its indexes again.

### Files that the agent does not read

`.nexgileignore` does more than leave a file out of the index: the agent does not read the file at all (E6-4). It holds
for what is under the folder it is in, and a deeper one wins, as with `.gitignore`.

| Where | What asks it |
| --- | --- |
| The agent's file tools in a workspace (read, write, search, list, and a shell command that names the file, also after a `cd` or as `git show HEAD:<file>`), and what a person mentions with `@` or `#` | the files as they are in the workspace. A hosted workspace works in the folder above its repositories, and each repository's own files hold there |
| The [code graph](code-graph.md) and the [history of lines](code-history.md) | the files of the repository they answer about |
| What the platform reads from the Git host for an agent: [`read_code_file_as_rules`](../specs/mcp.md#read_code_file_as_rules), the diffs of [`get_push_changes`](../specs/mcp.md#get_push_changes), lines that an agent names as [evidence](../specs/rule-evidence.md), and the differences in the prompts of [What changed?](../specs/feature-rechecks.md) and of a fork's comparison | the files of the default branch as it is now, whatever commit is read. When the host cannot say what they are, nothing is read |

The names of such files are not a secret: a push's list of files has them. Commands that build a path while they run
(`cat $(…)`, `cat src/*.ts`), and commands that show more than the files they name (`git show <commit>`, `grep -r` over a
folder), are not recognised: there the agent keeps to the list because it is told to. So a key or a password does not belong into a
repository, hidden or not. People are kept
from nothing by it: a person who names lines of a hidden file as evidence shows them to everybody who reads the document,
the agent too.

## Large repositories

An index stays in the runner's memory, so its room is a share of the workspace's memory (RPO-6,
`packages/server-core/src/services/code-index/room.ts`): 15% for the indexes of all its repositories, and 5% more for
the folders a run works on. The smallest workspace has room for some 40,000 to 50,000 files, the largest for 150,000.
20,000 files of each repository are indexed whatever the share, as before. The kept copy counts too: an index takes no
more than twice what the workspace's disk has free beyond 1 GB. A repository gets an equal part of the room, and what
the others leave of theirs.

**Areas.** When a repository has more files than there is room for, the folders its project chose come first, in their
order, then the files nearest the root. The choice is **Folders to index first** in the project's settings
([repository.md](../specs/repository.md#folders-to-index-first)). The project's agent workspace follows its project; a
workspace a person opened follows a list only when all the projects of the repository that have one chose the same.

- **A folder of any depth is found**: the folders of an area are walked before the others, so a file eight folders down
  in a chosen area is in the index while one three folders down outside it may not be.
- **A new list does not read unchanged files again.** The runner hears it with its list of repositories (`codeAreas`),
  goes through the index once, reads the files that come in and drops those that go out.
- **The area of a run.** While a Reverse engineering run works on an area (its scope is confirmed), the agent
  workspace has those folders too, beside the rest (`openAreas`), until the run is done or was left for a day.
- **Everything else stays readable.** The agent reads any file by its path; only the search does not find it. The status
  and the agent's tools say so, so that a search without a result is not taken as proof.

The status has `fileTotal` (the files the index would hold with room for all), `truncated`, and `areas`: each chosen
folder with its files and how many are indexed, `open` for a run's. A repository that all fits has `truncated: false`.

**What people change.** Of a repository that does not fit, the runner counts how often the files of each folder changed
in the last year, in the history of its clone, at most once a day and 20,000 commits, and reports the 2,000 folders with
the most changes (`runner.codeIndex.report`, `changes`; `workspace_repositories.index_changes`). The setting proposes
folders with it.

**The switch.** While `specs.code_areas` is off an index holds 20,000 files of a repository, those nearest its root.

### Memory and time

Measured on 2026-12-22 in Docker with the runner's image and the limits of each workspace size, on a made-up repository
(`packages/shared/src/codebase-index/__tests__/made-up-repository.ts`: TypeScript, Java, C#, SQL and Markdown, 3 KB a
file on average, at most eleven folders deep), with `apps/cloud-runner/scripts/measure-code-index.ts` (its header says how). "Memory" is
what the process held on top of its start, after the index was built and at its highest; "reckoned" is what the index
says of itself, by which it stops.

Without a limit, all files:

| workspace | files | first index | after a restart | memory, then at its highest | reckoned | kept copy |
|---|---|---|---|---|---|---|
| small (1 CPU, 2 GB) | 20,000 | 15 s | 3.3 s | 167 MB, 366 MB | 148 MB | 60 MB |
| small | 50,000 | 34 s | 7.2 s | 469 MB, 762 MB | 363 MB | 150 MB |
| small | 100,000 | 85 s | 14 s | 1,398 MB, 1,441 MB | 713 MB | 300 MB |
| medium (2 CPU, 4 GB) | 20,000 | 13 s | 2.6 s | 170 MB, 369 MB | 148 MB | 60 MB |
| medium | 50,000 | 32 s | 6.3 s | 432 MB, 742 MB | 363 MB | 150 MB |
| medium | 100,000 | 79 s | 11 s | 1,403 MB, 1,403 MB | 713 MB | 300 MB |
| large (4 CPU, 8 GB) | 20,000 | 13 s | 3.3 s | 171 MB, 366 MB | 148 MB | 60 MB |
| large | 50,000 | 37 s | 8.0 s | 402 MB, 803 MB | 363 MB | 150 MB |
| large | 100,000 | 78 s | 14 s | 1,287 MB, 1,426 MB | 713 MB | 300 MB |

With the room each workspace has, a repository of 90,000 files:

| workspace | indexed | first index | after a restart | memory, then at its highest | reckoned | kept copy |
|---|---|---|---|---|---|---|
| small | 48,896 | 34 s | 8.3 s | 341 MB, 636 MB | 304 MB | 119 MB |
| medium | 85,821 | 59 s | 13 s | 805 MB, 1,210 MB | 608 MB | 254 MB |
| large | 90,000 (whole) | 59 s | 11 s | 808 MB, 1,301 MB | 643 MB | 270 MB |

Files of real code are larger than these on average, so fewer of them have room: reckon with 9 KB of memory a file.

## Freshness

- **A push to the default branch** reaches the webhook route of GitHub or GitLab, or is found by the look every 15 minutes at
  a GitLab repository without a webhook ([git-hosts.md](git-hosts.md#pushes)); platform-api enqueues one `code_index.refresh` job per
  workspace that checks the repository out (`code-index:<workspace>:<repository>:<commit>`, so a webhook delivered again
  adds nothing). A running workspace's runner fetches the branch, reads only the files changed since its index commit
  (`git diff`; more than 1,000 changed files, or a commit no longer in the history after a force push, reads them all),
  and answers its new status. In the workspace of a project's agent, where nobody works in the files, the checkout then moves to the
  same commit, so that the agent opens the files that the index names. A refresh usually finishes within seconds; a search waits at most 30 seconds for one,
  then answers from the index as it was (`stale`).
- **A stopped workspace is never woken** for its index. platform-api keeps the newest pushed commit as pending and
  counts the pushes; at its next start the runner moves every index to `origin/<default>` by itself, and the first
  status after that clears the pending commit.
- **It gives way to people.** From a message until the model has it, and while the folder of a thread is made, the index rests
  (`packages/shared/src/utils/give-way.ts`): both share one processor in a small workspace, and bringing 100,000 files up to date
  takes a minute and a half. It rests at most 15 seconds at a time, and works for as long as it rested before it rests again.
- Pushes to other branches, tags and branch deletions change nothing.
- **Rebuild index** (`POST /api/v1/orgs/:orgId/workspaces/:workspaceId/code-index/rebuild`, `{ repositoryId }`) reads
  every file of one repository again at the commit the index has. It needs the workspace's owner or an organisation
  owner or admin, a running workspace (`409 workspace_not_running` otherwise), at most 6 an hour per person, and is
  audited as `code_index.rebuild_requested`.

## Status

`GET /api/v1/orgs/:orgId/workspaces/:workspaceId/code-index` answers, for anyone who can see the workspace, one entry per
repository: `state` (`unknown`, `idle`, `indexing`, `ready`, `error`), the file, chunk and symbol counts, `fileTotal`, `truncated` and `areas`
([large repositories](#large-repositories)), `leftOut` ([what is left out](#what-is-left-out)), the index `commit`, the `pendingCommit` and `pendingPushes` of a stopped workspace, `lastError` (a code and a fixed
sentence, never a path), `indexedAt` and `updatedAt`. While the workspace runs it asks the runner (5 seconds at most);
otherwise, or when the runner does not answer, it answers what it kept with `cached: true`. At most 60 a minute per
person.

The agent reads the same states for a project through the Specs MCP tool `get_code_index_status` (BRN-1.1,
[mcp.md](../specs/mcp.md#get_code_index_status)): one entry per repository connected to the project, `not_indexed` for
one the project's agent workspace does not check out yet, and `ready` when at least one is connected and every one is
indexed. Reverse engineering ([reverse-engineering.md](../specs/reverse-engineering.md)) reads it before it starts.

In the web app, **Settings > Workspaces** has a **Code index** button on each workspace that checks out a repository,
for everyone who sees the workspace there (specs agent workspaces included). Its dialog has one line per repository,
in a polite live region, read again every 10 seconds while something changes and every 30 seconds otherwise:

| status | line |
|---|---|
| a push while the workspace was stopped | Waiting for the workspace to start (2 pushes since) |
| `indexing` | Indexing… |
| `ready` | Ready, 12,345 files, at a1b2c3d, updated 3 minutes ago |
| `ready`, not all files | Ready, 42,000 of 90,000 files, chosen by area, at a1b2c3d, updated 3 minutes ago |
| `error` | The last update failed: the default branch could not be fetched (one fixed reason per error code) |
| `idle` / `unknown` | Waiting to be indexed / No status yet: the workspace says here what it has indexed once it runs |

A failure beside a usable index adds "The previous index still answers." It stays until the workspace can fetch the branch again, so an
index that lacks the newest pushes never reads as ready. An index without all files lists the
folders that come first with their files, such as "systems/claims: 12,000 files, all indexed", or says that those nearest
the root are indexed. Under the line, "412 files are not indexed:" lists what was left out by reason and extension or
folder, such as "300 .xyz (unknown type)": the six largest, then **Show more reasons** (CIX-1). The runner's own message is never shown. **Rebuild index** (per repository) is offered to the
workspace's owner and to organisation owners and admins while the workspace runs; a stopped workspace's dialog says to
start it first, and says that the lines are the last status the workspace reported.

## Repositories opened on demand

A project may have up to 200 repositories (RPO-5). Its agent workspace checks out and indexes five of them, the
**main** ones, and keeps them open: a question about them is answered at once. The others cost no disk and no time until a
chat needs one. The agent then opens it, with the tool `open_repository`
([mcp.md](../specs/mcp.md#open_repository)): the workspace's runner clones it, indexes it, and the agent reads it in its working folder like
the main ones.

- **Which five.** The first five connected or uploaded ([code-upload.md](code-upload.md)); an imported database only when there are fewer others. A project admin may choose otherwise in the project's settings under
  **Repositories**, once the project has more than five: **Keep open** puts a repository before the ones nobody chose for,
  and **Open when needed** gives its place to the next one. Five others chosen to be kept open already refuse a sixth
  (`409`, `five_kept_open`). `PATCH /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId`
  `{ agentReads: "kept_open" | "when_needed" }` does the same, and is audited as `specs.repository.reading_changed`.
- **Opening** takes as long as the clone (`--filter=blob:none`) and the index. Two clones run at once in a workspace; a
  third waits. The chat shows each step under the answer ("Opening acme/billing: copying it from the Git host, 45%.").
  One call of the tool waits 20 seconds and then says how far it is; the agent calls again.
- **Sharing.** The clone and the index are the workspace's. A second chat that opens the same repository uses them, also while the
  first one's clone still runs. A repository opened again within a minute is not fetched again; later, opening it
  takes a fetch and the changed files.
- **Room.** A chat has at most five open: the next one closes the one it used longest ago. A workspace has at most 20 open over
  all its chats, and their clones take at most 30% of its volume and never more than 10 GB
  (`NEXGILE_READING_CACHE_BYTES`). Past that the clones nobody reads go, the one used longest ago first. Nothing is opened
  while less than 2 GB of disk is free, and a clone that would fill the disk is stopped; the answer says so.
- **Pushes** do not refresh a repository that is opened on demand: it is brought to its default branch's newest commit
  each time it is opened.
- **Before a question** the chat panel says which repositories are ready, which are opened when needed and which
  failed. It reads `GET /api/v1/orgs/:orgId/spec-projects/:projectId/code-repositories` (every project role, 60 a minute per
  person). While the workspace runs its runner is asked; otherwise the answer is the last state kept, with `cached: true`. The
  workspace is never started for it.
- **How much is read** (HLP-4). Each repository of that answer has `files` of `total` (while it is read: the files looked at so
  far), `partly` with `leftOut` and the `submodules` that are not read, the `branch`, the `commit` and `readAt`. One that nobody read yet
  says what it `waits` for: the next `question` (the machine sleeps), its `turn` (the machine runs, or starts, and copies the files), or
  the `first_commit` of an empty repository. A `ready` one with an `error` could not be updated: the code from before is read. While an
  update runs, the code from before is read too.
- **When the access ended** (the app is suspended or was taken away, the host refuses the token), a repository that nobody read yet is
  `not_read` with the reason `suspended`, `refused` or `removed`: the next question would not read it either. One that was read stays
  `ready`, because its code is still there. Having either read now answers 409 `repository_unread` with `why`.
- **Partly read** means that code somebody may ask about is missing: files past the room of the index or of the computer,
  files that are too large, more than one file in twenty of a type nothing reads, or a submodule whose repository is not
  connected. Pictures, downloaded libraries, generated files, lock files, files kept by Git LFS and what the project leaves out on
  purpose are listed too, but do not make a repository partly read.
- **Reading now, and once more.** `POST …/code-repositories/read` (`specs.repositories.manage`, 6 a minute per person) starts the machine
  as a question does, so that the code is read before anybody asks. With `{ repositoryId }` a machine that runs fetches that one again, after the
  access to it was repaired.
- **On the screens** `apps/web/src/specs/code/CodeReadState.tsx` says it in the same words in four places
  ([How much of a repository the agent reads](connect-a-repository.md#how-much-of-a-repository-the-agent-reads)). They share one source,
  which asks every 5 seconds while something moves and every 30 seconds otherwise, as long as the page is in front.
- **In an answer.** An answer that begins while a repository is not read whole says so in one sentence, and the
  line under it names the repositories.
- **Whose access.** When the organisation limits its agents to what the person can open on the Git host (BRN-4), a
  repository the person may not read cannot be opened either; the list says why.
- **Who opens.** A chat's answer and an automation's run. An agent job (a draft, a check) reads the main ones; a
  check of a spec that belongs to another repository opens that one first. The test agent opens none.

A repository's state is one of: `ready`, `indexing`, `not_indexed` (a main one before the workspace first ran),
`on_demand`, `kept` (the clone of last time is still there), `opening` (`waiting`, `cloning` with per cent, or `indexing`),
`open`, `failed` with a code, or `not_read` with the reason.

| `error` | The person reads |
|---|---|
| `not_connected` | it is no longer connected |
| `invalid_repository` | its address is not one the agent can copy from |
| `auth_failed` | the Git host refused access |
| `clone_timeout` | copying it took too long |
| `platform_unavailable` | access to the Git host could not be prepared |
| `git_error` | Git could not copy it |
| `low_disk` | the agent's disk has less than 2 GB free |
| `too_large` | it is larger than the space for opened repositories |
| `cache_full` | the space for opened repositories is in use |

A failed one is tried again by the next question that needs it.

### Code in other languages

LNG-4. A search meets the words of a comment or a name in whatever language they are written.

- **Chinese, Japanese and Korean** are taken as pairs of neighbouring characters: 注文合計 is found by 合計 and by a whole question
  that has it. They have no spaces between the words, so before this a sentence was one word that nobody searched for. Pairs of
  hiragana alone (です, から) are endings and particles and are left out. Half-width kana and full-width letters are read as their
  usual form.
- **Latin letters with marks** are taken as code writes them: ä, ö, ü and ß as ae, oe, ue and ss, others without the mark. "Kündigung"
  finds `KUENDIGUNG`, and "numéro" `NUMERO`. A name is also split at a capital with a mark (`berechneÜbertrag`).
- **Words left out of every search** are English ones and keywords only. The words that are everywhere in a repository's own
  language count for little by themselves.
- **Room.** Dense Japanese comments make an index two and a half times as large: 12.7 MB in place of 5.0 MB for 2,000 made-up
  files of 10 MB with a sentence on every second line. Code with English comments takes what it took.
- **No translation.** A question in English does not find a German name by itself: the project's terms do that.

#### Names through the terms

The names that a project's [terms](../specs/terms.md) give in **Name in the code** are looked for with the words of a search, by
the agent's search of all repositories and by the code search of a design draft: "customer number" finds `KUNDNR`. The runner knows
nothing of it: platform-api adds the names to the query (`withCodeNames`). Agreed terms only, and none while `specs.terms` is off.

Measured on the small shop in three languages (`infra/dev/fixtures/shop-demo`, `laden-demo`, `shop-ja-demo`), with one question about
each of its 13 rules, and the rule among the first three hits:

| Code | Question | Before | Now |
| --- | --- | --- | --- |
| English | English | 13 | 13 |
| German names and comments | German | 13 | 13 |
| German names and comments | English | 2 | 2, with the terms 10 |
| Japanese comments | English | 12 | 12 |
| Japanese comments | Japanese | 1 | 12 |

### Searching all repositories

RPO-5.2. The agent finds a word in any of the project's repositories, open or not, with the tool `search_code_all`
([mcp.md](../specs/mcp.md#search_code_all)). A hit names the repository, the file and the line, and says whether the repository is
open; the agent then opens it to read the code.

- **The platform first.** Where the platform has an index of its own of a repository
  ([code-index-on-the-platform.md](code-index-on-the-platform.md#how-questions-are-answered)), it is searched there, and the machine is asked only for the
  repositories that are open in it and for those the platform cannot answer for. What follows is about these.
- **The index stays.** A repository's index is kept on the workspace's disk when the repository is closed, and also when its clone is
  removed. An index is far smaller than its repository: 36.5 MB for the 12,435 files of this one, whose files take 207 MB
  and a full clone 365 MB more; 36.3 MB for 8,000 made-up files of 222 MB and a clone of 148 MB. It is as old as the repository's
  last opening; each hit says of which commit it is.
- **Without loading it.** A repository that is not open is searched in its kept index from the disk, 50 MB of index a second: 0.7 s for
  either of the two above. The results are the same as the loaded index gives. A repository whose clone is gone answers with the
  place and the names it defines, without the lines.
- **Never opened yet.** Such a repository has no index. The first search reads it: cloned and indexed, one at a time, only while no
  chat waits for an opening, and its clone is the first to be removed again. A search waits 12 seconds for these and says which are
  left. One that fails is not tried again by a search for ten minutes.
- **Room.** The indexes of repositories that are not open take at most 10% of the volume and never more than 2 GB; past that the
  one used longest ago goes. A repository that is disconnected loses its index at once.
- **What a search does not find**: words that are in every text, digits and signs alone, and the files that an index has no room for
  (the answer names repositories that are indexed in part).
- **Whose access.** Repositories the person may not read (BRN-4) are not searched for them.
- **Under the answer** the person reads how many repositories were searched, and which were not.

Kill switch: `specs.search_all_code` ([kill-switches.md](../runbooks/kill-switches.md#specssearch_all_code)).

### The code of a release

RPO-10. A chat can read the code of one of the project's [releases](../specs/releases.md#ask-about-the-code-of-a-release) beside today's. The
workspace's runner checks the commit of the release's branch, tag or commit out into a folder of its own, `.releases/<repository>@<name>`, read
only for the agent, and indexes it. A search of today's code never enters that folder.

- **From the index that is there.** The index of a release starts as a copy of the default branch's: only the files whose content
  differs are read. Measured on this repository (13,284 files, 200 of them different): 12.1 s for a whole index, 2.9 s from the other one. The
  index is searched on the disk, so an open release takes no memory.
- **While a chat reads it, it stands still.** A branch that moves meanwhile is taken at the next opening, after every chat that reads it
  let go. The answer names the commit.
- **Two at once.** A chat has at most four releases open; the next one closes the one it used longest ago. Two chats share one that both read.
- **Room.** A workspace keeps at most eight, and checks none out with less than 2 GB of disk free. Past that the one used longest ago
  that nobody reads goes. One nobody asked about for 7 days goes with its index and its code graph.
- **The code graph** of a release is made when the agent asks for one ([code-graph.md](code-graph.md)). Without it the agent
  says that it read and searched the files only.
- **A repository opened on demand** is opened first, as above.
- **Comparing** two releases asks Git for the files that differ. More than 300 are told by folder, and the agent asks for one after
  the other; the differences of at most 10 files come in one call, 16,000 characters for each and 48,000 in all, each line with its number.
- **The default branch of a frozen release** is read at the commit that it had at the freeze (`spec_release_repositories.frozen_commit`,
  kept by `specs/releases/frozen-commits.ts` within 5 s of the freeze, event `specs.release.commits_kept`).
- **Compared with today.** While a push has not reached the workspace's clone, its default branch can be older than such a release. The
  two are then not compared, and the agent says why.
- **What it refuses.** A branch, tag or commit that the Git host does not have any more is `release_not_found`: the agent says so. The other
  errors are those of the table above.

Kill switch: `specs.code_releases` ([kill-switches.md](../runbooks/kill-switches.md#specscode_releases)).

### Switching it off

Kill switch: `specs.open_repository` ([kill-switches.md](../runbooks/kill-switches.md#specsopen_repository)). While it is
off the agent reads the main ones only, and says of the others that it did not read them. The runner's side is in
[apps/cloud-runner/README.md](../../apps/cloud-runner/README.md#repositories-opened-on-demand).

## Who sees code

Search hits leave the runner only for the same organisation's features:

- **Agent jobs (SAG-01):** a design draft or refine on a spec project with connected repositories adds up to 5 hits (at
  most 6,000 characters) to the prompt, searched with the spec's name and the headings of its documents. The hits are
  sent to the organisation's model provider inside the prompt, labelled with repository, file and lines, as data. Every
  member who may run agent jobs on the project gets snippets from the repositories connected to it, whether or not
  they can open that repository on GitHub: the project's admin chose to connect it.
- **`#codebase` in a cloud session** reads the session's own working folder, as on the desktop: what is in it now, also
  before it is pushed. That folder has an index of its own with room for 20,000 files. In a repository with more, it
  starts with the same chosen folders, a run's first, and what it does not hold is searched in the repository's index
  too (`packages/server-core/src/services/chat-context/hosted-code.ts`): a hit is shown when the session's file is the
  same, a file that differs is only named, and one that is not there is left out. The text then says "42,000 of 90,000
  files, chosen by area: systems/claims". It also holds in a thread's worktree and in a folder of the repository. The
  folder's own index is built at the first question. When that takes longer than 5 seconds (20,000 files take about half a
  minute), the repository's index answers the question alone. Keys and passwords are masked in the hits of both.

Every hit's text passes `redactSecretsInText` (with `redactSecretsInMarkup`,
[above](#net-pages-their-code-and-settings)) on the runner and again in platform-api, so key-shaped values (cloud
keys, tokens, `password=` values) are masked before any prompt has them. When the workspace is asleep, the index is
still building, the runner does not answer or the switch below is off, a job goes on without snippets.

## Limits

| Limit | Value |
|---|---|
| Files a repository | 20,000 at least, more by the workspace's memory ([large repositories](#large-repositories)); the rest are not indexed (`truncated`) |
| Folders that come first | 50 a repository of a project, and 100 of a run |
| Search query | 1 to 500 characters |
| Hits a search | 1 to 20 (5 by default); 1 to 20,000 characters (6,000 by default) |
| Snippets in an agent prompt | 5 hits, 6,000 characters |
| Changed files applied one by one | 1,000 (more: every file is read again) |
| Status reads | 60 a minute per person |
| Repositories a project connects | 200 |
| Repositories the agent keeps open | 5 |
| Repositories opened on demand | 5 a chat, 20 a workspace, 20 an answer; two clones at once |
| Disk of the repositories opened on demand | 30% of the volume, at most 10 GB; none is opened below 2 GB of free disk |
| Rebuilds | 6 an hour per person |

## Operations

- Kill switch: OPS-16's `specs.code_index` ([kill-switches.md](../runbooks/kill-switches.md#specscode_index)). While
  it is off no push enqueues a refresh, a queued refresh does nothing, Rebuild index answers 403 `feature_disabled`
  and searches answer nothing; runners keep their index.
- Runbook: [code-index.md](../runbooks/code-index.md). Alert `CodeIndexSearchesFailing`
  (`infra/observability/alerts/code-index.yaml`).
- Logs (platform-api): `code_index.refresh_requested`, `code_index.refresh_deferred`, `code_index.refresh_skipped`,
  `code_index.refresh_job` (`result`), `code_index.search` (`result`, `hits`, `duration_ms`), `code_index.status_cached`,
  `code_index.rebuild_requested`. They carry ids and a 12-character commit; never a path, a query, a branch or code.
- Metrics (platform-api): `code_index_refresh_jobs_total{result}`, `code_index_search_total{result}`,
  `code_index_search_seconds`. Runner: `runner_code_index_build_seconds`, `runner_code_index_files`,
  `runner_code_index_refresh_seconds`, `runner_code_index_errors_total{code}`.
- Stored: `workspace_repositories.index_commit`, `index_pending_commit`, `index_pending_pushes`, `index_status` and
  `index_updated_at` (migration `0047_code_index.sql`): operational, deleted with the workspace. `index_content`,
  `index_content_commit` and `index_content_at` (migration `0172_repository_code_rules.sql`): the paths a runner found
  to be generated, binary, too large or a mainframe's member (CIX-6), customer content, deleted with the workspace. `index_changes` (migration
  `0219_code_areas.sql`): how often the files of each folder changed in the last year, customer content too. `code_index.reported` logs how
  many, never which.
