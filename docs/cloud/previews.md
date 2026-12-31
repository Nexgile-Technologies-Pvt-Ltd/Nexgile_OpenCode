# Preview addresses

An app that an agent or a person started in a cloud workspace gets an address of its own, such as `https://brave-otter-41.<preview domain>`. People of the
organisation open it in their own browser, sign in with their Nexgile account, and use the app as it runs right now. When a file changes in the workspace, the page
changes with it.

It is the part `cloud.previews`, off by default ([the switch](#switch-it-on)). What it keeps apart, and against whom, is in
[the threat model of the preview addresses](../security/previews.md).

## For the person who shares and the person who looks

- **What is shared** is one app: the dev server that listens on a port of one chat, thread or project. When another program takes the port, the address does not
  lead to it.
- **Who may open it** is chosen when the address is made: everybody in the organisation, or only the people of the workspace. Everybody signs in first. Somebody of
  the organisation who may not open it reads whom to ask. Everybody else, and every name that does not exist, gets the same page: there is nothing here.
- **The first visit** shows whose preview it is, with the name of the person and of the organisation, before anything of the app is shown. An app can look like
  anything, also like a sign-in page: the address tells you that it is an app of a colleague and not Nexgile.
- **What the app learns about you**: what your browser sends it, as with every web page, and nothing of your Nexgile account. Only when whoever made the address chose
  it, the app gets your name, and the page of the first visit says so.
- **How long it works**: seven days at most. It ends before when somebody of the workspace ends it, when its chat or the workspace is deleted, and when the person who
  made it may no longer change the workspace. Then it is over for everybody within ten seconds, also for who has it open.
- **When the app does not run**, the page says that nothing answers on the port. Who may change the workspace also sees the command that starts the app. The page opens
  by itself as soon as the app answers.
- **When the workspace sleeps**, it wakes up when somebody of the workspace opens the address. Everybody else reads who can wake it up. A page that is only left open
  wakes nothing. While a workspace starts, for whatever reason, the page says so and opens by itself.

At most twenty addresses of one workspace work at once. How much one address may use stands in [limits.md](limits.md#preview-addresses).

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
   time than seven days. Without the address there are no previews, whatever the switch says.
3. **What stands in front.** The web server or load balancer sends every request for `*.<preview domain>` to platform-api's public listener, with the host as the visitor
   asked for it, WebSockets included, and without a limit of its own for the size or the silence of a connection. With `PLATFORM_EDGE_SECRET` it sends
   `X-Nexgile-Edge-Secret`; if it cannot keep the host, it sends the visitor's host in `X-Nexgile-Preview-Host`, which counts only together with that secret. On Cloudflare
   the Worker does it (`SITE = "previews"`, [infra/cloudflare/worker](../../infra/cloudflare/worker/site.ts)).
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
  D -->|session, organisation, workspace| S[(previews, preview_passes)]
  D -->|HTTPS, signed token| R[Runner]
  R -->|port router, socket| A[Dev server on 5173]
```

1. **The door** (`apps/platform-api/src/modules/previews/door.ts`) answers every request whose host is below the preview domain. Without a pass for this address it
   sends a person to `/previews/<name>` in the web app, which is on the platform's own domain.
2. **The way in.** The web app asks the person to sign in when they are not, shows whose preview it is, and calls `POST /api/v1/me/previews/open`. That checks the right
   and gives a code that works once, within a minute. At `/.nexgile/enter` the code becomes a cookie of this one address (`__Host-`, `HttpOnly`, `SameSite=Lax`). Only
   the SHA-256 of both is in the database. The pass belongs to the person's session: signed out, it ends too.
3. **Each request** is checked again: the session, the place in the organisation, the workspace's access list, the preview and the switch. An answer counts for five
   seconds. What stays open, such as a WebSocket, is asked about every ten seconds and cut when the answer is no.
4. **To the runner.** platform-api calls the workspace's runner over the connection that the gateway uses too, at `/preview/…`, with a token that only names this one app
   (`nexgile-preview-call+jwt`, five minutes). The runner checks the signature, asks its own port router for the app's port, and connects through the sandbox's socket.
   It never opens a port of its own process, and no address of the runner is told to anybody.
5. **The end.** A job (`previews.sweep`, every five minutes) ends what is over and deletes the rows 30 days later. A chat that is deleted ends its address at once.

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
| `POST /api/v1/orgs/:orgId/workspaces/:workspaceId/previews` | the workspace's owner and editors | makes an address for the app on a port, or gives the one it has. `port`, `audience` (`org`, `workspace`), `namesVisitors`, and if wanted `sessionId` (the chat) and `days` |
| `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/previews` | everybody on the workspace's access list | the addresses that work now |
| `DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId` | the workspace's owner and editors | ends it, for everybody |
| `POST /api/v1/me/previews/open` | the signed-in person (no token) | for the page `/previews/<name>`: `open` with an address, `first`, `ask`, or 404 |

Tokens need `workspaces:read` to list and `workspaces:write` for the other two. Without the switch the first three answer 403 `feature_disabled`, and the last one 404.

`409 conflict` when an address is made: `details.reason` is `workspace_not_running`, `workspace_outdated` or `nothing_listens`. `422 limit_reached`: `previews_per_workspace`.

## Look after it

- **Metrics**: `platform_previews_requests_total{kind,result}`, `platform_previews_answer_seconds`, `platform_previews_bytes_total{direction}`, `platform_previews_open{kind}`, and
  `runner_preview_calls_total{result}` on the runner. No label names a preview, a person or an organisation.
- **Logs**: `preview_no_connection` (the runner did not answer), `preview_refused` (a runner refused the token: its clock, or a key it does not know yet), `preview_not_woken`,
  `preview_describe_failed`, `preview_no_database` (nobody can come in while the database does not answer; visitors get a page that tries again). They hold ids, never an address with its path, never a header and never a cookie.
- **Audit log**: `preview.created`, `preview.opened` (each time that a person comes in, not each page), `preview.ended` with the reason.
- **Many at once.** Bun sends at most `BUN_CONFIG_MAX_HTTP_REQUESTS` requests at once, and an open event stream is one of them. The image sets 16,384, and the previews
  take half of it at most, so that the platform's own requests always find a place. Lower it only together with the number of people you expect.
- **Take it away at once**: [the switch](../runbooks/kill-switches.md#cloudpreviews). Open pages end within ten seconds.
