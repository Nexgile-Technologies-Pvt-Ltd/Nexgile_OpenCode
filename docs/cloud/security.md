# Security of the web app

What the browser side of the cloud products keeps apart, and how it is checked. WEB-13 starts this page with the frames
origin; WEB-10 adds the app page's own policy and headers.

## The frames origin

Agents and people make HTML: creations (artifacts), pages, app creations, HTML previews in chats, HTML blocks in Markdown,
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
- Folder previews (`nexgile-preview:`) and thumbnails: WEB-09.
- The app page's own policy and headers (`frame-src` names the frames origin there): WEB-10.
