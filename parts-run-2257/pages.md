# Pages

## Responsibility

Pages gives the Shop and the Desk their HTML: escaped template markup, one page layout, and the form, redirect and cookie helpers both apps use.

What it promises:

- `html` escapes every inserted string (`&`, `<`, `>`, `"`), inserts as it is only markup already made by `html`, drops `null`, `undefined` and `false`, and joins arrays; it does no sanitising of anything handed to it as `Html` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/html.ts#L1-L15]].
- `page` returns a complete English HTML document with a title, a top menu, an optional status message and the body, content type `text/html; charset=utf-8`, and status 200 unless another is given #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/layout.ts#L28-L35]].
- `typed` reads a urlencoded or multipart form body into a flat map of strings; an uploaded file becomes a `data:` address holding its bytes #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L1-L8]].
- `goTo` returns a 303 redirect to a path, adding `message` as a query parameter and an optional `set-cookie` header #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L10-L14]].
- `cookiesOf` parses the request's `cookie` header; `cookie` builds a cookie value with `Path=/; HttpOnly; SameSite=Lax; Max-Age` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L16-L21]].

It never validates form values, checks who a cookie belongs to, or escapes anything passed in as `Html`.

## Public interface

| What | Signature | Where |
| --- | --- | --- |
| `Html` | `class Html { constructor(readonly text: string) }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/html.ts#L2-L4]] |
| `html` | `html(parts: TemplateStringsArray, ...values: Value[]): Html` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/html.ts#L8-L15]] |
| `Shell` | `{ title, menu, message?, body }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/layout.ts#L3-L9]] |
| `page` | `page(shell: Shell, status = 200): Response` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/layout.ts#L28-L35]] |
| `typed` | `typed(request: Request): Promise<Record<string, string>>` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L3-L8]] |
| `goTo` | `goTo(path: string, message?: string, cookie?: string): Response` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L10-L14]] |
| `cookiesOf` | `cookiesOf(request: Request): Record<string, string>` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L16-L19]] |
| `cookie` | `cookie(name: string, value: string, days: number): string` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L21]] |

## Where it lives

The folder `packages/pages` of `quillfern-dev18-jdkql/quillfern-shop`, with three files and no package manifest: the two apps import them by relative path #[[folder:quillfern-dev18-jdkql/quillfern-shop//packages/pages]].

- `src/html.ts` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/html.ts#L1]]
- `src/layout.ts` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/layout.ts#L1]]
- `src/forms.ts` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L1]]

## Used by

Looked in `apps/shop-web`, `apps/desk`, all `services/*` and `packages/common`; only the two apps and the tests import it.

- **Shop**: `show` builds every customer page with `page` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/show.ts#L5-L11]]; `visitor` reads and writes cookies and redirects to sign-in with `goTo` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L25-L40]]; the route fallback and page handlers use `html`, `typed` and `goTo` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L3-L4]].
- **Desk**: `routes` renders the sign-in and error pages with `page`, reads forms with `typed` and redirects with `goTo` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/routes.ts#L24-L45]]; the desk cookie is signed in and read back with `cookie` and `cookiesOf` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/colleague.ts#L16-L26]]; desk pages build markup with `html` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/pages/order.ts#L10-L16]].
- **Tests**: the end-to-end tests import `html` #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L4]].

## When it changes

- **`goTo`'s 303 status:** the test browser follows only 303 #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L19]]; the comment says the redirect exists so that Reload does not send the form again #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L10]]. Every form post in both apps ends in `goTo`.
- **`html`'s escaping or `Html`'s meaning:** every page of both apps would stop escaping customer values; one test pins the exact output #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L23-L25]].
- **`Shell` or `page`'s shape:** both apps build all their screens through it, so a renamed field or changed default breaks both apps at once #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/show.ts#L8]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/routes.ts#L25]].
- **Release:** Concluded from the relative imports and compose mounting one checkout and starting both apps from it, Shop and Desk are built and released together with Pages #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/show.ts#L1]] #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L7]] #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L50-L51]].

## Tests

`test/pages.test.ts` checks escaping and the `Html` pass-through #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L23-L25]], and drives both apps' routes end to end: redirects and messages, a file upload shown at the desk #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L27-L86]]. No test addresses `page` or `cookie` directly.

## Decisions

- Pages are written without a web framework, as template strings and one inline style block: commit `aab3239e` (2025-01-29) says only "Pages without a framework"; no longer reason is stated #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/html.ts#L13-L15]].
- After a form the browser is sent to a page with 303, so that Reload does not send the form again (remark in the code, same commit) #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L10-L14]].
- The header menu wraps, so that it fits on a small phone: commit `57d7fe4c` (2026-07-07), "The menu fits on a small phone" #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/layout.ts#L14]].
- Uploaded files are carried as `data:` addresses inside the form map: reason not known; same first commit.
- The cookie flags `Path=/; HttpOnly; SameSite=Lax`: reason not known; same first commit.

## Not known

- Whether the Shop and Desk pages should ever be translated: the layout fixes `lang="en"` with no translation mechanism #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/layout.ts#L29-L30]], and no open item covers pages (the open ticket SHP-31 speaks of emails only). The product owner may know.
- Who chose the cookie attributes and the `data:` address for uploads, and why: the commit of 2025-01-29 gives no reason; whoever built the first version of the apps may know.

