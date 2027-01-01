/**
 * Routes that keep a looser rule than OPS-13's bound for their kind (limits-policy.test.ts), each with the reason.
 * An exemption covers one route and one bound only; the policy test fails when an exemption is no longer needed, so
 * this list never outlives the rule it explains.
 */

/** The kinds of route OPS-13 step 2 bounds. */
export type PolicyBound = 'public' | 'sign_in' | 'accounts' | 'invitations' | 'state_changing' | 'exports' | 'workspace_create' | 'start_or_wake' | 'thread_machine_start' | 'webhook'

export interface LimitExemption {
  route: string
  bound: PolicyBound
  reason: string
}

export const LIMIT_EXEMPTIONS: readonly LimitExemption[] = [
  {
    route: 'identity.configuration',
    bound: 'public',
    reason:
      'Read by the clouds of customers (MCH-13), each of which comes for all of its customers from few addresses: 600 a minute per address. It is ' +
      'the same short document for everybody, may be kept for an hour, and reads nothing but whether any organisation uses it.',
  },
  {
    route: 'identity.keys',
    bound: 'public',
    reason: 'As `identity.configuration`: the public keys that belong to it.',
  },
  {
    route: 'auth.methods',
    bound: 'public',
    reason:
      'A company\'s people open the sign-in page from one address on the same morning (organisations-and-roles.md#one-network-address): ' +
      '300 a minute per address. It reads the configuration only.',
  },
  {
    route: 'auth.signIn',
    bound: 'public',
    reason:
      'Opened by everybody of a company at once, whose identity provider (`idp`) checks them: 300 a minute per address. A start at the ' +
      'Nexgile account itself is counted apart, 20 a minute (`sign_in_starts`).',
  },
  {
    route: 'auth.callback',
    bound: 'public',
    reason:
      'Answers a sign-in that was started, once (the attempt is single use): 300 a minute per address, 30 forged or unknown answers in ' +
      '10 minutes refuse the address, and accounts are counted apart (`accounts`, `expected_accounts`).',
  },
  {
    route: 'auth.email.start',
    bound: 'public',
    reason:
      '300 a minute per address for people whom an organisation waits for; everybody else is counted apart, 20 a minute and 300 an hour ' +
      '(`sign_in_starts`, `email_codes`), and one email address gets 5 codes in 15 minutes.',
  },
  {
    route: 'auth.email.verify',
    bound: 'public',
    reason:
      'A code has five tries, and 10 codes tried out in 10 minutes refuse the address (`sign_in_failures`): 300 a minute per address for ' +
      'a company whose people type their code at the same time.',
  },
  {
    route: 'sso.auth.start',
    bound: 'public',
    reason:
      'A company\'s people go to its own identity provider from one address on the same morning: 300 a minute per address. It stores one ' +
      'attempt, which ends after minutes, and sends the browser on.',
  },
  {
    route: 'sso.auth.discover',
    bound: 'public',
    reason:
      'A company\'s people type their work address on the sign-in page from one network address on the same morning: 300 a minute per ' +
      'address. It says only whether the domain has its own sign-in.',
  },
  {
    route: 'sso.auth.oidcCallback',
    bound: 'public',
    reason:
      'As auth.callback, for a company\'s identity provider: single use, 300 a minute per address, 30 forged answers in 10 minutes refuse it.',
  },
  {
    route: 'sso.auth.samlAcs',
    bound: 'public',
    reason:
      'As auth.callback, for a company\'s SAML identity provider: single use, 300 a minute per address, 30 forged answers in 10 minutes refuse it.',
  },
  {
    route: 'sso.auth.samlContinue',
    bound: 'public',
    reason: 'The second half of sso.auth.samlAcs, in the browser that began the sign-in: single use, 300 a minute per address.',
  },
  {
    route: 'oauth.register',
    bound: 'public',
    reason:
      'Counted over an hour, 200 per address, so that every person of an office can sign one app in on the same morning; 5,000 a day of ' +
      'everyone together.',
  },
  {
    route: 'oauth.authorize',
    bound: 'public',
    reason:
      'Every desktop app of an office opens it at its sign-in: 300 a minute per address. It stores one request, which ends after minutes.',
  },
  {
    route: 'oauth.token',
    bound: 'public',
    reason:
      'Every desktop app of an office renews its access here: 300 a minute per address, and 120 a minute per client and address ' +
      '(`oauth_token_requests`).',
  },
  {
    route: 'health.live',
    bound: 'public',
    reason: 'Load balancers and the orchestrator probe it several times a second; it reads nothing and answers from memory (PLT-01).',
  },
  {
    route: 'health.ready',
    bound: 'public',
    reason: 'Load balancers probe it several times a second to route traffic; refusing it would take healthy instances out of service (PLT-01).',
  },
  {
    route: 'keys.jwks',
    bound: 'public',
    reason:
      'Bound only to the internal listener (port 8081), never reachable from the internet: runners fetch the public signing ' +
      'keys to check runner access tokens, answers are cacheable for 300 s, and every runner of a host may ask after a ' +
      'rotation (PLT-09). 600 a minute per address.',
  },
  {
    route: 'push.arrived',
    bound: 'public',
    reason:
      'The browser says once for each message that it arrived (EVR-1), and a company\'s people have one address: 600 a minute. The token in ' +
      'the message is the proof; without a good one it is 404, and with one it notes a time and nothing else.',
  },
  {
    route: 'audit.export',
    bound: 'exports',
    reason:
      'PLT-10\'s export of the organisation\'s own audit log for its reviews, not OPS-07\'s data export: 5 an hour per ' +
      'organisation (AUDIT_EXPORTS_PER_ORG_HOUR) and 10 an hour per person, streamed in short transactions and refused past ' +
      'AUDIT_MAX_RANGE_DAYS; owners and admins only.',
  },
  {
    route: 'usage.export',
    bound: 'exports',
    reason:
      'PLT-11\'s CSV of the organisation\'s own daily usage, not OPS-07\'s data export: it reads only usage_daily, in ' +
      'pages of 5000 rows, over 400 days at most; 10 an hour per organisation (EXPORTS_PER_ORG_HOUR) and 60 a minute per ' +
      'person; owners and admins only (usage.read).',
  },
  {
    route: 'orgs.exports.list',
    bound: 'exports',
    reason:
      'Lists the organisation\'s OPS-07 exports (status, size, counts; no link) for the data page, which polls it while one runs: it starts no export and reads at most 50 rows. 120 a minute per person; owners and admins only (org.export). Starting one, orgs.exports.create, keeps the bound: 5 a day per organisation.',
  },
  {
    route: 'orgs.exports.get',
    bound: 'exports',
    reason:
      'Reads one OPS-07 export\'s status, and its download link for the person who asked: it starts no export (the archive exists already, kept 7 days). 120 a minute per person; owners and admins only (org.export). Starting one, orgs.exports.create, keeps the bound: 5 a day per organisation.',
  },
  {
    route: 'me.export.list',
    bound: 'exports',
    reason:
      'Lists the caller\'s own OPS-07 personal exports for the account\'s privacy tab, which polls it while one runs: it starts no export and reads at most 50 rows. 120 a minute per person. Starting one, me.export.create, keeps the bound: 5 a day per person.',
  },
  {
    route: 'me.export.get',
    bound: 'exports',
    reason:
      'Reads one of the caller\'s own OPS-07 personal exports and its download link: it starts no export (the archive exists already, kept 7 days). 120 a minute per person. Starting one, me.export.create, keeps the bound: 5 a day per person.',
  },
  {
    route: 'specs.exports.create',
    bound: 'exports',
    reason:
      'SPC-13\'s export of a spec project\'s documents to a branch and pull request of a repository the project connected, not ' +
      'OPS-07\'s data export: it holds only the project\'s spec, steering and design documents (never members, comments or ' +
      'audit data) and writes them to the organisation\'s own GitHub installation. 10 an hour per project (hand counted, ' +
      'exports_per_hour) and one running export per project and repository (409 export_running), on top of 120 a minute per ' +
      'person; Editors and above (specs.repo.export).',
  },
  {
    route: 'specs.exports.get',
    bound: 'exports',
    reason:
      'Reads one SPC-13 repository export\'s status, branch and pull request for the export dialog, which polls it every 1.5 s ' +
      'while the export runs: it starts nothing and returns no file text. 600 a minute per person; specs.project.view. ' +
      'Starting one, specs.exports.create, is 10 an hour per project.',
  },
  {
    route: 'specs.workItems.export',
    bound: 'exports',
    reason:
      'WI-6\'s CSV of one view of a project\'s work items (the rows the table lists, with its columns), not OPS-07\'s data ' +
      'export: what the person already sees page by page, at most 10,000 items (422 rows_per_export past it, counted before ' +
      'anything is read), built in one short transaction and audited (specs.work_items.exported). 10 a minute per person; ' +
      'specs.project.view.',
  },
  {
    route: 'reviews.numbers.export',
    bound: 'exports',
    reason:
      'PRQ-2\'s CSV of what the automatic review found and cost, a row for each month and repository, not OPS-07\'s data export: what the ' +
      'person already sees on the page, of the repositories they may see, for a limited number of months, built in one short transaction ' +
      'and audited (review.numbers_exported). A token reads it too, for a program that draws the numbers. 30 an hour per person.',
  },
  {
    route: 'studio.hosted.export',
    bound: 'exports',
    reason:
      'The address of the file with everything of a hosted Runtime (RDY-7), not OPS-07\'s data export: it makes no file (the Runtime made it ' +
      'when the customer asked for it), and the address holds for ten minutes. Audited (studio.hosted.export_taken). 60 a minute per ' +
      'person; studio.hosted.order.',
  },
  {
    route: 'specs.testRuns.export',
    bound: 'exports',
    reason:
      'TST-3\'s CSV of one test run\'s executions (case, title, steps, result, tester, comment, times), not OPS-07\'s data ' +
      'export: what the person already sees on the run page, at most 500 rows (a run holds at most 500 executions), built ' +
      'in one short transaction and audited (specs.test_run.exported). 10 a minute per person; tests.read.',
  },
  {
    route: 'specs.aiTestSets.export',
    bound: 'exports',
    reason:
      'DSI-7\'s CSV of the cases of one version of a test set, not OPS-07\'s data export: what the person already sees page by ' +
      'page, for the program that runs the cases. At most 5,000 cases, built in one short transaction and audited ' +
      '(specs.ai_test_set.exported). 30 files a minute per person; tests.read.',
  },
  {
    route: 'specs.agentChats.export',
    bound: 'exports',
    reason:
      'AGT-5\'s Download as Markdown of one Ask the agent chat, not OPS-07\'s data export: the person\'s own chat (404 for ' +
      'anyone else), which they already read on the page, at most 200 messages, built in one short transaction. 10 a ' +
      'minute per person; specs.project.view and the chat\'s owner.',
  },
  {
    route: 'specs.releases.export',
    bound: 'exports',
    reason:
      'The ZIP of one release\'s documents as they were approved, not OPS-07\'s data export: texts the person already reads on ' +
      'the release\'s page (never members, comments or activity), audited (specs.release.exported). 10 a minute per person; ' +
      'releases.read.',
  },
  {
    route: 'specs.comparisons.export',
    bound: 'exports',
    reason:
      'RPO-16\'s Markdown file of one comparison of systems, not OPS-07\'s data export: what the person already sees on the ' +
      'page, of at most nine features, built in one short transaction and audited (specs.feature_comparison.changed). 600 a minute ' +
      'per person, as every read of a comparison; specs.project.view on every project in it.',
  },
  {
    route: 'specs.changeRequests.export',
    bound: 'exports',
    reason:
      'SCP-3\'s CSV of a project\'s change requests, not OPS-07\'s data export: what the person already sees on the page, at ' +
      'most 10,000 rows, built in one short transaction and audited (specs.change_request.exported). 10 a minute per person; ' +
      'specs.project.view.',
  },
  {
    route: 'specs.urgentFixes.export',
    bound: 'exports',
    reason:
      'IMP-5\'s CSV of one quarter\'s urgent fixes of a project, not OPS-07\'s data export: what the person already sees on the ' +
      'page, built in one short transaction and audited (specs.urgent_fix.exported). 10 a minute per person; ' +
      'specs.project.view.',
  },
  {
    route: 'specs.parity.export',
    bound: 'exports',
    reason:
      'RPL-1\'s CSV of one parity plan (names, rules, decisions with their reasons, people and days), not OPS-07\'s data ' +
      'export: what the person already sees on the page, without the rules\' words of an old project they may not read, at ' +
      'most 20,000 rows, built in one short transaction and audited (specs.parity.exported). 10 a minute per person; ' +
      'specs.document.read.',
  },
  {
    route: 'specs.programmeReleases.export',
    bound: 'exports',
    reason:
      'SGN-4.2\'s CSV of one release of a programme (a row for each of its projects), not OPS-07\'s data export: what ' +
      'the person already sees on the release\'s page. 10 a minute per person; specs.project.view.',
  },
  {
    route: 'specs.places.export',
    bound: 'exports',
    reason:
      'RPL-7\'s CSV of the places of one project (a row for each feature, a column for each place, the state in each cell), ' +
      'not OPS-07\'s data export: what the page shows the person already, with the names of the places only when they ask for ' +
      'them and have a role on the project, at most 300 places, built in one short transaction and audited ' +
      '(specs.places.exported). 10 a minute per person; specs.document.read.',
  },
  {
    route: 'specs.collab.socket',
    bound: 'public',
    reason:
      'The co-editing WebSocket (SPC-02) is public only because a single-use ticket authenticates it: a socket opens only ' +
      'with a ticket of specs.collab.ticket (60 a minute per person, valid 60 s, bound to the session that asked for it). ' +
      'An upgrade without a valid ticket costs one indexed lookup of its hash and closes with 4401; open connections are ' +
      'capped per document and per person, and messages per connection (SPECS_COLLAB_*).',
  },
  {
    route: 'machines.line',
    bound: 'public',
    reason:
      'The WebSocket of a program on a machine of a customer (MCH-9): public only because no person calls it. All machines of a company ' +
      'come from one address, up to 500 for an organisation, and connect again at the same moment after a cut or a release of ours: with ' +
      '60 a minute some of them would stay away for minutes. 1,200 a minute per address, at most 1,000 connections of a copy that have ' +
      'not said who they are, ten seconds for that, and nothing is read before the signature was checked but one indexed row.',
  },
  {
    route: 'machines.release',
    bound: 'public',
    reason:
      'Which version of the program for own machines is the newest (MCH-9): the same few lines for everybody, from memory. All machines of a ' +
      'company ask from one address, also at the same moment after a restart. 600 a minute per address.',
  },
  {
    route: 'specs.codeImports.git.refs',
    bound: 'public',
    reason:
      'What a runner\'s Git asks of an imported database (DBR-1.2) or of uploaded code (RPO-17): public only because no person calls it. Without a token the ' +
      'platform signed for one workspace (an hour long) it answers 401 after a check of the signature, before it reads anything. ' +
      'The runners of a deployment share a few addresses, and a workspace asks for each import of its project when it starts and ' +
      'when there is a newer version: 60 a minute would stop the clones of a busy morning. 600 a minute per address.',
  },
  {
    route: 'specs.codeImports.git.fetch',
    bound: 'public',
    reason:
      'What a runner\'s Git asks of an imported database (DBR-1.2) or of uploaded code (RPO-17): public only because no person calls it. Without a token the ' +
      'platform signed for one workspace (an hour long) it answers 401 after a check of the signature, before it reads anything. ' +
      'The runners of a deployment share a few addresses, and a workspace asks for each import of its project when it starts and ' +
      'when there is a newer version: 60 a minute would stop the clones of a busy morning. 600 a minute per address.',
  },
  ...(['specs.featurePairs.join', 'specs.featurePairs.takeBack'] as const).map((route): LimitExemption => ({
    route,
    bound: 'state_changing',
    reason:
      'One press joins every pair of a feature and its spec, or takes all of them back (DPH-7): the page sends one call for each, one ' +
      'after the other, so that Stop ends it after the pair that is on its way. A pair is joined once, so the pairs of the project bound ' +
      'them. 300 a minute per person.',
  })),
  {
    route: 'specs.codeUploads.part',
    bound: 'state_changing',
    reason:
      'One part of 8 MB of an archive that a person uploads (RPO-17): 2 GB are 256 parts, and 120 a minute would hold back an ' +
      'upload from some 130 Mbit/s on. A part counts only for an upload that specs.codeUploads.create or addVersion started (30 an ' +
      'hour each per person), has to be of exactly the size that was announced, and a part that is sent again replaces itself, ' +
      'so what a person can store stays bounded by those. 600 a minute per person.',
  },
  {
    route: 'chatMoves.part',
    bound: 'state_changing',
    reason:
      'One part of 5 MB of a chat that a person takes from the desktop app into a workspace (CLI-5): 500 MB are 100 parts, and 120 a minute ' +
      'would hold back a move from some 80 Mbit/s on. A part counts only for a move that chatMoves.begin started (30 an hour and three at ' +
      'the same time for a person), has to be of exactly the size that was announced, and one that is sent again replaces itself. ' +
      '1,200 a minute per person.',
  },
  {
    route: 'objects.part',
    bound: 'state_changing',
    reason:
      'One part of 8 MB of a large file that a person adds (EAS-4): 500 MB are 63 parts, and 120 a minute would hold back a hundred ' +
      'files at once. A part counts only for an upload of the caller that the route of its feature started, which has its own limit, its ' +
      'largest size and its place in the storage quota; it has to be of exactly the size that was announced, and one that is sent again ' +
      'replaces itself. 600 a minute per person.',
  },
  {
    route: 'workspaces.rpc',
    bound: 'start_or_wake',
    reason:
      'Opening a workspace wakes it only when it is stopped; it then runs until nobody has used it for its idle stop (5 minutes ' +
      'at the least) or someone stops it through workspaces.stop, which counts with starts (30 an hour per workspace). So a ' +
      'workspace is woken at most 12 times an hour through connections on top of those stops; upgrades are 30 a minute per person ' +
      'and 60 per address (PLT-08).',
  },
  {
    route: 'starts.receive',
    bound: 'webhook',
    reason:
      'AUT-1: any tool sends to the address of one task, whose secret names the organisation: 3,600 a minute per address (`task_messages`) and 60 ' +
      'wrong ones per network address. Beyond, it answers 429 with Retry-After and not 202: each message is a run that somebody waits for, so a ' +
      'message that is dropped in silence is lost, and the senders try again.',
  },
  {
    route: 'billing.webhook',
    bound: 'webhook',
    reason:
      'PLT-16\'s billing provider webhook has no installations: one provider account sends every event of the deployment, ' +
      'signed with its secret, so the bound is its whole delivery rate (global 100 a second). A delivery that is not signed ' +
      'is refused before anything is stored (400, billing.webhook_rejected at most once a minute), a repeated event id is ' +
      'acknowledged and dropped, and each event is applied by a billing.apply job, never in the request.',
  },
  {
    route: 'specs.cloudRuns.publicPicture',
    bound: 'public',
    reason:
      'The picture of a run in a pull request (CWK-6) is asked for by the Git host for all its readers, from a few addresses: 60 a minute would ' +
      'leave gaps in the pull requests of every customer. It is found by 32 random bytes and belongs to one organisation, or the route answers 404; ' +
      'it reads one row and one small picture. 600 a minute per address.',
  },
  {
    route: 'studio.judges.mark',
    bound: 'state_changing',
    reason:
      'A person who marks answers with the keyboard does one after the other, faster than two in a second. Each call writes the mark of one answer ' +
      'that is there already, and the next one replaces it, so what is stored does not grow with the calls. 240 a minute per person.',
  },
  {
    route: 'studio.contentRules.runExamples',
    bound: 'state_changing',
    reason:
      'It changes nothing: a POST because the rules of the draft are in its body. 1,000 examples come in about ten answers, each after at most 1.5 seconds of ' +
      'work (RUN_MS), and they run again after each change of the rules. 300 a minute per person.',
  },
  {
    route: 'specs.feedback.alarm',
    bound: 'public',
    reason:
      "BTN-4: Datadog, PagerDuty, Sentry and Grafana send the alarms of all their customers from a few addresses, so 60 a minute for an address would refuse " +
      'the alarms of one team because of another. 3,000 a minute guard against a flood; a call with a wrong secret costs a hash and one read by an index, and ' +
      "a project's address takes 600 calls a minute from wherever they come, one after another, so a storm of one project holds one database connection.",
  },
  ...(['relay.work', 'relay.answer', 'relay.file', 'relay.body', 'relay.part', 'relay.end', 'relay.event', 'relay.systems'] as const).map((route): LimitExemption => ({
    route,
    bound: 'webhook',
    reason:
      'No webhook: a program in the customer\'s network that an Owner or Admin paired (SRC-10; RPO-9 for Git) asks for its work and brings the ' +
      'answers, each request signed with its own key. It is counted for itself (RELAY_REQUESTS_PER_MINUTE), and over that it ' +
      'answers 429 with Retry-After: a dropped answer would lose a file or cut a clone, and the program tries again. A webhook ' +
      'of a Git server that it passes on (relay.event) also counts for its connection, as one that comes here itself does.',
  })),
  ...(['studioLink.ask', 'studioLink.now', 'studioLink.numbers', 'studioLink.use', 'studioLink.sources', 'studioLink.sourceTables', 'studioLink.agents', 'studioLink.proofs', 'studioLink.cases', 'studioLink.caseSets', 'studioLink.tests', 'studioLink.release', 'studioLink.contentRules', 'studioLink.mailDesign', 'studioLink.package', 'studioLink.file', 'studioLink.progress', 'studioLink.answer'] as const).map((route): LimitExemption => ({
    route,
    bound: 'webhook',
    reason:
      "No webhook: a Runtime in the customer's network that an Owner or Admin paired with Studio (STU-12) says how it is, asks for its orders " +
      'and brings the answers, each request signed with its own key. It is counted for itself (LINK_REQUESTS_PER_MINUTE), and over that it ' +
      'answers 429 with Retry-After: the program tries again, and nothing that it tells is lost.',
  })),
  {
    route: 'chatPrograms.hear',
    bound: 'webhook',
    reason:
      'What people write to the bot in a chat program (DOR-4). Each program is counted for itself (CHAT_EVENTS_PER_MINUTE), and over that it answers 429 with ' +
      'Retry-After: the chat program sends the event again, or shows the person that it did not arrive. A dropped one would be a task that nobody hears of.',
  },
  // The company's directory sends its people and groups one by one, thousands on the first day: no person calls these routes, only a
  // service token of its own scope, which has 1,800 requests a minute (modules/api-tokens/auth.ts). An organisation keeps at most
  // 50,000 people and 2,000 groups of it.
  ...(['scim.users.create', 'scim.users.replace', 'scim.users.update', 'scim.users.remove', 'scim.groups.create', 'scim.groups.replace', 'scim.groups.update', 'scim.groups.remove'] as const).map((route) => ({
    route,
    bound: 'state_changing' as const,
    reason: "Called by the company's directory only, which sends each person and group by itself: 1,800 a minute for its token.",
  })),
  // A published page that somebody looks at asks every seven seconds whether it is still theirs to see, so that Unpublish ends it within ten (SHW-3).
  // Both only read; the name of a page has 128 random bits, so a thousand requests a minute find none.
  ...(['publications.open', 'publications.rows'] as const).map((route) => ({
    route,
    bound: 'state_changing' as const,
    reason: 'It changes nothing: a POST so that the name of the page stays out of logs. An open page asks every seven seconds, and a person has several open.',
  })),
  ...(['publications.linkOpen', 'publications.linkRows', 'publications.linkPage'] as const).map((route) => ({
    route,
    bound: 'public' as const,
    reason: 'A published page for everybody with the link: a hundred people of one office read it from one address, and each open page asks every seven seconds.',
  })),
]
