# Security of the web app

What the browser side of the cloud products keeps apart, and how it is checked. WEB-13 starts this page with the frames
origin; WEB-10 adds the app page's own policy and headers.

## The frames origin

Agents and people make HTML: creations (artifacts), [clickable designs and slides](../specs/clickable-designs.md), pages, app creations, HTML previews in chats, HTML blocks in Markdown,
SVG pictures and Office previews. That HTML is untrusted: a page can come from a model that read a hostile web page or
email. The desktop app draws it in sandboxed `srcdoc` frames inside a window whose policy it controls. In a browser a
`srcdoc` frame takes the policy of the page that holds it, and the app page holds the person's signed-in session, so the
web app draws all of it on a separate site, the frames origin (`NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN`; `apps/web/frames/`,
`packages/ui/src/components/frames/IsolatedFrame.tsx`).

### What a frame cannot reach

| Way out | What stops it | Checked by |
|---|---|---|
| The person's cookies (`document.cookie`) | The frame is sandboxed without `allow-same-origin`: its origin is opaque and reading cookies throws `SecurityError`. The frames origin is a separate registrable domain and sets no cookie. | `frames.e2e.ts` escape page |
| Browser storage (`localStorage`, `sessionStorage`, IndexedDB) | The opaque origin: access throws `SecurityError` | escape page |
| The app's API (`fetch('<app>/api/…', { credentials: 'include' })`) and any other address | `connect-src 'none'` in the frames origin's header policy (and in the page's own frame policy); the fetch fails and a policy violation is reported | escape page |
| The app window (`parent.electronAPI`, `top.document`) | Another origin: any property read throws `SecurityError` | escape page |
| Moving the app's tab away (`top.location = …`) without a click | The sandbox has no `allow-top-navigation`; only callers that already allowed it after a click (`allow-top-navigation-by-user-activation`, the script-free previews whose links target `_top`) keep that token | escape page |
| Running its scripts where it should not | A script-free document gets `script-src 'none'` first, written by the frame host before the page | `frame-host.test.ts`, the Markdown block and preview in `frames.e2e.ts` |
| Being embedded by another site | `frame-ancestors <app origins>` | `frames.e2e.ts` (refused from another origin), `headers.test.ts` |
| Loading anything from the network | The frame policy: scripts, styles and fonts only from `<frames origin>/kit/`, images and media only `data:`/`blob:`, `frame-src`, `form-action` and `base-uri` `'none'` | `headers.test.ts`, the kit chart in `frames.e2e.ts` |
| A call between browsers (WebRTC), whose first packet can carry a text to any server, a name looked up in advance, and whatever else no content policy knows | Chrome and Edge: `Connection-Allowlist: (response-origin)` on `frame.html`, which every frame inside it has too. Every browser, and the desktop app: the page finds no `RTCPeerConnection`. In Firefox and Safari, which have no rule for it yet, that makes it hard and not impossible | `security-headers.e2e.ts`, `frame-host.test.ts`, `IsolatedFrame.test.tsx` |
| Hardware and sensitive features | `Permissions-Policy`: camera, microphone, geolocation, payment, usb and clipboard-read off | `headers.test.ts` |
| Learning where it is shown | `Referrer-Policy: no-referrer` on `frame.html` and on the frame element | `headers.test.ts`, `IsolatedFrame.test.tsx` |

### How documents reach a frame

`nexgile-frame/v1` (`packages/shared/src/artifacts/frame-protocol.ts`):

- The frame host posts `ready` to each app origin it was built with (`NEXGILE_FRAMES_APP_ORIGINS`, written into `frame.html`).
- It takes one `render` only: from its parent window, from one of those origins, with the id in its address (`#id=` and 32
  hex characters, new for every frame). A second render, a message from any other window or origin, or one with another
  id changes nothing and is counted. A document over 20 MB is refused (`too_large`) and the app never sends one.
- The app takes `ready` and `rendered` only from the frame's own window with its id. It posts the document to that window
  with target `'*'` (an opaque origin cannot be named); the document is what the desktop would have drawn, nothing more.
- A new document is a new frame: a page that navigated its own frame away never receives the next version.

The bridges a page already had (capabilities through `window.nexgile`, the preview's size report, page comments) post to the
app window as before; their hosts check the frame's window and the opaque origin `null`, and the server decides every
capability call (ART-45).

### What the frames origin holds

`frame.html` (an empty document whose one inline script is the frame host) and the artifact kit, each file checked against the
kit manifest's SHA-256 when it is served or built. No session, no API, no app code, no cookie. Its headers are in
`apps/web/frames/headers.ts`; `bun run web:build` writes them for the host as `apps/web/dist-frames/_headers.json`.

### Requirements for the deployment (OPS-02)

- A separate registrable domain, not a subdomain of the app's domain, so no cookie the app sets for its parent domain reaches
  it.
- HTTPS only, nothing else served on that domain.
- The headers of `_headers.json`, as they are; no `Set-Cookie`.
- Built once per environment with that environment's origins: `NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN` (the frames origin) and
  `NEXGILE_FRAMES_APP_ORIGINS` (the app origin). The build refuses an `https:` frames origin with no app origin or with
  `localhost`, `127.0.0.1` or `[::1]` among them.

### When it is down

A frame whose host does not say `ready` within 10 s shows "This content could not be shown" (`web.frames.unavailable`) with
Retry; the rest of the app keeps working. Each kind of problem (unavailable, too large) is reported once per session to the
crash reporter with tag `area: frames`, the component and the document's size, never its content.

### Not covered here

- Opening a link from a script-free preview after a click moves the app's tab to it (the token the desktop uses to hand such a
  link to the system browser); opening it in a new tab instead belongs with WEB-09's previews and links.
- Folder previews and thumbnails: WEB-09 puts a page's own files inside its preview and refuses the rest by spelling (see
  [Files in the browser](files-in-the-browser.md)); thumbnails come from the runner.
- The app page's own policy and headers (`frame-src` names the frames origin there): the next section.

## The app page

The app page holds the signed-in session: a script that runs there (from a crafted answer, an icon in a repository, a
third-party script or a page that frames the app) could do everything the person can. WEB-10 gives it a strict policy and
headers, removes every third-party request, closes the HTML paths into the page, and proves the server's cookie, CSRF and
WebSocket origin checks from a real browser.

### Headers and policy

One builder, `apps/web/build/security-headers.ts`, for every server the app runs behind. `bun run web:build` writes the
production set to `apps/web/dist/_headers.json` (path pattern to headers; every matching pattern applies in order, a later
one replaces an earlier value): the CDN serves it (OPS-02, OPS-03) and so does `bun run web:serve`
(`apps/web/scripts/serve-dist.ts`, `cloud:dev --web=dist`). The Vite dev server sends the development set, which is never
written to a file.

| Header or directive | Value | Why |
|---|---|---|
| `script-src` | `'self' 'wasm-unsafe-eval'` and the SHA-256 of the one inline script (the theme script in `index.html`, hashed by `apps/web/build/csp-plugin.ts`) | No inline script, no `eval`; WebAssembly for Shiki and Oniguruma, as on the desktop. The web app turns off the three things that compiled code (`apps/web/src/no-eval.ts`). Development adds `'unsafe-inline' 'unsafe-eval'` for React Refresh and HMR. |
| `style-src` | `'self' 'unsafe-inline' <frames>/kit/` | React style attributes and the loader's `<style>`; styles cannot run code. The kit's font stylesheets, from that path only. |
| `img-src` | `'self' data: blob: https: [<object storage>]` | Avatars, source icons and Markdown images over HTTPS; an image cannot run a script. Its address can carry something away, past the list of servers that a workspace may reach: so a picture of another server in Markdown is fetched only after the person presses on it (`packages/ui/src/components/markdown/WebPicture.tsx`). |
| `font-src` | `'self' data: <frames>/kit/` | The app's own fonts (`src/fonts.css`, no font host) and the kit's. |
| `connect-src` | `'self' <frames>/kit/ [<Sentry>] [<object storage>]` | The API and the gateway WebSocket on the same origin (`'self'` covers `wss:` in all three browsers, proven by the e2e suite), crash reports only when a DSN is set, signed uploads (PLT-17). Development adds `ws:` for HMR. |
| `media-src`, `worker-src` | `'self' data: blob: [<object storage>]`, `'self' blob:` | Recordings and previews; videos of documents, which the read route redirects to a signed URL of object storage (EDT-3). The app's workers. |
| `frame-src` | the frames origin | Untrusted HTML is drawn only there (the section above). |
| `object-src`, `base-uri` | `'none'` | No plugins; no `<base>` that would move every relative address. |
| `form-action` | `'self'` | A form can only post to the app. |
| `frame-ancestors` | `'none'` | No page may frame the app (clickjacking); also `X-Frame-Options: DENY` for older browsers. |
| `upgrade-insecure-requests` | production only | |
| `Cross-Origin-Opener-Policy` | `same-origin-allow-popups` | Another page cannot hold a reference to the app's window; the sign-in popups keep theirs. |
| `Permissions-Policy` | camera, geolocation, payment, usb, serial, hid, bluetooth, midi and display capture off; microphone, clipboard and full screen for the app only | Voice input, terminal paste and full screen are the only features the app uses. |
| `X-Content-Type-Options`, `Referrer-Policy`, `Cross-Origin-Resource-Policy` | `nosniff`, `no-referrer`, `same-origin`, on every response | No guessed types, no address leaked in a referrer, no other site embedding the app's files or API answers (it also hides a cross-site `no-cors` answer from the page that asked). |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains`, HTTPS builds only | |
| `Cache-Control` | `no-cache` for documents, `public, max-age=31536000, immutable` for `/assets/*` | A new build is seen at once; hashed files never change. |

The policy is a header only (`csp-plugin.ts` fails the build on a `<meta http-equiv="Content-Security-Policy">`, an inline
event handler, or a script or stylesheet from another origin in `index.html`), and it is on every response, so a worker
loaded from `/assets/` has it too. The app's own answers never set a cookie: only platform-api does.

### The cookie and the cross-site checks

- The session cookie is `__Host-nexgile_session` with `Secure; HttpOnly; SameSite=Lax; Path=/` and no `Domain` (PLT-03);
  `nexgile_session` without `Secure` on `http://localhost`. Scripts never see it (`document.cookie`).
- Every `POST`, `PUT`, `PATCH` and `DELETE` that carries the cookie must send an `Origin` in `PLATFORM_ALLOWED_ORIGINS`
  (without `Origin`, `Sec-Fetch-Site: same-origin`) and the `X-CSRF-Token` of `GET /api/v1/me` (`csrfToken`); otherwise
  403 `csrf_invalid`. `@nexgile/platform-client` sends the token in cookie mode and refreshes it once on that error. The
  Origin check comes before the content-type check, so a form or `no-cors` request from another origin is refused as
  cross-site (and logged `csrf_refused`), not as a wrong content type.
- The platform sends CORS headers only to the origins in `PLATFORM_ALLOWED_ORIGINS`: any other origin can send a request
  with the cookie (same site, `SameSite=Lax`) but never read the answer.
- The runner gateway (`/api/v1/orgs/:orgId/workspaces/:workspaceId/rpc`) refuses a WebSocket whose `Origin` is not in
  `PLATFORM_ALLOWED_ORIGINS` (403 "This origin may not connect.") before it reads the session (PLT-08).

### What is sanitised where

- **Markdown** (answers, documents, specs): raw HTML goes through `rehypeRawHtmlPolicy`
  (`packages/ui/src/components/markdown/raw-html-policy.ts`, `rehype-sanitize` with GitHub's schema and the tags Markdown's
  own components handle). It removes `script`, `style`, `link`, `meta`, `base`, `iframe`, `object`, `embed`, `form`,
  `button`, `textarea`, `select`, raw `svg` and `math` and the like, every `on*` and `style` attribute, raw `id` and `name`
  (heading ids only with the document's prefix), and script URLs from every URL attribute. An anchor's `javascript:` link
  is handed to the click handler, which refuses it ("URL blocked"). KaTeX runs after the policy with its HTML extensions
  off; Mermaid's SVG goes through the inline SVG sanitiser.
- **Inline SVG** (source and skill icons, Mermaid diagrams): `packages/ui/src/lib/sanitize-inline-svg.ts`, DOMPurify with
  its SVG profiles.
- **Untrusted pages** (creations, previews, HTML blocks): never in the app page; the frames origin draws them.
- **The HTML sink list**: `packages/ui/src/__tests__/html-sinks.test.ts` scans `packages/app-ui/src`, `packages/ui/src`,
  `apps/web/src` and `apps/web/frames` for `dangerouslySetInnerHTML`, `innerHTML =`, `insertAdjacentHTML`,
  `document.write`, `srcdoc` and the other HTML parsing calls. Each file with one is listed with where its HTML comes from
  and why it cannot run a script; a new sink fails the test until it is listed and reviewed.
- **Names** (SEC-013): the names people and files go by refuse the bidirectional embedding, override and isolate
  controls (U+202A to U+202E, U+2066 to U+2069; `BIDI_CONTROLS` in `packages/platform-client/src/schemas/common.ts`), with
  400 `validation_failed` and "must not contain bidirectional control characters": a person's name, an organisation's,
  a project's, a spec's, a work item's title (the REST route and the MCP tools), knowledge file, note and folder
  names, a test case's, a test run's and a bug's, a theme's, an API token's, and every other name, title and file name that
  a route takes (for a test case, a run, a bug and a theme it is a 422 with the rule `control_characters`). `test/bidi-names.test.ts` of platform-client walks them all and lists those that may hold one, each with its
  reason: approval steps and statuses are sent back with their old names, for example, so there the server refuses only a
  name that is new or changed, and some names are only looked up. Such a character makes `invoice_\u202Egnp.exe` show as "invoice_exe.png", in a list and in Delete's question alike.
  Where nobody typed the name, the characters are taken out instead: the title and the name in feedback, which a customer may
  paste from a phone, a file that is attached or uploaded to a workspace, and the titles of an import of test cases.
  Right-to-left text needs none of them; the marks U+200E and U+200F, zero-width joiners and non-joiners stay allowed (emoji
  and Persian need them). Names stored before keep their characters. Download file names drop the same characters
  (`object-store.ts`).

### What the browser keeps

The session lives only in the `HttpOnly` cookie; no value in `localStorage`, `sessionStorage`, IndexedDB or Cache Storage
holds it, the CSRF token or a provider key. A service worker is registered only in a browser whose person allowed messages or
installed the app (switch `cloud.push`); it keeps no page, no file and no answer of the API
([on-the-phone.md](on-the-phone.md#the-service-worker)). Signing out
(`apps/web/src/security/clear-browser-data.ts`, called by the session store before it leaves the page, and in every other
tab when one tab signs out or the session ends) removes the shared app's workspace data (`craft-` keys, `craft-theme`
kept), the tab's `sessionStorage` (an invitation being accepted kept) and every Cache Storage entry. It also ends the messages: what stands
on the screen goes, and the browser gives its address up. The web app's own
per-browser choices (`nexgile.web.*`: notifications, crash reports) stay. The offline copies of the spec documents that somebody
opened ([what stays on the device](../specs/editing.md#what-stays-on-the-device)) and the list of what they opened last are deleted
when they sign out, on whichever page; a session that ended by itself keeps both for the same person. What somebody typed in Studio's code editor and did
not save is kept in IndexedDB for that person, for at most 30 days
([code-editor.md](../agents/code-editor.md#nothing-is-lost)). What they typed into another form of Studio and did not send is
kept in the tab's `sessionStorage` under `nexgile.studio.unsent.<user id>.`
([what stays](../agents/code-editor.md#what-was-typed-into-a-form)). Signing out deletes both, and a session that ended by itself does not.
What stood unsent in the fields of a project's page, in the agent's box and in comments when a session ended by itself is kept the same way,
under `nexgile.web.typed.<user id>` and `nexgile.specs.agentChat.kept` ([what a person sees](sign-in.md#expiry)). Studio
also keeps there, under `nexgile.studio.places`, how far down its long lists were: numbers, ids and addresses, and no text of anybody.
What somebody wrote about a change that they did not make yet (`nexgile.specs.newChange.`) goes with a sign-out too. The chats of Cowork
that are not in a workspace are in this browser only, as the page says; a sign-out leaves them for the same account.

**Who leaves one organisation and stays signed in for the others** keeps nothing of it. The browser remembers which organisations it has
known a person in (`nexgile.web.places.<user id>`, ids only). With the first answer of `GET /api/v1/me` that lacks one, as a member and as a
guest, `security/left-organisation.ts` takes away the offline copies of its documents, its chats of Cowork, Studio's drafts, files on
their way, and every key that names it. What is kept of the other organisations stays, with what is not sent yet. An organisation that is
suspended counts as one that they still have. `__tests__/stored-names.test.ts` lists every name that the web app keeps something under:
a new one that holds words, titles or contents has the organisation's id in its name or in its value.

Signing out deletes the words of a change that somebody began (`nexgile.specs.newChange.`), an answer about a rule that waited for a
connection (`nexgile.specs.ruleGrade.`), and what was written in a workspace and not sent: the draft of a project, remarks on a document
or a plan. The last kind carries no person in its name, so it goes as well when a session ends by itself. Chats without a workspace are
in the browser's database `nexgile-cowork` and nowhere else; they stay under the person's id, and **Sign out and delete my chats here**
deletes them. Whatever else stays is a choice of how something looks, or an id with a time.
`apps/web/src/security/__tests__/kept-in-the-browser.test.ts` lists each file that keeps something and says what; a new one makes it fail.

### Reading a violation report

The browser enforces the policy; `apps/web/src/security/csp-reporter.ts` reports what it refused to the crash reporter
(WEB-01 step 8) as an error named `csp_violation`, with the tags `area: security`, `directive` (the effective directive,
such as `script-src-elem`) and `blocked_origin`: an origin (`https://cdn.example.com`), a keyword (`inline`, `eval`,
`wasm-eval`, `self`, `trusted-types-…`), a scheme (`data:`, `blob:`) or `none`. Never the full address, the page's
address or a sample of the code. One event per directive and origin, at most 20 per page load. A burst of `inline` or
`eval` after a release means a dependency started compiling code or a build step added an inline script: rebuild and
check `dist/_headers.json`'s hash, or find the dependency. A blocked origin you expected (a new crash or storage host)
belongs in `security-headers.ts` with its reason in the table above.

### Running the security tests locally

- Unit and integration: `bun test apps/web/build apps/web/src/security apps/web/security apps/web/scripts
  packages/ui/src/components/markdown packages/ui/src/__tests__/html-sinks.test.ts`.
- Against the built app, as CI's `security` job does:

  ```bash
  bun run cloud:dev --detach --web=dist
  NEXGILE_E2E_REUSE_STACK=1 bun run test:e2e:web -- --grep @security   # Chromium, Firefox, WebKit
  ```

  `apps/web/e2e/security/`: the headers and fonts, the cookie, browser storage and sign-out, and the attacker page.
- The attacker page by hand: `bun apps/web/e2e/security/attacker-server.ts` serves `http://localhost:5199/`, another origin
  of the same site as the app on `http://localhost:5180`; sign in to the app, open it and press each button: the form post
  and the `no-cors` fetch get 403 `csrf_invalid` and make no organisation, the WebSocket closes before it opens, reading
  `/api/v1/me` is refused, and the framed app stays empty.
- The Markdown attack corpus as a real chat answer and the provider key check run in the development-runner suite
  (`bun run test:e2e:web:dev-runner`, with the stack down): `apps/web/e2e/dev-runner/security.e2e.ts`.
- ZAP's baseline scan (Docker):

  ```bash
  mkdir -p zap && chmod a+w zap
  docker run --rm --network host -v "$PWD/zap:/zap/wrk:rw" ghcr.io/zaproxy/zaproxy:2.17.1 \
    zap-baseline.py -t http://localhost:5180/sign-in -J zap-report.json -r zap-report.html
  bun apps/web/security/check-zap.ts zap/zap-report.json
  ```

  `check-zap.ts` fails on a Medium or High alert that `apps/web/security/zap-accepted.json` does not accept; an accepted
  alert names its rule (or one kind of alert of it, such as `10055-6`), the addresses, a reason and a date at most 90 days
  ahead. Two are accepted, both deliberate choices of the table above and under review with OPS-05: `10055-4` (CSP
  wildcard: `img-src https:`) and `10055-6` (`style-src 'unsafe-inline'`). Every other rule passes on the built app.
