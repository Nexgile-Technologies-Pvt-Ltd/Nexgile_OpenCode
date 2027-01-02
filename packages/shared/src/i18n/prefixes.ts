/**
 * Owners of the locale keys in `locales/en.json` (FND-08).
 *
 * Every key belongs to a registered top-level prefix, and every `specs.<group>`
 * key to a registered group. `bun run lint:i18n:prefixes`
 * (`scripts/check-i18n-prefixes.ts`) enforces this, rejects new-product keys
 * in desktop-owned `specs` groups, and reports unused `web.*`, `cloud.*` and
 * Specs-product keys. The layout rules are in `./README.md`.
 *
 * Owners:
 * - `desktop`: only the desktop app shows these (`apps/electron/src`, and
 *   the desktop spec panel's `specs` groups).
 * - `shared`:  screens of `packages/app-ui` or `packages/ui`, shown by the
 *   desktop app and the web app alike.
 * - `web`:     the web shell (`apps/web`).
 * - `cloud`:   the Cloud product screens.
 * - `specs`:   the collaborative Specs product.
 * - `studio`:  Studio, where business agents are built, tested and released.
 *
 * A new top-level prefix or `specs` group is added here by the issue that
 * needs it. If decision D6 renames the products, rename the prefixes here and
 * in the keys in one commit.
 */

export type KeyOwner = 'desktop' | 'shared' | 'web' | 'cloud' | 'specs' | 'studio'

/**
 * Every top-level prefix in en.json, with its owner. The first list was
 * generated on main at cc05c931: `shared` when a non-test file under
 * `packages/app-ui/src` or `packages/ui/src` references a key with the prefix,
 * `desktop` when only `apps/electron/src` does, and `shared` when no file
 * references it literally (the comment names the file that builds the keys).
 */
export const TOP_LEVEL_PREFIXES: Readonly<Record<string, KeyOwner>> = {
  activity: 'shared',
  adminApproval: 'shared',
  agents: 'shared',
  allWork: 'shared',
  // A talk with the agent (EVR-4): the web app's page, and the button that the shared app shows there
  talk: 'shared',
  apiSetup: 'shared',
  appNotices: 'shared',
  appShell: 'shared',
  artifacts: 'shared',
  attachments: 'shared',
  auth: 'shared',
  automations: 'shared',
  browser: 'shared',
  btw: 'shared',
  // Texts that are data and not code (packages/shared/src/i18n/built-in.ts); `bun run i18n:words` collects them.
  builtIn: 'shared',
  canvas: 'shared',
  changedMeanwhile: 'shared',
  charts: 'shared',
  chat: 'shared',
  chatContext: 'shared',
  chatInput: 'shared',
  chatView: 'shared',
  // Cloud product screens: workspaces, repositories, tasks.
  cloud: 'cloud',
  colorPicker: 'shared',
  commandPalette: 'shared',
  commands: 'shared',
  common: 'shared',
  // The company map (apps/web/src/company-map): what the data of an organisation means (docs/cloud/company-map-words.md).
  companyMap: 'web',
  crash: 'shared',
  credentialRequest: 'shared',
  cronBuilder: 'shared',
  // The card of an answer to a question about data, in a chat and on a page that was kept.
  dataAnswer: 'shared',
  datatable: 'shared',
  dataTable: 'shared',
  debug: 'shared',
  deliverables: 'shared',
  designArtifact: 'shared',
  dialog: 'shared',
  // The microphone and the bar with the words, in the chat and in every long field.
  dictation: 'shared',
  diff: 'shared',
  editPopover: 'shared',
  editor: 'shared',
  editorCommands: 'shared',
  entityList: 'shared',
  errors: 'shared',
  extensions: 'shared',
  feedback: 'shared',
  fileLinkMenu: 'shared',
  fileViewer: 'shared',
  filter: 'shared',
  gitAccountCard: 'shared',
  hints: 'shared',
  historyMenu: 'shared',
  historyView: 'shared',
  hooks: 'shared',
  inlineVisual: 'shared',
  kanban: 'shared',
  labelMenu: 'shared',
  labels: 'shared',
  markdownBlocks: 'shared',
  markdownReview: 'shared',
  mcp: 'shared',
  mcpInstall: 'shared',
  mcpMarketplace: 'shared',
  mcpProject: 'shared',
  mcpServers: 'shared',
  lookBack: 'shared',
  memoryTidy: 'shared',
  mentions: 'shared',
  menu: 'shared',
  mode: 'shared',
  // Built in packages/shared/src/config/models.ts (`descriptionKey: 'model.opusDesc'`), shown by the app UI.
  model: 'shared',
  modes: 'shared',
  multiSelect: 'shared',
  newProject: 'shared',
  notifications: 'shared',
  onboarding: 'shared',
  overlay: 'shared',
  pages: 'shared',
  panel: 'shared',
  plan: 'shared',
  planReview: 'shared',
  // No literal reference on main at cc05c931 (`preferences.placeholderLanguage` is unused).
  preferences: 'shared',
  preview: 'shared',
  privacy: 'shared',
  problems: 'shared',
  projectArchive: 'shared',
  projectArtifacts: 'shared',
  projectDelete: 'shared',
  projectEnvironment: 'shared',
  projectGoal: 'shared',
  // Built at run time: packages/app-ui/src/renderer/components/projects/ProjectGeneralSettings.tsx (`t(`projectIcon.${id}`)`).
  projectIcon: 'shared',
  projectInfo: 'shared',
  projectInstructions: 'shared',
  projectLibrary: 'shared',
  projectMemory: 'shared',
  projectRun: 'shared',
  projectSchedules: 'shared',
  projectSettings: 'shared',
  projectTools: 'shared',
  projectUsage: 'shared',
  projectWorkspace: 'shared',
  projectsList: 'shared',
  projectsPage: 'shared',
  prompts: 'shared',
  reactions: 'shared',
  rtkUpdate: 'shared',
  scheduleCommand: 'shared',
  search: 'shared',
  searchPalette: 'shared',
  selectors: 'shared',
  sendResource: 'shared',
  sendToWorkspace: 'shared',
  serverFolders: 'shared',
  session: 'shared',
  sessionDetails: 'shared',
  sessionFilter: 'shared',
  sessionFolders: 'shared',
  sessionList: 'shared',
  sessionMenu: 'shared',
  settings: 'shared',
  settingsModal: 'shared',
  sheet: 'shared',
  shortcuts: 'shared',
  sidebar: 'shared',
  sidebarMenu: 'shared',
  skillInfo: 'shared',
  skillMcp: 'shared',
  skillProposal: 'shared',
  skillsList: 'shared',
  skillsMarketplace: 'shared',
  slash: 'shared',
  sourceControl: 'shared',
  sourceInfo: 'shared',
  sourceSignInCard: 'shared',
  sourcesList: 'shared',
  sourceStatus: 'shared',
  specPreview: 'shared',
  // Second-level groups are owned per group: see SPECS_GROUPS.
  specs: 'shared',
  spreadsheet: 'shared',
  status: 'shared',
  statusBar: 'shared',
  steering: 'shared',
  // Studio's screens (apps/web/src/studio): projects of business agents, their tests and releases.
  studio: 'studio',
  supervised: 'shared',
  table: 'shared',
  tableOfContents: 'shared',
  tasks: 'shared',
  terminal: 'shared',
  thinking: 'shared',
  threads: 'shared',
  time: 'shared',
  toast: 'shared',
  toolbar: 'shared',
  toolNames: 'shared',
  transport: 'shared',
  // Only apps/electron/src/main/open-outside.ts uses it.
  openOutside: 'desktop',
  // Only apps/electron/src/main/tray-menu.ts uses it.
  tray: 'desktop',
  turnCard: 'shared',
  turnReview: 'shared',
  updateStatus: 'shared',
  userQuestion: 'shared',
  // No literal reference on main at cc05c931 (`viewer.clearSession` is unused).
  viewer: 'shared',
  voice: 'shared',
  // Web shell: sign-in, organisation switcher, host messages (apps/web).
  web: 'web',
  whiteboard: 'shared',
  workbench: 'shared',
  workflows: 'shared',
  workspace: 'shared',
  workspaceCreation: 'shared',
  workspaceSwitcher: 'shared',
}

/**
 * Second-level names under `specs.`. The 43 that existed before the Specs
 * product (13 groups and 30 leaf keys of the desktop spec panel) are
 * `desktop`, except `review`, which is the Specs product's `specs.review.*`
 * group (its leaf key `specs.review` stays desktop-owned, see
 * DESKTOP_LEAF_KEYS). Do not add `items`: work items use `specs.workItems.*`.
 */
export const SPECS_GROUPS: Readonly<Record<string, KeyOwner>> = {
  // Desktop spec panel: groups.
  analyze: 'desktop',
  bugfixCheck: 'desktop',
  designLevel: 'desktop',
  doc: 'desktop',
  ears: 'desktop',
  flow: 'desktop',
  folder: 'desktop',
  prompt: 'desktop',
  properties: 'desktop',
  sync: 'desktop',
  tasks: 'desktop',
  type: 'desktop',
  workflow: 'desktop',
  // Desktop spec panel: leaf keys directly under `specs.`.
  create: 'desktop',
  createFailed: 'desktop',
  delete: 'desktop',
  deleteFailed: 'desktop',
  deleted: 'desktop',
  descriptionLabel: 'desktop',
  descriptionPlaceholderBug: 'desktop',
  descriptionPlaceholderFeature: 'desktop',
  docMissing: 'desktop',
  documents: 'desktop',
  empty: 'desktop',
  emptyDescription: 'desktop',
  emptyDescriptionAt: 'desktop',
  emptyNoFolder: 'desktop',
  loadFailed: 'desktop',
  nameLabel: 'desktop',
  namePlaceholderBug: 'desktop',
  namePlaceholderFeature: 'desktop',
  newSpec: 'desktop',
  newSpecDescription: 'desktop',
  notFound: 'desktop',
  openFailed: 'desktop',
  openInEditor: 'desktop',
  reviewFailed: 'desktop',
  reviewTooltip: 'desktop',
  selectSpec: 'desktop',
  taskProgress: 'desktop',
  taskProgressLong: 'desktop',
  title: 'desktop',
  // Specs product: the binding layout (#367).
  collab: 'specs',
  review: 'specs',
  // UIK-1: the one line at the top of a page (components/PageBar.tsx)
  pageBar: 'specs',
  // KNW-5 (#1944): clickable designs and slides
  drawings: 'specs',
  // PGE-7 (#1886): the one-page summary for people who decide
  summary: 'specs',
  // Specs product: WRK-2 (#1882). A long text that is folded to its first lines
  readOn: 'specs',
  // SHL-1: the side menu of a project and All tools.
  menu: 'specs',
  firstSteps: 'specs',
  workItems: 'specs',
  // Specs product: SPC epic.
  approvals: 'specs',
  comments: 'specs',
  designDocs: 'specs',
  // MAP-2: the map of the system on the Designs page
  designMap: 'specs',
  // MAP-4: how each feature works inside, one lasting design for each
  featureDesigns: 'specs',
  // DPH-7: one page for each feature, and what comes next on it
  onePage: 'specs',
  // MAP-5: what must not be touched, on the map, beside a design and where it is marked
  doNotTouch: 'specs',
  // PGE-6: what is open on a page, said beside it
  alerts: 'specs',
  // QAL-2: a repository that cannot be read now, on the pages that say what its code does
  unread: 'specs',
  editor: 'specs',
  members: 'specs',
  productDocs: 'specs',
  project: 'specs',
  prs: 'specs',
  repo: 'specs',
  search: 'specs',
  // EDT-7: sharing one document with someone outside its project
  shares: 'specs',
  suggestions: 'specs',
  versions: 'specs',
  views: 'specs',
  // QAL: what tells two things of one name apart
  sameName: 'specs',
  // WLK-5: the link of a page of Specs to "What is new"
  whatsNew: 'specs',
  // Specs product: the new screens (#1848). The side sheet (UIK-2)
  sheet: 'specs',
  // Specs product: SAG epic.
  agent: 'specs',
  automations: 'specs',
  codeIndex: 'specs',
  drift: 'specs',
  differences: 'specs',
  feedback: 'specs',
  knowledge: 'specs',
  skillsLibrary: 'specs',
  // Specs product: TRC epic (the sources of a requirement, TRC-1).
  sources: 'specs',
  sourcesToCheck: 'specs',
  sourceQuestions: 'specs',
  // The page where a spec begins with one question (docs/cloud/home.md).
  start: 'specs',
  // HLP-2 (#1888). The page New change of a project, and the one card with which the agent answers
  newChange: 'specs',
  // A spec as epic, stories and tasks (docs/specs/work-items.md).
  plan: 'specs',
  // Specs product: DBR epic (imported databases, DBR-1.2).
  database: 'specs',
  // Specs product: the specification in folders and its index (DOC-7).
  contents: 'specs',
  // Specs product: DSI epic (API contracts of a spec, DSI-1).
  contracts: 'specs',
  // Specs product: RPL epic (a spec that moves data and its rehearsals, RPL-2).
  migration: 'specs',
  // CWK-7: Recommended, Strong and Quick in place of the names of models.
  modelWord: 'specs',
  // Specs product: SCP epic (the business case of a feedback theme, SCP-8).
  cases: 'specs',
  // Specs product: SCP epic (a new repository made from one of the organisation's templates, SCP-9).
  newRepository: 'specs',
  // Specs product: RPL epic (does the new system do everything the old one did, RPL-1; the steps in which both run, RPL-3;
  // what both answered differently on the same input, RPL-6; closing the old one, RPL-9;
  // two or three products that become one, RPL-8).
  closing: 'specs',
  productMerge: 'specs',
  parity: 'specs',
  parityRuns: 'specs',
  // Requirements that several projects use (#1080, SGN-6).
  shared: 'specs',
  // What a project has on SAP and Salesforce, and the upgrades of the vendors (#1032, IMP-9).
  upgrades: 'specs',
  // Specs product: SGN-11 (signatures of approvals).
  signatures: 'specs',
  // Retiring a feature: its plan, its day and what is left of it (#1034, IMP-11).
  retirement: 'specs',
  // What was measured of the system that runs today, and the targets set from it (#1031, IMP-8).
  measurements: 'specs',
  // SHL-5: the six numbers of a project and of an organisation, on their page, in the copied text and in the PDF.
  results: 'specs',
  // QAL: why the server refused, where no page has words of its own, and which limit is reached (`refusal-words.ts`).
  refusals: 'specs',
  // Programs whose source is lost: their screens, what is still to be looked at, their document (#1021, DBR-10).
  lostPrograms: 'specs',
  cutover: 'specs',
  places: 'specs',
  transition: 'specs',
  // Specs product: RPO epic (the page of a long recovery run, RPO-7).
  recovery: 'specs',
  // Specs product: WHL-6, the one start of such a run over the whole product.
  wholeProduct: 'specs',
  // Specs product: SGN epic (Word and PDF files made from documents, SGN-3; requests between projects, SGN-5; guests, SGN-2;
  // passing on what somebody looks after, SGN-9; who stands in for whom, SGN-8).
  docFiles: 'specs',
  projectRequests: 'specs',
  guests: 'specs',
  handover: 'specs',
  deputies: 'specs',
  // SGN-7: access to a part of a project
  areas: 'specs',
  programmes: 'specs',
  // Specs product: IMP epic (security findings for named people, IMP-10; urgent fixes and the specs they owe, IMP-5; open
  // specs that change the same, IMP-6).
  // NXT-2: several models answer a question and judge each other.
  severalAnswers: 'specs',
  security: 'specs',
  urgentFixes: 'specs',
  overlaps: 'specs',
  impact: 'specs',
  // IMP-4: who calls an API, and the plan for a change that breaks somebody
  apiCallers: 'specs',
  // Specs product: RPO epic (new code that no document links, RPO-8).
  newCode: 'specs',
  releaseFixes: 'specs',
  // Specs product: CIX epic (what the code index and the code coverage leave out).
  leftOut: 'specs',
  // CIX-5: the folders of a repository that are not its own code (project settings, the Design page's note).
  codeFolders: 'specs',
  // Specs product: REG epic (a project's open points, REG-1).
  openPoints: 'specs',
  // RPO-6: the folders of a large repository that are indexed first (project settings, the Design page, the index dialog).
  codeAreas: 'specs',
  // RPO-11: the submodules of a repository that are not read, and why.
  submodules: 'specs',
  // DBR-4: what uses a table or a routine (the Uses page, a rule's evidence, a component's page).
  codeUses: 'specs',
  // HLP-4: how much of a repository the agent reads.
  codeRead: 'specs',
  // RPO-17: code uploaded as an archive.
  uploads: 'specs',
  configTables: 'specs',
  // DBR-8: code that is probably never used, and the lists that confirm it.
  unusedCode: 'specs',
  // CIX-9: the code page of a repository's mainframe files, in the project's settings
  codePage: 'specs',
  // Specs product: DSI-4 (a project's terms).
  terms: 'specs',
  // Specs product: JSY-5 (the history a document had before Nexgile).
  pastVersions: 'specs',
  // Specs product: DSI epic (personal data in what is stored, DSI-6).
  personalData: 'specs',
  // HLP-3: what a place says while it is empty, the ten words, and what the agent is asked first
  help: 'specs',
  pieces: 'specs', // the cards, chips, empty pages and tips that every screen shares (UIK-3)
  // Specs product: JSY-1 (tickets copied from the organisation's Jira).
  trackers: 'specs',
  // SWI-2: connections that somebody tries with a real account, for the people who run the product
  tries: 'specs',
  // Specs product: DSI-5 (frames in Figma as sources of requirements).
  figma: 'specs',
  // Specs product: SRC-17 (approved specs as pages in Confluence and SharePoint).
  publishing: 'specs',
  // Specs product: DSI-2 (the company's standards for designs).
  standards: 'specs',
  // Specs product: SCP-5 (the catalogue of quality targets).
  quality: 'specs',
  // DSI-7: how a feature that uses AI answers, and its test sets.
  ai: 'specs',
  // Specs product: SCP-7 (the controls of a regulation, their proofs and the organisation's lists).
  controls: 'specs',
  // Specs product: #1277 (rename and delete a spec or a document on its page; the deleted specs of a project).
  itemActions: 'specs',
  deletedSpecs: 'specs',
  // Specs product: SCP-1 (the demands of a tender, a contract or a regulation).
  demands: 'specs',
  // Specs product: SCP-12 (the topics a project's documents should speak of).
  topics: 'specs',
  // Specs product: SCP-6 (questions for people, and their answers side by side).
  questionSets: 'specs',
  // Specs product: SCP-11 (value, effort and what fits before a date).
  scope: 'specs',
  // Specs product: SCP-14 (the goals of a project and what serves them).
  goals: 'specs',
  // Specs product: SCP-10 (one text with differences for each country, customer or edition).
  variants: 'specs',
  // Specs product: SCP-3 (the change requests of a project).
  changes: 'specs',
  // Specs product: DOC epic (living feature documents, DOC-1).
  features: 'specs',
  // BIG-1: how much room a project has left, what can go, and a second project.
  room: 'specs',
  // Specs product: the enterprise gaps plan (#850): the states of a feature's rules (IMP-3).
  rules: 'specs',
  // RUL-3: rules sent to the people who know them.
  ruleChecks: 'specs',
  // Plan #1848: the lists of one line for each thing (UIK-4).
  rows: 'specs',
  // Everything connected to a page: the map and the list beside the text (LNK-2).
  connections: 'specs',
  // The page of a document: tree, text and panel (PGE-1).
  frame: 'specs',
  // The one tree beside a document: its search, its filter and what is open (PGE-4)
  tree: 'specs',
  // IMP-7: what looks wrong and somebody relies on.
  oddities: 'specs',
  // RUL-5: questions to a person who knows the work.
  expertInterviews: 'specs',
  // RUL-7: what changed in the code since the rules of the features were read.
  whatChanged: 'specs',
  // RUL-9: all old specs of a folder or a source, compared with today's documents.
  oldSpecs: 'specs',
  pastWork: 'specs',
  ruleReasons: 'specs',
  // OLD-1: an old system in seven steps, from its code to rules that experts trust.
  oldSystem: 'specs',
  // OLD-2: what each piece of code is about, business or technical.
  codeSort: 'specs',
  // OLD-5: a sample of the rules of an old system that experts grade, and how sure it makes.
  ruleSamples: 'specs',
  // EAS-6: the verdicts of experts without an account, as a table that goes out and comes back.
  verdictFiles: 'specs',
  // OLD-7: what an old system does, published as pages, Excel, PDF and JSON: the page, and the words in the files.
  oldSystemFiles: 'specs',
  // Where a page says something else than the code does today, in files that are given away (QAL-2).
  codeToday: 'specs',
  // OLD-6: one word instead of another in all rules, or the rules written again another way.
  wordChanges: 'specs',
  // BIG-2: the pages that the agent wrote, read and taken over.
  takeOver: 'specs',
  // DPH-6: how complete a page is, and the cases of its requirements beside the text.
  depth: 'specs',
  // DPH-5: a second agent looks whether a page is complete.
  depthCheck: 'specs',
  // DPH-8: what the agent took from a picture or from notes, before it writes.
  taken: 'specs',
  // SOU-3: a value, a name or a rule that changed, and every other place that still has the old one.
  valueChange: 'specs',
  // NXT-1: one list of what to do in all connected systems, with a yes before anything is written.
  outsideActions: 'specs',
  // RUL-6: the rules of a second look at the code beside those of a feature.
  secondLook: 'specs',
  // RPO-12: who owns the code, and who that is here (a recovery run, the project's settings, asking for a review).
  codeOwners: 'specs',
  compareSystems: 'specs',
  forks: 'specs',
  // Specs product: TST epic (test cases, runs and plans).
  releases: 'specs',
  // TRC-9: text that rests on restricted sources: the question, what waits, and the mark of a document
  restricted: 'specs',
  // what is said of a file that a person brings as a table and that is none
  tableFile: 'specs',
  tests: 'specs',
  // Specs product: HND epic.
  cloudRun: 'specs',
  // CWK-8 (#1922): which work item is next, in the list and at the end of a run.
  next: 'specs',
  connectAgent: 'specs',
  mcp: 'specs',
  // Specs product: DOC epic (the plan against 8090).
  designCategories: 'specs',
  mentions: 'specs',
  // QAL: what somebody else saved while this person had the same form open.
  meanwhile: 'specs',
  // Specs product: SSK epic (project skills of the Specs agent).
  skills: 'specs',
  // EAS-3: the steps through a list, one thing after the other.
  walk: 'specs',
}

/**
 * Keys that are both a desktop value and the name of a Specs-product group:
 * the key itself stays desktop-owned, the keys below it belong to the group's
 * owner. With flat keys, `specs.review` and each key below it return their
 * own value.
 */
export const DESKTOP_LEAF_KEYS: readonly string[] = ['specs.review']

/**
 * Keys of desktop-owned `specs` groups that the new products (`apps/web`,
 * `apps/platform-api`, `packages/spec-*`) may reuse because the words are the
 * same. Anything else under a desktop group is rejected there: add a key
 * under a Specs-product group instead.
 */
export const SHARED_SPECS_KEYS: readonly string[] = [
  // SPC-16: the web's spec list and New spec dialog name flows, design levels and spec types as the desktop does
  'specs.designLevel.highLevel',
  'specs.designLevel.lowLevel',
  'specs.flow.bugfix',
  'specs.flow.designFirst',
  'specs.flow.quick',
  'specs.flow.requirementsFirst',
  'specs.type.bugfix',
  'specs.type.feature',
]

/**
 * `web.*`, `cloud.*` and Specs-product keys that no source file names as a
 * literal because they are built at run time, mapped to the file (relative to
 * the repository root) that builds them. An entry ending in `.*` covers every
 * key below that prefix, for example `'cloud.errors.*': '<the file>'` for a
 * module that builds error keys from codes. (PLT-01's `ERROR_CODES` names its
 * keys as literals, so it needs no entry.)
 */
export const DYNAMIC_KEYS: Readonly<Record<string, string>> = {
  // EVR-5: texts that are data, found by the text itself.
  'builtIn.*': 'packages/shared/src/i18n/built-in.ts',
  // The direct Cowork chat: the names of the buttons and small windows of its heading and of its message box.
  'cloud.cowork.direct.*': 'apps/web/src/cloud/agents/DirectChatHeader.tsx',
  // USE-10: Ask of the company map: an example by its kind, a step by what it does, what is missing before one can ask, and why there is no answer.
  'companyMap.watched.column.*': 'apps/web/src/company-map/watched/WatchRow.tsx',
  'companyMap.watched.every.*': 'apps/web/src/company-map/watched/WatchForm.tsx',
  'companyMap.watched.is.*': 'apps/web/src/company-map/watched/WatchForm.tsx',
  'companyMap.watched.look.*': 'apps/web/src/company-map/watched/words.ts',
  'companyMap.watched.part.*': 'apps/web/src/company-map/watched/WatchForm.tsx',
  'companyMap.watched.rule.*': 'apps/web/src/company-map/watched/words.ts',
  'companyMap.watched.state.*': 'apps/web/src/company-map/watched/words.ts',
  'companyMap.watched.stopped.*': 'apps/web/src/company-map/watched/WatchRow.tsx',
  'companyMap.watched.wrong.*': 'apps/web/src/company-map/watched/WatchForm.tsx',
  'companyMap.agent.asks.sign.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.agent.count.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.agent.group.*': 'apps/web/src/company-map/drafts/agent/RunView.tsx',
  'companyMap.agent.leftOut.why.*': 'apps/web/src/company-map/drafts/agent/LeftOver.tsx',
  'companyMap.agent.numbers.head.*': 'apps/web/src/company-map/drafts/agent/Numbers.tsx',
  'companyMap.agent.numbers.notTried.*': 'apps/web/src/company-map/drafts/agent/number-words.ts',
  'companyMap.agent.numbers.place.*': 'apps/web/src/company-map/drafts/agent/number-words.ts',
  'companyMap.agent.numbers.tried.same.*': 'apps/web/src/company-map/drafts/agent/number-words.ts',
  'companyMap.agent.numbers.why.*': 'apps/web/src/company-map/drafts/agent/number-words.ts',
  'companyMap.agent.papers.choose.*': 'apps/web/src/company-map/drafts/agent/papers.tsx',
  'companyMap.agent.papers.is.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.agent.papers.title.*': 'apps/web/src/company-map/drafts/agent/papers.tsx',
  'companyMap.agent.papers.why.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.agent.pause.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.agent.point.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.agent.state.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.agent.step.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.agent.title.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.agent.why.*': 'apps/web/src/company-map/drafts/agent/run-words.ts',
  'companyMap.ask.example.*': 'packages/app-ui/src/renderer/components/company-map/asked-words.ts',
  'companyMap.ask.step.*': 'packages/app-ui/src/renderer/components/company-map/asked-words.ts',
  'companyMap.ask.why.*': 'packages/app-ui/src/renderer/components/company-map/asked-words.ts',
  'companyMap.ask.waits.*': 'apps/web/src/company-map/ask/AskPage.tsx',
  // CMP-8: what changed in a source, what it hits, what it means until somebody answers, and what came of an answer.
  'companyMap.changes.because.*': 'apps/web/src/company-map/sources/changes.ts',
  'companyMap.changes.column.*': 'apps/web/src/company-map/sources/changes.ts',
  'companyMap.changes.done.*': 'apps/web/src/company-map/sources/changes.ts',
  'companyMap.changes.kinds.*': 'apps/web/src/company-map/sources/changes.ts',
  'companyMap.changes.means.*': 'apps/web/src/company-map/sources/changes.ts',
  'companyMap.changes.table.*': 'apps/web/src/company-map/sources/changes.ts',
  'companyMap.changes.uses.*': 'apps/web/src/company-map/sources/changes.ts',
  'companyMap.changes.word.*': 'apps/web/src/company-map/sources/changes.ts',
  // PRV-2: how right the company map is: a verdict, its reason, what came out, and how a measurement ended.
  'companyMap.wrong.state.*': 'apps/web/src/company-map/wrong/words.ts',
  'companyMap.wrong.reason.*': 'apps/web/src/company-map/wrong/words.ts',
  'companyMap.wrong.voice.*': 'apps/web/src/company-map/wrong/SomebodySaid.tsx',
  'companyMap.wrong.card.show.*': 'apps/web/src/company-map/wrong/SomebodySaid.tsx',
  'companyMap.wrong.card.state.*': 'apps/web/src/company-map/wrong/SomebodySaid.tsx',
  'companyMap.quality.came.*': 'apps/web/src/company-map/quality/known.ts',
  'companyMap.quality.why.*': 'apps/web/src/company-map/quality/known.ts',
  'companyMap.quality.column.*': 'apps/web/src/company-map/quality/QuestionsCard.tsx',
  'companyMap.quality.only.*': 'apps/web/src/company-map/quality/QuestionsCard.tsx',
  'companyMap.quality.verdict.*': 'apps/web/src/company-map/quality/QuestionsCard.tsx',
  'companyMap.quality.kind.*': 'apps/web/src/company-map/quality/QuestionDialog.tsx',
  'companyMap.quality.rest.*': 'apps/web/src/company-map/quality/QualityPage.tsx',
  'companyMap.quality.ended.*': 'apps/web/src/company-map/quality/QualityPage.tsx',
  'companyMap.quality.gate.*': 'apps/web/src/company-map/quality/WhatWaits.tsx',
  'companyMap.quality.notMeasured.*': 'apps/web/src/company-map/quality/QualityPage.tsx',
  // EVR-1: what a message on a phone says, by its kind; `news` and `offline` are built into the service worker (apps/web/build/service-worker.ts).
  'web.push.*': 'apps/platform-api/src/notifications/push/words.ts',
  // CTL-3: the name of a right, and what it opens, by the id of the right.
  'web.roles.right.*': 'apps/web/src/roles/RightsTable.tsx',
  // CTL-15: what is given to a group, by what it is.
  'web.groups.uses.*': 'apps/web/src/groups/GroupCard.tsx',
  // SEE-6: the kinds of actions and targets of the audit log, what stands above its list, the lines worth a look and the state of the seal: the page and the PDF say the same.
  'web.settings.people.file.*': 'apps/platform-api/src/modules/orgs/people/file.ts',
  'web.settings.people.way.*': 'apps/platform-api/src/modules/orgs/people/file.ts',
  // CTL-13: a kind of personal data in a rule for messages, by its id.
  'web.settings.messages.personal.*': 'apps/web/src/settings/pages/message-rules/model.ts',
  // SEE-5: what several are changed to, why somebody stays, what a filter of a column says and what somebody looks after.
  'web.settings.people.change.*': 'apps/web/src/settings/pages/people/words.ts',
  'web.settings.people.does.*': 'apps/web/src/settings/pages/people/words.ts',
  'web.settings.people.kept.*': 'apps/web/src/settings/pages/people/words.ts',
  'web.settings.people.leaves.*': 'apps/web/src/settings/pages/people/words.ts',
  'web.settings.people.rule.*': 'apps/web/src/settings/pages/people/words.ts',
  'web.settings.people.things.*': 'apps/web/src/settings/pages/people/words.ts',
  'web.settings.people.line.*': 'apps/web/src/settings/pages/people/PersonCard.tsx',
  'web.settings.ai.maker.answer.*': 'apps/web/src/settings/MakerFacts.tsx',
  'web.settings.ai.maker.can.*': 'apps/web/src/settings/MakerFacts.tsx',
  'web.settings.ai.maker.learning.*': 'apps/web/src/settings/MakerFacts.tsx',
  'web.settings.ai.maker.limit.*': 'apps/web/src/settings/MakerFacts.tsx',
  'web.settings.ai.maker.place.*': 'apps/web/src/settings/MakerFacts.tsx',
  'web.settings.ai.maker.thinks.*': 'apps/web/src/settings/MakerFacts.tsx',
  'web.settings.audit.kind.*': 'apps/web/src/settings/pages/audit-overview/words.ts',
  'web.settings.audit.target.*': 'apps/web/src/settings/pages/audit-overview/words.ts',
  'web.settings.audit.look.*': 'apps/web/src/settings/pages/audit-overview/words.ts',
  'web.settings.audit.seal.*': 'apps/web/src/settings/pages/audit-overview/words.ts',
  'web.settings.audit.overview.*': 'apps/web/src/settings/pages/audit-overview/words.ts',
  // SCN-1: how bad a finding is, how sure, its kind, its state, who found it and the columns of the file.
  // SCN-7: the table of the checks for the legal department, with the words of the page
  'web.publicCode.file.*': 'apps/platform-api/src/security/public-code/csv.ts',
  'web.security.kind.*': 'apps/platform-api/src/security/findings/csv.ts',
  'web.security.severity.*': 'apps/platform-api/src/security/findings/csv.ts',
  'web.security.confidence.*': 'apps/platform-api/src/security/findings/csv.ts',
  'web.security.state.*': 'apps/platform-api/src/security/findings/csv.ts',
  'web.security.source.*': 'apps/platform-api/src/security/findings/csv.ts',
  'web.security.file.columns.*': 'apps/platform-api/src/security/findings/csv.ts',
  // SCN-1: what a finding is about, and the two kinds of files that the list is written into.
  'web.security.area.*': 'apps/web/src/cloud/security/words.ts',
  'web.security.write.*': 'apps/web/src/cloud/security/FileDialogs.tsx',
  'web.security.batch.by.*': 'apps/web/src/cloud/security/group-words.ts',
  // SCN-6: what each status, reason, check, ownership, proof and refusal of an attack test is called.
  'web.attackTests.status.*': 'apps/web/src/cloud/attack-tests/words.ts',
  'web.attackTests.reason.*': 'apps/web/src/cloud/attack-tests/words.ts',
  'web.attackTests.checks.*': 'apps/web/src/cloud/attack-tests/words.ts',
  'web.attackTests.ownership.*': 'apps/web/src/cloud/attack-tests/words.ts',
  'web.attackTests.proof.*': 'apps/web/src/cloud/attack-tests/words.ts',
  'web.attackTests.refusal.*': 'apps/web/src/cloud/attack-tests/words.ts',
  // WIS-4: the databases that a chat can ask: the fields of each kind with their help and their mistakes, how an account signs in, what became of a question, and what a chat gets of a column.
  'web.data.fields.*': 'apps/web/src/cloud/data/ConnectDialog.tsx',
  'web.data.hints.*': 'apps/web/src/cloud/data/ConnectDialog.tsx',
  // USE-3: what changed in the company map since the last answer, on a page, in an email and in a message.
  'web.data.mapChange.*': 'packages/shared/src/databases/answer-words.ts',
  'web.data.number.days.*': 'apps/web/src/cloud/data/UseNumberDialog.tsx',
  'web.data.number.unit.*': 'apps/web/src/cloud/data/UseNumberDialog.tsx',
  'web.data.ways.*': 'apps/web/src/cloud/data/ConnectDialog.tsx',
  'web.data.wrong.*': 'apps/web/src/cloud/data/words.ts',
  'web.data.reason.*': 'apps/web/src/cloud/data/words.ts',
  'web.data.shown.*': 'apps/web/src/cloud/data/words.ts',
  'web.data.hidden.only.*': 'apps/web/src/cloud/data/words.ts',
  'web.data.check.step.*': 'apps/web/src/cloud/data/CheckCard.tsx',
  'web.data.check.answer.*': 'apps/web/src/cloud/data/CheckCard.tsx',
  'web.data.seen.part.*': 'apps/web/src/cloud/data/SeenCard.tsx',
  'web.data.tables.state.*': 'apps/web/src/cloud/data/SeenCard.tsx',
  'web.data.limits.field.*': 'apps/web/src/cloud/data/LimitsCard.tsx',
  'web.data.budget.field.*': 'apps/web/src/cloud/data/BudgetCard.tsx',
  'web.data.budget.time.*': 'apps/web/src/cloud/data/BudgetCard.tsx',
  'web.data.costs.head.*': 'apps/web/src/cloud/data/CostsCard.tsx',
  'web.data.cost.day.*': 'apps/web/src/cloud/data/plan.ts',
  'web.data.people.of.*': 'apps/web/src/cloud/data/PeopleCard.tsx',
  'web.data.people.hint.*': 'apps/web/src/cloud/data/PeopleCard.tsx',
  'web.data.record.state.*': 'apps/web/src/cloud/data/RecordCard.tsx',
  'web.data.no.*': 'packages/app-ui/src/renderer/components/databases/no-answer-words.ts',
  'web.data.full.*': 'apps/web/src/cloud/data/kept.ts',
  'web.data.kept.*': 'apps/web/src/cloud/data/kept.ts',
  'web.data.clock.state.*': 'apps/web/src/cloud/data/kept.ts',
  'web.data.clock.run.*': 'apps/web/src/cloud/data/kept.ts',
  'web.data.clock.run.left_out.*': 'apps/web/src/cloud/data/kept.ts',
  'web.data.clock.every.*': 'apps/web/src/cloud/data/ScheduleDialog.tsx',
  'web.data.clock.away.*': 'apps/web/src/cloud/data/ScheduleDialog.tsx',
  'web.data.clock.stopped.*': 'apps/web/src/cloud/data/KeptPage.tsx',
  'web.data.page.opens.*': 'apps/web/src/cloud/data/KeptPage.tsx',
  'web.data.page.choice.*': 'apps/web/src/cloud/data/KeptPage.tsx',
  'web.data.facts.rowsBy.*': 'apps/web/src/cloud/data/parts.tsx',
  'web.data.facts.rightsOf.*': 'apps/web/src/cloud/data/parts.tsx',
  'web.data.calls.field.*': 'apps/web/src/cloud/data/CallsCard.tsx',
  'web.data.known.wrong.*': 'apps/web/src/cloud/data/KnownCard.tsx',
  'web.data.mine.refused.*': 'apps/web/src/cloud/data/OwnAccountCard.tsx',
  'web.data.rows.*': 'apps/web/src/cloud/data/RowsCard.tsx',
  'web.data.rows.by.*': 'apps/web/src/cloud/data/RowsCard.tsx',
  'web.data.rows.hint.*': 'apps/web/src/cloud/data/RowsCard.tsx',
  'web.data.rows.not.*': 'apps/web/src/cloud/data/RowsCard.tsx',
  'web.data.rows.refused.*': 'apps/web/src/cloud/data/RowsCard.tsx',
  'web.data.rows.dialog.*': 'apps/web/src/cloud/data/WhoseRowsDialog.tsx',
  'web.data.rows.dialog.ownHint.*': 'apps/web/src/cloud/data/WhoseRowsDialog.tsx',
  'web.data.try.*': 'apps/web/src/cloud/data/TryCard.tsx',
  'web.data.notes.of.*': 'apps/web/src/cloud/data/NotesCard.tsx',
  'web.data.notes.said.*': 'apps/web/src/cloud/data/NotesCard.tsx',
  'web.notifications.inbox.findings.*': 'apps/web/src/notifications/catalogue.ts',
  // EVR-1: the kinds of messages, what a message shows, and a device by what it is, what became of it and why it was taken off.
  'web.notifications.push.kinds.*': 'apps/web/src/account/push/KindsCard.tsx',
  'web.notifications.push.quiet.*': 'apps/web/src/account/push/QuietCard.tsx',
  'web.notifications.push.shows.*': 'apps/web/src/account/push/QuietCard.tsx',
  'web.notifications.push.devices.*': 'apps/web/src/account/push/DevicesCard.tsx',
  'web.notifications.push.install.*': 'apps/web/src/account/push/InstallCard.tsx',
  // MCH-3: why a build of an environment failed, why a field of its files is not used, what the files give, and the state of the newest build.
  'web.settings.environments.failure.*': 'apps/web/src/settings/pages/environments-model.ts',
  'web.settings.environments.note.*': 'apps/web/src/settings/pages/environments-model.ts',
  'web.settings.environments.gives.*': 'apps/web/src/settings/pages/EnvironmentBuild.tsx',
  'web.settings.environments.state.*': 'apps/web/src/settings/pages/environments-model.ts',
  // The menus of the document's toolbar, by the group of their actions.
  'specs.editor.toolbar.*': 'apps/web/src/specs/editor/DocumentActions.tsx',
  // LIV-2: what the agent did for an answer, by what was read, searched, written or asked.
  'specs.agent.chat.progress.sum.*': 'apps/web/src/specs/agent/chat/progress.ts',
  // LIV-4: the cards of an answer's helpers, by their state and by why one did not simply finish.
  'specs.agent.chat.helpers.*': 'apps/web/src/specs/agent/chat/helpers.ts',
  // TIM-1: the card of an answer that writes for longer, by what it counts and by why it ended before all was there.
  'specs.agent.chat.work.*': 'apps/web/src/specs/agent/chat/work.ts',
  // CTL-1: the kinds of work that a budget counts, by the kind that the e-mail names.
  'web.budgets.work.*': 'apps/platform-api/src/notifications/email/templates/index.ts',
  // CTL-11: each number of the page Benefit: what it is called, what is counted, what it does not show, and its column in the table.
  'web.benefit.number.*': 'apps/web/src/benefit/MeaningCard.tsx',
  'web.benefit.means.*': 'apps/web/src/benefit/MeaningCard.tsx',
  'web.benefit.not.*': 'apps/web/src/benefit/MeaningCard.tsx',
  'web.benefit.lines.*': 'apps/web/src/benefit/LinesCard.tsx',
  // WHL-5: the sentences that the report of a long run and its file have in common, by why, what and who.
  'specs.recovery.report.*': 'packages/spec-model/src/run-report-words.ts',
  // WHL-4: a number of the run, the state of a helper, what waits, each by its name.
  'specs.recovery.work.*': 'apps/web/src/specs/recovery/WritingBoard.tsx',
  // DFT-3: the names of the sides of a difference in a sentence, what a side says when it says nothing, and why an answer was not kept.
  'specs.differences.again.*': 'apps/web/src/specs/differences/follows.ts',
  'specs.differences.answers.change.*': 'apps/web/src/specs/differences/DifferenceView.tsx',
  'specs.differences.askedNext.*': 'apps/web/src/specs/differences/asked.ts',
  'specs.differences.askedToo.*': 'apps/web/src/specs/differences/asked.ts',
  'specs.differences.changes.part.*': 'apps/web/src/specs/differences/follows.ts',
  'specs.differences.chip.from.*': 'apps/web/src/specs/differences/model.ts',
  'specs.differences.first.*': 'apps/web/src/specs/differences/asked.ts',
  'specs.differences.given.*': 'apps/web/src/specs/differences/asked.ts',
  'specs.differences.lookedAfter.hint.*': 'apps/web/src/specs/differences/LooksAfterThis.tsx',
  'specs.differences.lost.*': 'apps/web/src/specs/differences/DifferenceView.tsx',
  'specs.differences.side.*': 'apps/web/src/specs/differences/model.ts',
  'specs.differences.sideAt.*': 'apps/web/src/specs/differences/model.ts',
  'specs.differences.sides.silent.*': 'apps/web/src/specs/differences/SideCards.tsx',
  // SWI-2: the try of a connection with a real account: its systems, what is needed, its steps here and over there, what they saw, what is wrong and why that usually is.
  'specs.tries.cost.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.costs.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.need.*': 'apps/web/src/specs/connection-tries/TryPlacePage.tsx',
  'specs.tries.place.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.problem.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.seen.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.slow.*': 'apps/web/src/specs/connection-tries/TryPlacePage.tsx',
  'specs.tries.step.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.stepState.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.system.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.there.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.why.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  'specs.tries.wrong.*': 'apps/web/src/specs/connection-tries/tries-model.ts',
  // DSI-7: what is open about a feature that uses AI, by the finding.
  'specs.ai.checks.*': 'packages/spec-model/src/checks.ts',
  // SCP-14: the buttons for one requirement, for those that are ticked and for all, by the action, and what was done.
  'specs.goals.act.*': 'apps/web/src/specs/goals/GoalRows.tsx',
  'specs.goals.said.*': 'apps/web/src/specs/goals/GoalsPage.tsx',
  'specs.goals.work.act.*': 'apps/web/src/specs/goals/GoalRows.tsx',
  'specs.goals.work.said.*': 'apps/web/src/specs/goals/GoalsPage.tsx',
  // SCP-10: what is wrong with a mark, by the finding's `key`.
  'specs.variants.checks.*': 'packages/spec-model/src/checks.ts',
  // #2547: what a source says in two ways, by which reading the requirement took and whether the source has a name.
  'specs.productDocs.checks.twoWays.*': 'packages/spec-model/src/checks.ts',
  // DBR-10: the steps of the empty page, and the columns of the values that were tried.
  'specs.lostPrograms.none.steps.*': 'apps/web/src/specs/lost-programs/LostProgramsPage.tsx',
  'specs.lostPrograms.try.column.*': 'apps/web/src/specs/lost-programs/parts.tsx',
  // SCP-7: the file for an auditor, by its columns and parts, and the last result of a test case.
  'specs.controls.file.columns.*': 'apps/platform-api/src/specs/controls/auditor-export.ts',
  'specs.controls.file.parts.*': 'apps/platform-api/src/specs/controls/auditor-export.ts',
  'specs.controls.file.none.*': 'apps/platform-api/src/specs/controls/auditor-export.ts',
  'specs.controls.result.*': 'apps/platform-api/src/specs/controls/auditor-export.ts',
  // SRC-3: the groups of types a person can leave out, by the group's id (`groupKey`).
  'specs.knowledge.places.types.*': 'apps/web/src/specs/knowledge/filters-model.ts',
  // EAS-4: what becomes of a file that is being added, how many are how far, why one waits for somebody, and what is decided for many.
  'specs.knowledge.adding.counts.*': 'apps/web/src/specs/knowledge/adding/AddingList.tsx',
  'specs.knowledge.adding.decide.how.*': 'apps/web/src/specs/knowledge/adding/DecideForAllDialog.tsx',
  'specs.knowledge.adding.decide.what.*': 'apps/web/src/specs/knowledge/adding/DecideForAllDialog.tsx',
  'specs.knowledge.adding.group.*': 'apps/web/src/specs/knowledge/adding/AddingList.tsx',
  'specs.knowledge.adding.head.*': 'apps/web/src/specs/knowledge/adding/entry-words.ts',
  'specs.knowledge.adding.heads.*': 'apps/web/src/specs/knowledge/adding/AddingList.tsx',
  'specs.knowledge.adding.short.*': 'apps/web/src/specs/knowledge/adding/entry-words.ts',
  'specs.knowledge.adding.state.*': 'apps/web/src/specs/knowledge/adding/entry-words.ts',
  'specs.knowledge.adding.why.*': 'apps/web/src/specs/knowledge/adding/entry-words.ts',
  // KNW-2: how much is deleted or copied together, by its kind, and why it stays, by the server's word.
  'specs.knowledge.pages.counted.*': 'apps/web/src/specs/knowledge/pages-model.ts',
  'specs.knowledge.pages.delete.refused.*': 'apps/web/src/specs/knowledge/PageWindows.tsx',
  // docs/cloud/setup.md: how far a colleague is with a step of the setup, and the notices about it, by the step.
  'web.setup.handed.*': 'apps/web/src/home/setup-steps.ts',
  'web.notifications.inbox.stepDone.*': 'apps/web/src/notifications/catalogue.ts',
  'web.notifications.inbox.stepEnds.*': 'apps/web/src/notifications/catalogue.ts',
  // Why an automation of a Specs project paused itself.
  'web.notifications.inbox.automationPaused.*': 'apps/web/src/notifications/catalogue.ts',
  'web.notifications.inbox.taskFull.*': 'apps/web/src/notifications/catalogue.ts',
  'web.notifications.inbox.taskOff.*': 'apps/web/src/notifications/catalogue.ts',
  // PLT-12: the in-app title of each notification type (`titleKey(type)`), for WEB-15's inbox.
  'web.notifications.types.*': 'apps/platform-api/src/notifications/catalogue.ts',
  // PLT-12: the emails of each type, built from the type (`${P}.${type}.subject`) in the templates.
  'web.notifications.email.*': 'apps/platform-api/src/notifications/email/templates/index.ts',
  // WEB-15: the preferences tab's table captions, by the catalogue's category.
  'web.notifications.categories.*': 'apps/web/src/account/NotificationPreferencesTab.tsx',
  // WEB-15: the unsubscribe page's question, by the token's scope and whether an organisation is named.
  'web.notifications.unsubscribe.question.*': 'apps/web/src/notifications/unsubscribe.ts',
  // WEB-15: the create token dialog's scope groups, by PLT-14's `API_TOKEN_SCOPES` area.
  'web.apiTokens.areas.*': 'apps/web/src/account/tokens/CreateTokenDialog.tsx',
  // PLT-18: why an owner's test of an identity provider failed, by the reason the test came back with.
  'web.sso.testFailed.*': 'apps/web/src/settings/pages/sso-model.ts',
  // SPC-08: Insert EARS criterion, each pattern's description and each part's label, by the pattern's id and part.
  'specs.productDocs.insertEars.description.*': 'apps/web/src/specs/checks/InsertEarsMenu.tsx',
  'specs.productDocs.insertEars.field.*': 'apps/web/src/specs/checks/InsertEarsMenu.tsx',
  // RPL-2: what the checks of a data migration's tables say, by the finding's key (`SpecCheckFinding.messageKey`).
  'specs.migration.checks.*': 'packages/spec-model/src/checks.ts',
  // DSI-1: the problems of an API contract by their code, the changes between two by the comparison's key, and the small
  // choices of the contract pages (a view, where a new one comes from, where a parameter goes).
  'specs.contracts.problems.*': 'packages/spec-model/src/contracts/findings.ts',
  'specs.contracts.changes.*': 'apps/web/src/specs/contracts/model.ts',
  'specs.contracts.view.*': 'apps/web/src/specs/contracts/ContractDocument.tsx',
  'specs.contracts.add.*': 'apps/web/src/specs/contracts/ContractDialogs.tsx',
  'specs.contracts.read.in.*': 'apps/web/src/specs/contracts/ContractReading.tsx',
  // SCP-1: the column names of the CSV of a list, by the column.
  'specs.demands.export.columns.*': 'apps/platform-api/src/specs/demands/export.ts',
  // CNX-13: what the file of a service is, by its form.
  'studio.map.service.file.*': 'apps/web/src/studio/ontology/service/FromWhere.tsx',
  // STU-7: a sentence for each key and kind of a change of an agent package, and the words of the format in it.
  'studio.companyMap.count.*': 'apps/web/src/studio/company-map/words.ts',
  'studio.companyMap.given.*': 'apps/web/src/studio/company-map/GiveDialog.tsx',
  'studio.companyMap.givenAbout.*': 'apps/web/src/studio/company-map/GiveDialog.tsx',
  'studio.companyMap.notTaken.*': 'apps/web/src/studio/company-map/TakeDialog.tsx',
  'studio.changes.say.*': 'apps/web/src/studio/changes/sentences.ts',
  'studio.changes.unknown.*': 'apps/web/src/studio/changes/sentences.ts',
  'studio.changes.word.*': 'apps/web/src/studio/changes/values.ts',
  'studio.changes.value.listsAt.*': 'apps/web/src/studio/changes/values.ts',
  'studio.canvas.computer.signIn.*': 'apps/web/src/studio/canvas/facts.ts',
  'studio.canvas.what.write.*': 'apps/web/src/studio/canvas/facts.ts',
  // FLW-9: what an email of an approval says, by its part.
  'studio.words.key.*': 'apps/web/src/studio/changes/values.ts',
  'studio.words.data.tax.*': 'apps/web/src/studio/data-words.ts',
  'studio.words.mail.*': 'apps/web/src/studio/words.ts',
  'studio.use.file.*': 'apps/platform-api/src/studio/all-runtimes/use-file.ts',
  'studio.builders.file.*': 'apps/platform-api/src/studio/builders/file.ts',
  'studio.use.payer.*': 'apps/platform-api/src/studio/all-runtimes/use-file.ts',
  'studio.access.group.uses.*': 'apps/web/src/studio/access/GroupPage.tsx',
  'studio.allRuntimes.csv.*': 'apps/platform-api/src/studio/all-runtimes/csv.ts',
  'studio.allRuntimes.per.*': 'apps/platform-api/src/studio/all-runtimes/csv.ts',
  'studio.allRuntimes.why.*': 'apps/platform-api/src/studio/all-runtimes/csv.ts',
  'studio.runtimes.remove.has.*': 'apps/web/src/studio/runtimes/dialogs.tsx',
  'studio.runtimes.state.*': 'apps/platform-api/src/studio/all-runtimes/csv.ts',
  'studio.registry.answer.*': 'apps/platform-api/src/studio/registry/csv.ts',
  'studio.registry.can.*': 'apps/platform-api/src/studio/registry/csv.ts',
  'studio.registry.csv.*': 'apps/platform-api/src/studio/registry/csv.ts',
  'studio.registry.fieldBy.*': 'apps/web/src/studio/agents/register/FieldsCard.tsx',
  'studio.registry.fieldColumn.*': 'apps/web/src/studio/agents/register/FieldsCard.tsx',
  'studio.registry.fieldKind.*': 'apps/web/src/studio/agents/register/FieldsCard.tsx',
  'studio.registry.file.row.*': 'apps/web/src/studio/agents/register/FileDialog.tsx',
  'studio.registry.file.why.*': 'apps/web/src/studio/agents/register/FileDialog.tsx',
  'studio.registry.misfit.*': 'apps/web/src/studio/agents/register/note-words.ts',
  'studio.registry.used.*': 'apps/web/src/studio/agents/register/filter-words.ts',
  'studio.registry.kind.*': 'apps/platform-api/src/studio/registry/csv.ts',
  'studio.registry.starts.*': 'apps/platform-api/src/studio/registry/csv.ts',
  'studio.registry.state.*': 'apps/platform-api/src/studio/registry/csv.ts',
  'studio.registry.nobody': 'apps/platform-api/src/studio/registry/csv.ts',
  'studio.registry.unnamed': 'apps/platform-api/src/studio/registry/csv.ts',
  'studio.store.delete.*': 'apps/web/src/studio/store/Decide.tsx',
  'studio.store.takeBack.*': 'apps/web/src/studio/store/Decide.tsx',
  'studio.store.withdraw.*': 'apps/web/src/studio/store/Decide.tsx',
  'studio.sentences.end.*': 'apps/web/src/studio/sentences/words.ts',
  'studio.sentences.end.most.*': 'apps/web/src/studio/sentences/words.ts',
  'studio.sentences.source.*': 'apps/web/src/studio/sentences/words.ts',
  'studio.sentences.without.*': 'apps/web/src/studio/sentences/words.ts',
  'studio.sentences.asked.is.*': 'apps/web/src/studio/sentences/Asked.tsx',
  'studio.sentences.asked.share.*': 'apps/web/src/studio/sentences/words.ts',
  'studio.sentences.work.share.*': 'apps/web/src/studio/sentences/words.ts',
  'studio.sentences.work.state.*': 'apps/web/src/studio/sentences/words.ts',
  // FLW-8: why a file or a part of it did not come in, what a drawing says that a workflow cannot, and what was done with a note.
  'studio.notes.colours.*': 'apps/web/src/studio/notes/NotePanel.tsx',
  'studio.asFile.as.*': 'apps/web/src/studio/as-file/SaveAsFileDialog.tsx',
  'studio.asFile.left.*': 'apps/web/src/studio/as-file/TakeInFile.tsx',
  'studio.asFile.other.*': 'apps/web/src/studio/as-file/taking.ts',
  'studio.asFile.refused.*': 'apps/web/src/studio/as-file/taking.ts',
  'studio.asFile.bpmn.left.*': 'apps/web/src/studio/as-file/taking.ts',
  'studio.asFile.bpmn.note.*': 'apps/web/src/studio/as-file/taking.ts',
  'studio.asFile.bpmn.refused.*': 'apps/web/src/studio/as-file/taking.ts',
  'studio.changes.notes.*': 'apps/web/src/studio/changes/NoteLines.tsx',
  // ORG-3: the rules of a unit, by the names of the fields, the kinds of data, the places and the rules themselves.
  'studio.unit.contentKind.*': 'apps/web/src/studio/units/rules-words.ts',
  'studio.unit.contentPlace.*': 'apps/web/src/studio/units/rules-words.ts',
  'studio.unit.contentRule.*': 'apps/web/src/studio/units/rules-words.ts',
  'studio.contentRules.at.*': 'apps/web/src/studio/content-rules/parts.tsx',
  'studio.contentRules.beginning.of.*': 'apps/web/src/studio/content-rules/BeginWith.tsx',
  'studio.contentRules.checks.away.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.checks.found.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.filesOutside.*': 'apps/web/src/studio/content-rules/Others.tsx',
  'studio.contentRules.filesOutside.then.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.fit.away.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.fit.several.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.fit.sure.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.fit.then.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.fit.why.*': 'apps/web/src/studio/content-rules/fit-words.ts',
  'studio.contentRules.example.agent.*': 'apps/web/src/studio/content-rules/Examples.tsx',
  'studio.contentRules.messages.ask': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.messages.refuse': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.talk.by.*': 'apps/web/src/studio/content-rules/Fit.tsx',
  'studio.contentRules.difference.column.*': 'apps/web/src/studio/content-rules/Draft.tsx',
  'studio.contentRules.difference.field.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.difference.part.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.example.fault.*': 'apps/web/src/studio/content-rules/try-words.ts',
  'studio.contentRules.example.then.*': 'apps/web/src/studio/content-rules/try-words.ts',
  'studio.contentRules.harm.*': 'apps/web/src/studio/content-rules/Harmful.tsx',
  'studio.contentRules.harm.away.*': 'apps/web/src/studio/content-rules/Harmful.tsx',
  'studio.contentRules.harm.choice.*': 'apps/web/src/studio/content-rules/Harmful.tsx',
  'studio.contentRules.harm.level.*': 'apps/web/src/studio/content-rules/Harmful.tsx',
  'studio.contentRules.harm.role.*': 'apps/web/src/studio/content-rules/Harmful.tsx',
  'studio.contentRules.harm.rule.*': 'apps/web/src/studio/content-rules/Harmful.tsx',
  'studio.contentRules.harm.says.*': 'apps/web/src/studio/content-rules/Harmful.tsx',
  // GRD-7: what a model still reads of a hidden date and of a hidden link.
  'studio.contentRules.hiddenAs.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.hiddenAs.date.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.hiddenAs.link.*': 'apps/web/src/studio/content-rules/words.ts',
  // GRD-4: rules in words that a model judges, by what follows, where they hold and why a text was not judged.
  'studio.contentRules.judged.away.*': 'apps/web/src/studio/content-rules/AgainstStandards.tsx',
  'studio.contentRules.judged.cost.*': 'apps/web/src/studio/content-rules/judged-words.ts',
  'studio.contentRules.judged.follow.*': 'apps/web/src/studio/content-rules/judged-words.ts',
  'studio.contentRules.judged.most.*': 'apps/web/src/studio/content-rules/AgainstStandards.tsx',
  'studio.contentRules.judged.most.unit.*': 'apps/web/src/studio/content-rules/AgainstStandards.tsx',
  'studio.contentRules.judged.often.column.*': 'apps/web/src/studio/content-rules/HowOften.tsx',
  'studio.contentRules.judged.often.problem.*': 'apps/web/src/studio/content-rules/HowOften.tsx',
  'studio.contentRules.judged.often.verdict.*': 'apps/web/src/studio/content-rules/HowOften.tsx',
  'studio.contentRules.judged.try.as.*': 'apps/web/src/studio/content-rules/TryJudged.tsx',
  'studio.contentRules.judged.where.*': 'apps/web/src/studio/content-rules/judged-words.ts',
  'studio.contentRules.judged.without.*': 'apps/web/src/studio/content-rules/judged-words.ts',
  'studio.contentRules.judged.without.then.*': 'apps/web/src/studio/content-rules/judged-words.ts',
  'studio.contentRules.kinds.choice.*': 'apps/web/src/studio/content-rules/PersonalData.tsx',
  'studio.contentRules.kinds.column.*': 'apps/web/src/studio/content-rules/PersonalData.tsx',
  'studio.contentRules.marks.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.marks.then.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.memory.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.runs.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.clouds.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.personal.*': 'apps/web/src/studio/content-rules/PersonalPage.tsx',
  'studio.contentRules.personal.beside.language.*': 'apps/web/src/studio/content-rules/BesideOurs.tsx',
  'studio.contentRules.personal.column.*': 'apps/web/src/studio/content-rules/PersonalPage.tsx',
  'studio.contentRules.personal.example.*': 'apps/web/src/studio/content-rules/PersonalPage.tsx',
  'studio.contentRules.personal.hidden.date.*': 'apps/web/src/studio/content-rules/PersonalPage.tsx',
  'studio.contentRules.personal.hidden.link.*': 'apps/web/src/studio/content-rules/PersonalPage.tsx',
  'studio.contentRules.models.*': 'apps/web/src/studio/content-rules/Models.tsx',
  'studio.contentRules.where.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.notHeld.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.outside.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.reach.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.reach.problem.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.review.not.*': 'apps/web/src/studio/content-rules/Draft.tsx',
  'studio.contentRules.sets.can.*': 'packages/agent-spec/src/content-rules/sets/points.ts',
  'studio.contentRules.sets.exceptionOf.*': 'apps/platform-api/src/studio/content-rules/period-json.ts',
  'studio.contentRules.sets.facts.*': 'packages/agent-spec/src/content-rules/sets/fact-words.ts',
  'studio.contentRules.sets.laws.by.*': 'apps/web/src/studio/content-rules/laws.ts',
  'studio.contentRules.sets.laws.tab.*': 'apps/web/src/studio/content-rules/LawsPage.tsx',
  'studio.contentRules.sets.of.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.sets.period.*': 'apps/platform-api/src/studio/content-rules/period-json.ts',
  'studio.contentRules.sets.period.csv.*': 'apps/platform-api/src/studio/content-rules/period-files.ts',
  'studio.contentRules.papers.csv.*': 'apps/platform-api/src/studio/content-rules/papers-archive.ts',
  'studio.contentRules.papers.readme.*': 'apps/platform-api/src/studio/content-rules/papers-archive.ts',
  'studio.contentRules.papers.pdf.*': 'apps/platform-api/src/studio/content-rules/papers-pdf.ts',
  'studio.contentRules.papers.point.*': 'apps/platform-api/src/studio/content-rules/papers-archive.ts',
  'studio.contentRules.papers.state.*': 'apps/platform-api/src/studio/content-rules/papers-archive.ts',
  'studio.contentRules.papers.evidence.*': 'apps/platform-api/src/studio/content-rules/papers-archive.ts',
  'studio.contentRules.papers.part.*': 'apps/web/src/studio/content-rules/papers/PapersPage.tsx',
  'studio.contentRules.papers.tab.*': 'apps/web/src/studio/content-rules/papers/PapersPage.tsx',
  'studio.contentRules.papers.filter.*': 'apps/web/src/studio/content-rules/papers/PapersPage.tsx',
  'studio.contentRules.sets.period.how.*': 'apps/web/src/studio/content-rules/laws.ts',
  'studio.contentRules.sets.period.list.*': 'apps/web/src/studio/content-rules/LawsPage.tsx',
  'studio.contentRules.sets.period.verdict.*': 'apps/web/src/studio/content-rules/TimeReportPage.tsx',
  'studio.contentRules.sets.points.*': 'packages/agent-spec/src/content-rules/sets/points.ts',
  'studio.contentRules.sets.proof.*': 'apps/web/src/studio/content-rules/SetPage.tsx',
  'studio.contentRules.sets.proofState.*': 'apps/web/src/studio/content-rules/SetPage.tsx',
  'studio.contentRules.sets.repair.*': 'apps/web/src/studio/content-rules/RuleParts.tsx',
  'studio.contentRules.sets.report.*': 'apps/web/src/studio/content-rules/SetPage.tsx',
  'studio.contentRules.sets.request.answer.*': 'apps/web/src/studio/content-rules/TimeReportPage.tsx',
  'studio.contentRules.sets.request.what.*': 'apps/web/src/studio/content-rules/TimeReportPage.tsx',
  'studio.contentRules.sets.says.*': 'apps/web/src/studio/content-rules/SetPage.tsx',
  'studio.contentRules.sets.state.*': 'apps/web/src/studio/content-rules/SetPage.tsx',
  'studio.contentRules.sets.time.*': 'apps/web/src/studio/content-rules/TimeReportPage.tsx',
  'studio.contentRules.sets.time.save.*': 'apps/web/src/studio/content-rules/TimeReportPage.tsx',
  'studio.contentRules.sets.time.tab.*': 'apps/web/src/studio/content-rules/TimeReportPage.tsx',
  'studio.contentRules.sets.time.wrong.*': 'apps/web/src/studio/content-rules/TimeReportPage.tsx',
  'studio.contentRules.sets.turn.*': 'apps/web/src/studio/content-rules/Sets.tsx',
  'studio.contentRules.sets.why.*': 'apps/web/src/studio/content-rules/SetPage.tsx',
  'studio.contentRules.signs.*': 'apps/web/src/studio/content-rules/try-words.ts',
  'studio.contentRules.sources.then.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.summary.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.title.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.topics.then.*': 'apps/web/src/studio/content-rules/words.ts',
  'studio.contentRules.try.at.*': 'apps/web/src/studio/content-rules/TryRulesPage.tsx',
  'studio.contentRules.try.found.column.*': 'apps/web/src/studio/content-rules/TriedText.tsx',
  'studio.contentRules.try.gap.*': 'apps/web/src/studio/content-rules/try-words.ts',
  'studio.contentRules.try.runtime.lacks.*': 'apps/web/src/studio/content-rules/AskRuntime.tsx',
  'studio.contentRules.try.says.*': 'apps/web/src/studio/content-rules/try-words.ts',
  'studio.unit.has.*': 'apps/web/src/studio/units/unit-dialogs.tsx',
  'studio.unit.limits.amount.*': 'apps/web/src/studio/units/limits-words.ts',
  'studio.unit.limits.at.*': 'apps/web/src/studio/units/LimitsCard.tsx',
  'studio.unit.limits.column.*': 'apps/web/src/studio/units/LimitsCard.tsx',
  'studio.unit.limits.deed.*': 'apps/web/src/studio/units/LimitsCard.tsx',
  'studio.unit.limits.deedOf.*': 'apps/web/src/studio/units/LimitsCard.tsx',
  'studio.unit.limits.end.*': 'apps/web/src/studio/units/LimitDialogs.tsx',
  'studio.unit.limits.endMeans.*': 'apps/web/src/studio/units/LimitDialogs.tsx',
  'studio.unit.limits.form.per.*': 'apps/web/src/studio/units/LimitDialogs.tsx',
  'studio.unit.limits.in.*': 'apps/web/src/studio/units/LimitsCard.tsx',
  'studio.unit.limits.layer.*': 'apps/web/src/studio/units/LimitsCard.tsx',
  'studio.unit.limits.more.amount.*': 'apps/web/src/studio/units/LimitDialogs.tsx',
  'studio.unit.limits.per.*': 'apps/web/src/studio/units/limits-words.ts',
  'studio.unit.limits.said.*': 'apps/web/src/studio/units/LimitsCard.tsx',
  'studio.unit.limits.state.*': 'apps/web/src/studio/units/LimitsCard.tsx',
  'studio.unit.limits.what.*': 'apps/web/src/studio/units/LimitDialogs.tsx',
  'studio.unit.limits.wrong.*': 'apps/web/src/studio/units/LimitDialogs.tsx',
  'studio.unit.place.text.*': 'apps/web/src/studio/units/Belongs.tsx',
  'studio.unit.rule.name.*': 'apps/web/src/studio/units/RulesCard.tsx',
  'studio.unit.rule.title.*': 'apps/web/src/studio/units/RuleDialogs.tsx',
  'studio.unit.rules.by.*': 'apps/web/src/studio/units/RulesCard.tsx',
  'studio.changes.count.*': 'apps/web/src/studio/changes/values.ts',
  'studio.changes.part.*': 'apps/web/src/studio/changes/places.ts',
  'studio.changes.inside.*': 'apps/web/src/studio/changes/places.ts',
  // STU-5: the fields, the choices and the forms of the package format, by their names in the file, and what the canvas says about a save.
  'studio.form.label.*': 'apps/web/src/studio/form/labels.ts',
  // The documents and the facts of a package say who asks for them in words of their own, by the words the page hands over.
  'studio.documents.errors.*': 'apps/web/src/studio/documents/reading-store.ts',
  'studio.map.notRight.*': 'apps/web/src/studio/ontology/AnswersNotRight.tsx',
  'studio.try.chat.test.rows.*': 'apps/web/src/studio/try/chat/test-rows.ts',
  'studio.try.comes.fact.*': 'apps/web/src/studio/try/Comes.tsx',
  'studio.try.comes.leftOut.*': 'apps/web/src/studio/try/Comes.tsx',
  'studio.try.comes.may.*': 'apps/web/src/studio/try/Comes.tsx',
  'studio.try.comes.standsFor.*': 'apps/web/src/studio/try/Comes.tsx',
  'studio.try.right.example.*': 'apps/web/src/studio/try/chat/WasItRight.tsx',
  'studio.try.right.mine.*': 'apps/web/src/studio/try/chat/WasItRight.tsx',
  'studio.try.right.other.*': 'apps/web/src/studio/try/chat/WasItRight.tsx',
  'studio.try.right.what.*': 'apps/web/src/studio/try/chat/WasItRight.tsx',
  'studio.try.sheet.*': 'apps/web/src/studio/try/chat/sheet-words.ts',
  'studio.try.table.way.*': 'apps/web/src/studio/try/TableOfTool.tsx',
  'studio.tables.dmn.left.*': 'apps/web/src/studio/tables/DmnDialog.tsx',
  'studio.tables.dmn.note.*': 'apps/web/src/studio/tables/DmnDialog.tsx',
  'studio.tables.dmn.refused.*': 'apps/web/src/studio/tables/DmnDialog.tsx',
  'studio.form.way.*': 'apps/web/src/studio/form/labels.ts',
  'studio.form.choice.*': 'apps/web/src/studio/form/labels.ts',
  'studio.form.nameForm.*': 'apps/web/src/studio/form/FieldForm.tsx',
  'studio.edit.state.*': 'apps/web/src/studio/edit/EditNotes.tsx',
  'studio.edit.both.*': 'apps/web/src/studio/edit/EditNotes.tsx',
  'studio.edit.step.*': 'apps/web/src/studio/edit/StepPanel.tsx',
  'studio.edit.web.*': 'apps/web/src/studio/edit/WebRow.tsx',
  'studio.edit.newTemplate.kinds.*': 'apps/web/src/studio/edit/NewTemplateDialog.tsx',
  'studio.edit.places.state.*': 'apps/web/src/studio/edit/TemplatePlaces.tsx',
  'studio.edit.parts.*': 'apps/web/src/studio/edit/PartsPanel.tsx',
  'studio.edit.texts.place.*': 'apps/web/src/studio/edit/TextsRow.tsx',
  'studio.edit.questions.ask.*': 'apps/web/src/studio/edit/FourQuestions.tsx',
  'studio.edit.allow.*': 'apps/web/src/studio/edit/AllowIt.tsx',
  'studio.texts.question.*': 'apps/web/src/studio/texts/ProjectTextsDialog.tsx',
  'studio.form.type.*': 'apps/web/src/studio/form/ValueChoice.tsx',
  'studio.code.kinds.*': 'apps/web/src/studio/code/FileList.tsx',
  'studio.code.mark.*': 'apps/web/src/studio/code/FileList.tsx',
  'studio.code.newFile.about.*': 'apps/web/src/studio/code/NewFile.tsx',
  'studio.code.newFile.kinds.*': 'apps/web/src/studio/code/NewFile.tsx',
  'studio.ready.about.*': 'apps/web/src/studio/ready/ReadyDialog.tsx',
  'studio.proposals.is.*': 'apps/web/src/studio/ready/Proposals.tsx',
  // STP-1: why a signature is not right, and which half of a made-up key the partner gets.
  'studio.protect.why.*': 'apps/web/src/studio/protect/TryProtect.tsx',
  'studio.protect.half.*': 'apps/web/src/studio/protect/TryProtect.tsx',
  'studio.ready.group.*': 'apps/web/src/studio/ready/ReadyDialog.tsx',
  'studio.ready.own.runtime.*': 'apps/web/src/studio/ready/OwnFields.tsx',
  'studio.ready.own.type.*': 'apps/web/src/studio/ready/OwnFields.tsx',
  'studio.ready.own.why.*': 'apps/web/src/studio/ready/OwnFields.tsx',
  'studio.reshape.days.*': 'apps/web/src/studio/reshape/RecipeForm.tsx',
  'studio.reshape.merge.*': 'apps/web/src/studio/reshape/RecipeForm.tsx',
  'studio.reshape.rows.*': 'apps/web/src/studio/reshape/RecipeForm.tsx',
  'studio.reshape.share.*': 'apps/web/src/studio/reshape/RecipeForm.tsx',
  'studio.reshape.sums.*': 'apps/web/src/studio/reshape/RecipeForm.tsx',
  'studio.judges.check.*': 'apps/web/src/studio/changes/values.ts',
  'studio.judges.chips.*': 'apps/web/src/studio/judges/JudgeList.tsx',
  'studio.judges.lines.*': 'apps/web/src/studio/judges/JudgeForm.tsx',
  'studio.judges.looksAt.*': 'apps/web/src/studio/judges/words.ts',
  'studio.judges.page.*': 'apps/web/src/studio/judges/JudgeFacts.tsx',
  'studio.judges.program.begin.*': 'apps/web/src/studio/judges/program-draft.ts',
  'studio.judges.program.value.kinds.*': 'apps/web/src/studio/judges/ProgramValues.tsx',
  'studio.judges.realWork.*': 'apps/web/src/studio/judges/JudgeForm.tsx',
  'studio.judges.sees.*': 'apps/web/src/studio/judges/JudgeForm.tsx',
  'studio.judges.texts.*': 'apps/web/src/studio/judges/AddAnswers.tsx',
  'studio.mailDesigns.list.is.*': 'apps/web/src/studio/mail-designs/DesignsPage.tsx',
  'studio.mailDesigns.own.places.*': 'apps/web/src/studio/mail-designs/words.ts',
  'studio.mailDesigns.own.what.*': 'apps/web/src/studio/mail-designs/Look.tsx',
  'studio.mailDesigns.state.*': 'apps/web/src/studio/mail-designs/Versions.tsx',
  'companyMap.example.ask.*': 'apps/web/src/company-map/example/ExampleAsk.tsx',
  'companyMap.first.*': 'apps/web/src/company-map/FirstSteps.tsx',
  'companyMap.goBack.becomes.*': 'apps/web/src/company-map/versions/BackDialog.tsx',
  'companyMap.goBack.refused.*': 'apps/web/src/company-map/versions/BackDialog.tsx',
  'companyMap.graph.beside.*': 'apps/web/src/company-map/graph/Beside.tsx',
  'companyMap.graph.decide.*': 'apps/web/src/company-map/graph/decide/Evidence.tsx',
  'companyMap.graph.decide.keeps.*': 'apps/web/src/company-map/graph/decide/ProposalsCard.tsx',
  'companyMap.graph.edit.act.*': 'apps/web/src/company-map/graph/edit/BoxMenu.tsx',
  'companyMap.graph.edit.choice.*': 'apps/web/src/company-map/graph/edit/Effects.tsx',
  'companyMap.graph.edit.clash.*': 'apps/web/src/company-map/graph/edit/CompareDialog.tsx',
  'companyMap.graph.edit.effect.*': 'apps/web/src/company-map/graph/edit/Effects.tsx',
  'companyMap.graph.edit.join.no.*': 'apps/web/src/company-map/graph/edit/JoinDialog.tsx',
  'companyMap.graph.edit.link.no.*': 'apps/web/src/company-map/graph/edit/LinkDialog.tsx',
  'companyMap.graph.edit.meanwhile.*': 'apps/web/src/company-map/graph/edit/Changes.tsx',
  'companyMap.graph.edit.pick.*': 'apps/web/src/company-map/graph/edit/use-editing.tsx',
  'companyMap.graph.edit.saved.*': 'apps/web/src/company-map/graph/edit/Changes.tsx',
  'companyMap.graph.edit.split.*': 'apps/web/src/company-map/graph/edit/SplitDialog.tsx',
  'companyMap.graph.edit.uses.of.*': 'apps/web/src/company-map/graph/edit/Changes.tsx',
  'companyMap.graph.edit.why.*': 'apps/web/src/company-map/graph/edit/Effects.tsx',
  'companyMap.graph.keys.*': 'apps/web/src/company-map/graph/KeysCard.tsx',
  'companyMap.graph.legend.*': 'apps/web/src/company-map/graph/GraphView.tsx',
  'companyMap.keys.*': 'apps/web/src/company-map/KeyTable.tsx',
  'companyMap.kind.*': 'apps/web/src/company-map/graph/words.ts',
  'companyMap.kinds.*': 'apps/web/src/company-map/FiltersBar.tsx',
  'companyMap.leading.*': 'apps/web/src/company-map/leads/LeadingFields.tsx',
  'companyMap.leading.both.*': 'apps/web/src/company-map/leads/leads-words.ts',
  'companyMap.leading.counts.*': 'apps/web/src/company-map/leads/leads-words.ts',
  'companyMap.leading.list.*': 'apps/web/src/company-map/leads/Differences.tsx',
  'companyMap.leading.list.why.*': 'apps/web/src/company-map/leads/leads-words.ts',
  'companyMap.leading.why.*': 'apps/web/src/company-map/leads/LeadingFields.tsx',
  'companyMap.match.beside.again.*': 'apps/web/src/company-map/matches/LookAtPairs.tsx',
  'companyMap.match.beside.first.*': 'apps/web/src/company-map/matches/LookAtPairs.tsx',
  'companyMap.match.beside.gone.*': 'apps/web/src/company-map/matches/LookAtPairs.tsx',
  'companyMap.match.beside.instead.*': 'apps/web/src/company-map/matches/LookAtPairs.tsx',
  'companyMap.match.beside.last.*': 'apps/web/src/company-map/matches/LookAtPairs.tsx',
  'companyMap.match.beside.said.*': 'apps/web/src/company-map/matches/LookAtPairs.tsx',
  'companyMap.match.forget.*': 'apps/web/src/company-map/matches/MatchParts.tsx',
  'companyMap.match.kept.paused.*': 'apps/web/src/company-map/matches/MatchParts.tsx',
  'companyMap.match.nearly.*': 'apps/web/src/company-map/matches/match-words.ts',
  'companyMap.match.number.*': 'apps/web/src/company-map/matches/MatchParts.tsx',
  'companyMap.match.of.*': 'apps/web/src/company-map/matches/match-words.ts',
  'companyMap.match.pairs.*': 'apps/web/src/company-map/matches/MatchPairs.tsx',
  'companyMap.match.refused.*': 'apps/web/src/company-map/matches/match-words.ts',
  'companyMap.match.step.*': 'apps/web/src/company-map/matches/match-words.ts',
  'companyMap.match.why.*': 'apps/web/src/company-map/matches/match-words.ts',
  'companyMap.match.write.*': 'apps/web/src/company-map/matches/MatchFields.tsx',
  'companyMap.files.becomes.*': 'apps/web/src/company-map/files/BringFiles.tsx',
  'companyMap.files.doing.*': 'apps/web/src/company-map/files/BringFiles.tsx',
  'companyMap.files.notPacked.*': 'apps/web/src/company-map/files/BringFiles.tsx',
  'companyMap.files.note.*': 'apps/web/src/company-map/files/BringFiles.tsx',
  'companyMap.files.says.*': 'apps/web/src/company-map/files/BringFiles.tsx',
  'companyMap.home.problem.*': 'apps/web/src/company-map/files/HomeCard.tsx',
  'companyMap.model.already.before.*': 'apps/web/src/company-map/drafts/CompareStep.tsx',
  'companyMap.model.already.then.*': 'apps/web/src/company-map/drafts/CompareStep.tsx',
  'companyMap.model.choose.*': 'apps/web/src/company-map/drafts/CompareStep.tsx',
  'companyMap.model.count.*': 'apps/web/src/company-map/drafts/CompareStep.tsx',
  'companyMap.model.field.*': 'apps/web/src/company-map/drafts/CompareStep.tsx',
  'companyMap.model.format.*': 'apps/web/src/company-map/drafts/model-words.ts',
  'companyMap.model.from.*': 'apps/web/src/company-map/drafts/FilesStep.tsx',
  'companyMap.model.instead.*': 'apps/web/src/company-map/drafts/model-words.ts',
  'companyMap.model.many.*': 'apps/web/src/company-map/drafts/model-words.ts',
  'companyMap.model.name.*': 'apps/web/src/company-map/drafts/FilesStep.tsx',
  'companyMap.model.notTried.*': 'apps/web/src/company-map/drafts/model-words.ts',
  'companyMap.model.note.*': 'apps/web/src/company-map/drafts/model-words.ts',
  'companyMap.model.part.*': 'apps/web/src/company-map/drafts/model-words.ts',
  'companyMap.model.reading.*': 'apps/web/src/company-map/drafts/FilesStep.tsx',
  'companyMap.model.refused.*': 'apps/web/src/company-map/drafts/model-words.ts',
  'companyMap.model.rest.*': 'apps/web/src/company-map/drafts/CompareStep.tsx',
  'companyMap.model.which.*': 'apps/web/src/company-map/drafts/FilesStep.tsx',
  'companyMap.model.why.*': 'apps/web/src/company-map/drafts/model-words.ts',
  'companyMap.notes.done.*': 'apps/web/src/company-map/notes/NoteRow.tsx',
  'companyMap.notes.only.*': 'apps/web/src/company-map/notes/NotesPage.tsx',
  'companyMap.notes.state.*': 'apps/web/src/company-map/notes/words.ts',
  'companyMap.notes.why.*': 'apps/web/src/company-map/notes/NotesPage.tsx',
  'companyMap.onMap.*': 'apps/web/src/company-map/notes/OnMap.tsx',
  'companyMap.paperChanges.what.*': 'apps/web/src/company-map/sources/changes.ts',
  'companyMap.plain.link.*': 'apps/web/src/company-map/plain.ts',
  'companyMap.plain.numberTax.*': 'apps/web/src/company-map/plain.ts',
  'companyMap.risk.*': 'apps/web/src/company-map/EntryCard.tsx',
  'companyMap.sources.column.*': 'apps/web/src/company-map/sources/SourceList.tsx',
  'companyMap.sources.found.how.*': 'apps/web/src/company-map/sources/FoundCard.tsx',
  'companyMap.sources.seenBy.*': 'apps/web/src/company-map/sources/OneSource.tsx',
  'companyMap.sources.way.*': 'apps/web/src/company-map/sources/words.ts',
  'companyMap.sources.ways.cowork.*': 'apps/web/src/company-map/sources/OneSource.tsx',
  'companyMap.sources.ways.runtime.*': 'apps/web/src/company-map/sources/OneSource.tsx',
  'companyMap.sources.ways.share.*': 'apps/web/src/company-map/sources/words.ts',
  'companyMap.state.*': 'apps/web/src/company-map/graph/words.ts',
  'companyMap.uses.*': 'apps/web/src/company-map/versions/Uses.tsx',
  'companyMap.values.*': 'apps/web/src/company-map/versions/Values.tsx',
  'companyMap.versions.became.*': 'apps/web/src/company-map/versions/ChangedEntry.tsx',
  'companyMap.versions.made.*': 'apps/web/src/company-map/versions/words.ts',
  'companyMap.versions.means.*': 'apps/web/src/company-map/versions/ChangedEntry.tsx',
  'companyMap.versions.total.*': 'apps/web/src/company-map/versions/VersionsPage.tsx',
  'companyMap.walks.*': 'apps/web/src/company-map/WalksCard.tsx',
  'companyMap.why.*': 'apps/web/src/company-map/EntryCard.tsx',
  'companyMap.write.about.*': 'apps/web/src/company-map/write/NewEntry.tsx',
  'companyMap.write.call.*': 'apps/web/src/company-map/write/EntryForm.tsx',
  'companyMap.write.link.*': 'apps/web/src/company-map/write/LinkFields.tsx',
  'companyMap.write.titleHint.*': 'apps/web/src/company-map/write/EntryForm.tsx',
  'studio.map.about.*': 'apps/web/src/studio/ontology/EntryView.tsx',
  'studio.map.check.*': 'apps/web/src/studio/ontology/EntryView.tsx',
  'studio.map.checked.*': 'apps/web/src/studio/ontology/entry-words.ts',
  'studio.map.did.*': 'apps/web/src/studio/ontology/map-words.ts',
  'studio.map.does.*': 'apps/web/src/studio/ontology/EntryView.tsx',
  'studio.map.done.*': 'apps/web/src/studio/ontology/MapView.tsx',
  'studio.map.drafts.count.*': 'apps/web/src/studio/ontology/FilePage.tsx',
  'studio.map.field.*': 'apps/web/src/studio/ontology/entry-words.ts',
  'studio.map.file.command.*': 'apps/web/src/studio/ontology/FilePage.tsx',
  'studio.map.filter.states.*': 'apps/web/src/studio/ontology/MapList.tsx',
  'studio.map.found.*': 'apps/web/src/studio/ontology/EntryView.tsx',
  'studio.map.history.*': 'apps/web/src/studio/ontology/EntryView.tsx',
  'studio.map.kind.*': 'apps/web/src/studio/ontology/entry-words.ts',
  'studio.map.match.field.*': 'apps/web/src/company-map/matches/MatchParts.tsx',
  'studio.map.match.row.*': 'apps/web/src/studio/ontology/entry-words.ts',
  'studio.map.point.*': 'apps/web/src/studio/ontology/EntryView.tsx',
  'studio.map.questions.condition.op.*': 'apps/web/src/studio/ontology/questions/form-parts.tsx',
  'studio.map.questions.condition.person.*': 'apps/web/src/studio/ontology/questions/form-parts.tsx',
  'studio.map.questions.database.why.*': 'apps/web/src/studio/ontology/questions/DatabasePage.tsx',
  'studio.map.questions.form.how.*': 'apps/web/src/studio/ontology/questions/NumberFields.tsx',
  'studio.map.questions.form.taxIs.*': 'apps/web/src/studio/ontology/questions/TableFields.tsx',
  'studio.map.questions.may.*': 'apps/web/src/studio/ontology/questions/TableFields.tsx',
  'studio.map.questions.mayToo.*': 'apps/web/src/studio/ontology/questions/AskedCards.tsx',
  'studio.map.questions.newNumber.lacks.*': 'apps/web/src/studio/ontology/questions/NumberPage.tsx',
  'studio.map.questions.views.*': 'apps/web/src/studio/ontology/MapView.tsx',
  'studio.map.questions.work.*': 'apps/web/src/studio/ontology/questions/Working.tsx',
  'studio.map.refused.*': 'apps/web/src/studio/ontology/map-words.ts',
  'studio.map.results.count.*': 'apps/web/src/studio/ontology/FilePage.tsx',
  'studio.map.results.leftOut.*': 'apps/web/src/studio/ontology/FilePage.tsx',
  'studio.map.risk.*': 'apps/web/src/studio/ontology/MapList.tsx',
  'studio.map.says.*': 'packages/shared/src/databases/point-words.ts',
  'studio.map.service.address.refused.*': 'apps/web/src/studio/ontology/service/FromWhere.tsx',
  'studio.map.service.connection.access.*': 'apps/web/src/studio/ontology/service/ServicePage.tsx',
  'studio.map.service.becomes.*': 'apps/web/src/studio/ontology/service/Operations.tsx',
  'studio.map.service.cannot.*': 'apps/web/src/studio/ontology/service/Operations.tsx',
  'studio.map.service.compared.*': 'apps/web/src/studio/ontology/service/Compared.tsx',
  'studio.map.service.draft.needs.*': 'apps/web/src/studio/ontology/service/ServicePage.tsx',
  'studio.map.service.form.*': 'apps/web/src/studio/ontology/service/FromWhere.tsx',
  'studio.map.service.look.*': 'apps/web/src/studio/ontology/service/Operations.tsx',
  'studio.map.service.name.connection.*': 'apps/web/src/studio/ontology/service/ServicePage.tsx',
  'studio.map.service.name.ref.*': 'apps/web/src/studio/ontology/service/ServicePage.tsx',
  'studio.map.service.paste.*': 'apps/web/src/studio/ontology/service/FromWhere.tsx',
  'studio.map.service.reading.*': 'apps/web/src/studio/ontology/service/FromWhere.tsx',
  'studio.map.service.refused.*': 'apps/web/src/studio/ontology/service/FromWhere.tsx',
  'studio.map.service.taken.*': 'apps/web/src/studio/ontology/service/FromWhere.tsx',
  'studio.map.texts.ended.*': 'apps/web/src/studio/ontology/texts/words.ts',
  'studio.map.texts.from.*': 'apps/web/src/studio/ontology/texts/CallCard.tsx',
  'studio.map.texts.kind.*': 'apps/web/src/studio/ontology/texts/CallCard.tsx',
  'studio.map.texts.list.of.*': 'apps/web/src/studio/ontology/texts/CallList.tsx',
  'studio.map.texts.look.promise.*': 'apps/web/src/studio/ontology/texts/Beside.tsx',
  'studio.map.texts.measure.side.*': 'apps/web/src/studio/ontology/texts/Beside.tsx',
  'studio.map.texts.refused.*': 'apps/web/src/studio/ontology/texts/words.ts',
  'studio.map.texts.round.of.*': 'apps/web/src/studio/ontology/texts/RoundPart.tsx',
  'studio.map.texts.state.*': 'apps/web/src/studio/ontology/texts/parts.tsx',
  'studio.map.texts.thrown.*': 'apps/web/src/studio/ontology/texts/CallCard.tsx',
  'studio.map.texts.weak.*': 'apps/web/src/studio/ontology/texts/CallCard.tsx',
  'studio.map.state.*': 'apps/web/src/studio/ontology/EntryView.tsx',
  // EVL-4: the tests of a project. What a value has to be, the lists of a set, why a case waits and what a file is like.
  'studio.tables.columns.kinds.*': 'apps/web/src/studio/tables/ColumnDialog.tsx',
  'studio.tables.columns.missing.*': 'apps/web/src/studio/tables/ColumnDialog.tsx',
  'studio.tables.columns.types.*': 'apps/web/src/studio/tables/ColumnDialog.tsx',
  'studio.tables.problem.*': 'apps/web/src/studio/tables/Findings.tsx',
  'studio.tables.spelling.*': 'apps/web/src/studio/tables/table-words.ts',
  'studio.tables.state.*': 'apps/web/src/studio/tables/TableEditor.tsx',
  'studio.tables.variants.both.what.*': 'apps/web/src/studio/tables/Findings.tsx',
  'studio.tables.variants.choice.*': 'apps/web/src/studio/tables/variants/VariantDialog.tsx',
  'studio.tables.variants.compare.*': 'apps/web/src/studio/tables/variants/CompareDialog.tsx',
  'studio.tables.variants.wrongValues.*': 'apps/web/src/studio/tables/variants/VariantDialog.tsx',
  'studio.tables.written.*': 'apps/web/src/studio/tables/Findings.tsx',
  'studio.tables.ways.*': 'apps/web/src/studio/tables/ways.ts',
  // RDY-2: a line of what was measured with every part on, by its name.
  'studio.parts.cost.line.*': 'apps/web/src/studio/parts/Measured.tsx',
  'studio.parts.tests.suite.*': 'apps/web/src/studio/parts/Measured.tsx',
  'studio.tests.wrong.*': 'apps/web/src/studio/tests/parts.tsx',
  // EVA-6: sets out of real runs, and a set as a file.
  'studio.tests.runs.list.*': 'apps/web/src/studio/tests/SetPage.tsx',
  'studio.tests.runs.none.*': 'apps/web/src/studio/tests/runs/RunsPage.tsx',
  'studio.tests.runs.column.*': 'apps/web/src/studio/tests/runs/RunRow.tsx',
  'studio.tests.runs.mark.*': 'apps/web/src/studio/tests/runs/RunRow.tsx',
  'studio.tests.runs.say.*': 'apps/web/src/studio/tests/runs/RunRow.tsx',
  'studio.tests.runs.did.*': 'apps/web/src/studio/tests/runs/RunRow.tsx',
  'studio.tests.runs.says.*': 'apps/web/src/studio/tests/runs/RunRow.tsx',
  'studio.tests.runs.state.*': 'apps/web/src/studio/tests/runs/end.ts',
  'studio.tests.runs.kind.*': 'apps/web/src/studio/tests/runs/Replaced.tsx',
  'studio.tests.runs.replaced.*': 'apps/web/src/studio/tests/runs/Replaced.tsx',
  'studio.tests.runs.into.*': 'apps/web/src/studio/tests/runs/IntoProject.tsx',
  'studio.tests.runs.refused.*': 'apps/web/src/studio/tests/problems.ts',
  'studio.tests.saved.*': 'apps/web/src/studio/tests/SavedPage.tsx',
  'studio.tests.kinds.*': 'apps/web/src/studio/tests/SetForm.tsx',
  'studio.tests.sets.tests.*': 'apps/web/src/studio/tests/Overview.tsx',
  'studio.tests.package.why.*': 'apps/web/src/studio/tests/Overview.tsx',
  'studio.tests.cases.list.*': 'apps/web/src/studio/tests/SetPage.tsx',
  'studio.tests.cases.about.*': 'apps/web/src/studio/tests/SetPage.tsx',
  'studio.tests.cases.none.*': 'apps/web/src/studio/tests/SetPage.tsx',
  'studio.tests.case.because.*': 'apps/web/src/studio/tests/CaseCard.tsx',
  'studio.tests.case.result.*': 'apps/web/src/studio/tests/CaseCard.tsx',
  'studio.tests.case.decided.*': 'apps/web/src/studio/tests/CaseCard.tsx',
  'studio.tests.columns.dayOrders.*': 'apps/web/src/studio/tests/ColumnsForm.tsx',
  'studio.tests.columns.personalKinds.*': 'apps/web/src/studio/tests/ColumnsForm.tsx',
  'studio.tests.columns.startKinds.*': 'apps/web/src/studio/tests/ColumnsForm.tsx',
  'studio.tests.file.characterSets.*': 'apps/web/src/studio/tests/FilePage.tsx',
  'studio.tests.file.separators.*': 'apps/web/src/studio/tests/FilePage.tsx',
  'studio.tests.file.kept.*': 'apps/web/src/studio/tests/FilePage.tsx',
  'studio.tests.found.place.*': 'apps/web/src/studio/tests/FileCases.tsx',
  'studio.tours.said.*': 'apps/web/src/studio/tours/ShellTours.tsx',
  'studio.findings.audit.csv.*': 'apps/platform-api/src/studio/improve/all/audit-view.ts',
  'studio.findings.report.csv.*': 'apps/platform-api/src/studio/improve/all/report.ts',
  // The message that a press on "Send a test" sends to Teams, Slack or an own address.
  'studio.findings.chatTest.*': 'apps/platform-api/src/studio/improve/all/chat-words.ts',
  'studio.trend.csv.*': 'apps/platform-api/src/studio/trend/csv.ts',
  'studio.trend.about.*': 'apps/web/src/studio/trend/Trend.tsx',
  'studio.trend.measure.*': 'apps/web/src/studio/trend/Trend.tsx',
  'studio.trend.save.*': 'apps/web/src/studio/trend/Trend.tsx',
  'studio.trend.source.*': 'apps/platform-api/src/studio/trend/csv.ts',
  'studio.trend.table.*': 'apps/web/src/studio/trend/Trend.tsx',
  'studio.trend.result.*': 'apps/web/src/studio/trend/Trend.tsx',
  'studio.trend.fell.*': 'apps/web/src/studio/trend/words.ts',
  'studio.trend.rose.*': 'apps/web/src/studio/trend/words.ts',
}

/** The group that work items must not use (`specs.workItems` instead). */
export const REJECTED_SPECS_GROUPS: Readonly<Record<string, string>> = {
  items: 'workItems',
}

/** The owner of one locale key, or `undefined` when its prefix or group is not registered. */
export function ownerOfKey(key: string): KeyOwner | undefined {
  const [top, group] = key.split('.')
  if (top === undefined || !Object.hasOwn(TOP_LEVEL_PREFIXES, top)) return undefined
  if (top !== 'specs') return TOP_LEVEL_PREFIXES[top]
  if (DESKTOP_LEAF_KEYS.includes(key)) return 'desktop'
  if (group === undefined || !Object.hasOwn(SPECS_GROUPS, group)) return undefined
  return SPECS_GROUPS[group]
}
