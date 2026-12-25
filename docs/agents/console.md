# The Console

The Console is the web page of the Runtime: people sign in there, choose an area and see what their roles allow. The Runtime serves it at its own address (`address` in the [settings](runtime.md#settings)), so there is nothing else to install, and it loads nothing from another host. It works in the [supported browsers](../cloud/supported-browsers.md), in English and German.

`apps/agent-console` holds its code: React, Tailwind and the design tokens of `packages/ui`. It is built into `apps/agent-console/dist`, which the Runtime reads once when it starts. Without that folder the Runtime works and its log says `no_console`.

```sh
bun run agents:dev --detach                      # the whole stack; open http://127.0.0.1:5182 and pick a person
cd apps/agent-console
bun run build                                    # fails when a start needs more than 200 KB, compressed
bun run test                                     # units
TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:<port>/postgres bun run test:e2e --project=chromium   # the built Console on the real Runtime
```

## What it does by itself

| When | Then |
| --- | --- |
| Nobody is signed in | A page with **Sign in**. After it, the person is at the address that they opened, such as that of a link in an email |
| The session ends while a page is open | A dialog. The person signs in in another tab, and the page goes on with what was written into it. When it is another person, it starts anew |
| The Runtime does not answer | A notice since when. What is shown stays, with its age. The page asks again after 1 second, then more and more seldom up to 15 seconds, and at once when the person comes back to the tab |
| Another version of the Runtime answers | A notice with **Load again**. Nothing is loaded anew without a click. The answers of the Runtime to a signed-in caller have their build in the header `x-runtime-build` |
| The browser forbids storage | The language and the last area last as long as the tab |

The address says which area and which page are open, `<address>/areas/<area>/<page>`, so each tab can have another area. Only the language and the last area are kept in the browser. The page shows what a person's roles allow; what they may do, the Runtime decides with each request.

## Runs

The page **Runs** (`areas/<area>/runs`) lists the runs of the area, the newest first: the case, its state, whom it waits for, when it began and what its models cost. The search finds the beginning of a case, a whole receipt, or the whole number of a run. It stands in the address, so a link comes to the same list.

One run (`runs/<run>`) has three depths, each with an address of its own:

| Depth | Shows |
| --- | --- |
| What happened | Sentences that code makes from the record, never a model (`src/runs/story.ts`), with the values beside them: for a decision the rule with its version, the data as it was then, and the person. The items of an `each`, branches side by side and the helpers of an agent stand together and can be opened |
| Steps (`/steps`) | Every step with its state, how long it took, and what its models cost. What is inside of another step is set in |
| Everything (`/events`) | Every event as it stands in the record: input, output, model, tokens |

- **Live**: the page asks for new events every 1.5 seconds while the run goes on (`src/runs/follow.ts`), and every 30 seconds after its end, because a person can let a failed step go again.
- **Who sees the values**: `operator` and `auditor`. For everybody else the Runtime leaves them out, and the page says so. After the personal data of a case was deleted, nobody sees them, and their place says that too.
- **Check the record** reads every event again and says whether it is as it was written ([record.md](record.md)). **Save as a file** gives the whole record as JSON with this check. **For paper or PDF** opens everything on one page, checks the record, and prints.
- **Decision record**: a run that decided about a person has a link to a page for that person, in English and in German ([telemetry.md](telemetry.md#the-decision-record)). It shows for whoever may read it.
- **Times** are those of the person's own time zone. When the clocks change during a run, each time says how far it is from UTC.
- A long run shows its first 200 entries and its last 20, and more on request.

## Starts

The page **Starts** (`areas/<area>/starts`) lists what starts runs in the area, for each workflow of the active releases: people, programs, the events of other systems with their address, and schedules with their next and their last time, in the zone of the schedule. It says how many runs wait in the line of a start and since when, when a stop holds a schedule, and when the settings name no secret for a start, so that all of its events are refused. [starts.md](starts.md) explains each of them.

## Changed tools

The page **Changed tools** (`areas/<area>/tools`) lists the tools of MCP servers that are not the approved ones any more, with the read or the action that waits for them ([mcp.md](mcp.md#when-a-tool-changes)). One of them (`tools/<package>/<kind>/<entry>`) shows the old and the new name, description and schemas side by side, with the changed words marked. Signs that a server can hide in a text are written out, such as `[U+202E]`. Only the owner of the entry gets the button to confirm. When the tool changes while somebody reads, the text on the page stays as it is, and the confirmation is refused, because it is for the text that was read.

## Changed sources

The page **Changed sources** (`areas/<area>/sources`) lists the entries of the business map whose database, service or document is not as it was when they were approved, those of the reader first ([map-watch.md](map-watch.md)). It also names the sources that could not be read at the last look. One entry (`sources/<package>/<kind>/<entry>`) shows for each source what has changed in full sentences, whether the entry is still used, and which workflows and agents use it. Only the owner gets the button **It is still right**. As with a changed tool, the text on the page stays as it is while somebody reads, and a confirmation is for the text that was read. The sentences about a change are English in the German Console too.

## A new page

1. Write `src/pages/<Name>.tsx`, a component that takes `ConsolePageProps` (`area` with the person's roles in it, `me`, and `rest`, the parts of the address after the page) and begins with `<Page title={…} known={…}>`.
2. Add a line to `PAGES` in `src/pages/index.ts`: its `path`, its title, and in `needs` the route whose callers see it. Its code is loaded when somebody opens it.
3. Put its texts into `src/i18n/locales/en.json` and `de.json`.
4. Add a test in `e2e/`, with `expectAccessible(page)` on each state of the page. `bench.signInAs(context, 'Ada', { finance: ['auditor'] })` signs a person in.

| Name | From | Use |
| --- | --- | --- |
| `useAnswer(id, input, { every })` | `src/state/console.tsx` | What a `GET` route answers: `data`, `at` (when it came), `error`, `isLoading`, `refresh()`. It asks every 30 seconds while somebody looks at the page, and again when the Runtime is back |
| `useConsole().client(id, input)` | `src/state/console.tsx` | One request, for what changes something. It throws `ApiError` when the Runtime says no, and `Unreachable` when no answer came. With `mayHaveHappened` in it, nobody knows whether the change was done: read what holds before you send it again |
| `useTexts()` | `src/state/console.tsx` | `t(key, values)` and the `language` |
| `useConsole().address.go(areaPath(area, 'inbox', id))`, `<Link to={…}>` | `src/state/address.ts`, `src/ui/Link.tsx` | To another page |
| `Page`, `Button`, `ButtonLink`, `Notice`, `ErrorNotice` | `src/ui` | The parts of a page. `Page` shows the heading, the age of old data, and what stands there without an answer |

The routes and their types are in `src/api/routes.ts`, which `bun run openapi` in `apps/agent-runtime` writes together with the [description of the API](runtime-openapi.json).

The document allows no script and no style that is written into it (`style={…}` works, `dangerouslySetInnerHTML` does not), and nothing from another host. `src/__tests__/borders.test.ts` holds this.
