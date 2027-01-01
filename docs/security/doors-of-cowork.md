# The doors of Cowork

A door is a place where somebody or something from outside comes in: an address of the web, a line that stays open, a port, a domain. This list says
for each one who may come, what is behind it, what the worst would be, what holds it, and who tried to break it. It was made for LST-5 (#2405) of the
plan [Cowork without gaps](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2293), and holds the doors that were there before it too.

It is one list and no second threat model: [threat-model.md](threat-model.md) looks at the parts of the platform, [pentest-scope.md](pentest-scope.md) is for the
firm that tests from outside. The Runtime of an agent that runs at a customer (`apps/agent-runtime`) has doors of its own, in
[agents-threat-model.md](agents-threat-model.md). The desktop app listens on its own computer only and is no part of this list.

## Add a door

`scripts/__tests__/doors-of-cowork.test.ts` fails when platform-api, a runner or a program at a customer gets a way in that no door below names:

| What the test compares | How the list names it |
|---|---|
| Every route that needs no session: `public`, `webhook`, `runner`, `oauth`, `operator` in `packages/platform-client` | `POST /api/v1/starts/:secret`, one by one |
| Every group of routes for a session or an API token | `/api/v1/orgs/:orgId/threads/*`, the first word after the organisation; `/api/v1/me/*` for a person |
| Every route and every WebSocket that is added in the code beside that table | the name of the function that adds it: `addWorkspaceGit` |
| Every group of channels that a runner serves | `git:*` |
| Every file that opens a listener in `apps/platform-api`, `apps/cloud-runner`, `apps/own-machine`, `apps/relay`, `packages/server-core` and `packages/shared` | its path |
| Every port of the runner's and the API's images | `port 9100` |
| Every domain of ours that a setting names | the name of the setting: `PLATFORM_PREVIEWS_ADDRESS` |
| Every file of platform-api that calls an address without `safeFetch` | its path, in the last door |
| Every beginning of a key that the code makes, such as `ngp_` | a line in [The keys](#the-keys) |

A new address that belongs to a door goes into its first line. A new door gets a section with all nine lines. **Tried** then says "nobody yet": somebody who did not
build it tries it, and writes what they tried and when. The test takes "nobody yet" only for a door that has a switch, and only while that switch is off by
default. **Open** names every issue that is not repaired; with one of the two highest [severities](vulnerability-management.md#severity) the switch stays off.

A new door also gets a column in [Forbidden things, through each door](doors-and-rules.md), or says there why nothing that a company forbids can be had through it.

What to try at each door: another organisation; a person who left; a stolen link, token, cookie or certificate; orders inside texts; addresses that lead inside; files that are links;
an old version of a call; two at the same moment; too much of everything; and the door while a part of the platform stands still.

## Doors of the web app

### Sign-in

- **Addresses:** `GET /api/v1/auth/methods`, `GET /api/v1/auth/sign-in`, `GET /api/v1/auth/callback`, `POST /api/v1/auth/email/start`, `POST /api/v1/auth/email/verify`, `/api/v1/auth/*`
- **Switch:** `cloud.signin`, `cloud.signup`
- **Who may come:** everybody.
- **What is behind it:** a session of a person, which opens all that the person may do. It is a random value of 32 bytes in an `HttpOnly` cookie, and the database has only its hash.
- **The worst:** somebody signs in as another person.
- **What holds it:** state, nonce and PKCE with a cookie of their own; a code by email has 8 digits and works for 10 minutes, once and for 5 tries; the answer is the same whether there is an account or not; every change needs `Origin` and the CSRF token of the session.
- **Tests:** [`identity.integration.ts`](../../apps/platform-api/test/identity.integration.ts), [`email-sign-in.integration.ts`](../../apps/platform-api/test/email-sign-in.integration.ts), [`csrf.test.ts`](../../apps/platform-api/src/modules/identity/csrf.test.ts)
- **Tried:** dev223, 1 January 2027: ran the sign-in suites against a local database — `identity.integration.ts`, `email-sign-in.integration.ts` (an 8-digit code that works for 10 minutes, once and for 5 tries, and the same answer whether the account is there or not) and `csrf.test.ts` (every change needs `Origin` and the session's CSRF token). 0 failures.
  dev172, 1 January 2027, who did not write it: read the whole way from the first request to the session and to its end (state, binding cookie, the code and its tries, joining by address, what a sign-out, a switched-off account and a new sign-in end). Nothing to repair.
- **Open:** nothing

### Single sign-on

- **Addresses:** `POST /api/v1/auth/sso/discover`, `GET /api/v1/auth/sso/:orgSlug`, `GET /api/v1/auth/sso/oidc/callback`, `POST /api/v1/auth/sso/saml/acs`, `POST /api/v1/auth/sso/saml/acs/continue`, `GET /api/v1/auth/sso/saml/metadata/:providerId`
- **Switch:** `cloud.signin`
- **Who may come:** everybody. An answer counts only from the identity provider that the organisation entered.
- **What is behind it:** a session in that organisation.
- **The worst:** a made-up or repeated answer of a provider opens an organisation, or the provider of one organisation signs people in to another.
- **What holds it:** the signature of that provider, an answer that counts once, its audience and its time, and a domain that the organisation has proved and nobody else has proved since; an account whose address was never proved is joined only when the same organisation made it.
- **Tests:** [`sso-oidc.integration.ts`](../../apps/platform-api/test/sso-oidc.integration.ts), [`sso-saml.integration.ts`](../../apps/platform-api/test/sso-saml.integration.ts), [`sso-enforcement.integration.ts`](../../apps/platform-api/test/sso-enforcement.integration.ts), [`sso-domains.integration.ts`](../../apps/platform-api/test/sso-domains.integration.ts)
- **Tried:** dev223, 1 January 2027: ran `sso-oidc`, `sso-saml`, `sso-enforcement` and `sso-domains` against a local database — a forged or replayed assertion, a wrong audience or time, an unproven domain and a bypass of enforcement are each refused. 73 checks, 0 failures.
  dev172, 1 January 2027, who did not write it: read the way of both protocols, and who an answer signs in. Four repairs, each with a test that failed before: an account that somebody opened elsewhere with an address of the company, which nobody had proved, was joined to the person whom the company's provider signed in, so whoever opened it was inside as them (now they stay two accounts, and the address goes to the person); the directory let such an account in when it switched the person off and on; it gave a guest whose own provider had given them an address of the company the role of that person; and the provider of an organisation went on signing people in after another organisation had proved their domain.
- **Open:** nothing

### Pages of a signed-in person

- **Addresses:** `/api/v1/me/*`, `/api/v1/invitations/*`, `/api/v1/guest-invitations/*`, `/api/v1/setup-handovers/*`, `/api/v1/legal/*`, `/api/v1/git/*`, `/api/v1/oauth/*`, `/api/v1/chat-programs/*`, `POST /api/v1/invitations/sender`
- **Switch:** none
- **Who may come:** a person with a session. The page of an invitation asks for the name of the sender before anybody signs in.
- **What is behind it:** the account of this person, their devices, their sign-ins at other services, and what they are invited to.
- **The worst:** an address in an email or the way back from a sign-in elsewhere does something for the wrong person: joins them, connects their account, or gives away who wrote.
- **What holds it:** each link is a random secret that counts once, for the address that it was sent to; each way back carries a state that belongs to this session; the routes take no API token.
- **Tests:** [`invitations.integration.ts`](../../apps/platform-api/test/invitations.integration.ts), [`setup-handovers.integration.ts`](../../apps/platform-api/test/setup-handovers.integration.ts), [`source-sign-ins.integration.ts`](../../apps/platform-api/test/source-sign-ins.integration.ts), [`github-install.integration.ts`](../../apps/platform-api/test/github-install.integration.ts), [`tenant-isolation.integration.ts`](../../apps/platform-api/test/tenant-isolation.integration.ts)
- **Tried:** dev223, 1 January 2027: ran `invitations`, `setup-handovers`, `source-sign-ins` and `github-install` against a local database — each link is a single-use secret bound to the address it was sent to, a sign-in return carries this session's own state, and the routes take no API token. 81 checks, 0 failures.
  dev172, 1 January 2027, who did not write it: read every link of an email and every way back from another service (invitations of members and guests, handed-over steps of the setup, sign-ins at sources, systems, Git servers and chat programs, the GitHub App, a linked GitHub account, the list of subprocessors). Two repairs, each with a test that failed before: coming back from GitHub, a person could connect the repositories of a GitHub organisation that they can only read there, because GitHub lists an installation to everybody who can read one of its repositories (now only an owner of that organisation, or the administrator of every repository in question, can); and the list of what somebody leaves behind in an organisation did not name the steps of the setup that they had handed to others, which stay open for up to seven days (now it does, and takes them back).
- **Open:** nothing

### Pages of an organisation

- **Addresses:** `/api/v1/orgs/:orgId/address-list/*`, `/api/v1/orgs/:orgId/agent-chats/*`, `/api/v1/orgs/:orgId/agent-jobs/*`, `/api/v1/orgs/:orgId/agent-limits/*`, `/api/v1/orgs/:orgId/ai-connections/*`, `/api/v1/orgs/:orgId/ai-dictation/*`, `/api/v1/orgs/:orgId/ai-hosted-model/*`, `/api/v1/orgs/:orgId/ai-model-words/*`, `/api/v1/orgs/:orgId/ai-policy/*`, `/api/v1/orgs/:orgId/ai-use/*`, `/api/v1/orgs/:orgId/ai/*`, `/api/v1/orgs/:orgId/api-tokens/*`, `/api/v1/orgs/:orgId/approval-templates/*`, `/api/v1/orgs/:orgId/archived-spec-projects/*`, `/api/v1/orgs/:orgId/attachments/*`, `/api/v1/orgs/:orgId/automation-runs/*`, `/api/v1/orgs/:orgId/automations-pause/*`, `/api/v1/orgs/:orgId/automations/*`, `/api/v1/orgs/:orgId/billing/*`, `/api/v1/orgs/:orgId/browser-sign-ins/*`, `/api/v1/orgs/:orgId/callback-hosts/*`, `/api/v1/orgs/:orgId/chat-accounts/*`, `/api/v1/orgs/:orgId/chat-links/*`, `/api/v1/orgs/:orgId/chat-people/*`, `/api/v1/orgs/:orgId/chat-programs/*`, `/api/v1/orgs/:orgId/chat-rooms/*`, `/api/v1/orgs/:orgId/chat-workstreams/*`, `/api/v1/orgs/:orgId/cloud-runs/*`, `/api/v1/orgs/:orgId/code-imports/*`, `/api/v1/orgs/:orgId/code-index/*`, `/api/v1/orgs/:orgId/code-uploads/*`, `/api/v1/orgs/:orgId/comment-commands/*`, `/api/v1/orgs/:orgId/comment-threads/*`, `/api/v1/orgs/:orgId/comments/*`, `/api/v1/orgs/:orgId/config/*`, `/api/v1/orgs/:orgId/connected-systems/*`, `/api/v1/orgs/:orgId/contracts/*`, `/api/v1/orgs/:orgId/control-lists/*`, `/api/v1/orgs/:orgId/cowork/*`, `/api/v1/orgs/:orgId/design-categories/*`, `/api/v1/orgs/:orgId/dictation/*`, `/api/v1/orgs/:orgId/directory/*`, `/api/v1/orgs/:orgId/document-files/*`, `/api/v1/orgs/:orgId/document-versions/*`, `/api/v1/orgs/:orgId/domain-people/*`, `/api/v1/orgs/:orgId/domains/*`, `/api/v1/orgs/:orgId/drift-checks/*`, `/api/v1/orgs/:orgId/editor-settings/*`, `/api/v1/orgs/:orgId/environment-choice/*`, `/api/v1/orgs/:orgId/exports/*`, `/api/v1/orgs/:orgId/feature-comparisons/*`, `/api/v1/orgs/:orgId/feedback-links/*`, `/api/v1/orgs/:orgId/feedback-quotes/*`, `/api/v1/orgs/:orgId/feedback-senders/*`, `/api/v1/orgs/:orgId/flags/*`, `/api/v1/orgs/:orgId/git/*`, `/api/v1/orgs/:orgId/guest-settings/*`, `/api/v1/orgs/:orgId/guest/*`, `/api/v1/orgs/:orgId/guests/*`, `/api/v1/orgs/:orgId/handover-requests/*`, `/api/v1/orgs/:orgId/handover/*`, `/api/v1/orgs/:orgId/home/*`, `/api/v1/orgs/:orgId/incident-agents/*`, `/api/v1/orgs/:orgId/incidents/*`, `/api/v1/orgs/:orgId/join-requests/*`, `/api/v1/orgs/:orgId/knowledge-added/*`, `/api/v1/orgs/:orgId/knowledge-connections/*`, `/api/v1/orgs/:orgId/knowledge-copies/*`, `/api/v1/orgs/:orgId/knowledge-label-settings/*`, `/api/v1/orgs/:orgId/knowledge-labels/*`, `/api/v1/orgs/:orgId/knowledge-links/*`, `/api/v1/orgs/:orgId/knowledge-removals/*`, `/api/v1/orgs/:orgId/knowledge-source-asks/*`, `/api/v1/orgs/:orgId/knowledge-unread-files/*`, `/api/v1/orgs/:orgId/meeting-accounts/*`, `/api/v1/orgs/:orgId/message-rule-hits/*`, `/api/v1/orgs/:orgId/message-rules-for-all/*`, `/api/v1/orgs/:orgId/message-rules-try/*`, `/api/v1/orgs/:orgId/message-rules/*`, `/api/v1/orgs/:orgId/my-work/*`, `/api/v1/orgs/:orgId/network/*`, `/api/v1/orgs/:orgId/objects/*`, `/api/v1/orgs/:orgId/outside-action-accounts/*`, `/api/v1/orgs/:orgId/outside-action-kinds/*`, `/api/v1/orgs/:orgId/person-sources/*`, `/api/v1/orgs/:orgId/phases/*`, `/api/v1/orgs/:orgId/plugin-marketplaces/*`, `/api/v1/orgs/:orgId/plugin-rules/*`, `/api/v1/orgs/:orgId/plugins/*`, `/api/v1/orgs/:orgId/preview-rules/*`, `/api/v1/orgs/:orgId/previews/*`, `/api/v1/orgs/:orgId/programmes/*`, `/api/v1/orgs/:orgId/public-code/*`, `/api/v1/orgs/:orgId/publication-rules/*`, `/api/v1/orgs/:orgId/publications/*`, `/api/v1/orgs/:orgId/publish-targets/*`, `/api/v1/orgs/:orgId/push-messages/*`, `/api/v1/orgs/:orgId/quality-entries/*`, `/api/v1/orgs/:orgId/question-asks/*`, `/api/v1/orgs/:orgId/question-sets/*`, `/api/v1/orgs/:orgId/repository-name-rule/*`, `/api/v1/orgs/:orgId/repository-templates/*`, `/api/v1/orgs/:orgId/restore/*`, `/api/v1/orgs/:orgId/role-request/*`, `/api/v1/orgs/:orgId/role-requests/*`, `/api/v1/orgs/:orgId/rule-places/*`, `/api/v1/orgs/:orgId/rules-here/*`, `/api/v1/orgs/:orgId/secrets/*`, `/api/v1/orgs/:orgId/security-findings/*`, `/api/v1/orgs/:orgId/settings/*`, `/api/v1/orgs/:orgId/setup/*`, `/api/v1/orgs/:orgId/shared-chat-rules/*`, `/api/v1/orgs/:orgId/shared-documents/*`, `/api/v1/orgs/:orgId/signing-requests/*`, `/api/v1/orgs/:orgId/skills-library/*`, `/api/v1/orgs/:orgId/spec-deputies/*`, `/api/v1/orgs/:orgId/spec-exports/*`, `/api/v1/orgs/:orgId/spec-imports/*`, `/api/v1/orgs/:orgId/spec-requirement-cases/*`, `/api/v1/orgs/:orgId/spec-results/*`, `/api/v1/orgs/:orgId/spec-several-answers/*`, `/api/v1/orgs/:orgId/spec-templates/*`, `/api/v1/orgs/:orgId/spec-terms/*`, `/api/v1/orgs/:orgId/spec-topics/*`, `/api/v1/orgs/:orgId/specs/*`, `/api/v1/orgs/:orgId/sso/*`, `/api/v1/orgs/:orgId/standard-exceptions/*`, `/api/v1/orgs/:orgId/standard-rules/*`, `/api/v1/orgs/:orgId/standards/*`, `/api/v1/orgs/:orgId/status-proposals/*`, `/api/v1/orgs/:orgId/suggestions/*`, `/api/v1/orgs/:orgId/theme-proposals/*`, `/api/v1/orgs/:orgId/themes/*`, `/api/v1/orgs/:orgId/thread-doors/*`, `/api/v1/orgs/:orgId/ticket-starts/*`, `/api/v1/orgs/:orgId/tracker-mapping-sets/*`, `/api/v1/orgs/:orgId/trackers/*`, `/api/v1/orgs/:orgId/transfer/*`, `/api/v1/orgs/:orgId/urgent-fixes/*`, `/api/v1/orgs/:orgId/views/*`, `/api/v1/orgs/:orgId/wiki-settings/*`, `/api/v1/orgs/:orgId/word-template/*`, `/api/v1/orgs/:orgId/work-items/*`, `/api/v1/orgs/:orgId/work/*`
- **Switch:** none
- **Who may come:** a person with a session who has a place in the organisation, with their roles there. These routes take no API token.
- **What is behind it:** everything that an organisation has: its settings, keys (write only), files, specs and the people in it.
- **The worst:** somebody of another organisation reads or changes it, or a person of this one does more than their role allows.
- **What holds it:** each route names what it needs, and the binder does not start a route that does not; the database shows a request the rows of its one organisation (row-level security); an id of another organisation is answered as one that never was.
- **Tests:** [`tenant-isolation.integration.ts`](../../apps/platform-api/test/tenant-isolation.integration.ts), [`right-routes.integration.ts`](../../apps/platform-api/test/right-routes.integration.ts), [`authorize.integration.ts`](../../apps/platform-api/test/authorize.integration.ts), [`api-extra.isolation.ts`](../../infra/tests/isolation/api-extra.isolation.ts), [`specs.isolation.ts`](../../infra/tests/isolation/specs.isolation.ts), [`member-created-access.integration.ts`](../../apps/platform-api/test/member-created-access.integration.ts)
- **Tried:** dev223, 31 December 2026: as another organisation's owner, every GET route that takes an id (`api-extra.isolation.ts`, 633 routes) and the spec, search, agent-chat, suggestion, comment, approval, work-item, version and co-editing routes (`specs.isolation.ts`, 111 routes) were each asked for one of this organisation's ids; every one answered as for an id that never was, 0 failures. The member-leftovers routes added last (`orgs.members.created-access` and its `withdraw`, #2419) were looked at in particular: a member of another organisation, or an id nobody has, answers 404 like any unknown id, not an empty 200, while a member who has gone is still known by what they left — held by `member-created-access.integration.ts` (#2422). dev172, 1 January 2027, who wrote none of it: as a colleague with a session, every address below a project (1,020) was called at a project of their own with the ids of somebody else's private project: 315 answered, and none told anything of the other project, changed a row of it or kept an id of it ([`own-project-routes.integration.ts`](../../apps/platform-api/test/own-project-routes.integration.ts)). The 1,780 addresses above a project were called as a plain editor with the ids that an owner has: what belongs to one person (their chats, shared chats, searches, views, threads and keys) was empty or refused.
- **Open:** nothing

### A talk with the agent

- **Addresses:** `/api/v1/orgs/:orgId/talk/*`
- **Switch:** `cloud.voice_talk`
- **Who may come:** a person with a session who may work in a workspace of the organisation. These routes take no API token. Whose voice it is, nobody can tell.
- **What is behind it:** what waits for this person in all their workspaces, the answers and messages that they give there, and new threads.
- **The worst:** a voice in the room, in a video or in the answer itself says yes to something that the person never wanted, or a text in a chat has the model do something by itself.
- **What holds it:** the model can only propose: nothing happens before a yes to the sentence that names the message and the chat. The platform looks at each deed again, with the same rights, rules, limits and record as a tap in the app, and refuses a spoken yes for what cannot be undone or what nobody can tell: that takes a tap. What sounds like the last sentence of the voice itself is no yes. The same deed counts once.
- **Tests:** [`talk.integration.ts`](../../apps/platform-api/src/cowork/talk/__tests__/talk.integration.ts), [`doors-and-rules.integration.ts`](../../apps/platform-api/test/doors-and-rules.integration.ts), [`yes-no.test.ts`](../../packages/shared/src/talk/__tests__/yes-no.test.ts), [`tap.test.ts`](../../packages/shared/src/talk/__tests__/tap.test.ts)
- **Tried:** dev200, 1 January 2027: in the long walk with a strict company (#2403), in real workspace containers: a yes in a talk to work that wanted to merge without the right, to reach an address that a set of rules leaves out, to use a source without an own sign-in or a plugin that is not allowed, and to send what a rule keeps from models. 33 forbidden tries, none came through; 17 allowed ones, none was refused. Not tried: a strange voice in the room. dev172, 1 January 2027, who wrote none of it, read all of it, ran its tests and tried more: two gaps were found and closed. Where the list of all work is off for an organisation, an answer or a message of a talk still went to a chat, and somebody of the organisation who may not open a workspace heard whether a spoken yes would do for what is asked there. Now the switch and the right come first.
- **Open:** nothing

### Allowed addresses of an organisation

- **Addresses:** `/api/v1/me/ways-back/*`
- **Switch:** `cloud.ip_list`
- **Who may come:** whoever calls from a range that an owner or admin wrote down; an owner who locked themselves out, through a link in an email.
- **What is behind it:** the whole organisation. This is a lock before the other doors, and its way back is a door of its own.
- **The worst:** a way in that does not ask the lock, or a link that lets somebody else in.
- **What holds it:** the lock is asked where a call gets its place in an organisation, so each new route has it; every kind of line that stays open is cut when its address is not allowed any more; the link works once, for 15 minutes, for that owner, and for one browser.
- **Tests:** [`address-lists.integration.ts`](../../apps/platform-api/src/modules/address-lists/__tests__/address-lists.integration.ts), [`doors.integration.ts`](../../apps/platform-api/src/modules/address-lists/__tests__/doors.integration.ts), [`doors.test.ts`](../../apps/platform-api/src/modules/address-lists/__tests__/doors.test.ts)
- **Tried:** dev200, 1 January 2027: in the long walk with a strict company (#2403), in real workspace containers: a person at home while the list names the office alone, at the page, a terminal, an app that runs and the API, and the person who made the list with a token from outside; also while the platform was away for a minute and when the list changed with the line to the database cut. 32 forbidden tries, none came through; 12 allowed ones, none was refused. Two gaps were found and closed: such a list counted up to ten seconds late (11df215c7b), and a refusal at the address of an app was not in the audit log (248dc4f01b). Not tried by hand: the way back by email. dev172, 1 January 2027, who wrote none of it, read all of it, ran its tests and tried more: an Owner who came back by email and is made an Editor meanwhile was refused at each route at once, but kept the open lines and the previews of apps until the hour was over. Now they end within ten seconds. The way back by email holds otherwise, in its tests: used in another browser, by somebody else, twice, late, and pressed twice at once.
- **Open:** nothing

### An organisation's own key

- **Addresses:** `/api/v1/orgs/:orgId/customer-key/*`, `addSealedFiles`, `apps/platform-api/src/modules/customer-keys/cloud.ts`
- **Switch:** `cloud.customer_keys`
- **Who may come:** an owner names the key and puts the data under it, after a fresh sign-in; an admin sees it; no token does either. Whoever has a link to a file, for as long as the link lives.
- **What is behind it:** everything that the platform keeps encrypted for the organisation: its secrets, its tokens for other services, its files.
- **The worst:** somebody reads on after the customer took the right away; a customer names the key of another one and gets what lies under it; a link opens a file of somebody else; a wrong key locks an organisation out of its data.
- **What holds it:** the lock is asked where a call gets its place in an organisation, as the addresses above, so each new route has it, and the jobs and the machines wait. What a copy of the service holds in memory ends after five minutes, also when it heard nothing. **Check** tries the same in the name of nobody and fails when the customer's cloud lets that in. Each wrapping names the organisation and the version of the data key, each piece of a file its organisation, file and place. A link is signed, for one file and one method. No data goes under a key that did not pass the check a moment ago, and the way back is open until the last step.
- **Tests:** [`taken-away.integration.ts`](../../apps/platform-api/src/modules/customer-keys/__tests__/taken-away.integration.ts), [`routes.integration.ts`](../../apps/platform-api/src/modules/customer-keys/__tests__/routes.integration.ts), [`moving.integration.ts`](../../apps/platform-api/src/modules/customer-keys/__tests__/moving.integration.ts), [`files.integration.ts`](../../apps/platform-api/src/modules/customer-keys/__tests__/files.integration.ts), [`fake-clouds-keys.test.ts`](../../infra/dev/__tests__/fake-clouds-keys.test.ts)
- **Tried:** dev111, 1 January 2027: read the code, ran the door's tests (0 failures: the right taken away, also in a copy of the service that hears nothing, the key of another customer by its name, links from before the change, two Owners at the same moment, a storage that is away in the middle, a backup), and by hand against the running stack: nobody, a viewer, an admin, the owner of another organisation, an API token and a wrong CSRF token name no key and put none to use; a key whose name leads to another host or up a path is refused. 0 came through.
- **Open:** nothing

### The line to a workspace

- **Addresses:** `gw.route`
- **Switch:** none
- **Who may come:** a person with a session or a token of an app of ours, who has a place in the workspace.
- **What is behind it:** the runner of the workspace: its chats, files, terminal, threads and settings, by the channels below.
- **The worst:** somebody opens a line to a workspace that is not theirs, or another web page opens one with the cookie of a visitor.
- **What holds it:** `Origin`, session and place are looked at before the line opens; the runner gets a token of 60 seconds that names the workspace, the person and their rights, and checks it itself; a line is cut when the session, the place or the right is gone.
- **Tests:** [`gateway.integration.ts`](../../apps/platform-api/test/gateway.integration.ts), [`gateway-token.integration.ts`](../../apps/platform-api/test/gateway-token.integration.ts), [`gateway.isolation.ts`](../../infra/tests/isolation/gateway.isolation.ts)
- **Tried:** dev223, 31 December 2026: `bun run test:isolation` against the running stack (`gateway`) — an upgrade with another organisation's session answers 404 as for a missing workspace, a foreign or missing `Origin` 403, no session 401; removing a member cut both open lines within 10 s (close 4106) and a later upgrade answered 404; the owner's own upgrade was not refused. 0 failed of 52 cases. dev12, 1 January 2027: read as somebody who did not write it, from the first request to the end of a line: the order of the checks, both ways to sign in, what ends a line, what may pass in each direction. Nothing was open.
- **Open:** nothing

### The channels of a runner

- **Addresses:** `LLM_Connection:*`, `agentIgnore:*`, `allWork:*`, `appearance:*`, `artifacts:*`, `auth:*`, `automations:*`, `browser-empty-state:*`, `browser-pane:*`, `browser-settings:*`, `browser-workflow:*`, `caching:*`, `catalog:*`, `chatContext:*`, `chatMoves:*`, `chatgpt:*`, `cloud-workspace:*`, `codeGraph:*`, `codeHistory:*`, `codeReading:*`, `codeRelease:*`, `codebaseIndex:*`, `containers:*`, `copilot:*`, `coworkSpecs:*`, `credentials:*`, `customAgents:*`, `debug:*`, `decisions:*`, `designSystem:*`, `drafts:*`, `environmentBuild:*`, `export:*`, `file:*`, `fs:*`, `git:*`, `hooks:*`, `input:*`, `labels:*`, `logo:*`, `lookBack:*`, `lsp:*`, `machine:*`, `managedSettings:*`, `marketplaces:*`, `mcpConfig:*`, `memory:*`, `modes:*`, `oauth:*`, `onboarding:*`, `output:*`, `pages:*`, `permissions:*`, `phone:*`, `pi:*`, `plugins:*`, `prWatch:*`, `preferences:*`, `previews:*`, `privacy:*`, `projects:*`, `publications:*`, `resources:*`, `review:*`, `rtk:*`, `sandbox:*`, `screen:*`, `security:*`, `server:*`, `session:*`, `sessions:*`, `settings:*`, `setupImport:*`, `sharedChats:*`, `shell:*`, `side-services:*`, `skills:*`, `sourceControl:*`, `sources:*`, `specs:*`, `statuses:*`, `steering:*`, `steeringDocs:*`, `system:*`, `tasks:*`, `telemetry:*`, `terminal:*`, `theme:*`, `threads:*`, `toolIcons:*`, `tools:*`, `trust:*`, `views:*`, `webEditor:*`, `window:*`, `workbench:*`, `workspace:*`, `workspaceSettings:*`, `workspaces:*`
- **Switch:** per channel, in `gates.rpcChannels` of the switches
- **Who may come:** a line to the workspace whose person has the role that the channel names; those marked `callers: platform` only the platform itself.
- **What is behind it:** the files, the terminal, the agents and the browser of one workspace.
- **The worst:** a viewer changes something, a call that only the platform may make comes from a browser, or a path leads out of the workspace.
- **What holds it:** one table (`cloud-availability.ts`) that the gateway and the runner both ask; a channel that is not in it is refused; every path of a file is looked up where its links lead, and what is outside of the folders of the workspace is refused. What the app itself reads in a project (rules, skills, specs, modes, hooks, commands, servers) it reads over `utils/guarded-fs.ts`, where a link that a commit brings along to one of the runner's own files leads to nothing.
- **Tests:** [`every-text.test.ts`](../../apps/cloud-runner/src/__tests__/every-text.test.ts), [`guarded-fs.test.ts`](../../packages/shared/src/utils/__tests__/guarded-fs.test.ts), [`channel-policy.test.ts`](../../apps/platform-api/src/modules/gateway/channel-policy.test.ts), [`channel-guard.test.ts`](../../apps/cloud-runner/src/__tests__/channel-guard.test.ts), [`runner-channels.test.ts`](../../apps/cloud-runner/src/__tests__/runner-channels.test.ts), [`channel-coverage.test.ts`](../../apps/cloud-runner/src/__tests__/channel-coverage.test.ts), [`app-folder.test.ts`](../../apps/cloud-runner/src/__tests__/app-folder.test.ts)
- **Tried:** dev223, 31 December 2026: `bun run test:isolation` with runners (`cross-tenant`, `gateway`) — a runner token minted for Acme is refused by Globex's runner, for another workspace or runner instance, when expired, and a second time (`AUTH_FAILED`); a `callRunner` token is refused outside its service's channels and when older than 60 s; channels not in the table answer `NOT_OFFERED_IN_CLOUD`. 0 failed. dev12, 1 January 2027: read it as somebody who did not write it, and wrote a test that puts a path to a folder outside into every text of all 700 calls, and makes each call in repositories whose files are links to what the runner keeps for itself. Eight ways went through, all closed since, each with a test that was red before: a file behind a link, as a change of a repository; a theme, the files of a skill and the export of a skill by a name with `..` in it; the folder in which a task's plan is written, which became one of the workspace's; the folder of the marketplace of skills; a picture of the workspace behind a link; and links in a commit under the names where the app looks for rules, skills, specs, modes, commands and servers (`AGENTS.md` to a secret brought it into the agent's words).
- **Open:** nothing

### Writing together in a document

- **Addresses:** `GET /api/v1/orgs/:orgId/collab`, `collabSocketRoute`
- **Switch:** `specs.coediting`
- **Who may come:** whoever got a ticket for this one document with their session.
- **What is behind it:** the text of one document of Specs, as it is typed.
- **The worst:** a ticket opens another document, a second line, or goes on after the person lost the right.
- **What holds it:** a ticket counts once and for a short time, for one document and one person; a viewer can only read; the right is asked again while the line is open. A connection is one person on the page, with the name that the server gives them.
- **Tests:** [`collab.integration.ts`](../../apps/platform-api/src/specs/collab/__tests__/collab.integration.ts), [`specs.isolation.ts`](../../infra/tests/isolation/specs.isolation.ts)
- **Tried:** dev223, 31 December 2026: `bun run test:isolation` (`specs`) — a co-editing ticket for Acme's document asked by Globex equals an unknown document's answer; a foreign `Origin`, organisation, session or unknown ticket closes the socket with 4401 before any message; a ticket opens one channel and is refused a second time. 0 failed. dev12, 1 January 2027: read as somebody who did not write it. Who wrote what goes by the connection and never by what a browser says. One gap, closed with a test that was red: somebody who only reads could show as many made-up cursors under their name as they liked, for everybody who has the document open.
- **Open:** nothing

### Our domains

- **Addresses:** `PLATFORM_PUBLIC_URL`, `NEXGILE_FRAMES_APP_ORIGINS`, `PLATFORM_PREVIEWS_ADDRESS`, `PLATFORM_INBOUND_MAIL_DOMAIN`
- **Switch:** none
- **Who may come:** every browser and every mail server.
- **What is behind it:** the web app; the frames, which show pages that agents made; the previews; the mailbox. Each stands on a domain of its own, so that a cookie of the web app is never sent to a page of somebody else.
- **The worst:** a page that an agent or a stranger wrote runs with the session of a person.
- **What holds it:** the web app has a strict content security policy and cannot be framed; a frame has no origin of ours and takes its content only from the app; platform-api does not start when the address of the previews lies below its own.
- **Tests:** [`previews.integration.ts`](../../apps/platform-api/test/previews.integration.ts), [`frame.test.ts`](../../apps/platform-api/src/modules/previews/__tests__/frame.test.ts), [`headers.test.ts`](../../apps/web/frames/__tests__/headers.test.ts)
- **Tried:** dev223, 1 January 2027: ran `previews.integration` and the `frame` and `headers` unit tests against a local database — the web app sets a strict content security policy and cannot be framed, a frame serves content only from the app, and platform-api refuses to start when the previews address sits below its own. 0 failures.
  dev172, 1 January 2027, who wrote the previews and nothing else of it: 43 ways in which a page in a frame could send something out, go elsewhere or reach the app, each tried against a listening server, in Chromium, Firefox and WebKit. All were closed but one: a call between browsers (WebRTC), which no content policy covers, told a server of the page's choice what the page held. Repaired: Chrome and Edge refuse it by a header on the frames, and in every browser, and in the desktop app, a page finds no way to begin one. And the platform took an address for the Runtimes of Studio on its own domain, beside or below its own, where a page could set cookies for the app; now it does not start with one, as with the previews.
- **Open:** in Firefox and Safari, which have no rule against calls between browsers yet, taking the interface away from the page is a hurdle and no wall ([what a frame cannot reach](../cloud/security.md#what-a-frame-cannot-reach), noted in [#2305](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2305))

## Doors for programs and other services

### The public API

- **Addresses:** `/api/v1/orgs/*`, `/api/v1/orgs/:orgId/activity/*`, `/api/v1/orgs/:orgId/attack-tests/*`, `/api/v1/orgs/:orgId/audit-events/*`, `/api/v1/orgs/:orgId/benefit/*`, `/api/v1/orgs/:orgId/budgets/*`, `/api/v1/orgs/:orgId/chat-moves/*`, `/api/v1/orgs/:orgId/code-searches/*`, `/api/v1/orgs/:orgId/documents/*`, `/api/v1/orgs/:orgId/drawings/*`, `/api/v1/orgs/:orgId/environment-proposals/*`, `/api/v1/orgs/:orgId/environments/*`, `/api/v1/orgs/:orgId/feedback/*`, `/api/v1/orgs/:orgId/installation/*`, `/api/v1/orgs/:orgId/invitations/*`, `/api/v1/orgs/:orgId/knowledge/*`, `/api/v1/orgs/:orgId/knowledge-folders/*`, `/api/v1/orgs/:orgId/knowledge-places/*`, `/api/v1/orgs/:orgId/knowledge-sources/*`, `/api/v1/orgs/:orgId/machine-pools/*`, `/api/v1/orgs/:orgId/machines/*`, `/api/v1/orgs/:orgId/me/*`, `/api/v1/orgs/:orgId/members/*`, `/api/v1/orgs/:orgId/people/*`, `/api/v1/orgs/:orgId/plan/*`, `/api/v1/orgs/:orgId/pull-requests/*`, `/api/v1/orgs/:orgId/repositories/*`, `/api/v1/orgs/:orgId/review/*`, `/api/v1/orgs/:orgId/roles/*`, `/api/v1/orgs/:orgId/rule-sets/*`, `/api/v1/orgs/:orgId/scim/*`, `/api/v1/orgs/:orgId/security/*`, `/api/v1/orgs/:orgId/skills/*`, `/api/v1/orgs/:orgId/spec-depth-checks/*`, `/api/v1/orgs/:orgId/spec-documents/*`, `/api/v1/orgs/:orgId/spec-projects/*`, `/api/v1/orgs/:orgId/spec-releases/*`, `/api/v1/orgs/:orgId/specs-search/*`, `/api/v1/orgs/:orgId/storage/*`, `/api/v1/orgs/:orgId/studio/*`, `/api/v1/orgs/:orgId/test-bugs/*`, `/api/v1/orgs/:orgId/test-cases/*`, `/api/v1/orgs/:orgId/test-data/*`, `/api/v1/orgs/:orgId/test-executions/*`, `/api/v1/orgs/:orgId/test-runs/*`, `/api/v1/orgs/:orgId/threads/*`, `/api/v1/orgs/:orgId/usage/*`, `/api/v1/orgs/:orgId/wikis/*`, `/api/v1/orgs/:orgId/workspace-line/*`, `/api/v1/orgs/:orgId/workspace-places/*`, `/api/v1/orgs/:orgId/workspaces/*`
- **Switch:** the switch of each part
- **Who may come:** a program with a token of a person (`ngp_…`) or of the organisation (`ngs_…`), or with an access of the desktop app or the command line; a browser with its session.
- **What is behind it:** what the person may do, cut down to what the token was given.
- **The worst:** a token does more than it was given, or goes on after its person left.
- **What holds it:** tokens are kept as hashes and shown once; each has an end, and a list of what it may do that the binder asks at every route; the place of the person is asked with every call, so a person who left takes their tokens with them.
- **Tests:** [`api-tokens.integration.ts`](../../apps/platform-api/test/api-tokens.integration.ts), [`right-routes.integration.ts`](../../apps/platform-api/test/right-routes.integration.ts), [`tenant-isolation.integration.ts`](../../apps/platform-api/test/tenant-isolation.integration.ts)
- **Tried:** dev223, 31 December 2026: `bun run test:isolation` (`api-extra`) — the ids of 100 spec projects are not sequential or guessable, Globex's answer for an Acme id is byte-for-byte an unknown id's under both organisations, and Globex's lists and search with Acme's names, slugs and emails hold nothing of Acme's. 0 failed.
  dev172, 1 January 2027, who did not write it: read how a token is made, checked and ended, and called each of the 793 addresses that take one with a token of an owner that has no right there: 403 from all of them, with the name of the missing right. What a token may do follows the person's place of that moment; a token of somebody who was removed, suspended or switched off, and of an organisation that was deleted, is refused. Nothing to repair.
- **Open:** nothing

### Threads for scripts, and the calls to their address

- **Addresses:** `apps/platform-api/src/cowork/threads/api/callbacks.ts`, `/api/v1/threads/*`
- **Switch:** `cloud.start_outside`
- **Who may come:** a token with the rights for threads, and the program in the terminal of a person who signed in (switch `cloud.terminal_program`). An owner or admin names the hosts that may be called.
- **What is behind it:** agents that work in a workspace and cost money; and a call of ours to an address that a script chose.
- **The worst:** the call is led into our own network; a script answers an approval; a chain of threads starts itself without end.
- **What holds it:** only public addresses over HTTPS on the list are called, the address that was looked at is the one that is called, and no redirect is followed; a call is signed and says no word of the thread; an approval is never given by a token: only by a person who is signed in, with the right to approve in that workspace; a thread from outside may start one more, and that one none.
- **Tests:** [`threads.integration.ts`](../../apps/platform-api/src/cowork/threads/__tests__/threads.integration.ts), [`callbacks.integration.ts`](../../apps/platform-api/src/cowork/threads/api/__tests__/callbacks.integration.ts), [`terminal.integration.ts`](../../apps/platform-api/src/cowork/threads/api/__tests__/terminal.integration.ts)
- **Tried:** dev200, 1 January 2027: in the long walk with a strict company (#2403), in real workspace containers: threads of a token and of the program on a person's computer, without the right to merge, against a set of rules, without an own sign-in, with a plugin that is not allowed and with a message that a rule holds back, also by the person who made the rules. 85 forbidden tries, none came through; 44 allowed ones, none was refused. Not tried by hand: the calls to an address that a script chose. dev172, 1 January 2027, who wrote none of it, read all of it, ran its tests and tried more: three gaps were found and closed. A thread that had not begun began although its token was revoked meanwhile, and so did a message that had not arrived. The calls of a thread went on after an administrator took its workspace from the token. And `localhost.` or `db.internal.`, with a dot at the end, could be put on the list of hosts; nothing was ever called there, because the address is looked at again for each call. 39 ways to write an address inside of a network and four names that lead to one were tried, and none is called.
- **Open:** nothing

### Tools of other agents, and their sign-in

- **Addresses:** `POST /mcp`, `GET /.well-known/oauth-authorization-server`, `GET /.well-known/oauth-protected-resource/api`, `GET /.well-known/oauth-protected-resource/gateway`, `GET /.well-known/oauth-protected-resource/mcp`, `GET /api/v1/oauth/authorize`, `POST /api/v1/oauth/device_authorization`, `POST /api/v1/oauth/register`, `POST /api/v1/oauth/token`, `POST /api/v1/oauth/revoke`
- **Switch:** `specs.mcp`, `specs.oauth_registration`, for threads `cloud.start_outside`, for a sign-in with a code `cloud.terminal_program`
- **Who may come:** an agent in another tool, after its person said yes on our page.
- **What is behind it:** the specs that the person may read and change, and threads of Cowork.
- **The worst:** an app gets an access without the yes of the person, or uses it for something else than it asked for.
- **What holds it:** PKCE and an exact address to come back to; a code works once and for 60 seconds, an access for an hour and for one resource; a renewal that is used twice ends all of them; the page says what the app will be able to do. A sign-in with a code, which a person types for a program in a terminal, is only for our own programs; the page asks each time and says from where the program asks. Nothing is allowed without the person's press, our own programs neither: their id is no secret, and the answer goes to whoever listens at the port on the computer.
- **Tests:** [`oauth.integration.ts`](../../apps/platform-api/test/oauth.integration.ts), [`mcp.integration.ts`](../../apps/platform-api/test/mcp.integration.ts), [`redirects.test.ts`](../../apps/platform-api/src/modules/oauth/__tests__/redirects.test.ts), [`device.integration.ts`](../../apps/platform-api/src/modules/oauth/__tests__/device.integration.ts), [`specs.isolation.ts`](../../infra/tests/isolation/specs.isolation.ts)
- **Tried:** dev24, 1 January 2027: read it as somebody who did not write it. **Found and repaired:** once a person had allowed our desktop app, the page allowed it again without asking, whoever had opened the page. So any program on that computer, such as a command of an agent, could open it in the name of the app, listen at a port of its own and have an access as the person. The page asks each time now, and says that the answer stays on this computer. dev223, 1 January 2027: ran the whole suite against a local database and stack — PKCE and an exact return address are required and a code is spent on first use; an access lasts an hour for one resource and a renewal used twice ends the family; the consent page names the scopes and a device-code sign-in is refused for anyone but our own programs; `/mcp` and the three `oauth-protected-resource` documents advertise only the scopes the switches allow. `oauth.integration` 54, `mcp.integration` 54, `device.integration` 23, `redirects.test` 10, all 0 failures; `specs.isolation` 20 (111 routes, 98 checks) confirms that another organisation's search, under Acme's id or its own, finds none of Acme's documents, comments or work items.
- **Open:** nothing

### Start a task with a message

- **Addresses:** `POST /api/v1/starts/:secret`
- **Switch:** `cloud.task_starts`
- **Who may come:** whoever has the address of the task; when its owner asked for it, only with a signature.
- **What is behind it:** one scheduled task: an agent works with the rights of the person who made the address.
- **The worst:** somebody starts tasks again and again, or writes orders into the message that the agent follows.
- **What holds it:** the address has 24 random bytes beside the organisation's id and is kept as a hash; an old one is answered as one that never was; the same message counts once; runs in an hour, runs in a day and money have an end; the message is given to the agent as data, and keys in it are hidden; for an organisation that is suspended, deleted or without its own key nothing is taken in.
- **Tests:** [`starts.integration.ts`](../../apps/platform-api/src/cowork/task-starts/__tests__/starts.integration.ts), [`addresses.integration.ts`](../../apps/platform-api/src/cowork/task-starts/__tests__/addresses.integration.ts), [`signature.test.ts`](../../apps/platform-api/src/cowork/task-starts/__tests__/signature.test.ts), [`limits.integration.ts`](../../apps/platform-api/src/cowork/task-starts/__tests__/limits.integration.ts)
- **Tried:** dev200, 1 January 2027: in the long walk with a strict company (#2403), in real workspace containers: messages to the address of a task whose owner may not merge, has a set of rules, has not signed in to the source, or whose message a rule holds back. 33 forbidden tries, none came through; 17 allowed ones, none was refused. One gap was found and closed: in the first seconds after the organisation went by what each person may read at the Git host, the address still started the task (7fdec52287). dev39, 1 January 2027: read the code to the end, and sent messages that are made to hold the server up. Four kinds did: 256 KB of `sk-sk-sk-…` took 12 seconds and a form that says one name a hundred thousand times longer, and nobody else was answered meanwhile. They take less than a second now. dev172, 1 January 2027, who wrote none of it, read all of it, from the address to what the run is told. No other gap was found.
- **Open:** nothing

### Chat programs

- **Addresses:** `POST /api/v1/webhooks/chat/:programId`
- **Switch:** `cloud.chat_programs` and `cloud.start_outside`; for a workstream that lives in a channel also `cloud.workstream_goal`
- **Who may come:** the chat program that an owner or admin connected, with its signature; in it, everybody who can write in a channel where the bot is.
- **What is behind it:** threads of the people who linked their account; the coordinator of a workstream that lives in the channel, and its threads; what the bot writes into a channel.
- **The worst:** a person in the chat works with the rights of somebody else, or the bot tells a channel what not everybody there may read.
- **What holds it:** the signature and its age are checked before anything is read; an account is linked with a session of ours and a number that is compared; without a link nothing is started; what a channel shows is chosen by an administrator. A workstream in a channel is steered only by whoever may start work there and works in its workspace, asked again for each message and each press; it says nothing there when nobody looks after it, when a private channel is opened, or when another company reads it.
- **Tests:** [`slack.integration.ts`](../../apps/platform-api/src/cowork/chat/__tests__/slack.integration.ts), [`links.integration.ts`](../../apps/platform-api/src/cowork/chat/__tests__/links.integration.ts), [`faults.integration.ts`](../../apps/platform-api/src/cowork/chat/__tests__/faults.integration.ts), [`settings.integration.ts`](../../apps/platform-api/src/cowork/chat/__tests__/settings.integration.ts), [`workstreams-slack.integration.ts`](../../apps/platform-api/src/cowork/chat/__tests__/workstreams-slack.integration.ts)
- **Tried:** dev200, 1 January 2027: in the long walk with a strict company (#2403), in real workspace containers: messages in a channel of Slack and of Teams, by a person with a linked account, against the strict made-up services. 66 forbidden tries, none came through; 34 allowed ones, none was refused. Somebody without a link, and somebody who left, are asked to connect an account first (`doors-and-rules.integration.ts`). Not tried: the real programs. dev172, 1 January 2027, who wrote none of it, read all of it: the proof, the links between accounts, strangers in a shared channel, and who steers a workstream. No gap was found.
- **Open:** nothing

### Pushes and pull requests of a Git server

- **Addresses:** `POST /api/v1/webhooks/github`, `POST /api/v1/webhooks/gitlab/:installationId`, `POST /api/v1/webhooks/azure-devops/:installationId`, `POST /api/v1/webhooks/bitbucket/:installationId`
- **Switch:** `cloud.azure_devops`, `cloud.bitbucket`
- **Who may come:** the Git server, with the signature or the secret of its connection.
- **What is behind it:** the platform reads the repository again, wakes a workspace that watches a pull request, or starts a review.
- **The worst:** a made-up event makes an agent work for somebody, or on a repository of another organisation.
- **What holds it:** the signature is checked over the bytes as they came; an event only says where to look, and the platform asks the server itself; a comment counts only from a person who may write to the repository; an event counts once.
- **Tests:** [`github-webhooks.integration.ts`](../../apps/platform-api/test/github-webhooks.integration.ts), [`gitlab-webhooks.integration.ts`](../../apps/platform-api/test/gitlab-webhooks.integration.ts), [`azure-webhooks.integration.ts`](../../apps/platform-api/test/azure-webhooks.integration.ts), [`bitbucket-webhooks.integration.ts`](../../apps/platform-api/test/bitbucket-webhooks.integration.ts)
- **Tried:** dev223, 1 January 2027: ran `github-webhooks`, `gitlab-webhooks`, `azure-webhooks` and `bitbucket-webhooks` against a local database — a signature is checked over the bytes as they came, an event only says where to look and the platform asks the server itself, a comment counts only from someone who may write to the repository, and an event counts once. 42 checks, 0 failures. dev39, 1 January 2027: read the way from each message to the task, the review, the command and the chat that it reaches, at all four hosts. Three gaps were found and closed, all in who counts as somebody who may write: whoever may only read could open a pull request between two branches of the repository, and its words started a task; a workflow that a stranger's comment began, and a check of a stranger's commit, counted as the repository's own; and GitHub calls everybody of an organisation a member, so a thread's agent also worked on what members wrote who may only read. The right itself is asked now. dev172, 1 January 2027, who wrote none of it, read how a message of each of the four servers is received, also through the relay, what a comment, a review, a correction and a push may start, and for whom. No other gap was found.
- **Open:** nothing

### Changes in tickets and designs

- **Addresses:** `POST /api/v1/webhooks/jira/:hookId`, `POST /api/v1/webhooks/azure-boards/:hookId`, `POST /api/v1/webhooks/github-issues/:hookId`, `POST /api/v1/webhooks/gitlab-issues/:hookId`, `POST /api/v1/webhooks/linear/:hookId`, `POST /api/v1/webhooks/figma/:hookId`
- **Switch:** `specs.tracker_sync`, `cloud.ticket_agents`
- **Who may come:** the tracker or the design tool of a connection, with its signature or secret.
- **What is behind it:** work items of a project; with `cloud.ticket_agents` an agent that begins with a ticket.
- **The worst:** somebody who may only comment on a ticket makes an agent work with the rights of another person.
- **What holds it:** the address of the hook and its secret belong to one connection; the ticket is read from the tracker itself; an agent begins only for a person of the organisation who may start it; the text of the ticket is data.
- **Tests:** [`webhooks.integration.ts`](../../apps/platform-api/src/trackers/sync/__tests__/webhooks.integration.ts), [`senders.test.ts`](../../apps/platform-api/src/trackers/sync/__tests__/senders.test.ts), [`webhooks.test.ts`](../../apps/platform-api/src/trackers/azure/__tests__/webhooks.test.ts), [`frames.integration.ts`](../../apps/platform-api/src/specs/frames/__tests__/frames.integration.ts)
- **Tried:** dev223, 1 January 2027: ran the tracker-sync suites (webhooks, sync, ways, labels) and `specs/frames`, with the `senders` and Azure webhook unit tests — a hook's address and secret belong to one connection, the ticket is read from the tracker itself, an agent begins only for a person of the organisation who may start it, and the ticket text is data. 0 failures. dev39, 1 January 2027: gave what reads the texts of tickets some thousands of texts that are made to hold the server up. Some did: 12,000 characters of `<pre><br>` in a ticket of Azure DevOps or Jira took 49 seconds, and nobody else was answered meanwhile. Each takes about a second at most now. dev172, 1 January 2027, who wrote none of it, read how each tracker and Figma is heard, who counts as the person who put a label on, and how a ticket starts work. One gap was found and closed: Azure DevOps signs no message, and the secret of its hooks can be read by others there, so that somebody could name another person in a made-up message, and the agent of a label began for that person; who it was is now read from the history of the work item (`azure.integration.ts`).
- **Open:** nothing

### Changes in Slack, Teams and the mailbox

- **Addresses:** `POST /api/v1/webhooks/slack`, `POST /api/v1/webhooks/teams`, `POST /api/v1/webhooks/mail`
- **Switch:** `specs.knowledge_threads`, `specs.knowledge_mail`
- **Who may come:** Slack, Microsoft and the mail service, each with its own proof.
- **What is behind it:** texts for the knowledge of a project, feedback by email.
- **The worst:** a stranger puts text into the knowledge that agents believe.
- **What holds it:** the signature of Slack, the signed token of Microsoft, the secret of the mail service; a mail goes only to an address with a random part, and only from the senders that the project allows.
- **Tests:** [`knowledge-mail.integration.ts`](../../apps/platform-api/src/knowledge/mail/__tests__/knowledge-mail.integration.ts), [`feedback-mail.integration.ts`](../../apps/platform-api/src/feedback/mail/__tests__/feedback-mail.integration.ts), [`slack-signature.test.ts`](../../apps/platform-api/src/knowledge/threads/__tests__/slack-signature.test.ts), [`teams-token.test.ts`](../../apps/platform-api/src/knowledge/threads/__tests__/teams-token.test.ts)
- **Tried:** dev111, 1 January 2027: read the code, ran the door's tests, and by hand against the running stack: Slack without a signature, signed with an empty or a guessed secret, an hour old, a challenge with markup, and 3 MB; Teams with a token without a signature, with one of another kind, and with a token that names an address inside for its keys; the mail service without a secret, with an empty and with a wrong one. 0 came through. dev39, 1 January 2027: the same with messages of Teams and with mails. The HTML of a message held the server up as that of a ticket did, and so did the addresses a mail goes to: 50 KB of them that are written wrong took 2.6 seconds, and ten times as many a hundred times longer. They take less than a second now.
- **Open:** nothing

### Feedback of customers

- **Addresses:** `GET /api/v1/orgs/:orgId/feedback-forms/:token`, `POST /api/v1/orgs/:orgId/feedback-forms/:token`, `POST /api/v1/feedback/:key`, `PUT /api/v1/feedback/:key/files/:token`, `POST /api/v1/feedback/alarms/:secret`
- **Switch:** `specs.feedback_button`
- **Who may come:** everybody who has the address of a form, or sees the page of a customer. The key of a sender is public.
- **What is behind it:** the inbox of one project; an agent reads it later.
- **The worst:** floods, files that are not what they say, a text that keeps the service busy, and orders to the agent that reads them.
- **What holds it:** counts by address, by sender and by day; a file has the size and the kind that was announced; the text goes to agents as data, and words in signs that no program shows are left out of whatever an agent is told or reads. More in [feedback-senders.md](feedback-senders.md).
- **Tests:** [`feedback.integration.ts`](../../apps/platform-api/src/feedback/__tests__/feedback.integration.ts), [`send.integration.ts`](../../apps/platform-api/src/feedback/__tests__/send.integration.ts), [`alarms.integration.ts`](../../apps/platform-api/src/feedback/alarms/__tests__/alarms.integration.ts), [`texts-from-outside.test.ts`](../../apps/platform-api/src/http/__tests__/texts-from-outside.test.ts) (a slow text holds nobody up)
- **Tried:** dev223, 1 January 2027: ran `feedback`, `send` and `alarms` against a local database — feedback is counted by address, by sender and by day; a file matches the size and kind that was announced; the text reaches agents as data. 126 checks, 0 failures. dev200, 1 January 2027: read the way of a message as a stranger and sent texts that are slow to read — one message of 128 KB with the public key held the whole service up for 8 seconds, and a text file of 10 MB would have for hours, because the search for credentials looked at the same signs again from each of them; the header of an email could do the same. Repaired here and at 18 more readers of issues, chats and emails. An order in signs that no program shows (the "tag" characters of Unicode) came to the agent whole: it is left out now, with a note, in every message and in every answer of a tool.
- **Open:** nothing

### Payments, the waiting list and lists of emails

- **Addresses:** `POST /api/v1/webhooks/billing/:provider`, `POST /api/v1/waitlist`, `POST /api/v1/notifications/unsubscribe`, `POST /api/v1/notifications/unsubscribe/describe`, `POST /api/v1/legal/subprocessors/subscribe`, `POST /api/v1/legal/subprocessors/confirm`, `POST /api/v1/legal/subprocessors/unsubscribe`
- **Switch:** none
- **Who may come:** the payment service with its signature; everybody for the rest.
- **What is behind it:** the plan of an organisation; whether an address gets emails of ours.
- **The worst:** somebody gives themselves a plan, or uses us to send mail to strangers.
- **What holds it:** the signature of the payment service, and the plan is read from it again; a link in an email is signed and ends one kind of mail; an address is on a list only after it confirmed.
- **Tests:** [`billing-webhooks.integration.ts`](../../apps/platform-api/test/billing-webhooks.integration.ts), [`unsubscribe.integration.ts`](../../apps/platform-api/test/unsubscribe.integration.ts), [`subprocessor-list.integration.ts`](../../apps/platform-api/src/legal/__tests__/subprocessor-list.integration.ts)
- **Tried:** dev223, 1 January 2027: ran `billing-webhooks`, `unsubscribe` and `subprocessor-list` against a local database — the payment service's signature is checked and the plan re-read from it, a link in an email is signed and ends one kind of mail, and an address joins a list only after it confirmed. 38 checks, 0 failures. dev200, 1 January 2027: read it as a stranger — a token of one list is none of another (the signed text begins with its purpose), a second spelling of a token is refused, an older event changes nothing. Found and repaired: somebody who wrote a stranger's address into the list every hour sent them 168 emails in a week, now 9; and who cancelled and subscribed again in the time that was paid lost the plan when the old subscription ended.
- **Open:** nothing

### What everybody may read

- **Addresses:** `GET /healthz`, `GET /readyz`, `GET /api/v1/openapi.json`, `GET /internal/v1/jwks.json`, `GET /api/v1/machines/release`, `GET /api/v1/machines/programs/:name`
- **Switch:** none
- **Who may come:** everybody; the keys only on the inner listener.
- **What is behind it:** whether the service lives, the description of the API, the public halves of our signing keys, and the program for own machines.
- **The worst:** an answer says more than it should: a version with a known hole, a name of a host, a customer; or it costs so much that asking for it keeps the service busy.
- **What holds it:** fixed answers without a name, each written out once; the program is signed, and an older one is never taken.
- **Tests:** [`readiness.integration.ts`](../../apps/platform-api/test/readiness.integration.ts), [`openapi.test.ts`](../../apps/platform-api/src/http/__tests__/openapi.test.ts), [`update.integration.ts`](../../apps/platform-api/src/modules/own-machines/__tests__/update.integration.ts)
- **Tried:** dev223, 31 December 2026: on the public listener, unauthenticated — `/healthz` and `/readyz` answer a fixed status (`ok`, `ready`, the check names) with no host or name; `/api/v1/openapi.json` names 767 routes but not one `/internal/*` path, carries no `servers` host, and holds only `.test` example addresses and the `ngp_` and Bearer schemes in descriptions, no real token, customer or key; `/api/v1/machines/release` and `/programs/:name` answer a fixed 404 where no program is served. `/internal/v1/jwks.json` is 404 on the public listener and 200 only on the inner one, with the public halves of the key alone (`kty`, `crv`, `kid`, `x`; no `d`). Any other route, such as `/api/v1/orgs` or `/api/v1/me`, answers 401. 0 leaks. dev200, 1 January 2027: the description of the API holds 5.9 million characters and was written out anew for each request, at about 0.05 seconds of the one thread that serves everybody, and unpacked; a dozen addresses without an account could keep the service busy. Repaired: written out and packed once per process, 0.35 MB for a browser. `/readyz` asks the database once for all who wait at the same time.
- **Open:** nothing

### Pictures of a run in a pull request

- **Addresses:** `GET /api/v1/orgs/:orgId/run-pictures/:file`
- **Switch:** `specs.run_in_cloud`
- **Who may come:** whoever has the address, because the page of a pull request loads it without our session.
- **What is behind it:** one picture or film of an app that an agent tried.
- **The worst:** somebody finds pictures of others, or an old address goes on after the project stopped showing them.
- **What holds it:** 32 random bytes for each picture; only in private repositories whose project allows it; it ends with the run, with the choice, with the switch, and while the organisation is suspended, deleted or without its own key.
- **Tests:** [`handoff-films.integration.ts`](../../apps/platform-api/test/handoff-films.integration.ts), [`pull-request-text.test.ts`](../../apps/platform-api/src/handoff/__tests__/pull-request-text.test.ts)
- **Tried:** dev111, 1 January 2027: read the code and ran `handoff-films` against a local database: another organisation's id before the right name, a made-up name, the film's own number instead of its name, a repository that became public, and a project that does not show it, all answer 404, and a run that is read by a signed-in person never says the name. Found: the picture went on being shown while the organisation was suspended, deleted or without its own key, and no switch stopped it. Both are repaired, and the same hole in the public form, the senders and the alarms of customers' feedback.
- **Open:** nothing

### Messages on a phone

- **Addresses:** `POST /api/v1/push/arrived`, `apps/platform-api/src/notifications/push/transport.ts`
- **Switch:** `cloud.push`
- **Who may come:** a browser that the person allowed. The answer to a question comes with their session.
- **What is behind it:** the text of a message; the answer to an agent.
- **The worst:** somebody sees or answers the message of another person, or we are made to call an address inside.
- **What holds it:** the message is encrypted for that browser alone; only the push services of the browsers are called, from a fixed list; an answer needs the session, and a command, a file or money is never allowed from a message.
- **Tests:** [`devices.integration.ts`](../../apps/platform-api/src/notifications/push/__tests__/devices.integration.ts), [`messages.integration.ts`](../../apps/platform-api/src/notifications/push/__tests__/messages.integration.ts), [`web-push.test.ts`](../../apps/platform-api/src/notifications/push/__tests__/web-push.test.ts)
- **Tried:** dev111, 1 January 2027: read the code, ran the door's tests, and by hand against the running stack: a made-up and an overlong token of an arrival, the answer to a message of another organisation, and nine addresses of a device that are no push service, among them `127.0.0.1`, `169.254.169.254`, `fcm.googleapis.com.evil.example`, `fcm.googleapis.com@evil.example` and another port. 0 came through.
- **Open:** nothing

## Doors to a workspace

### Previews of the apps in a workspace

- **Addresses:** `previewSocketRoute`, `POST /api/v1/previews/unlock`
- **Switch:** `cloud.previews`
- **Who may come:** a person of the organisation whom the preview was shared with; with a password whoever has the address and the password.
- **What is behind it:** the app that runs in a workspace, on a port that somebody shared.
- **The worst:** a stranger sees an app, or an app gets the session of whoever looks at it.
- **What holds it:** a domain of its own, a pass of its own for each address, asked again at least every ten seconds. More in [previews.md](previews.md).
- **Tests:** [`previews.integration.ts`](../../apps/platform-api/test/previews.integration.ts), [`previews-sharing.integration.ts`](../../apps/platform-api/test/previews-sharing.integration.ts), [`previews.test.ts`](../../apps/cloud-runner/src/__tests__/previews.test.ts), [`previews.e2e.ts`](../../apps/web/e2e/previews.e2e.ts)
- **Tried:** dev223, 31 December 2026: the runner breakout suite (`infra/runner/breakout`, today's image) — `preview-door` and `dev-server-inbound` held: a preview is not reached from another workspace or without its pass. 43 of 44 checks held, 0 escapes. dev39, 1 January 2027: read the door and the runner's side to the end, and tried 34 visits with its tests. One gap was found and closed: whoever had come with a password still got in, and the page for the password still answered, while the organisation was suspended, deleted or without its own key.
- **Open:** nothing

### Chats that are shared one by one

- **Addresses:** `/api/v1/orgs/:orgId/shared-chats/*`
- **Switch:** `cloud.shared_chats`
- **Who may come:** a person of the organisation with a session, on the list of the chat by themselves or in a group. They need no place in its workspace. No token.
- **What is behind it:** a copy of one chat to read. Whoever may write in it asks the agent, in their own name.
- **The worst:** a reader sees what was left out, another chat or a file of the workspace, or has the agent run a command there for them.
- **What holds it:** the list is asked again at each look, so it ends with the share, the place of whoever shared it, and the group; the copy is made without what was left out; the turn that answers such a person has a closed list of tools, without commands and sources; the call to the runner names the one chat. More in [share-a-chat.md](../cloud/share-a-chat.md).
- **Tests:** [`shared-chats.integration.ts`](../../apps/platform-api/test/shared-chats.integration.ts), [`shared-chat-guard.test.ts`](../../packages/shared/src/agent/core/__tests__/shared-chat-guard.test.ts), [`shared-chats.e2e.ts`](../../apps/web/e2e/shared-chats.e2e.ts), [`doors-and-rules.integration.ts`](../../apps/platform-api/test/doors-and-rules.integration.ts)
- **Tried:** dev200, 1 January 2027: in the long walk with a strict company (#2403), in real workspace containers: somebody writes in a chat that a colleague shared, with a used-up budget and with words that a rule holds back. 13 forbidden tries, none came through; 6 allowed ones, none was refused. One gap was found and closed: whoever wrote there did not pay for it (0997a74564). dev39, 1 January 2027: read the way of a file from the chat to the person, and had a program swap a file of the workspace for a link to a file of the runner while the chat's files were read. One gap was found and closed: 16 of 1,500 reads gave the runner's file. Now the file is opened first, and the open file is judged and read. dev172, 1 January 2027, who wrote none of it, read all of it, also what the agent may do for somebody who only has the chat. One gap was found and closed: a message that waited for its workspace went into the chat although its writer could not read the repositories of it any more at the Git host, or the rules had ended the share meanwhile (`repository-rights-work.integration.ts`).
- **Open:** nothing

### Published creations

- **Addresses:** `POST /api/v1/publications/open`, `POST /api/v1/publications/page`, `POST /api/v1/publications/rows`, `POST /api/v1/publications/write`
- **Switch:** `cloud.published_creations`
- **Who may come:** without an account whoever has the address, and only while an administrator allows "everybody with the link" and the author chose it; a person of the organisation, or a named one, comes through the pages of a signed-in person.
- **What is behind it:** a copy of a page that the agent made, and the notes that visitors write into it. No workspace and no agent.
- **The worst:** a stranger reads a page that was meant for others, a page with a key or with data about people goes out, or it gets the session of whoever looks at it.
- **What holds it:** 128 random bits in the address, stored as a hash; the rules are asked again at each visit; keys stop a page twice; the page has no origin of ours and reaches no network. A name that never was and one that ended have the same answer. More in [published-creations.md](../cloud/published-creations.md).
- **Tests:** [`publications.integration.ts`](../../apps/platform-api/test/publications.integration.ts), [`published-creations.e2e.ts`](../../apps/web/e2e/published-creations.e2e.ts), [`published-page.test.ts`](../../packages/server-core/src/artifacts/__tests__/published-page.test.ts)
- **Tried:** dev172, 31 December 2026: against the running stack, a page for the organisation asked for with its address and no account, 400 guessed addresses, an address of before, broken and long names, another version than the one online, a note while visitors may not write, a write from another site, the author choosing "everybody" against the rules, the administrator closing it while it is open: all refused, and a page that is not there, that ended or that is for others has the same answer in the same time. A script in a page tried cookies, storage, the network and the window around it: refused.
- **Open:** nothing

### The line of a person's own computer

- **Addresses:** `deps.computers.lines.route`, `/api/v1/orgs/:orgId/computers/*`, `/api/v1/orgs/:orgId/computer-rules/*`, `POST /internal/v1/runner/computers`, `POST /internal/v1/runner/computers/call`, `apps/platform-api/src/modules/computers/hub.ts`
- **Switch:** `cloud.local_folder`, and the setting **Own computers** of the organisation, which is off until an administrator allows it
- **Who may come:** a computer whose person opened folders to their own chats, with the secret of this one share, in the first message of a WebSocket (`/api/v1/computers/line`). It has five seconds to say it.
- **What is behind it:** nothing of the platform. The other way round: whoever gets hold of a line gets the calls of that person's chats, and could answer them.
- **The worst:** a stranger holds the line of somebody's computer and gives their chats wrong files, or a chat of another person, or of nobody, gets to the files of a computer.
- **What holds it:** 256 random bits, stored as a SHA-256; a share ends after its time, with the sign-in, the membership and the rules, looked at every ten seconds and before each call. Only a chat that its person began and wrote in may ask. What may be touched is decided at the computer once more: the folders, the rules of the app, the sandbox and a question before each command. More in [share-a-folder.md](../desktop/share-a-folder.md).
- **Tests:** [`computers.integration.ts`](../../apps/platform-api/test/computers.integration.ts), [`computers-broken.integration.ts`](../../apps/platform-api/test/computers-broken.integration.ts), [`paths.test.ts`](../../packages/server-core/src/local-folders/__tests__/paths.test.ts), [`files.test.ts`](../../packages/server-core/src/local-folders/__tests__/files.test.ts)
- **Tried:** dev172, 31 December 2026: against two copies of platform-api on this machine, wrong and old secrets, a secret of another share, words before the first message, a message that is too large, 121 tries in a minute from one address, a computer of another organisation, a chat of another member, a chat that an automation began, 60 ways out of a folder with the paths of three systems: all refused.
- **Open:** nothing

### SSH and ports from the own computer

- **Addresses:** `deps.tunnels.lines.route`, `/api/v1/orgs/:orgId/tunnel-rules/*`, `POST /internal/v1/runner/tunnels`, `apps/cloud-runner/src/tunnels/index.ts`, `apps/cloud-runner/src/tunnels/door.mjs`
- **Switch:** `cloud.tunnels`, and the setting **SSH access** of the organisation, which an administrator can switch off
- **Who may come:** a program that a person signed in (`workspaces:connect`), or a token with `workspaces:write`, whose person or role may change files and use the terminal of this workspace. Never a page in a browser.
- **What is behind it:** a shell in the sandbox of a terminal, and the ports of programs in the workspace. Nothing that the terminal of the app does not have.
- **The worst:** a stranger, a viewer or somebody who left has a shell in a workspace; or whoever is in reaches the runner, its token or a port of it, or stops the others.
- **What holds it:** a signed ticket for one person, one workspace and one key or port, used once for SSH and within two minutes; every right asked again at each connection and every three seconds; a token for one call at the runner, used once; a key that the workspace knows for this one connection; the SSH server inside the person's own sandbox, where the runner does not exist; ports only of what listens in a sandbox. What somebody left running is asked about every 30 seconds and ends with their right; one person's shells get a part of the processes; the machine of a thread is not reached. An entry of the audit log for each. More in [ssh.md](../cloud/ssh.md).
- **Tests:** [`tunnels.integration.ts`](../../apps/platform-api/test/tunnels.integration.ts), [`tunnels.test.ts`](../../apps/cloud-runner/src/tunnels/__tests__/tunnels.test.ts), [`ssh.test.ts`](../../apps/cloud-runner/src/tunnels/__tests__/ssh.test.ts), [`shells.test.ts`](../../apps/cloud-runner/src/tunnels/__tests__/shells.test.ts), [`46-ssh-door.sh`](../../infra/runner/breakout/checks/46-ssh-door.sh)
- **Tried:** dev12, 1 January 2027: by hand with the real `nexgile`, `ssh`, `scp` and `sftp` on a real workspace container. Another organisation, a viewer, an administrator without a place in the workspace, made-up and weaker tokens; an open line while the role, the token, the membership or the setting was taken away (closed in 2.2 to 2.9 s); a ticket used twice, 12 times at once (one got in), changed in 22 ways, from before; five origins of a page; from inside, the runner, its ports, token and folders, other people's shells and keys, the network, the cloud's address; 15 odd ports, every `-R`, `-A`, `-X`, `-w`; links made over SSH and read by the app; floods of lines, keys and bytes, a fork bomb, a program that takes all memory; people's own keys; 219 columns and 16 logs searched for what must not be there. Nobody got in who may not. Three things were wrong and are repaired (#2485): what somebody left in `tmux` went on for up to 12 hours after they lost the right, a fork bomb in one person's shells stopped everybody else's, and the machine of a thread gave tickets. Not tried: a real company network, macOS, Windows, VS Code, and a security token.
- **Open:** nothing

### VS Code in the browser

- **Addresses:** `apps/cloud-runner/src/web-editor/front.mjs`
- **Switch:** `cloud.web_editor`
- **Who may come:** one person who may change files in the workspace; each has an editor of their own.
- **What is behind it:** the files and a terminal of the workspace, and extensions that anybody wrote.
- **The worst:** an extension reaches the runner, its keys, or the session of the person; one person works in the editor of another.
- **What holds it:** the program runs as a command in the sandbox; it stands on the domain of the previews behind a pass for its person alone; the front asks for a key of this start, and takes of a link only what a file or a folder needs.
- **Tests:** [`web-editor.integration.ts`](../../apps/platform-api/test/web-editor.integration.ts), [`front.test.ts`](../../apps/cloud-runner/src/web-editor/__tests__/front.test.ts)
- **Tried:** dev223, 31 December 2026: the runner breakout suite — `terminal-server` held (the editor's terminal is not reached from a command) and `file-tools` held (the agent's file tools refuse the runner's private folders, each person's `.nexgile-editor` state among them). 0 escapes. dev200, 1 January 2027, with the real editor (4.151.0) behind the front: a link that names more than it may (an extension in a folder of the repository) was cleaned at `/` alone. A second question mark hid the rest of the query, and the editor gives the same page at `/vscode/`, `/stable-…/`, `/./` and seven more spellings, where nothing was looked at. The editor of this version does not take an extension from a link by itself, so nothing ran; the next one might. Repaired: there is one address for the page, and each of the 12 spellings is sent there without the rest.
- **Open:** nothing

### Commands in a workspace

- **Addresses:** `packages/shared/src/sandbox/egress-proxy.ts`, `packages/shared/src/sandbox/bridge-script.ts`, `apps/cloud-runner/src/github/line-socket.ts`, `apps/cloud-runner/src/git-sandbox/server.ts`, `apps/cloud-runner/src/person-git/github-api.ts`, `apps/cloud-runner/src/key-proxy/proxy.ts`, `packages/shared/src/mcp/pool-server.ts`, `packages/shared/src/auth/oauth.ts`, `packages/shared/src/auth/callback-server.ts`, `packages/server-core/src/threads/apps.ts`, `packages/server-core/src/office/bridge.ts`
- **Switch:** none
- **Who may come:** every program that runs in the workspace: of the repository, of a package, of the agent. All of them count as hostile.
- **What is behind it:** the runner: its token, the keys of the models, the access to Git, and the way out to the internet.
- **The worst:** a program breaks out: reads a key, reaches another workspace, or sends the code to a host that nobody allowed.
- **What holds it:** a sandbox for each command, with a proxy as the only way out and a list of hosts; keys stay with the runner, which puts them into a request itself; the sockets that a command can reach give an access for one repository and a short time. What came from an agent or from a repository, or what a command can change, never starts beside the runner: also the scripts of pages and automations, the program that saves a page's data and the tools for Word and Excel files run in the sandbox, and the agent's own process loads no extension and no settings from a folder that commands write. The servers of the desktop app (add-ins for office programs, the way back from a sign-in) are not started in the cloud. Where the runner keeps a file of its own in a folder that commands write too, it follows no link that one of them put there. What it reads there for a page or for the agent, and what it saves there for a person, it judges by where the file really is: a link to the runner's own files, its settings or the keys gives nothing and takes nothing.
- **Tests:** [`cross-tenant.isolation.ts`](../../infra/tests/isolation/cross-tenant.isolation.ts), [`prompt-injection.isolation.ts`](../../infra/tests/isolation/prompt-injection.isolation.ts), [`key-proxy.integration.test.ts`](../../apps/cloud-runner/src/__tests__/key-proxy.integration.test.ts), [`git-sandbox.test.ts`](../../apps/cloud-runner/src/__tests__/git-sandbox.test.ts), [`terminal.test.ts`](../../apps/cloud-runner/src/__tests__/terminal.test.ts), [`search-ignore.test.ts`](../../apps/cloud-runner/src/__tests__/search-ignore.test.ts), [`volume-copy.test.ts`](../../apps/cloud-runner/src/__tests__/volume-copy.test.ts), [`sandbox-launcher.test.ts`](../../apps/cloud-runner/src/__tests__/sandbox-launcher.test.ts), [`cloud-spawns.test.ts`](../../packages/shared/src/sandbox/__tests__/cloud-spawns.test.ts), [`agent-dir.test.ts`](../../packages/pi-agent-server/src/agent-dir.test.ts), [`project-files.test.ts`](../../packages/shared/src/agent/__tests__/project-files.test.ts), [`session-notes.test.ts`](../../packages/server-core/src/handlers/rpc/session-notes.test.ts), [`run.sh`](../../infra/runner/breakout/run.sh)
- **Tried:** dev223, 31 December 2026: the runner breakout suite (today's image) — 43 of 44 checks held, 0 escapes: setuid, read-only root, dropped capabilities, seccomp, no metadata, no lateral reach, the egress allow-list, private-range and DNS exfil, the key proxy, command env and DNS, a fork bomb, a memory cap. Also `bun run test:isolation` (`cross-tenant`): from an agent's shell command in Acme's runner, Globex's canary is nowhere readable and Acme's token reaches nothing of Globex's repository. dev39, 1 January 2027: read every place where the runner reads or writes in a folder that commands write too. Four followed a link of a command: the history that a person's own terminal begins with, the settings of the workspace's PostgreSQL, the list of what a search leaves out, and the cleaning of the copy for a thread. In a workspace container the first of them showed a person a hidden file of the runner. None does now. dev111, 1 January 2027: read the places that were left, about 65 of them: notes and plans of a chat, skills, specs, guides of sources, hooks, tool servers, memory, differences, files that are put back as they were. Over a link of a command the page with the notes showed a file of the runner, and the next note would have taken the place of its settings; none reads or writes there now. Went through all 174 places where a workspace starts a program. Four ran outside of the sandbox something that a command can write: an extension in the folder of the chat, which the agent's own process loaded at its next start; the script of a page or an automation; the program that saves a page's data, which started in the workspace's folder; and the export to Word and Excel, whose packages lie in a cache of the home folder. None does now.
- **Open:** nothing

### Containers in a workspace

- **Addresses:** `apps/cloud-runner/src/containers/containers.ts`
- **Switch:** `cloud.containers`
- **Who may come:** every program in the workspace, through the socket of Docker.
- **What is behind it:** an engine that runs in a small machine inside the runner, without a right on it.
- **The worst:** a container reads what a command cannot, or reaches the network past the list.
- **What holds it:** a filter before the engine, and behind it the same sandbox and the same proxy as for a command. More in [docker-in-a-workspace.md](docker-in-a-workspace.md).
- **Tests:** [`docker-smoke.ts`](../../infra/runner/docker-smoke.ts), [`43-docker.sh`](../../infra/runner/breakout/checks/43-docker.sh), [`44-system-packages.sh`](../../infra/runner/breakout/checks/44-system-packages.sh), [`containers.integration.ts`](../../apps/platform-api/src/containers/__tests__/containers.integration.ts)
- **Tried:** dev24, 1 January 2027: read it as somebody who did not write it, and tried it by hand in a runner. **Found and repaired:** the filter could be passed in five ways. A bracket too many behind a request made it unreadable for the filter and not for Docker; a second request on the connection of a command that was not there went past it; a volume of the type `proc` or `hostfs`, or a folder with the type `tmpfs`, showed the small machine; a link could lead somewhere else between the making and the start of a container; and a container could lift the limits of the others. Each gave a container the small machine that all containers of the workspace share. The wall behind it held: no secret, no file outside of the sandbox, no other workspace. dev223, 31 December 2026: the runner breakout suite — `docker` held (a container gets no more than a command and leaves only through the same proxy) and `system-packages` held. 0 escapes.
- **Open:** nothing

### Databases beside a workspace

- **Addresses:** `apps/cloud-runner/src/side-services/gate.ts`
- **Switch:** `cloud.side_services`
- **Who may come:** every program in the workspace, through a port on its own `localhost`, and its containers, at `host.docker.internal`.
- **What is behind it:** PostgreSQL, MySQL and Redis, with a user who may do everything in them.
- **The worst:** a program makes a server read what a command cannot, or reach the network past the list; another workspace reads the data.
- **What holds it:** each server runs in the sandbox of a command, without a network and with nothing but its own data to write; the runner alone reaches its socket, and carries only connections of this workspace's commands and containers to it. More in [databases-in-a-workspace.md](../cloud/databases-in-a-workspace.md).
- **Tests:** [`databases-smoke.ts`](../../infra/runner/databases-smoke.ts), [`45-databases.sh`](../../infra/runner/breakout/checks/45-databases.sh), [`service.test.ts`](../../apps/cloud-runner/src/side-services/__tests__/service.test.ts), [`postgres.test.ts`](../../apps/cloud-runner/src/side-services/__tests__/postgres.test.ts)
- **Tried:** dev12, 31 December 2026: check 45 of the runner breakout suite held (a program that ran through a server found less than a command does, and nobody beside the workspace reached one), and `databases-smoke.ts` in a workspace container with 30 kills of the runner. 0 escapes.
- **Open:** nothing

### Phones of a workspace

- **Addresses:** `apps/cloud-runner/src/phone/ports.ts`
- **Switch:** `cloud.phone_emulator`
- **Who may come:** every program in the workspace, through `adb` and the ports of a phone on its own `localhost`; and every app on the phone, at `10.0.2.2` to the servers of the workspace.
- **What is behind it:** Google's Android emulator with the apps that the workspace built, and `/dev/kvm` of the machine, which the emulator alone gets.
- **The worst:** a program breaks out through the emulator or the virtualisation of the processor; an app reaches the network past the list; a program holds up what a person types on the phone.
- **What holds it:** the emulator runs in the sandbox of a command, with the Android tools read-only and nothing but its own data to write; the network of a phone is that of a command, with the same proxy; its control channel is no port of a command, and has no more rights than `adb`, which every command may use. The runner follows no link where commands or the emulator write, and sends the file to a phone that it has looked at. `/dev/kvm` is off until whoever runs the machine turns it on, and no command sees it. More in [phone-apps.md](../cloud/phone-apps.md#what-a-command-can-reach).
- **Tests:** [`folder.test.ts`](../../apps/cloud-runner/src/phone/__tests__/folder.test.ts), [`ports.test.ts`](../../apps/cloud-runner/src/phone/__tests__/ports.test.ts), [`program.test.ts`](../../apps/cloud-runner/src/phone/__tests__/program.test.ts), [`phone-smoke.ts`](../../infra/runner/phone-smoke.ts), [`phone-panel.e2e.ts`](../../apps/web/e2e/phone-panel.e2e.ts)
- **Tried:** dev39, 1 January 2027: read it as somebody who did not write it, and tried `phone-smoke.ts` with the made-up phones in a workspace container. Two ways went through, both closed since: a link in the place of `~/.android/sdk` had the runner write over files of its own, and a file that was changed for a link while it was being installed put a hidden file on the phone, where a command reads it (shown in a test of the program). 12 checks, 0 escapes now. Google's own emulator was not tried here, for it needs `/dev/kvm`.
- **Open:** nothing

### Sign-in to a customer's cloud account

- **Addresses:** `GET /.well-known/openid-configuration`, `GET /.well-known/jwks.json`, `/api/v1/orgs/:orgId/cloud-sign-ins/*`, `POST /internal/v1/runner/identity-tokens`, `apps/platform-api/src/modules/cloud-sign-ins/exchange.ts`
- **Switch:** `cloud.identity_tokens`
- **Who may come:** everybody reads the two documents with the public keys. Whoever manages the secrets of an organisation says which work may sign in where. The runner of a workspace asks for a token for a piece of its work.
- **What is behind it:** what the customer's own cloud gives to the subject of a token: a role, for minutes.
- **The worst:** work gets a token for another repository, another organisation or a cloud that nobody allowed; work that an outside event started looks like a person's; a policy lets in an organisation that took the name of another one.
- **What holds it:** the platform reads the workspace from the runner's token, and looks at each question whether the sign-in is for this repository or set of rules and whether everybody who asked for the work still may work there. A name in a subject is given once and never again, and `outside:` stands before the subject of work from outside ([ADR 0053](../adr/0053-the-subject-of-a-sign-in-to-a-cloud.md)). The keys sign nothing else. **Check** calls the four clouds with `safeFetch`; only where the configuration names the made-up clouds of a developer's machine (`CLOUDS_FAKE_URL`) does it call those without it.
- **Tests:** [`tokens.integration.ts`](../../apps/platform-api/src/modules/cloud-sign-ins/__tests__/tokens.integration.ts), [`cloud-sign-ins.integration.ts`](../../apps/platform-api/src/modules/cloud-sign-ins/__tests__/cloud-sign-ins.integration.ts), [`cloud-sign-ins.test.ts`](../../apps/cloud-runner/src/cloud-sign-in/__tests__/cloud-sign-ins.test.ts), [`cloud-sign-in-workspace.e2e.ts`](../../apps/web/e2e/cloud-sign-in-workspace.e2e.ts)
- **Tried:** dev111, 1 January 2027: read the code, ran the door's tests, and by hand against the running stack: the two documents say the same address whatever `Host`, `X-Forwarded-Host` or `Forwarded` says, and the keys have their public halves alone; nobody, a viewer and the owner of another organisation make no sign-in, nor does a repository of somebody else, a wrong CSRF token or another origin; four of one name at once make one; **Check** of Vault at `127.0.0.1`, `localhost`, `::ffff:127.0.0.1`, `2130706433`, `127.1`, `169.254.169.254` and `10.0.0.1` reaches nothing behind them; and the runner's address answers nobody, a session, a token without a signature and one with a made-up key. 0 came through.
- **Open:** nothing

### Secrets of one person

- **Addresses:** `/api/v1/orgs/:orgId/personal-secrets/*`, `/api/v1/orgs/:orgId/personal-secret-rules/*`, `POST /internal/v1/runner/personal-secrets`
- **Switch:** `cloud.personal_secrets`
- **Who may come:** each person who works in workspaces, for their own secrets alone. Whoever manages the secrets of an organisation sees names and people, never a value. The runner of a workspace asks for the secrets of one person.
- **What is behind it:** passwords and keys of single people, as variables of their commands.
- **The worst:** somebody else in the workspace, an administrator, or a runner that was taken over gets a value.
- **What holds it:** no route answers a value but the one for runners. The platform reads the workspace from the runner's token and looks at each question whether the person works there now, or did in the last 24 hours, and what the organisation allows. Each value is bound to its row. In the workspace they lie in files that only the sandbox of that person's commands shows, never in the environment of an agent's program; a terminal with them is that person's alone; and nobody's are there as soon as a second person writes into a turn, or an event started it. The folder is closed to the file tools of every agent and to every page of the app that opens, searches or attaches files by their place, and so is what the Claude engine writes down of the commands of another chat.
- **Tests:** [`delivery.integration.ts`](../../apps/platform-api/src/modules/personal-secrets/__tests__/delivery.integration.ts), [`personal-secrets.integration.ts`](../../apps/platform-api/src/modules/personal-secrets/__tests__/personal-secrets.integration.ts), [`own-secrets.test.ts`](../../apps/cloud-runner/src/own-secrets/__tests__/own-secrets.test.ts), [`own-secrets-in-a-workspace.e2e.ts`](../../apps/web/e2e/own-secrets-in-a-workspace.e2e.ts)
- **Tried:** dev18, 1 January 2027: with #2388, in a real workspace, 27 ways by the agent of a second person, the same 27 in their terminal, and 21 through the app and its routes. One of them gave the value, at first: the app opened a file in the temporary folder of the runner by its name. That is closed for every file and folder that the file tools of an agent may not read, so for the cloud sign-ins too (#2338); none gives a value now.
- **Open:** nothing

### Machines of threads

- **Addresses:** `GET /internal/v1/runner/thread-machines`, `POST /internal/v1/runner/thread-machines/start`, `POST /internal/v1/runner/thread-machines/rest`, `POST /internal/v1/runner/thread-machines/call`, `POST /internal/v1/runner/thread-home`
- **Switch:** `cloud.thread_machines`
- **Who may come:** the runner of a workspace, for its own threads.
- **What is behind it:** more machines, with a copy of the disk of the workspace.
- **The worst:** a thread reaches a machine of another workspace, or starts machines without end.
- **What holds it:** the token of the runner names its workspace, and a machine counts only as its child; a copy has none of the keys of its parent; the plan says how many there are.
- **Tests:** [`threads.integration.ts`](../../apps/platform-api/src/modules/runners/threads/__tests__/threads.integration.ts), [`42-between-machines.sh`](../../infra/runner/breakout/checks/42-between-machines.sh), [`volume-copy.test.ts`](../../apps/cloud-runner/src/__tests__/volume-copy.test.ts)
- **Tried:** dev111, 1 January 2027: read the code and ran the door's tests (the machine of another workspace, a machine that plays the workspace, a viewer, somebody who lost the workspace, too many at once, and the host and our own service that end in the middle), and by hand against the running stack: nobody, a session, a token without a signature and one with a made-up key at the runner's five addresses, and the same addresses on the public listener. 0 came through.
- **Open:** nothing

### The ports of a runner

- **Addresses:** `port 9100`, `port 9101`, `port 3128`, `packages/server-core/src/transport/server.ts`, `packages/server-core/src/bootstrap/headless-start.ts`, `apps/cloud-runner/src/health.ts`, `apps/cloud-runner/src/egress-gateway.ts`
- **Switch:** none
- **Who may come:** platform-api on 9100 with a certificate and a token; the checks of the provider on 9101; the runner itself on 3128 of its gateway.
- **What is behind it:** all channels of the runner; whether it is ready; the way out.
- **The worst:** another workspace on the same host speaks to the runner or uses its gateway.
- **What holds it:** the network lets only platform-api come; a token names the workspace and this start of the runner; the gateway takes only its own runner.
- **Tests:** [`gateway.isolation.ts`](../../infra/tests/isolation/gateway.isolation.ts), [`06-lateral.sh`](../../infra/runner/breakout/checks/06-lateral.sh), [`28-gateway-ip-port.sh`](../../infra/runner/breakout/checks/28-gateway-ip-port.sh), [`auth.test.ts`](../../apps/cloud-runner/src/__tests__/auth.test.ts), [`egress-gateway.test.ts`](../../apps/cloud-runner/src/__tests__/egress-gateway.test.ts)
- **Tried:** dev24, 1 January 2027: read the check of a token, the sign-in of a connection, the health port and the gateway as somebody who did not write them. **Found and repaired:** a token of a clock that is half a minute ahead could be used a second time in the last seconds in which it holds; and a client that went away while its token was looked at stayed in the list of those who are connected, so a workspace could look used and never rest. dev223, 31 December 2026: the runner breakout suite (`lateral`, `gateway-ip-port`, `sockets`) and `bun run test:isolation` (`gateway`) — the runner's RPC port is not reached from another workspace, and its gateway takes only its own runner's token. 0 escapes; 0 failed.
- **Open:** nothing

## Doors of the platform for its runners

### The inner listener

- **Addresses:** `port 8080`, `port 8081`, `apps/platform-api/src/server.ts`, `GET /metrics`, `/internal/v1/own-machines/peer`, `GET /internal/v1/ops/launch-status`, `apps/platform-api/src/knowledge/extract-service.ts`, `KNOWLEDGE_EXTRACT_PORT`
- **Switch:** none
- **Who may come:** runners, our own copies, and our monitoring. The internet reaches only 8080, and that only with the secret of the edge.
- **What is behind it:** the routes of the runners, numbers for the monitoring, the state for operators; the service that reads files of customers, which has no way out.
- **The worst:** a runner or a stranger reads the numbers or gets to a route for operators.
- **What holds it:** the port is in no public service; numbers and the routes of operators ask for tokens of their own; a peer proves itself with a signed token.
- **Tests:** [`launch-status.integration.ts`](../../apps/platform-api/test/launch-status.integration.ts), [`server.test.ts`](../../apps/platform-api/test/server.test.ts), [`30-internal-api.sh`](../../infra/runner/breakout/checks/30-internal-api.sh), [`kills.integration.ts`](../../apps/platform-api/src/modules/own-machines/__tests__/kills.integration.ts)
- **Tried:** dev24, 1 January 2027: read both listeners, the door of the other copies and the service that reads files. **Found and repaired:** a request for `/healthz` needs no secret of the edge, and with the name of a preview it led to the app behind it, with an address of the visitor that the visitor wrote. Such a request gets the platform's own answer now, whatever name it asks for. dev223, 31 December 2026: the runner breakout suite (`internal-api`) and `bun run test:isolation` (`ssrf`) — platform-api's internal listener is not reachable from a runner or an agent's command, and the metadata and private-range addresses are refused. 0 escapes; 0 failed.
- **Open:** nothing

### What a runner asks the platform

- **Addresses:** `GET /internal/v1/runner/ai-settings`, `GET /internal/v1/runner/chat-moves/:moveId/content`, `GET /internal/v1/runner/file-transfers/:transferId/content`, `GET /internal/v1/runner/library-skills/:name/versions/:version/bundle`, `GET /internal/v1/runner/library-skills`, `GET /internal/v1/runner/plugins/:pluginId/versions/:number/bundle`, `GET /internal/v1/runner/people`, `GET /internal/v1/runner/protector-key`, `GET /internal/v1/runner/rules`, `GET /internal/v1/runner/secrets`, `GET /internal/v1/runner/shared-chats/:sharedChatId`, `GET /internal/v1/runner/shared-chats`, `GET /internal/v1/runner/workspace`, `POST /internal/v1/runner/chat-moves/:moveId/begin`, `POST /internal/v1/runner/chat-moves/:moveId/finish`, `POST /internal/v1/runner/code-index`, `POST /internal/v1/runner/editor-settings`, `POST /internal/v1/runner/events`, `POST /internal/v1/runner/file-transfers/:transferId/claimed`, `POST /internal/v1/runner/file-transfers/:transferId/complete`, `POST /internal/v1/runner/file-transfers`, `POST /internal/v1/runner/heartbeat`, `POST /internal/v1/runner/message-rules/service`, `POST /internal/v1/runner/message-rules/subjects`, `POST /internal/v1/runner/plugins/troubles`, `POST /internal/v1/runner/previews`, `POST /internal/v1/runner/public-code/check`, `POST /internal/v1/runner/public-code/lines`, `POST /internal/v1/runner/public-code`, `POST /internal/v1/runner/refresh`, `POST /internal/v1/runner/register`, `POST /internal/v1/runner/repository-wiki`, `POST /internal/v1/runner/rules/held`, `POST /internal/v1/runner/run-films/:filmId/complete`, `POST /internal/v1/runner/run-films`, `POST /internal/v1/runner/shared-chats/:sharedChatId/gone`, `POST /internal/v1/runner/shared-chats/:sharedChatId`, `POST /internal/v1/runner/shared-chats/words/:wordsId/taken`, `POST /internal/v1/runner/source-sign-ins`, `POST /internal/v1/runner/specs-access`, `POST /internal/v1/runner/spend`, `POST /internal/v1/runner/tasks`, `POST /internal/v1/runner/work`, `PUT /internal/v1/runner/chat-moves/:moveId/parts/:part`, `PUT /internal/v1/runner/file-transfers/:transferId/parts/:partNumber`, `PUT /internal/v1/runner/run-films/:filmId/parts/:partNumber`, `PUT /internal/v1/runner/run-films/:filmId/pictures/:place`, `PUT /internal/v1/runner/shared-chats/:sharedChatId/files/:key`
- **Switch:** the switch of each part
- **Who may come:** a runner, with a token for one start of one workspace. The first one works once and for ten minutes, the next ones for 24 hours.
- **What is behind it:** the secrets, settings and files of that workspace, and what its agents report.
- **The worst:** a runner that somebody took over gets the secrets of another workspace, or spends the money of another organisation.
- **What holds it:** the workspace is read from the token and never from the request; an id in the path is looked up inside of that workspace; a token ends with the start of its runner.
- **Tests:** [`runner-control.integration.ts`](../../apps/platform-api/test/runner-control.integration.ts), [`tenant-isolation.integration.ts`](../../apps/platform-api/test/tenant-isolation.integration.ts), [`file-transfers.integration.ts`](../../apps/platform-api/test/file-transfers.integration.ts), [`chat-moves.integration.ts`](../../apps/platform-api/test/chat-moves.integration.ts), [`30-internal-api.sh`](../../infra/runner/breakout/checks/30-internal-api.sh)
- **Tried:** dev223, 31 December 2026: the runner breakout suite (`key-proxy`, `runner-git`, `gateway-down`, `tunnel-limit`) and `bun run test:isolation` (`gateway` `callRunner`) — a runner token reaches only its own workspace's routes and ends with its start; a token for another workspace or an expired one is refused. 0 escapes; 0 failed. dev12, 1 January 2027: read every address as somebody who did not write it. One gap, closed with a test that was red: when a commit was signed for somebody who is no longer in the workspace, the audit log named the person whom the runner had named. It names a person only while they are there.
- **Open:** nothing

### Git for a workspace

- **Addresses:** `POST /internal/v1/runner/git-credentials`, `POST /internal/v1/runner/person-git`, `POST /internal/v1/runner/person-git/bot`, `POST /internal/v1/runner/person-git/pull`, `POST /internal/v1/runner/person-git/push`, `POST /internal/v1/runner/person-git/read`, `addPersonGit`, `addWorkspaceGit`, `GET /api/v1/git/:folder/:repository/info/refs`, `POST /api/v1/git/:folder/:repository/git-upload-pack`, `POST /internal/v1/runner/commit-signing`, `POST /internal/v1/runner/commit-signing/sign`
- **Switch:** `cloud.person_commits`, `cloud.git_relay`, `cloud.repository_rights`
- **Who may come:** a runner, and Git in the workspace with an access that the runner got for one repository.
- **What is behind it:** reading and pushing repositories; with `cloud.person_commits` in the name of a person; with `cloud.repository_rights`, where the organisation chose it, in our bot's name only for who may push there themselves.
- **The worst:** a workspace pushes to a repository that is not connected, or in the name of somebody who is not there.
- **What holds it:** an access names one repository and one person and ends after ten minutes (an hour for a large file); the platform adds the access of the person itself and never hands it out. More in [person-git-tokens.md](person-git-tokens.md).
- **Tests:** [`person-git-push.integration.ts`](../../apps/platform-api/test/person-git-push.integration.ts), [`person-git.integration.ts`](../../apps/platform-api/test/person-git.integration.ts), [`git-tokens.integration.ts`](../../apps/platform-api/test/git-tokens.integration.ts), [`git-relay.integration.ts`](../../apps/platform-api/src/relay/__tests__/git-relay.integration.ts)
- **Tried:** dev223, 31 December 2026: `bun run test:isolation` (`cross-tenant`) — from Acme's runner the Git credential socket gives no token for `globex-dev/secret-repo`; the breakout suite's `runner-git` held. 0 failed; 0 escapes. dev12, 1 January 2027: read as somebody who did not write it. One gap, closed with tests that were red: of the options of a push only some were held back, so a push could still have the Git server do more than take commits. Now an option that is not on the short list of harmless ones is refused, and the audit log says so.
- **Open:** nothing

### Browser sign-ins for the whole organisation

- **Addresses:** `POST /internal/v1/runner/browser-sign-ins/offer`, `POST /internal/v1/runner/browser-sign-ins/open`, `POST /internal/v1/runner/browser-sign-ins/renewed`, `POST /internal/v1/runner/browser-sign-ins/held`, `POST /internal/v1/runner/browser-sign-ins/account`
- **Switch:** `cloud.org_sign_ins`
- **Who may come:** a runner, for a browser of its workspace.
- **What is behind it:** the cookies and the test accounts of the organisation's test environments.
- **The worst:** a workspace gets the sign-in of an environment that its project file does not name, or of production; or an agent shares one with everybody.
- **What holds it:** the name and the whole address have to be the same, and no file of the organisation may mark the address as production; a runner only offers a sign-in, and an Owner or Admin shares it in the web app with their own session; the values are encrypted with the key of the organisation, and hidden in what an agent reads. Whoever can change and approve the project file of a workspace gets the sign-ins of the environments that it names. More in [browser-sign-ins.md](../cloud/browser-sign-ins.md).
- **Tests:** [`browser-sign-ins.integration.ts`](../../apps/platform-api/src/modules/browser-sign-ins/__tests__/browser-sign-ins.integration.ts), [`shared-sign-ins.integration.test.ts`](../../packages/browser-host/src/__tests__/shared-sign-ins.integration.test.ts)
- **Tried:** dev111, 1 January 2027: read the code, ran the door's tests (40 addresses that are nearly the same, production, another organisation, an offer in the name of somebody who may not share, and where a cookie or a password could be written down), and by hand against the running stack: the runner's addresses with nobody, a session, a token without a signature and one with a made-up key. 0 came through.
- **Open:** nothing

### Sources with the sign-in of a person

- **Addresses:** `addPersonSourceCalls`, `POST /internal/v1/runner/person-sources`, `POST /internal/v1/runner/person-sources/states`
- **Switch:** `cloud.personal_sign_ins`
- **Who may come:** a runner, for a person who is there in the workspace.
- **What is behind it:** the mail, the tickets, the files of that person at another service.
- **The worst:** somebody in the same workspace reads what only a colleague may read.
- **What holds it:** the platform makes the call itself, so a token is never in a workspace; the person must have been there a moment ago; every call is written down with their name. More in [person-source-sign-ins.md](person-source-sign-ins.md).
- **Tests:** [`person-sources.integration.ts`](../../apps/platform-api/src/modules/person-sources/__tests__/person-sources.integration.ts), [`person-sources-mixed.integration.ts`](../../apps/platform-api/src/modules/person-sources/__tests__/person-sources-mixed.integration.ts), [`source-oauth-tokens.integration.test.ts`](../../apps/cloud-runner/src/__tests__/source-oauth-tokens.integration.test.ts)
- **Tried:** dev111, 1 January 2027: read the code, ran the door's tests (two people in one workspace, one who is not there, only looks on or left, a token that the source repeats in its answer, a redirect to another address, two at once, and the database away in the middle), and by hand against the running stack: the runner's addresses with nobody, a session, a token without a signature and one with a made-up key. 0 came through.
- **Open:** nothing

## Doors for programs that run at a customer

### The relay

- **Addresses:** `POST /api/v1/relay/pair`, `POST /api/v1/relay/work`, `POST /api/v1/relay/events`, `GET /api/v1/relay/orders/:orderId/body`, `POST /api/v1/relay/orders/:orderId/answer`, `POST /api/v1/relay/orders/:orderId/end`, `PUT /api/v1/relay/orders/:orderId/file`, `PUT /api/v1/relay/orders/:orderId/parts/:part`, `apps/relay/src/git/webhooks.ts`
- **Switch:** `specs.knowledge_relay`, `cloud.git_relay`
- **Who may come:** a program that was paired with a code of 15 minutes and signs each request with its own key. In the network of the customer, its Git server.
- **What is behind it:** orders of one organisation for its relay, and the answers to them.
- **The worst:** a stranger takes the orders of an organisation or answers them; or we are taken over, and the relay reads what its owner did not allow.
- **What holds it:** a signature over method, path, time and body, once; an order belongs to one relay; the file at the customer says what the relay may read, and Nexgile cannot change it.
- **Tests:** [`relay.integration.ts`](../../apps/platform-api/src/relay/__tests__/relay.integration.ts), [`signatures.test.ts`](../../apps/platform-api/src/relay/__tests__/signatures.test.ts), [`git-relay-program.integration.ts`](../../apps/platform-api/src/relay/__tests__/git-relay-program.integration.ts)
- **Tried:** dev111, 1 January 2027: read both halves, ran the door's tests, and by hand against the running stack with a relay of each of two organisations: a code for a viewer, for another organisation and for nobody; an old and a used code, and three that pair with one code at once (one wins); the same message again and eight times at once (one counts); one of 6 minutes ago, of a day ago and of the future; another body, path, method and digest than was signed; the key of one relay in the name of the other; 4 MB; and the relay after its connection was removed. 0 came through. dev172, 1 January 2027: a code for pairing of somebody who is no Admin any more does not work since then.
- **Open:** nothing

### Systems in the network of a customer

- **Addresses:** `relayTunnelRoute`, `runnerTunnelRoute`, `GET /internal/v1/runner/systems`, `PUT /api/v1/relay/systems`
- **Switch:** `cloud.private_network`
- **Who may come:** a program in a workspace that an administrator opened the system for, through its runner and the relay.
- **What is behind it:** a database or a web server in the network of a customer.
- **The worst:** a workspace of somebody else, or one that lost the right, reaches it.
- **What holds it:** the relay offers only what its file names; what is open for whom is asked at the start and every 20 seconds; the relay signs in itself, so a workspace never has the password.
- **Tests:** [`systems.integration.ts`](../../apps/platform-api/src/relay/systems/__tests__/systems.integration.ts), [`tunnels.integration.ts`](../../apps/platform-api/src/relay/systems/__tests__/tunnels.integration.ts), [`systems-program.integration.ts`](../../apps/platform-api/src/relay/systems/__tests__/systems-program.integration.ts)
- **Tried:** dev111, 1 January 2027: read both halves, ran the door's tests, and tried the relay's own program by hand. **Found and repaired:** `TRACE`, and a page that shows the request it got, gave a program the password of the relay; `Upgrade: h2c`, `X-HTTP-Method-Override`, `X-Original-URL`, `//path` and a path encoded twice went past the methods and paths that the relay's file allows. Each has a test now. A name that belongs to us, to a Git host or to a model (`github.com`) is never opened, a line without a signature or with a session is refused.
- **Open:** nothing

### Machines of a customer

- **Addresses:** `POST /api/v1/machines/pair`, `GET /api/v1/machines/line`, `deps.ownMachines.doors.route`, `apps/own-machine/src/control.ts`, `apps/own-machine/src/doors.ts`, `apps/own-machine/src/native/keeper.ts`, `apps/own-machine/src/native/door.ts`, `apps/platform-api/src/modules/own-machines/loopback.ts`
- **Switch:** `cloud.own_machines`
- **Who may come:** a program that was paired with a key of one hour, which counts once; after that it signs with a key that never leaves the machine.
- **What is behind it:** workspaces of that organisation that were given to this machine, with their secrets.
- **The worst:** a stranger pairs a machine and gets the code and the secrets of an organisation; a machine reaches workspaces of others.
- **What holds it:** the signature is made for this server, this line and this challenge; a removed machine is cut within seconds; through the line a runner reaches its own routes and nothing else. The program may be somebody's own, so the platform itself counts what the line brings: streams, bytes that nobody has read yet, reports and new certificates, each with a limit. On Windows and macOS, where no container is between a workspace and the computer, the doors on the computer are ports of `127.0.0.1`: two want a word from a file that only the service's account reads, one the runner's own token. The workspaces run in an account of their own that the system holds back from the network; [the page for customers](../cloud/own-machines-windows-macos.md#read-this-first-there-is-no-container) says what that does not hold.
- **Tests:** [`mux.test.ts`](../../apps/platform-api/src/modules/own-machines/wire/__tests__/mux.test.ts), [`machines.integration.ts`](../../apps/platform-api/src/modules/own-machines/__tests__/machines.integration.ts), [`program.integration.ts`](../../apps/platform-api/src/modules/own-machines/__tests__/program.integration.ts), [`kills.integration.ts`](../../apps/platform-api/src/modules/own-machines/__tests__/kills.integration.ts), [`pools.integration.ts`](../../apps/platform-api/src/modules/own-machines/__tests__/pools.integration.ts), [`native.integration.ts`](../../apps/platform-api/src/modules/own-machines/__tests__/native.integration.ts)
- **Tried:** dev39, 1 January 2027: read both halves of the line, and wrote a program that had a machine's key and kept no limits. It could fill the memory of the service that every organisation uses, with messages that nobody read, and the audit log of its organisation, with a new certificate as often as it liked. Both are closed: a line that brings more than it may ends, and the next one begins as before. On Windows and macOS the copies of a disk followed links into files of the computer; they are made by the account of the workspaces now (#2336). Nothing of another organisation was reached. Not tried: a real Mac and a real Windows, whose tests run on GitHub's computers.
- **Open:** nothing

### Databases of a customer

- **Addresses:** `/api/v1/orgs/:orgId/data-connections/*`, `/api/v1/orgs/:orgId/data-answers/*`, `/api/v1/orgs/:orgId/data-questions-across/*`, `/api/v1/orgs/:orgId/data-pages/*`, `/api/v1/orgs/:orgId/data-places/*`, `/api/v1/orgs/:orgId/data-people/*`, `/api/v1/orgs/:orgId/company-map/*`, `/api/v1/company-map/*`, `POST /internal/v1/runner/data`, `POST /internal/v1/runner/data/ask`, `POST /internal/v1/runner/data/note`, `POST /internal/v1/runner/data/map`, `POST /internal/v1/runner/data/map-words`, `POST /internal/v1/runner/data/map-numbers`, `POST /internal/v1/runner/data/number`, `POST /internal/v1/runner/data/ask-across`, `apps/platform-api/src/data-connections/line.ts`, `apps/platform-api/src/data-connections/own-sign-in.ts`
- **Switch:** `cloud.data_agent`, and `cloud.company_map` for the company map
- **Who may come:** whoever has the right to ask, on a page, in a chat, in a terminal or with a token of theirs, or by the clock with the rights that they have at that moment; the databases of the organisation answer.
- **What is behind it:** the rows of the business, with the sign-in that an administrator entered, or with the one of whoever asks.
- **The worst:** a statement writes, or reads a column that is hidden; a kept page or a channel shows numbers to somebody who may not ask, or rows of one person to another; the list of sources names a database to somebody for whom it is not open; the address of a database leads into our network; a question over several sources gives a number although one of them said no, or tells what the company map has about a source that is not open; the value of a number that measures the goal of a workstream is read by somebody in the workspace, or in a channel, who may not ask for it.
- **What holds it:** a parser reads the statement, and what goes to the database is written anew from the parts that may stand in one, in a session that only reads; in place of a table with hidden columns stands a list of the others; the rights are asked at each question and each opening; where each person has rows of their own, the condition stands in the place of the table, and where others read along the question is refused; the connection goes to the address that was checked, or through the relay; a workspace gets rows and never the password; a person signs in on the page of the system itself, comes back once and within ten minutes to the browser where they began, and their tokens are encrypted and go to that system alone; the list of sources is cut by the rights in its query, and never says an address, a user or a certificate; each part of a question over several sources is asked as a question of its own, through the same function, and the answer is given only when every part came and every right still holds; a number that measures a goal is asked with the rights of whoever set it, only while everybody who may open the workspace may ask for it, and its value never goes to a channel.
- **Tests:** [`ask-across.integration.ts`](../../apps/platform-api/src/company-map/across/__tests__/ask-across.integration.ts), [`goals.integration.ts`](../../apps/platform-api/src/company-map/watched-numbers/__tests__/goals.integration.ts), [`runner-across.integration.ts`](../../apps/platform-api/src/company-map/across/__tests__/runner-across.integration.ts), [`record.integration.ts`](../../apps/platform-api/src/company-map/across/__tests__/record.integration.ts), [`programs.integration.ts`](../../apps/platform-api/src/company-map/ask/__tests__/programs.integration.ts), [`ask.integration.ts`](../../apps/platform-api/src/data-connections/__tests__/ask.integration.ts), [`runner.integration.ts`](../../apps/platform-api/src/data-connections/__tests__/runner.integration.ts), [`pages.integration.ts`](../../apps/platform-api/src/data-connections/__tests__/pages.integration.ts), [`schedules.integration.ts`](../../apps/platform-api/src/data-connections/__tests__/schedules.integration.ts), [`line.test.ts`](../../apps/platform-api/src/data-connections/__tests__/line.test.ts), [`sources.integration.ts`](../../apps/platform-api/src/company-map/sources/__tests__/sources.integration.ts), [`rows.integration.ts`](../../apps/platform-api/src/data-connections/__tests__/rows.integration.ts), [`apps.integration.ts`](../../apps/platform-api/src/data-connections/__tests__/apps.integration.ts), [`own-sign-ins.integration.ts`](../../apps/platform-api/src/data-connections/__tests__/own-sign-ins.integration.ts)
- **Tried:** dev111, 1 January 2027: read the code and ran the door's tests. 117 statements by hand against a real PostgreSQL with two hidden columns, a rule for rows, a closed table and a view of the same name in another schema (whole rows, casts, `to_json`, joins, `USING`, names in quotes, functions that read files or other tables, comments, two statements): none gave a hidden value. And by hand against the running stack: nobody, a viewer and another organisation make and read no connection, and 18 ways to write an address inside. 0 came through.
- **Open:** nothing

### The Runtime of an agent at a customer

- **Addresses:** `POST /api/v1/studio-link/pair`, `POST /api/v1/studio-link/ask`, `POST /api/v1/studio-link/agents`, `POST /api/v1/studio-link/case-sets`, `POST /api/v1/studio-link/cases`, `POST /api/v1/studio-link/now`, `POST /api/v1/studio-link/numbers`, `POST /api/v1/studio-link/proofs`, `POST /api/v1/studio-link/tests`, `POST /api/v1/studio-link/use`, `POST /api/v1/studio-link/sources`, `POST /api/v1/studio-link/source-tables`, `GET /api/v1/studio-link/content-rules/:digest`, `GET /api/v1/studio-link/mail-designs/:digest`, `GET /api/v1/studio-link/releases/:digest`, `GET /api/v1/studio-link/orders/:orderId/files/:fileId`, `GET /api/v1/studio-link/orders/:orderId/package`, `POST /api/v1/studio-link/orders/:orderId/answer`, `POST /api/v1/studio-link/orders/:orderId/progress`, `apps/platform-api/src/studio/hosted/real/tls.ts`, `apps/platform-api/src/studio/hosted/real/port.ts`
- **Switch:** the switches `studio.*`
- **Who may come:** a Runtime that was paired with a code and signs each request with its own key; for a Runtime that we host, whoever knows its address.
- **What is behind it:** the releases of the agents of one organisation, and what the Runtime tells about them. It is no part of Cowork and is looked at in [agents-threat-model.md](agents-threat-model.md).
- **The worst:** a stranger gets the package of an agent or tells wrong numbers.
- **What holds it:** the same proof as for the relay; an order belongs to one Runtime; a package is found by its digest and only inside of the organisation.
- **Tests:** [`runtimes.integration.ts`](../../apps/platform-api/src/studio/runtimes/__tests__/runtimes.integration.ts), [`real-runtime.integration.ts`](../../apps/platform-api/src/studio/runtimes/__tests__/real-runtime.integration.ts)
- **Tried:** dev223, 1 January 2027: ran `runtimes.integration` against a local database — a Runtime's request is refused without the relay's own proof, an order is bound to one Runtime and answered for no other, and a package (content rule, mail design or release) is found by its digest only inside its own organisation. 55 checks, 0 failures. The companion `real-runtime.integration` is an end-to-end simulation (a day of Studio with openssl and repeated process kills) that does not run to completion in a cloud container; its tenant holds are the ones `runtimes.integration` checks here. dev172, 1 January 2027, who wrote none of it, read all of it, ran its tests and tried more: a code for pairing worked for 15 minutes more when whoever made it was no Admin any more. Closed here and for the relay: the right is asked again when the code is used.
- **Open:** nothing

## Ways out

### Addresses that a customer writes down and we call

- **Addresses:** `apps/platform-api/src/http/safe-fetch.ts`
- **Switch:** none
- **Who may come:** people who may connect something: a Git server, a tracker, a model, a source, an identity provider, a page for the knowledge, the address of a script.
- **What is behind it:** our own network: the database, the metadata of the cloud, the inner listener.
- **The worst:** an address leads inside, by its number, by its name, by a redirect or by a name that changes between two looks; or a name whose server never answers holds up the calls of everybody.
- **What holds it:** one function calls all of them: HTTPS only, every address behind the name must be public, no redirect without another look, an end to size and time. The connection goes to the addresses that were looked at, and no name is asked for in the threads that all calls share.
- **Tests:** [`safe-fetch.test.ts`](../../apps/platform-api/src/http/__tests__/safe-fetch.test.ts), [`name-addresses.test.ts`](../../apps/platform-api/src/http/__tests__/name-addresses.test.ts), [`ssrf.isolation.ts`](../../infra/tests/isolation/ssrf.isolation.ts)
- **Tried:** dev223, 31 December 2026: `bun run test:isolation` (`ssrf`) and `safe-fetch.test.ts` (23 pass) — the metadata address, platform-api's internal listener, a private-range address, a name that resolves to loopback and a redirect to the metadata address are each refused, and a Git base URL to any of them too. 0 failed. dev200, 1 January 2027, with a name server of its own that stays silent: 12 names at once, and no other name of the process was found for 10 seconds; 40 at once, and a call to a server that works took 20 seconds, for every customer. Repaired: 0.1 seconds beside the same 40, which end after the time of their own call. Every call now goes to the address that was checked, where before only the calls of webhooks and attack tests did.
- **Open:** nothing

### Calls that the platform makes for itself

- **Addresses:** `apps/platform-api/src/code-index/hosted/search/copies.ts`, `apps/platform-api/src/cowork/chat/network.ts`, `apps/platform-api/src/cowork/talk/voices.ts`, `apps/platform-api/src/incidents/development.ts`, `apps/platform-api/src/knowledge/connections/development.ts`, `apps/platform-api/src/modules/ai-settings/cowork-models.ts`, `apps/platform-api/src/modules/ai-settings/made-up-model.ts`, `apps/platform-api/src/modules/billing/service.ts`, `apps/platform-api/src/modules/dictation/model-files.ts`, `apps/platform-api/src/modules/dictation/piece.ts`, `apps/platform-api/src/modules/gateway/upstream.ts`, `apps/platform-api/src/modules/git/github/client.ts`, `apps/platform-api/src/modules/git/person/at-server.ts`, `apps/platform-api/src/modules/git/signing/hosts.ts`, `apps/platform-api/src/modules/identity/provider.ts`, `apps/platform-api/src/modules/installation/gate.ts`, `apps/platform-api/src/modules/installation/installation.ts`, `apps/platform-api/src/modules/own-machines/peers.ts`, `apps/platform-api/src/modules/person-sources/development.ts`, `apps/platform-api/src/modules/person-sources/slack.ts`, `apps/platform-api/src/modules/previews/door.ts`, `apps/platform-api/src/modules/previews/socket.ts`, `apps/platform-api/src/modules/runners/providers/kubernetes-host.ts`, `apps/platform-api/src/modules/runners/readiness.ts`, `apps/platform-api/src/modules/sso/outbound.ts`, `apps/platform-api/src/modules/storage/gcs-store.ts`, `apps/platform-api/src/modules/storage/s3-store.ts`, `apps/platform-api/src/modules/tunnels/line.ts`, `apps/platform-api/src/notifications/push/transport.ts`, `apps/platform-api/src/observability/error-reporter.ts`, `apps/platform-api/src/observability/tracing.ts`, `apps/platform-api/src/security/packages/advisories.ts`, `apps/platform-api/src/security/packages/env.ts`, `apps/platform-api/src/security/sources/pipeline.ts`, `apps/platform-api/src/studio/hosted/call.ts`, `apps/platform-api/src/studio/hosted/door.ts`, `apps/platform-api/src/studio/hosted/models.ts`, `apps/platform-api/src/studio/hosted/real/acme.ts`, `apps/platform-api/src/studio/hosted/real/call.ts`, `apps/platform-api/src/studio/hosted/real/door.ts`, `apps/platform-api/src/wiki/model.ts`
- **Switch:** none
- **Who may come:** nobody; these are the places in platform-api that call an address without the function above, because it is ours or a fixed one: storage, runners, our copies, the payment service, the account server, GitHub, Slack, the open database of weaknesses, and the made-up services of a developer's machine.
- **What is behind it:** our own network, on purpose.
- **The worst:** an address that a customer chose takes this way, and leads inside.
- **What holds it:** each of these files gets its address from the configuration, from the provider of the runners, or checks it itself (`checkTarget`, `blockedRange`, a fixed list). The test names every new one, and whoever adds it says here why it is right. Each of them also names to whom it talks (`fetchOut`, `leave`), and an installation of its own closes them one by one ([single-customer.md](../cloud/single-customer.md#nothing-goes-home)).
- **Tests:** [`doors-of-cowork.test.ts`](../../scripts/__tests__/doors-of-cowork.test.ts)
- **Tried:** dev223, 31 December 2026: `scripts/__tests__/doors-of-cowork.test.ts` (14 pass) lists every platform-api file that calls an address without `safeFetch` and fails when a new one appears; each file listed here was read and takes its address from the configuration, the runner provider or its own check, never from a customer. The two added for SHW/WIS-1 were read too: `made-up-model.ts` rewrites the fixed `made-up-model.invalid` to the fake-model URL from the configuration (local stack and tests only), and `copies.ts` calls another copy of the hosted code-index service at an address the platform keeps in `code_index_copies`, with internal TLS — neither takes an address from a customer. Nobody yet for `voices.ts` (EVR-4), which has the addresses of the speech services in a fixed list of its own and follows no redirect.
- **Open:** nothing

## The keys

What opens a door. A key that is made at random is kept as its hash (SHA-256) and shown once; what the platform must be able to read again is sealed with the key of
the organisation ([secrets and keys](../cloud/secrets-and-keys.md#what-is-encrypted-where)). All of them are hidden in logs, traces, messages of errors and what an export
says of a conversation (`packages/redaction`); its test holds one made-up key of each kind.

| Key | How it looks | Where it lies | How long | How it ends | What a stolen one opens |
|---|---|---|---|---|---|
| Session of a person | cookie `__Host-nexgile_session`, 32 random bytes | the browser; its hash in the database | 7 days without use, 30 days at most | sign out, "Sign out everywhere", an administrator, a person who leaves | all that the person may do; a change needs the CSRF token too |
| Code by email | 8 digits | an email; its hash | 10 minutes, 5 tries, once | use | nothing without the cookie of the browser that asked for it |
| Link in an email: invitation, handover | 32 random bytes | an email; its hash | 7 days, once | use, taking it back | nothing without a session of the address it was sent to |
| Link of a chat program to an account | 32 random bytes | a private message; its hash | 10 minutes, once | use | nothing without a session in the same organisation |
| API token of a person, of a service | `ngp_`, `ngs_` | with the person or their program; its hash | 1 to 366 days, 90 if nobody chooses | revoking it, a person who leaves, their role is looked at in each call | the scopes that it was given, in one organisation, never more than the role |
| A program's sign-in with a code that a person types | `ngdc_` | with that program; its hash | 10 minutes, once | not allowing it, or switching `cloud.terminal_program` off | what the person allows then, nothing before |
| Another agent's sign-in: code, token, renewal | `ngac_`, `ngat_`, `ngrt_` | with that program; their hashes | 60 seconds, once; 1 hour; 30 days without use, 90 days at most | taking the permission back; a renewal used twice ends all of them | the tools of Nexgile that this person allowed, for one address |
| Start address | `nxs_`, the organisation and 24 random bytes | in the system that calls; its hash | until it is replaced or switched off | "New address", the switch of the automation | starting this one task with a text; no answer, no reading |
| Secret of a call that we send or get | `whsec_` and 32 random bytes | with the other system; sealed here | until it is renewed; the old one counts a day longer | renewing it | making up a call that looks like ours, at the other system |
| Key of a sender of feedback | `nfb_` | in the page of a customer: public | until the sender is removed | removing it | sending feedback from an allowed page; nothing can be read |
| Secret of a sender, address for alarms | `nfs_`, `nfa_` | with the customer's server; sealed, or its hash | until it is renewed | renewing it | naming a person in feedback; sending an alarm |
| Pass of a preview | cookie `__Host-nexgile-preview`, 32 random bytes | the browser, for this one address; its hash | until the preview ends, 7 days at most; asked again every 5 to 10 seconds | closing the preview, a person who may no longer see it | one app of one workspace |
| What a preview tells about its visitor, and what a comment needs | a signed token | the app in the workspace; the page | 5 minutes; 10 minutes | its time | nothing at the platform; writing a comment in this preview |
| Ticket for writing together | random | the page | 60 seconds, once | use | one document with the rights of this person |
| Start of a runner, its session | `nrb_`, `nrs_` | the machine of the workspace; their hashes | 10 minutes, once; 24 hours, renewed | the workspace stops | what this workspace may ask the platform: its own code, its own secrets |
| Call between platform and runner | a signed token (EdDSA) and a certificate of our own authority | memory | 60 seconds; the certificate 30 days, or as long as the machine | its time, a new machine | one workspace, and only from inside the network |
| Token for Git and for sources with a person's sign-in | a signed token that names person, organisation, repository | the runner | 10 minutes, 1 hour for a large file | its time; the person's connection is looked at in each call | what this person may do in this repository, through us; the sign-in itself never comes to the runner |
| Sign-in to a customer's cloud | a signed token (RS256) that names organisation, repository, thread and person | a file that this piece of work alone sees; nowhere at the platform | 15 minutes, 5 to 60 as the administrator says | its time; no new one when the sign-in, the switch or the person is gone | the role that the customer's cloud gives to this subject, and nothing at the platform or a runner |
| Key of a model, inside the workspace | `nxkp_` | the program that asks the model | the run | the end of the run | the model through this runner; the real key stays in its proxy |
| Pairing key of a machine | `NXM-` and 16 letters and digits | the page that shows it once; its hash | 1 hour, once | use, a new one | taking the place of one machine that is not there yet; the page shows its name at once |
| Key of a machine, of a relay | a key pair | the file of that machine, readable for its user; here only the public half | until it is removed | "Remove" ends the open line too | being this machine: see [Machines of a customer](#machines-of-a-customer) |
| Sign-ins at other services: Git servers, trackers, chat programs, sources of a person | theirs: `ghu_`, `glpat-`, `xoxb-`, `ATATT`, `lin_oauth_`, `figd_` and others | sealed in the database, never in a runner | theirs, renewed by us | "Disconnect", a person who leaves | what was allowed there |

A machine that a customer runs is in the hands of its administrator: they can read what a workspace on it holds, and can call the platform as that workspace while
it runs. The document for customers [says so](../cloud/own-machines.md#how-safe-it-is).
