# The threat model of the preview addresses

[Preview addresses](../cloud/previews.md) show an app that runs in a cloud workspace to people of the organisation, in their own browser. The app is code that an agent or a
person wrote a minute ago, with everything that it installed. It is treated as hostile, to the platform, to the visitor and to other apps. Written for SHW-1 (#2339).

## What must hold

| Nr. | Nobody can | Held by | Test |
|---|---|---|---|
| 1 | read a byte of an app without a session and the right to it | the door asks the database for each pass, at most five seconds old; without it only a redirect or 401 | `previews.integration.ts`, `apps/web/e2e/previews.e2e.ts` |
| 2 | find out which previews exist | without a pass, every name gets the same answer; the page and `previews.open` say the same 404 for a name that never was, one that ended and one of another organisation | the same |
| 3 | keep access after the session, the place in the organisation, the workspace or the switch is gone | each request asks again; what is open is asked about every ten seconds and cut | the same |
| 4 | use a visitor's session at Nexgile from an app | the preview domain is registered on its own, so no cookie of ours is sent there; platform-api does not start with an address below its own domain; our API answers no other origin | the same |
| 5 | act on an app with the visitor's pass from another page, another preview or an email | `Sec-Fetch-Site` and `Origin` are checked for every request and every WebSocket; only a followed link is let through; `SameSite=Lax` | the same |
| 6 | learn who a visitor is, from the app | the pass, the network address and everything of the servers between are taken out; the name goes only with the switch of the address, signed, with another `sub` at every address | `headers.test.ts` |
| 7 | reach a port of the runner itself, of another workspace or of a chat that was not shared | the runner's port router knows only the sockets of dev servers and shells, by owner; the token names one owner and one port; a runner checks that the token is for it | `apps/cloud-runner/src/__tests__/previews.test.ts`, `infra/runner/breakout` |
| 8 | come in with a link that somebody sent | the code works once, within a minute, for one address, and only with the account that got it; it is made only by a request with our session and CSRF token | `previews.integration.ts` |
| 9 | use up the platform | requests, bytes, places and open streams are counted for each preview, over all copies of platform-api; previews take at most half of the connections of a copy | `limits.test.ts` |

## Who attacks, and how

**The app attacks the visitor.** It can show any page, also one that looks like our sign-in. Its domain is not ours, and the first visit of a person shows on our own domain whose
preview it is. A password that somebody types into the app is lost, as on every other web page. The app cannot be put into a frame elsewhere, and cannot leave a service
worker for another address: a worker counts for one origin. When a visitor may not see the preview any more, the browser gets a worker that removes the app's own.

**The app attacks the platform.** It gets no cookie, no token and no network address. It cannot answer below `/.nexgile/`. It cannot set, read or empty our cookie: `Set-Cookie`
of that name is dropped, the cookie is `HttpOnly` and `__Host-`, and `Clear-Site-Data: "cookies"` is taken out of its answers. Headers that count beyond the address
(`Alt-Svc`, `Strict-Transport-Security`) are dropped.

**One app attacks another.** Two previews are two origins: storage, scripts, workers and pages are apart (`Origin-Agent-Cluster: ?1`). A request from one to the other is refused
(row 5).

**A visitor attacks the app.** They can send it what they like, as if they sat before it: it is a development server of the organisation and was shared by somebody who may change
it. The audit log says who came in.

**Somebody outside** has no account in the organisation and gets a redirect to our sign-in. Names can be guessed, which helps nobody (row 2). Guessing passes or codes: 256 random
bits, counted by network address.

**A runner that was taken over** answers for its own workspace only. It gets no pass and no key; the token that it sees works at itself, for one app, for five minutes.

**A copy of the database** holds the SHA-256 of codes and passes only.

## What remains

- **Cookies between previews until the domain is on the Public Suffix List.** An app can set a cookie for the whole preview domain with a script (`document.cookie` with
  `domain=`). Another preview in the same browser then gets it as one more cookie. It cannot be read by the first app there, and it cannot replace our pass, whose prefix `__Host-`
  forbids a domain. An app that trusts a cookie of a certain name can be confused by it. The entry in the list ends this
  (tried with Chromium: on a domain of the list the browser refuses the cookie, on `localhost` it takes it). Until then previews should not be used for apps with
  real data of customers.
- **Without the database** nobody new comes in, and nobody whose pass was looked at more than five seconds ago. A stream or a WebSocket that is open stays open until the
  database answers again and says otherwise.
- **Ten seconds.** Whoever loses the right in the middle of a stream gets at most ten seconds more of it.
- **The command of the app** is shown to people who may change the workspace. Values that look like secrets are taken out before it is stored.
- **The name of the person who made a preview** is shown to signed-in people of the organisation only.
- **A browser without `Sec-Fetch-Site`** (older than 2023) falls back to `Origin` and `SameSite`. A picture of a preview in a page of another site would then be asked with no pass,
  because the cookie is `Lax`.
