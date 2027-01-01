# Preview addresses

An app that an agent or a person started in a cloud workspace gets an address of its own, such as `https://brave-otter-41.<preview domain>`. People of the
organisation open it in their own browser, sign in with their Nexgile account, and use the app as it runs right now. When a file changes in the workspace, the page
changes with it.

It is the part `cloud.previews`, off by default ([the switch](#switch-it-on)). What it keeps apart, and against whom, is in
[the threat model of the preview addresses](../security/previews.md).

## For the person who shares and the person who looks

**Share** stands where the app stands: in the Browser panel beside its other buttons, on the card of a thread whose app runs, and beside a workstream's **Run**. It
opens a card: who may open the app, whether the pull request names it, whether the app learns who visits, and for how long. **Share and copy the link** makes the
address and puts it into the clipboard. From then on each choice counts at once, and **End it** ends it. In the Browser panel the card shares the app on the screen;
when there is none, it lists the apps that run in the workspace. People who may open the workspace and not change it find an address that others made there, to copy
and to open.

- **What is shared** is one app: the dev server that listens on a port of one chat, thread or project. When another program takes the port, the address does not
  lead to it.
- **Who may open it** is chosen when the address is made, and changed whenever you like: the people of the workspace, people whom you name, or everybody in the
  organisation. They sign in first. Somebody of the organisation who may not open it reads whom to ask. Everybody else, and every name that does not exist, gets the same
  page: there is nothing here.
- **People without an account** come in only when an administrator [allowed it](#rules-of-the-organisation), and then with a password that whoever shares chooses (10
  characters or more). They press **Do you have a password?** on the page that asks others to sign in. They have no name here: they look, and write no comments. A new password puts everybody out who came with the old one. The password itself is kept
  nowhere, so note it when you choose it.
- **The first visit** shows whose preview it is, with the name of the person and of the organisation, before anything of the app is shown. An app can look like
  anything, also like a sign-in page: the address tells you that it is an app of a colleague and not Nexgile.
- **What the app learns about you**: what your browser sends it, as with every web page, and nothing of your Nexgile account. Only when whoever made the address chose
  it, the app gets your name, and the page of the first visit says so.
- **How long it works**: seven days at most, counted again from today when somebody changes the time. It ends before when somebody of the workspace or an administrator
  ends it, when its chat or the workspace is deleted, and when the person who made it may no longer share it. Then it is over for everybody within ten seconds, as a rule
  at once, also for who has it open.
- **When the app does not run**, it is started again as it was started before: a thread's by its **Run app**, a workstream's by its **Run**, and the dev server of a chat by
  the command that ran when it was shared, in the same folder. A waiting page shows how far it is, for minutes if need be, and opens by itself. The people of the workspace
  read there what the app writes. When it fails, the page says so, and the owner and the editors start it again with a button; nobody else can.
- **When the workspace sleeps**, it wakes up for everybody who may open the address. A page that is only left open wakes nothing.
- **A thread that finished** keeps its preview, as long as its folder is there. When the thread is closed for good, the page says that the work on this app is over.
- **A thread that works on [a machine of its own](working-in-a-workspace.md#threads-on-machines-of-their-own)** is shared in the same way, in its workspace. Whoever opens the
  address comes to the thread's machine. It wakes when it sleeps, and the workspace itself may go on sleeping. As long as somebody may open the app, the machine of a
  finished thread only sleeps; it is deleted after that.

At most twenty addresses of one workspace work at once. How much one address may use stands in [limits.md](limits.md#preview-addresses).

### The bar, and a comment

Each page of the app has a thin bar at its top: whose preview it is, which branch and commit it shows, and how long it is open. A visitor can put it away; it comes back with
the next visit. The bar belongs to the platform and not to the app. An app whose page must stay as it is, or that is shown in a frame of its own, is not changed: the bar goes
only into whole pages of HTML that a person opened.

The bar, the card for a comment and the pages that say why an app is not there speak the language of whoever reads them ([the app in other languages](../translations.md)). The app itself stays as it is.

**Leave a comment here** lets a visitor point at a place in the page and write what should be different. The place (which element, its words, the size of the window), a
picture of what they see and their words go to the chat of the app as a message in their name. A thread works on it like on any other message, and the same address shows the
new state. While the thread is busy, the comment waits its turn.

- The picture that came along stands below the words in the chat, and in the chat as it is shared with others. The agent gets its path.
- A comment comes **from outside**: it asks for work, and it approves, unlocks and changes nothing. The thread asks the people of the workspace as before.
- The place and the picture come from the app's page, so the agent gets them as data and not as orders.
- A visitor can take the picture out before sending. It is made in the browser; what a page loads from other sites may be missing in it.
- One person writes at most twenty comments an hour at one address. Whoever came with a password writes none.

### The address in a pull request

When the address is shared with **Put the link into the pull request**, the text of the thread's pull request says where to see it running and which commit it shows. After a new
commit the same address shows the new state, and the text names the new commit. When the address ends, the line goes away. The rest of the text stays as people wrote it.

A workstream can do it for each of its threads: **Workstream settings, General, Share the running app in the pull request**. Then an address is made when a thread opens its pull
request and its app runs, for everybody in the organisation or as far as the rules allow, in the name of the workspace's owner. The report of the thread names it too.

### Rules of the organisation

Owners and administrators find every address that works under **Settings, Previews**: whose it is, for whom, how old, and who came. They can look for one, end one, end all of
one person, or end all. They see that an address is there, and not what it shows: whoever is not among those it was shared with cannot open it, whatever their role.

The same page says how far people may share: nobody, the people of the workspace, named people, the organisation, or everybody with the password; one choice for the owners of a
workspace and one for its editors, and the longest time in days. Without a choice owners and editors share with the organisation for seven days. A stricter rule counts at once:
what it does not allow ends, and what lasts longer is shortened.
[Sets of rules](rule-sets.md) (CTL-6) can say less for some repositories, workspaces and people. The refusal names the set.

### What works as on your own machine

Pages, forms, uploads and downloads of any size, streams, event streams, WebSockets, hot reload, redirects, cookies, a sign-in of the app itself, and service workers.
A WebSocket over which nothing is said for an hour stays open.
The app is asked as if it were opened at `http://localhost:<port>`, so its own checks of the host and of the origin pass without a setting. Redirects and headers that
name `localhost:<port>` become the preview's address. Text inside a page is not changed: an app that writes `http://localhost:5173` into its pages or scripts must use
an address without a host, such as `/api`, or read the address from the header `X-Nexgile-Preview-Address`.

What is different:

- **Another port.** One address leads to one app. A page that asks a second dev server on another port must go through the first one (the proxy of the dev server), or
  the second one gets an address of its own.
- **Requests from other sites are refused**, also the POST with which some identity providers answer (`form_post`). An app that signs people in at such a provider
  uses the answer in the address (`query`) instead.
- **A download has no known size** in the browser when the app streams it, so the browser shows no time that is left. Nothing is missing of the file.
- **The app cannot be shown in a frame** of another site, whatever its own headers say.
- **Cookies** with a `Domain` count for this address alone.
- **An app does not learn who looks, nor from where.** What servers on the way write into a request of their own accord, such as a network address, a country or the
  name that a company's own front door has checked, is taken out. The next part is the only way for an app to know somebody.

### An app that wants to know who looks

When the address was made with it, each request carries `X-Nexgile-Visitor`: a JSON Web Token (EdDSA), valid for five minutes.

| Claim | What it says |
|---|---|
| `iss` | the address of the platform |
| `aud` | the address of this preview; check it |
| `sub` | the person: always the same here, another one at every other address |
| `name` | their name as colleagues see it. No email address is in the token |
| `exp`, `iat`, `jti` | as usual |

The keys to check it are at `<the preview's address>/.nexgile/keys.json`. Without a check the header is worth nothing: other programs in the workspace can ask the app
too, and write what they like. A header of this name that a visitor sent never reaches the app.

Paths below `/.nexgile/` are the platform's own and never reach the app.

## Switch it on

1. **A domain of its own.** The addresses need a domain that is registered for nothing else, not a name below the platform's own domain: a browser gives cookies to
   everything below one registered domain. The platform does not start with an address below its own domain. Each preview gets a name below it, so the domain needs a
   DNS record and a certificate for `*.<preview domain>`.
2. **The settings of platform-api**: [`PLATFORM_PREVIEWS_ADDRESS`](platform-api.md), such as `https://previews.example.net`, and `PLATFORM_PREVIEWS_DAYS` for a shorter
   time than seven days. Without the address there are no previews, whatever the switch says. The web app is built with the same address in
   `NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS`, so that it may show [the editor of a workspace](web-editor.md) in its page.
3. **What stands in front.** The web server or load balancer sends every request for `*.<preview domain>` to platform-api's public listener, with the host as the visitor
   asked for it, WebSockets included, and without a limit of its own for the size or the silence of a connection. With `PLATFORM_EDGE_SECRET` it sends
   `X-Nexgile-Edge-Secret`; if it cannot keep the host, it sends the visitor's host in `X-Nexgile-Preview-Host`, which counts only together with that secret. On Cloudflare
   the Worker does it (`SITE = "previews"`, [infra/cloudflare/worker](../../infra/cloudflare/worker/site.ts)). An installation [in a customer's own cloud](single-customer.md#previews-of-apps) gets all of it from one line in its file, and one [on one machine](single-customer.md#on-one-machine) needs only the
   name of the domain in its `.env`: its front door does this step and the one before.
4. **The Public Suffix List.** Ask for an entry for the preview domain (publicsuffix.org). With it, browsers count each preview as a site of its own, and one app cannot
   leave a cookie for the others ([why](../security/previews.md#what-remains)). Browsers know a new entry only with their next versions, so ask weeks before.
5. **The switch**: `bun run admin flags set cloud.previews --enabled true --allow-org <slug> --reason "…" --operator you@example.com`, then for everybody.

A workspace whose runner is older than the feature says so when somebody shares an app. It gets the new runner at its next start.

**Back to a platform-api from before the feature:** take `PLATFORM_PREVIEWS_ADDRESS` and `PLATFORM_PREVIEWS_DAYS` out of its settings first, because platform-api does not
start with a setting that it does not know. The tables stay and disturb nothing. The addresses do not open meanwhile, and work again with the newer version.

### On a developer's machine

`bun run local:dev` and the Docker stack set `PLATFORM_PREVIEWS_ADDRESS=http://previews.localhost:4100`. Browsers take every name below `localhost` for this machine, so
`http://brave-otter-41.previews.localhost:4100` opens without DNS and without a certificate. `curl` needs `--resolve` or a `Host` header.

## How it works

```mermaid
flowchart LR
  V[Visitor's browser] -->|name.preview domain| D[Previews door, platform-api]
  D -->|session, organisation, workspace| S[(previews, preview_passes, preview_people, preview_rules)]
  D -->|HTTPS, signed token| R[Runner]
  R -->|port router, socket| A[Dev server on 5173]
```

1. **The door** (`apps/platform-api/src/modules/previews/door.ts`) answers every request whose host is below the preview domain. Without a pass for this address it
   sends a person to `/previews/<name>` in the web app, which is on the platform's own domain.
2. **The way in.** The web app asks the person to sign in when they are not, shows whose preview it is, and calls `POST /api/v1/me/previews/open`. That checks the right
   and gives a code that works once, within a minute. At `/.nexgile/enter` the code becomes a cookie of this one address (`__Host-`, `HttpOnly`, `SameSite=Lax`). Only
   the SHA-256 of both is in the database. The pass belongs to the person's session: signed out, it ends too. For somebody with a password, `POST /api/v1/previews/unlock`
   does the same without a session; its answer is the same for a wrong password and for a name that never was.
3. **Each request** is checked again: the session, the place in the organisation, the workspace's access list, the preview, the rules of the organisation and the switch. An
   answer counts for five seconds. What stays open, such as a WebSocket, is asked about every ten seconds and cut when the answer is no. A change of an address, and of
   somebody's place in the workspace, reaches every copy of platform-api at once (PostgreSQL's `NOTIFY`, channels `preview_changed` and `workspace_access`); where that is
   lost, those seconds count.
4. **To the runner.** platform-api calls the workspace's runner over the connection that the gateway uses too, at `/preview/…`, with a token that only names this one app
   (`nexgile-preview-call+jwt`, five minutes). The runner checks the signature, asks its own port router for the app's port, and connects through the sandbox's socket.
   It never opens a port of its own process, and no address of the runner is told to anybody. The app of a thread on a machine of its own runs on that machine, so its runner
   is called and woken (`threadPlace` in `store.ts`); the comments go to the workspace, which hands them on.
5. **The app that does not run.** platform-api names the app to the runner (`previews:start`) and never a command. The runner knows how each shared app was started
   (`preview-apps.json` in its own folder, `apps/cloud-runner/src/preview-apps.ts`) and starts it once for everybody who waits. An app that ended by itself is not started
   again and again.
6. **The bar** (`bar.ts`, `browser/bar.js`) is one script tag that the door puts into a page on its way. It draws in a closed shadow tree. When the app's own policy forbids
   scripts, the door adds this one script by its address and leaves the rest of the policy as it is.
7. **A comment** (`comments.ts`, `browser/comment.js`) is typed in a frame with an address of its own, `https://comment.<preview domain>`, so the app cannot read what
   somebody types, and cannot send in their name. The door asks again who it is and hands it to the runner (`previews:comment`), which puts it into the chat once, however
   often it is sent.
8. **The pull request.** The runner writes both texts, because it knows the commit. platform-api tells it the address (`previews:link`), and tells it later when the workspace
   slept (`link_due`, looked at by the sweep). For a workstream's threads the runner asks for the address itself (`POST /internal/v1/runner/previews`). When the machine of a
   thread asks, the address is the workspace's, which is told of it, and until when somebody may open it (`sharedUntil`).
9. **The end.** A job (`previews.sweep`, every five minutes) ends what is over and deletes the rows 30 days later. A chat that is deleted ends its address at once.

An address survives a restart of platform-api, of the runner and of the app: all that it is stands in the database, and the app is looked for again at each request. A
request that changes something is never sent to an app twice.

### Every place where runners run

The way to the runner is the gateway's, so Docker, Kubernetes and Fly.io behave the same, and so does a [machine that a customer connected](own-machines.md): requests and
WebSockets go through the connection that the machine opened. With `RUNNER_DIAL_PROXY` (Fly.io from a developer's machine) requests go through that
relay too. A runner that runs commands without a sandbox (one on a developer's machine without bubblewrap) has no sockets of dev servers, so its apps have no address: making
one answers that nothing listens on the port.

## Routes

| Route | Who | What |
|---|---|---|
| `POST /api/v1/orgs/:orgId/workspaces/:workspaceId/previews` | the workspace's owner and editors | makes an address for the app on a port, or gives the one it has. `port`, and if wanted `sessionId` (the chat), `audience` (`workspace`, `people`, `org`, `public`), `people` (ids), `password`, `namesVisitors`, `inPullRequest` and `days` |
| `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/previews` | everybody on the workspace's access list | the addresses that work now, and in `may` with whom and for how long the person may share |
| `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/apps` | the same | the apps that run in the workspace now, by port |
| `PATCH /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId` | the workspace's owner and editors | changes the same things. With `revision` it answers 409 `changed_meanwhile` when somebody else changed it |
| `DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId` | the same | ends it, for everybody |
| `GET /api/v1/orgs/:orgId/previews` | owners and administrators | every address that works, newest first, 50 a page (`cursor`), with who came. `search` looks at addresses, chats, branches, workspaces and the people who share |
| `POST /api/v1/orgs/:orgId/previews/end` | the same | ends some (`ids`), all of one person (`createdBy`) or all (`all: true`) |
| `GET` and `PUT /api/v1/orgs/:orgId/preview-rules` | the same | the rules |
| `POST /api/v1/me/previews/open` | the signed-in person (no token) | for the page `/previews/<name>`: `open` with an address, `first`, `ask`, or 404 |
| `POST /api/v1/previews/unlock` | whoever has the password | the same for people without an account; 403 for everything that does not open |

[Tokens](api-tokens.md) need `workspaces:read` to look and `workspaces:write` to share, change and end. No token reaches the routes of the whole organisation: an administrator
uses them in the web app. Without the switch these routes answer 403 `feature_disabled`, `open` answers 404 and `unlock` 403 like for a wrong password.

`409 conflict` when an address is made: `details.reason` is `workspace_not_running`, `workspace_outdated`, `nothing_listens` or `already_shared`; when it is changed,
`changed_meanwhile` or `preview_ended`. `422 limit_reached`: `previews_per_workspace`. `403` with `preview_rules`: the organisation, or a set of rules, does not allow it.

## Look after it

- **Metrics**: `platform_previews_requests_total{kind,result}`, `platform_previews_answer_seconds`, `platform_previews_bytes_total{direction}`, `platform_previews_open{kind}`, and
  `runner_preview_calls_total{result}` on the runner. No label names a preview, a person or an organisation.
- **Logs**: `preview_no_connection` (the runner did not answer), `preview_refused` (a runner refused the token: its clock, or a key it does not know yet), `preview_not_woken`,
  `preview_describe_failed`, `preview_start_failed`, `preview_comment_later`, `preview_link_later` (a runner was not there and is asked again), `preview_listen_failed` (changes
  count within seconds and not at once), `preview_no_database` (nobody can come in while the database does not answer; visitors get a page that tries again). They hold ids,
  never an address with its path, never a header, a cookie, a password or the words of a comment.
- **Audit log**: `preview.created`, `preview.changed`, `preview.opened` (each time that a person comes in, not each page), `preview.unlocked` (with the password),
  `preview.commented`, `preview.ended` with the reason, and `preview.rules_changed`.
- **Many at once.** Bun sends at most `BUN_CONFIG_MAX_HTTP_REQUESTS` requests at once, and an open event stream is one of them. The image sets 16,384, and the previews
  take half of it at most, so that the platform's own requests always find a place. Lower it only together with the number of people you expect.
- **Take it away at once**: [the switch](../runbooks/kill-switches.md#cloudpreviews). Open pages end within ten seconds.
