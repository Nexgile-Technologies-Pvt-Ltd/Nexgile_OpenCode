/**
 * What the OpenAPI document says about the routes of Studio that a program reaches (OPN-1): one sentence for each, and an example of its own
 * where the one that is made from the schemas says too little (`../../http/examples.ts`). A test reads every example with the schemas of its route.
 */

export interface RouteWords {
  says: string
  /** The body of the request, or the fields of its form. */
  body?: unknown
  /** Fields of the answer: the others are made from the schema. */
  answer?: unknown
}

const RUN = {
  id: '01a2b3c4-7a10-7c3e-8a55-3f0c5d2e9b71', version: 13, runtime: { id: '01a2b3c4-2f40-7b1d-9c22-6e8a0b7d4c10', name: 'Finance, test machine' }, area: 'try-out',
  startedBy: { id: '01a2b3c4-0b20-7d2a-8f31-1c9e4a6b5d80', name: 'Eddie Editor', token: 'build-server' }, startedAt: '2026-12-28T09:30:00.000Z',
}
const BUILD = { 'agent-package.yaml': 'format: nexgile.agents/v1\nname: refund\nversion: "1.4.0"\n', 'agents/letter-reader.yaml': 'id: letter-reader\ntitle: Reads the letter\n' }
const FILES = Object.entries(BUILD).map(([path, content]) => ({ path, content }))

export const STUDIO_ROUTE_WORDS: Readonly<Record<string, RouteWords>> = {
  // the way of a build server
  'studio.pipeline.send': {
    says: 'Send a whole package as the newest version. It is checked first, and its tests begin in a connected Runtime. A package with a mistake is not kept.',
    body: { package: '(the bytes of refunds.tar.gz)', message: 'Build 4711: a lower limit' },
    answer: {
      version: 13, saved: true, joined: null, check: { warnings: 0, findings: [] }, map: { approved: 4, notApproved: 1 },
      left: { total: 1, files: [{ file: 'README.md', why: 'no_part' }] }, tests: { state: 'started', isNew: true, run: { ...RUN, state: 'waiting', takenAt: null, endedAt: null, message: null } },
    },
  },
  'studio.pipeline.check': {
    says: 'Check a package as sending it would, and keep nothing: for a pull request.',
    body: { package: '(the bytes of refunds.tar.gz)' }, answer: { files: 14, check: { warnings: 0, findings: [] }, left: { total: 0, files: [] } },
  },
  'studio.pipeline.tests': {
    says: 'One run of the tests with its report. With `wait` the answer comes when the run is over, or after so many seconds.',
    answer: { run: { ...RUN, state: 'done', takenAt: '2026-12-28T09:30:04.000Z', endedAt: '2026-12-28T09:33:12.000Z', message: null }, isOver: true },
  },
  'studio.pipeline.release': {
    says: 'How far a release is, and which connected Runtimes work with it. With `wait` the answer comes when it is where `until` says, or can never get there.',
    answer: {
      step: 'published', isReached: true, isOver: true,
      places: [{ runtime: { id: '01a2b3c4-3e50-7c6d-8b7a-5f4e3d2c1b0a', name: 'Finance' }, area: 'finance', isTest: false, isThere: true, version: '1.3.0', isThis: false }],
    },
  },
  'studio.releases.addReport': { says: 'Add the report of tests that ran elsewhere, such as on the build server.' },
  'studio.releases.ask': { says: 'Ask for a release of the newest version. A person approves it, and a person signs it.', body: { version: 13, words: 'A lower limit for refunds.' } },
  'studio.releases.withdraw': { says: 'Withdraw a release that you asked for.' },
  'studio.releases.page': { says: 'What the newest version still needs before somebody can ask for its release.' },
  'studio.releases.list': { says: 'The releases of a project, the newest first.' },
  'studio.releases.get': { says: 'One release: what changed, its tests, and who approved it.' },
  'studio.releases.file': { says: 'The signed file of a release, as a Runtime installs it.' },
  'studio.releases.runTests': { says: 'Start the tests of a version in a connected Runtime. The report is kept with the project.', body: { version: 13, runtimeId: RUN.runtime.id, area: 'try-out' } },
  'studio.releases.stopTests': { says: 'Stop a run of the tests.' },
  // projects and versions
  'studio.home.get': { says: 'How many projects there are, and what waits for you.' },
  'studio.projects.list': { says: 'The projects that you see.' },
  'studio.projects.create': { says: 'Make a project, empty or with files.', body: { title: 'Refunds', description: 'Pays money back after a complaint.', files: FILES } },
  'studio.projects.get': { says: 'One project, with the number of its newest version.' },
  'studio.projects.update': { says: 'Change the title or the description of a project.', body: { title: 'Refunds and credits' } },
  'studio.projects.delete': { says: 'Delete a project. It can be brought back for 30 days.' },
  'studio.projects.bringBack': { says: 'Bring a deleted project back.' },
  'studio.versions.list': { says: 'The versions of a project, the newest first.' },
  'studio.versions.sittings': { says: 'The versions of a project, put together by who changed something in one go.' },
  'studio.versions.get': { says: 'One version: who made it, when, and which files it changed.' },
  'studio.versions.files': { says: 'The names and sizes of the files of a version.' },
  'studio.versions.file': { says: 'One file of a version, with its text.' },
  'studio.versions.package': { says: 'All files of a version, with their texts.' },
  'studio.versions.download': { says: 'A version as one file: a .zip or a .tar.gz.' },
  'studio.versions.compare': { says: 'What differs between two versions, in words.' },
  'studio.versions.save': {
    says: 'Save some files as a new version. `base` is the version that you changed: what others saved since then stays.',
    body: { base: 12, files: FILES.slice(0, 1), deleted: [], message: 'Version 1.4.0' },
  },
  'studio.versions.restore': { says: 'Make an old version the newest one again.' },
  'studio.git.get': { says: 'The repository of a project, and whether both hold the same.' },
  'studio.git.look': { says: 'Look for changes in the repository now.' },
  // the map
  'studio.map.list': { says: 'The entries of the business map, with who approved each of them.' },
  'studio.map.reviewers': { says: 'Who may approve entries of the map.' },
  'studio.map.get': { says: 'One entry of the map: what it says, where that comes from, and what is open.' },
  'studio.map.history': { says: 'What was decided about an entry, the newest first.' },
  'studio.map.source': { says: 'The entries that came from one service.' },
  'studio.map.drafts': { says: 'Put drafts of entries into the map.' },
  'studio.map.compare': { says: 'What putting these drafts into the map would do. It changes nothing.' },
  'studio.map.serviceFile': { says: 'Read the description of a service at an address, so that drafts can be made from it.' },
  'studio.map.checks': { says: 'Add the results of checks of the map against the real systems.' },
  'studio.documents.read': { says: 'Read the text of a document, so that drafts can be made from it.' },
  // tests, tries and judges
  'studio.tests.get': { says: 'The sets of tests of a project, and how the last run went.' },
  'studio.tests.files': { says: 'The tests as files of the package.' },
  'studio.tests.cases': { says: 'The cases of a set.' },
  'studio.tests.createSet': { says: 'Make a set of tests for a rule, an agent or a workflow.' },
  'studio.tests.make': { says: 'Make the cases that the files of the package ask for, such as one for each row of a decision table.' },
  'studio.tests.lookPast': { says: 'Read a table of past cases and say how it would be understood. It keeps nothing.' },
  'studio.tests.keepPast': { says: 'Keep past cases as tests.' },
  'studio.tries.list': { says: 'The tries of a project, the newest first.' },
  'studio.tries.look': { says: 'The steps of a try that are new since the last look.' },
  'studio.tries.input': { says: 'What somebody typed in for a try.' },
  'studio.tries.start': { says: 'Try a draft in a connected Runtime, with one model or several.' },
  'studio.tries.say': { says: 'Answer a question of a try.' },
  'studio.tries.stop': { says: 'Stop a try.' },
  'studio.tryFiles.list': { says: 'The files that are kept for tries, the newest first.' },
  'studio.tryFiles.add': { says: 'Add a file for tries. The body is the file itself.' },
  'studio.tryFiles.text': { says: 'The text that stands in a file.' },
  'studio.tryFiles.delete': { says: 'Delete a file of the tries.' },
  'studio.judges.list': { says: 'The judges of the organisation, which say how good an answer is.' },
  'studio.judges.get': { says: 'One judge, with its versions and where it is used.' },
  'studio.judges.version': { says: 'One version of a judge.' },
  'studio.judges.create': { says: 'Make a judge.' },
  'studio.judges.write': { says: 'Write a new version of a judge.' },
  'studio.judges.delete': { says: 'Delete a judge.' },
  'studio.judges.answers': { says: 'The answers that people marked, against which a judge is measured.' },
  'studio.judges.answer': { says: 'One of these answers, with what people and the judge said.' },
  'studio.judges.addAnswers': { says: 'Add answers for people to mark.' },
  'studio.judges.deleteAnswer': { says: 'Delete one of these answers.' },
  'studio.judges.ofProject': { says: 'The judges that a project uses.' },
  'studio.judges.use': { says: 'Take judges into a project, or their newest version.' },
  'studio.judges.measure': { says: 'Measure how often a judge says the same as people.' },
  'studio.judges.stop': { says: 'Stop measuring a judge.' },
  // what the organisation has
  'studio.agents.list': { says: 'Every agent of every project that you see.' },
  'studio.progress.list': { says: 'How far each project is on its way to a Runtime.' },
  'studio.registry.list': { says: 'The library of all agents, also those of other platforms, with filters.' },
  'studio.registry.csv': { says: 'The same list as a table for a spreadsheet.' },
  'studio.registry.agent': { says: 'One agent: who answers for it, where it works, its versions, its tests and its cost.' },
  'studio.registry.note': {
    says: 'Give agents an owner, tags or a folder.',
    body: { agents: [{ projectId: '01a2b3c4-5d60-7e1f-8a2b-9c3d4e5f6a7b', agent: 'letter-reader', revision: 1 }], addTags: ['finance'] },
  },
  'studio.registry.views': { says: 'Your kept filters of the library.' },
  'studio.registry.keepView': { says: 'Keep a filter of the library under a name.' },
  'studio.registry.deleteView': { says: 'Delete a kept filter.' },
  'studio.registry.makeFolder': { says: 'Make a folder in the library.' },
  'studio.registry.renameFolder': { says: 'Rename a folder of the library.' },
  'studio.registry.deleteFolder': { says: 'Delete a folder of the library. Its agents stay.' },
  'studio.registry.outside': { says: 'One agent of another platform.' },
  'studio.registry.addOutside': { says: 'Add an agent of another platform to the library.' },
  'studio.registry.changeOutside': { says: 'Change what the library says about an agent of another platform.' },
  'studio.registry.deleteOutside': { says: 'Take an agent of another platform out of the library.' },
  'studio.registry.readCard': { says: 'Read the card of an agent of another platform at its address.' },
  'studio.store.list': { says: 'The app store: ready projects, and those that the organisation put in.' },
  'studio.store.package': { says: 'All files of one version of an entry of the app store.' },
  'studio.store.compare': { says: 'What differs between two versions of an entry of the app store.' },
  'studio.store.origin': { says: 'From which entry of the app store a project came, and whether there is a newer version.' },
  'studio.store.putIn': { says: 'Propose a version of a project for the app store. A person accepts it.' },
  'studio.store.use': { says: 'Make a project from an entry of the app store.' },
  'studio.store.take': { says: 'Take the newer version of the entry into a project that came from it.' },
  'studio.store.takeBack': { says: 'Take back a version that you proposed.' },
  'studio.texts.list': { says: 'The shared texts of the organisation, such as how it writes to customers.' },
  'studio.texts.get': { says: 'One shared text, with its versions and where it is used.' },
  'studio.texts.version': { says: 'One version of a shared text.' },
  'studio.texts.create': { says: 'Write a new shared text.' },
  'studio.texts.write': { says: 'Write a new version of a shared text.' },
  'studio.texts.delete': { says: 'Delete a shared text.' },
  'studio.texts.ofProject': { says: 'The shared texts that a project has, and which of them have a newer version.' },
  'studio.texts.take': { says: 'Take shared texts into a project, or their newest version.' },
  'studio.locks.list': { says: 'What is locked in a project, by whom and why.' },
  'studio.locks.ask': { says: 'Ask for a lock to be taken away.' },
  'studio.tables.asked': { says: 'The tables and the numbers of the map, with their columns.' },
  'studio.tables.places': { says: 'The test databases that a connected Runtime can ask, and the last work that you started.' },
  'studio.tables.ask': { says: 'Let a Runtime look into a test database: which tables there are, a draft of what some mean, or whether entries of the map are still right.' },
  'studio.tables.work': { says: 'How far that work is, and what came out of it.' },
  'studio.tables.stop': { says: 'Stop that work.' },
  'studio.runtimes.list': { says: 'The connected Runtimes.' },
  'studio.runtimes.get': { says: 'One Runtime: its areas, and what works in them.' },
  'studio.runtimes.numbers': { says: 'How many runs a Runtime had each day, and what they cost.' },
  'studio.signing.get': { says: 'The key with which releases are signed. Only its public half.' },
}
