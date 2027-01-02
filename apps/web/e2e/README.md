# Web end-to-end tests

Four Playwright suites test the web app in a real browser, in Chromium, Firefox and WebKit:

| Suite | Config | What it runs against | Command |
|---|---|---|---|
| The stack suite (WEB-11) | `playwright.config.ts` | OPS-01's local stack (`bun run cloud:dev`): platform-api, the development sign-in, the fake GitHub, the fake model, the runner | `bun run test:e2e:web` |
| The development-runner suite (WEB-01) | `dev-runner/playwright.config.ts` | The headless server and the web dev server, which it starts itself | `bun run test:e2e:web:dev-runner` |
| Listening with a screen reader (#1693) | `by-ear/playwright.config.ts` | The local stack, with Orca and the browsers in a container | `bun run test:by-ear` in `apps/web` ([more](../../../docs/agents/code-editor.md#what-a-person-hears-who-does-not-see-the-page)) |
| The long walk with a strict company (#2403) | `walks/playwright.config.ts` | The local stack with real workspaces. It takes about an hour | `bun run test:walk strict-company` in `apps/web` ([more](../../../docs/security/doors-and-rules.md#the-long-walk)) |

The first two use the same ports (9100, 9101, 5180), so they never run at the same time: stop the stack
(`bun run cloud:down`) before the development-runner suite.

Every WEB, SPC, SAG and HND journey goes in the stack suite. This page is how.

## Running

```bash
bun install --frozen-lockfile
bunx playwright install --with-deps chromium firefox webkit   # once; WebKit on Linux needs the --with-deps packages
bun run --cwd apps/agent-console build   # once, 20 seconds: the pages of a Runtime, for studio/hosted.e2e.ts and studio/journey.e2e.ts
bun run cloud:dev            # optional, in another terminal: the suite reuses a running stack
bun run test:e2e:web                                   # starts the stack when it is not running
bun run test:e2e:web -- harness.e2e.ts                 # one file
bun run test:e2e:web -- --project=webkit --grep @smoke # one browser, one tag
bun run test:e2e:web:headed -- harness.e2e.ts          # watch it in Chromium
bunx playwright show-report apps/web/e2e/playwright-report
bun test apps/web/e2e/support apps/web/e2e/scripts infra/dev/__tests__   # the harness's own unit tests
```

The stack takes a few minutes to start the first time (images, migrations, seeds); with it
already running, the harness tests take under a minute in all three browsers. `bun run
cloud:reset --yes` goes back to the seeded state, and deleting `apps/web/e2e/.auth/` forces fresh
sign-ins. The stack runs in Docker on Linux, macOS or Windows with WSL 2, not in native Windows
PowerShell (docs/cloud/local-stack.md).

On failure each test keeps its trace, video and screenshot in `test-results/` and the HTML report
in `playwright-report/`; the stack's logs are in `infra/.data/logs/`. In CI the first try of a test has only the
screenshot, and its second try has the trace and the video, too: recording every try took a third of the time.

### The build for the tests

```bash
bun run cloud:dev --detach --web=tests   # the stack with this build, as at GitHub
bun run web:build:tests                  # the build alone: apps/web/dist-tests, then the frames site
bun run web:serve --tests                # serves it
```

Each test opens a browser that has nothing yet, and Vite's server then gives it some thousand modules, each as a file of
its own. `--web=tests` builds the same development version of the app into a few files once (under two minutes) and serves
them as `--web=dist` serves the production build, with the same headers and policy. On 1 January 2027, 21 tests took 203
seconds with it in place of 400, and a third of the work of the processor.

It is the development version (`import.meta.env.DEV` is true): the numbers and switches that the tests read in the page are
there. So it goes only into `dist-tests`, which no deployment takes, and it cannot be made for staging or production
(`build/guards.ts`). Its page says what it is in `<meta name="nexgile-build" content="tests">`. Three things in
`support/perf.ts` help a test to be right on all three:

- `isDevelopmentVersion(page)` is true on Vite's server and on this build. A budget of time does not count there.
- `moduleForPage(page, file)` is the address of a module that a test puts into the page itself. This build has only those that
  `build/test-modules.ts` names.
- Do not look for `/@vite/client` or for a path below `/src/` in a test: this build has neither.

While you change the app, use the normal `cloud:dev`: this build does not follow your changes.

### On a slow computer

```bash
NEXGILE_E2E_LATE_DRAWING=120 bun run test:e2e:web -- specs/specs-feature-rules.e2e.ts --project=chromium
```

Every page then draws 120 ms late what did not come from a press or a key, such as an answer of the server
(`packages/ui/src/lib/late-drawing.ts`). This is what a busy computer does, and it shows what a fast one hides: the page moves the
focus to a button that is still locked or not there yet, the focus is lost, and whoever works with the keyboard starts at
the top of the page again. Run a changed page once with it when its code moves the focus after an answer. A test that
measures time fails with it, and that says nothing.

### Over a slow line

```bash
NEXGILE_E2E_LATE_ANSWERS=900 bun run test:e2e:web -- studio/branches.e2e.ts --project=chromium
```

The answer to each question of a page then comes up to 900 ms later (`packages/ui/src/lib/late-answers.ts`). How much later hangs on its
address, so the answers of one page come in another order than on your computer, and in the same one in each run. It shows
what somebody meets who types, chooses or presses while a page still loads: a word that an answer throws away, a list in
which something else is chosen, a button that says too early that there is nothing. The same works for the tests of the Console
(`apps/agent-console/e2e`). A test that measures time fails with it, and so does one that says itself what an answer is and when it comes.

### With a wrong clock

```bash
NEXGILE_E2E_WRONG_CLOCK=120 bun run test:e2e:web -- studio/hosted.e2e.ts --project=chromium
NEXGILE_E2E_WRONG_CLOCK=-4320 bun run test:e2e:web -- studio/hosted.e2e.ts --project=chromium
```

The computer of the person is then two hours ahead, or three days behind (`packages/ui/src/lib/wrong-clock.ts`). Both are common: somebody
has set the hour by hand where the time zone was wrong, or the battery was empty. The server keeps the right time, and a page takes it from
there (`serverNow()` of `packages/ui/src/lib/server-clock.ts`) for everything that it counts or sends: "5 minutes ago", when it asks again,
and the last day of a key. The same works for the tests of the Console. A test that works out a day or a time with its own clock and types it into
the browser's own field is right all the same; one that stops the page's clock itself (`page.clock`) has that clock.

### With an input method

```bash
NEXGILE_E2E_INPUT_METHOD=1 bun run test:e2e:web -- studio/branches.e2e.ts --project=chromium
```

Every `fill` of a test is then written as people write Japanese, Chinese and Korean: the text stands in the field as a word that is not chosen yet, and
Enter chooses it (`packages/ui/src/lib/composed-typing.ts`). It shows a field that reads, sends or changes the half of a word. The same works for the tests
of the Console. Only Chromium can be told to do it. A test that counts each letter or each request for what is typed fails with it, and that says nothing.

### Every press once more

```bash
NEXGILE_E2E_PRESS_AGAIN=twice NEXGILE_E2E_PRESS_AGAIN_LOG=/tmp/again.jsonl bun run test:e2e:web -- studio/branches.e2e.ts --project=chromium
```

For the tests of Studio, and with `NEXGILE_E2E_PRESS_AGAIN_IN=all` for every test (`support/press-again.ts`). Every button that changes something is
pressed a second time by itself: with `twice` while the service still works on the first press, with `lost` after the answer to the first one got
lost, with `refused` after the service could not do it once (a 500; nothing was done). The person of the test
then has to get to the same end as without it, so the tests stay as they are. Each press is a line of the log: the route,
whether it was sent with a key, and what the second press did. `locked`, `gone` and `same key` are right. `another key` or
`no key` means that the service did it twice, or refused the second one: look whether the page then says the truth.
`meanwhile` is the state of the button a moment after the first press; where it is `locked`, nobody can press twice by mistake.
`says` is what the page told after the lost answer, and `saysThen` what it told after the second press was refused: nobody else was
there, so a page that blames somebody else is wrong.

With `refused` a line says more. `says` is what the page told new since the press: nothing there is a fault. `isKept`: a switch or a choice still shows what
was not saved. `gone`: the window closed although nothing was done. `lost`: what somebody had typed or chosen there and does not stand there any more.
`beside`: what an earlier press said and what still stands there; "Saved" beside a refusal says two things at once.
A second line with `stillSays`: the second press went well, and the page still says that it went wrong.

`NEXGILE_E2E_PRESS_AGAIN_WITH=forbidden,gone,off,busy` refuses with what may change for a person while the page is open: the right was taken away (403), the
thing was deleted (404), an administrator turned the part off (403 `feature_disabled`), or there were too many at once (429, for 20 seconds). `with` in the line
says which one. Of several each button gets one, the same in every run: put them in another order for the others. `says` has to tell the person which of these
it was; "Something went wrong" is a fault there.

The canvas saves by itself, so there only the answer gets lost and nothing is pressed again (`itself`). A switch, a checkbox and a
button that stays pressed are not pressed again either: they would be as they were before. The client asks by itself twice more where a request has a key or its
route is `repeatable`; with `lost` these get no answer either, as with a network that is away for some seconds. Requests that only ask
something are left alone.

A test that counts requests, or that holds or refuses an answer itself, can fail with it, and that says nothing.

### With every part on

```bash
NEXGILE_TEST_PARTS=cowork bun run test:e2e:web -- keyboard.e2e.ts tasks.e2e.ts --project=chromium
```

Each test turns on its own part and no other one, because that is how a part is delivered. An owner who turns on everything sees more: two parts that
want the same place, a page with one line more, a request that comes earlier than another one. So with `NEXGILE_TEST_PARTS=cowork` each switch
`cloud.…` that is delivered off is on for everybody while the run goes on (`support/parts.ts`), and off again after it. Do not start a
second run against the same stack meanwhile: the first one that ends turns the switches off for both.

A test that is about a part says first how it is without it. So each switch that the file of a test names, or a helper that it imports, is off for the
organisation of that test until the test turns it on. Nothing has to be written for that. But a test that says "there is no link to
this page" can find the link of another part: it asks `partsOn()` whether others are on, and then
looks for the part itself and not for the page, or it says which parts have to be off for it: `test.use({ partsOff: ['cloud.terminal_program'] })`.
Each night GitHub runs all of them this way, in ten parts (**Every part on**, [`docs/ci.md`](../../../docs/ci.md)); one of the parts here:
`NEXGILE_TEST_PARTS=cowork bun apps/web/e2e/scripts/stack-part.ts 3/10 --area=cowork --project=chromium`.

The tests of Studio have a word of their own, `all` ([new-parts.md](../../../docs/agents/new-parts.md#tests-with-every-part-on)).

### With the Claude engine

```bash
NEXGILE_DEV_ANTHROPIC=fake NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
NEXGILE_DEV_ANTHROPIC=fake NEXGILE_E2E_ENGINE=claude bun run test:e2e:web -- workstream-goal.e2e.ts tasks.e2e.ts --project=chromium
```

A workspace whose model is one of Anthropic runs the Claude program, every other one our own engine, and the tests of a workspace use a model of the second
kind. With this switch the connection that the helpers make (`addModelConnection`, `shareModels`) is one to Anthropic, and the same scripted model answers in
Anthropic's language (`apps/electron/e2e/support/anthropic-shape.ts`). The script of a test stays as it is: it reads `bash`, `read` and `write` with the arguments
of our engine, and its calls are translated. An organisation's shared connection (`shareModels`) has no address, so the runner asks `api.anthropic.com`:
with `NEXGILE_DEV_ANTHROPIC=fake` the stack's fake model answers in its place. Without that word such a connection has the address of the fake model, and a
connection with an address stays with our own engine, which then speaks Anthropic's language. A script that is about one engine only says so: `test.skip(WITH_CLAUDE, 'why')`.
The connection of our engine also hears, that of Anthropic does not, so a test that dictates needs a service for it or leaves the speaking out.

### Every page, with every part on and off

```bash
NEXGILE_WALK_LOG=1 NEXGILE_E2E_PICTURES=/tmp/pages bun run test:e2e:web -- every-page.e2e.ts --project=chromium
```

`every-page.e2e.ts` opens each page of Cowork, the settings and the account by its address, for an Owner and for a Viewer, at a desk and on a phone, with every part that
is delivered off on, and with all of them off. It reads the pages from the lists of the app, so a new one is looked at from its first day. Pages of one test alone:
`NEXGILE_WALK_ONLY='searches,settings git'`. With `NEXGILE_WALK_LOG` each finding is said at once, and the pictures are for your own eyes.

`full-pages.e2e.ts` opens the same pages in an organisation that is full: 40 people, 18 workspaces, 40 pieces of work, 67 findings, and names that are long, one word or in
another script. `support/full-org.ts` fills it in about ten seconds and says what it could not put in. A new list belongs in there too.

`inside-a-workspace.e2e.ts` does both inside an open workspace (the chat, the lists, its settings) and prints a long chat. It needs runner containers
(`NEXGILE_DEV_RUNNERS=provider`) and takes four minutes. `NEXGILE_WALK_ONLY='chat,skills'` looks at some of its pages alone.

`a-year-of-work.e2e.ts` opens a workspace that was used for a long time: 70 chats, a workstream with 90 threads and 270 entries in its chat. Nobody can type that in a test, so
`support/year-of-work.ts` writes it where the app keeps it, in the workspace's own container, which then starts anew. It needs runner containers too.

### Every page, when one question has no answer

```bash
NEXGILE_WALK_LOG=1 NEXGILE_WALK_ONLY='wiki,settings git' bun run test:e2e:web -- every-request.e2e.ts --project=chromium
```

`every-request.e2e.ts` opens the same pages (`support/every-place.ts`) in an organisation that has something of most kinds, and lets each thing that a page asks the platform
fail once. The page is as before then, or it says so and has a button that brings everything back. What a page may leave out without a word stands in the list `EXTRAS` of the
test, with the reason: a new page belongs there only for something that nobody misses, never for a list that looks empty when it could not be read.

### What stands out

```bash
NEXGILE_E2E_STANDS_OUT=/tmp/out.jsonl bun run test:e2e:web -- roles.e2e.ts --project=chromium
```

A page that does not scroll sideways can still have a field that is wider than its card (`support/stands-out.ts`). With this switch
each page looks at itself twice a second, in every state and width that the tests bring it to, and writes what it saw twice
in a row, once for each width: `over` (a field or a button reaches over the border of the box around it, `by` so many pixels), `text` (a text does) and
`on` (two things that can be pressed lie on each other). Look at each line in the app: a field that belongs over the border is no mistake.
It works in every browser, and it is not for the tests that measure a time.

### What jumps

```bash
NEXGILE_E2E_JUMPS=/tmp/jumps.jsonl NEXGILE_E2E_LATE_ANSWERS=900 bun run test:e2e:web -- studio/home.e2e.ts --project=chromium
```

An answer that comes late puts a line above what stands on the page already, and the button that somebody is about to press is
somewhere else (`@nexgile/ui/jumps`). With this switch each page of the web app and of the Console writes down what moved by 12 pixels or more
after it had stood in its place for 0.4 seconds: `what`, `from` where `to` where, how long it `stood` there, and what `came` or had `gone` just
before. What moves in the half second after a press is the answer to it and is left out. Chromium alone measures it.

### Whoever goes on writing

```bash
NEXGILE_E2E_WRITES_ON=/tmp/writes-on.jsonl bun run test:e2e:web -- studio/home.e2e.ts --project=chromium
```

Somebody presses "Save" and writes on in the next field. The page asks what holds now, and a form that puts itself back to that answer takes
the words of this moment away; on a fast computer nobody sees it (`@nexgile/ui/writes-on`). With this switch each page of the web app and of the
Console writes a letter into one of its fields while a change is on its way, and another one right after it, before the next answers come. Where
the letter is not there any more afterwards, a line of the file says so: the `request`, the `field`, and `how` it went (`back`: the field shows
something else, `new`: another field stands in its place, `gone`: there is none). Then the letter is taken away. `before` is a field into which
nobody wrote, and which showed for a moment what had stood there before the change. A field of a form that closes with the change is `gone`
rightly. The pages are slower and a form counts as changed for that moment, so tests may be red with it.

### Whoever opens a window again

```bash
NEXGILE_E2E_OPENS_AGAIN=/tmp/opens-again.jsonl bun run test:e2e:web -- studio/home.e2e.ts --project=chromium
```

Somebody saves in a window, sees that they forgot something, and opens it again at once. A page that knows only from its next answers what was
saved shows them the values of before, and sends these when they press "Save" (`@nexgile/ui/opens-again`). With this switch each page of the web app
and of the Console presses the button of a window once more as soon as the window is gone after a change, while the next answers are on their way,
and a line of the file says which `field` `shows` what stood there before, and what was `saved`. Then the second window is closed. A page is right when it takes
what it shows from the answer to the change, or opens the window when the next answer is there: the web app does the second one for every window
(`src/opens-later.ts`), and the Console with `useOpensLater`. A window for something new begins with its defaults again, which is right, and stands in the
file all the same. Tests may be red with it, because answers come later.

### Whoever opens the links first

```bash
NEXGILE_E2E_OPENED_FIRST=/tmp/opened-first.jsonl bun run test:e2e:web -- invitations.e2e.ts --project=chromium
```

The mail system of a company opens every link of an email before its person does: it asks for the address with `HEAD` and `GET`, and then opens the page in a
browser of its own, where the scripts of the page run and send what they send. Nobody is signed in there, and no button is pressed. With this switch each email
that a test reads has gone through such a program first (`@nexgile/ui/opened-first`), in the Console too, where it is every link that the bench gives. So the test
says by itself whether the person still gets there. A line of the file is one link: what the page `sent` by itself, where the browser was in the end and what it
`shows`, and the `further` links that stand on the page. Right is a page that sends nothing but a question, such as who an invitation is from: what a page does by
itself has happened without the person, and a link that works once is used up. The links take a few seconds each, so give the tests more time
(`--timeout 240000`).

### What is seen after a press

```bash
NEXGILE_E2E_SEEN_AFTER=/tmp/seen.jsonl bun run test:e2e:web -- studio/home.e2e.ts --project=chromium
```

A result that is written below its button can stand outside the window, and the person presses again. With this switch each press that changed
something compares the window before it with the window 1.5 seconds after its last answer (`support/seen-after.ts`), and is a line of the log. Look at
the lines whose `what` is `nothing` (nothing in the window is different) or `below` (all that is different stands below the button, so it is not seen
from the lower edge of the window; a test brings the button to the middle). `soon` says that the test went on at once, and that says nothing. The repair is mostly
`data-press-result` on the place of the result, in Studio `<SaidHere isResult>`: the page then brings it into the window by itself
(`@nexgile/ui/answer-in-sight`).

### The page opened anew

```bash
NEXGILE_E2E_OPENED_ANEW=/tmp/anew.jsonl bun run test:e2e:web -- cowork-searches.e2e.ts --project=chromium --timeout 240000
```

A page reads what it shows once, and after a change it has to say by itself what is different now: the count in the heading, the list beside, the button
that is not needed any more. With this switch a second tab opens the same address after each change that the server took, over HTTP or on the line of a
workspace, and after a turn of a chat, and a line of the log says what stands on only one of the two (`support/opened-anew.ts`): `here` on the page that was changed, `anew` on the
one that was opened after it. What to look for is a line with something under `anew`: the person sees it only after a reload. Most of these lines come
from the test itself: it has changed something behind the page, or answers in the place of the server (`page.route`), or the page keeps a filter or words that are
not saved yet and does not promise more. `moved` says that the page went on by itself meanwhile, and that says nothing. The same change on the same kind of page
is looked at twice in a run. Each look takes three to eight seconds, in which the test waits, so give the tests more time.

`NEXGILE_E2E_OPEN_BESIDE=/tmp/beside.jsonl` asks the other question: does a page that stands open follow what is done elsewhere? Then a second tab stands at
the same address since before the change, as a colleague has it. It is given twelve seconds, and after that it is compared with the page opened anew: `here` stands only
on the tab that stood open, `anew` only on the other, and `followed` says how many seconds it took. Many pages of settings read once on purpose; a chat, a workstream
and every page that says "by itself" have to follow. Both switches can be on in one run.

`NEXGILE_E2E_ASLEEP=1`, together with `NEXGILE_E2E_OPEN_BESIDE`, lets the computer of that second tab sleep while the change is made: its line is gone, and the server has forgotten
it when it comes back, as after a night. Nothing is sent once more then, so what is missing on the tab is something that the page has to ask for again by itself.

### Wider spaces, a contrast theme, and what is too pale

```bash
NEXGILE_E2E_WIDE_TEXT=/tmp/wide.jsonl NEXGILE_E2E_CONTRAST_THEME=/tmp/contrast.jsonl bun run test:e2e:web -- roles.e2e.ts --project=chromium
```

Some people set wider spaces between lines, letters and words, and nothing may get lost then (WCAG 1.4.12). With the first switch
(`@nexgile/ui/wide-text`) each page puts these spaces in once a second, measures, and takes them out before anything is drawn. What was right
before and is wrong with them, twice in a row, is a line of the file: `cut` (a box hides a part of its text), `short` (the same, and it ends in "…"),
`out` (a text reaches out of its button), `on` (two texts or two controls lie on each other) and `sideways` (the whole page scrolls sideways).
With the second one each page that a test leaves is looked at with a contrast theme of Windows, where the browser leaves out backgrounds and shadows
(`@nexgile/ui/high-contrast`), in the state to which the test has brought it. `NEXGILE_E2E_PALE_PARTS=/tmp/pale.jsonl` looks there in light and
in dark at what has no words and is too pale (`@nexgile/ui/pale-parts`). Each window that a test closes counts as one that it leaves, with all its
tabs; one that a test never closes is not looked at. All three work for the tests of the Console too
(`cd apps/agent-console && … bun run test:e2e budgets.e2e.ts --project=chromium`).

### A low window

```bash
NEXGILE_E2E_LOW_WINDOW=500 NEXGILE_E2E_LOW_WINDOW_LOG=/tmp/low.jsonl bun run test:e2e:web -- studio/releases.e2e.ts --project=chromium
```

Many office laptops have 1,366 x 768 pixels, and Windows draws them at 125 %: between the bars of the browser some 500 are left for the page. A
telephone on its side has 390. With the first switch (`@nexgile/ui/low-window`) no window of a test is higher than that, whatever the test asks for; its
width stays. A test that presses what nobody can reach then fails by itself. With the second one each page looks at itself once a second too, and what
it finds twice in a row is a line of the file: `out` (something to press or to fill in lies outside of the window and nothing scrolls there), `squeezed`
(of a part that scrolls less than 90 pixels are left), `bars` (what stays in its place takes more than half of the window) and `held` (a part beside the
page that stays is higher than the window, so its end comes only with the end of the page). Behind a window that is open nothing is looked at. It works for the tests of the Console too.

### Scroll bars that take room

```bash
NEXGILE_E2E_SCROLL_BARS=/tmp/bars.jsonl bun run test:e2e:web -- studio/releases.e2e.ts --project=chromium
```

On Windows, on Linux and on a Mac with a mouse a scroll bar takes 10 to 15 pixels of each box that scrolls. Playwright starts Chromium without them, so
no test and no picture has one by itself. With this switch Chromium has them (`@nexgile/ui/scroll-bars`), and each page looks at itself once a second. What it
finds twice in a row is a line of the file: `little` (a box has a bar that moves it by a few pixels, so there is nothing to scroll to), `strip` (a bar lies
across a box of a line or two, such as a row of tabs) and `sideways` (the whole page scrolls sideways). It works for the tests of the Console too.

### Too close together

```bash
NEXGILE_E2E_CLOSE_TARGETS=/tmp/close.jsonl bun run test:e2e:web -- specs/specs-knowledge-validity.e2e.ts --project=chromium
```

Whoever has an unsteady hand and aims at **Download** must not get **Remove** (WCAG 2.5.8). With this switch (`@nexgile/ui/close-targets`) each page looks at
itself once a second, and two things to press of which one is smaller than 24 pixels and closer to the other than the rule allows are a line of the file, when
they stand so twice in a row: `what`, `beside`, in which `place`, and how many pixels are `apart` from middle to middle. A link in a sentence is no finding.
Rows that may wrap are also found in the code (`apps/web/src/__tests__/rows-of-links.test.ts`); columns, and what depends on the letters, only here. It works
for the tests of the Console too.

### The letters of another computer

```bash
FONTCONFIG_FILE=$PWD/apps/web/e2e/support/other-letters.conf bun run test:e2e:web -- studio/releases.e2e.ts --project=chromium
```

The pages take the letters of the computer, and a machine for development often has Inter installed, which hardly any customer has. With this file the
browsers of a test on Linux see DejaVu Sans, the widest letters that a computer comes with: a word that breaks in its middle or is cut in them is wrong on
the machines of GitHub too. Windows and Android write narrower than Inter. What Windows does not have is the weight 500, and the
pages take the next one there (`@nexgile/ui/medium-weight`).

### An older Runtime

```bash
git worktree add --detach ../older <commit> && (cd ../older && bun install)
NEXGILE_E2E_RUNTIME_FROM=$PWD/../older bun run test:e2e:web -- studio/try.e2e.ts studio/whole-process.e2e.ts --project=chromium
```

A customer's Runtime is older than Studio nearly every day. With this switch each real Runtime that a test of Studio starts is the program of that
other folder, beside today's Studio. A test of something that came later than that commit fails then, and that is right: look at what the page says
there ([what it should say](../../../docs/agents/connect-studio.md#a-runtime-that-is-older-than-studio)).

### The files that a page gives

```bash
NEXGILE_E2E_KEEP_FILES=/tmp/files bun run test:e2e:web -- specs-tests.e2e.ts --project=chromium
```

Each file that somebody saves in a test stays in that folder, under the name that the browser gives it and below the title of its test
(`@nexgile/ui/keep-files`). The tests read such a file with the code that wrote it; from here Excel, LibreOffice or a reader of PDFs can open it.
On a machine without a language (`LANG` is empty, as in a container) put `LANG=C.UTF-8` before it, or Chromium calls each file whose name has an umlaut
`download`.

### What makes a person wait on a slow computer

```bash
NEXGILE_E2E_SLOW_KEYS=/tmp/keys.jsonl bun run test:e2e:web -- studio/units.e2e.ts -g @speed --project=chromium --workers=1 --timeout=300000
```

The tests with `@speed` measure how long a page takes until it is there. With this switch each page that a test leaves is used afterwards too:
Chromium is made four times slower, and each field, each list to choose from, each tick and each thing that opens gets a press or some letters
(`packages/ui/src/lib/slow-keys.ts`). A line says how many milliseconds went by until something was painted. Up to 200 nobody notices it, and
from 500 on people type without seeing what. Other programs beside it are measured too, so look again at what is slow, with one test alone.
What usually helps is `LookFor` (`@nexgile/ui/look-for`) for a field that finds something in a long list, and a component of its own for each
line of that list. It works for the tests of the Console too.

## Fixtures

Import `test` and `expect` from `support/fixtures.ts`, never from `@playwright/test`:

```ts
import { expect, test } from './support/fixtures.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
```

| Fixture | What it gives |
|---|---|
| `signInAs(page, email, returnTo = '/', { fresh })` | Signs a seeded person in (`infra/dev/seed/users.json`: `owner@acme.test`, `admin@acme.test`, `editor@acme.test`, `member@acme.test`, `viewer@acme.test`) through the development sign-in, without its page, and waits for `/api/v1/me`. The cookies serve the other tests of the run for 5 minutes (`.auth/<email>.json`), so an action that needs a recent sign-in works at the end of a long run too; `fresh: true` signs in again (a test that signs out uses it). It leaves the page for `about:blank` first and signs in without cookies, so it never ends the session of whoever was signed in before (a cached one other tests and workers use). Returns the person's `id` and `email`. |
| `signInNew(page, email)` | Signs in someone who is not seeded (`new-<hex>@example.test`) by typing the email on the provider page. |
| `org` | A fresh organisation for this test (`E2E <worker> <hex>`), owned by `owner@acme.test` (`test.use({ orgOwner: … })` for another owner), deleted when the test ends. Never write to the seeded Acme Dev. |
| `addMember(org, email, role)` | Invites the person as `role` and accepts in their own browser context; returns their `userId`. |
| `fakeGithub` | The stack's fake GitHub: `branches(repo)`, `pullRequests(repo)`, `openPullRequestsFrom(repo, branch)`, `reviewComments(repo, number)` (the comments beside its lines) and `pullRequestFiles(repo, number)` (GitHub's own `?head=<owner>:<branch>&state=open` and `/files` reads), `sendWebhook(event, payload, { repo })`, `mergePullRequest(repo, number)` (SPC-12's route). A test that uses it skips in the nightly run, where the stack talks to real GitHub. |
| `fakeModel` | The stack's fake model (`fake-model`, a fixed reply): `baseUrl`, `model`, `requests()` (this test's requests, from its `/_dev/requests` log, keys redacted). |
| `scriptedModel(respond)` | A model this test scripts with a function (`startFakeLlmServer`'s `respond`), reached through the stack's fake model as `model: 'scripted-<hex>'` at `baseUrl` (`stack.fakeLlmForRunner`, the address a runner reaches): an ordinary "OpenAI compatible" connection. `requests` and `close()`; removed when the test ends. |
| `consoleGuard` (automatic) | Fails the test on any `console.error`, uncaught exception or unhandled rejection of its page. `consoleGuard.allow(textOrRegExp)` for one the test expects. |
| `cspGuard` (automatic) | Fails the test on any Content-Security-Policy violation of a web app page (a `securitypolicyviolation` listener in every document, WEB-10), naming the directive, the blocked address and the script. `cspGuard.allow(textOrRegExp)` matches `"<directive> <blocked>"` for one the test causes on purpose. Violations inside an artifact frame are the frame's own policy at work and are only recorded (`cspGuard.seen`). |
| `requestGuard` (automatic) | Fails the test when its browser context requests an origin other than the web app, the frames origin, the development sign-in, the fake GitHub, the object store and the fake OAuth MCP server (and, nightly, GitHub's own pages). `requestGuard.allow(origin)` for one the test opens on purpose; `NEXGILE_E2E_ALLOWED_ORIGINS` adds some for a whole run. |

`support/stack.ts` has every address (`stack.web`, `stack.api`, `stack.fakeGithub`, …) from the
`NEXGILE_E2E_*_URL` variables with the stack's defaults; never write a port in a test.
`support/platform.ts`'s `platformClient(page.request)` is the typed platform client as the signed-in
person, for setting data up and checking it. `support/axe.ts`'s `expectNoSeriousViolations(page)`
runs axe with the desktop's tags and impacts (`apps/electron/quality/budgets.json`) under the app's
own policy: it needs neither `'unsafe-eval'` nor `bypassCSP` in any of the three browsers.
`support/waits.ts` has `holds` and `steady` (see "Flake policy").
`support/load.ts`'s `gotoReady(page, url, ready)` opens a page and loads it again (at most twice) when Chromium cut its
requests short with `net::ERR_NETWORK_CHANGED`: each runner container's Docker networks come and go on the machine,
and a development server sends the app as hundreds of modules. `support/workspace.ts`'s
`createSettledWorkspace(org, body)` makes a workspace that a test only needs to exist, and with runner containers
returns once it runs (or failed), so its own networks are made before a page loads.
Every page of the suite is also watched (`rescueCutLoads`): it loads again when a module of the app was cut short and the app did not
start, and when a read of its data was cut short and the page then says "Can't reach the server".
`support/load.ts`'s `loadUntilShown(page, load, ready, { guard })` is for a load that is not a `goto` (a click that opens a lazily loaded
page, a reload) and for pages whose own lazy modules may be cut: it loads again 2 s after a module was cut short rather
than at the end of the check's timeout, at most four times, and lets the console guard through the cut-short import;
`createReadyWorkspace` and `trustAndOpen` load the workspace page through it. In the Specs journeys,
`specs/support/specs-fixtures.ts`'s `openShown(page, team, url, ready)`, `reloadShown(page, team, ready)` and `openSpec`
load through it with the page's own console guard (the owner's or a member's), and `signInAs` loads the page it lands
on through `gotoReady`.
The Specs fixture `bigProject()` (`specs/support/big-project.ts`) builds a whole project as a team has it after some weeks (9 specs,
20 features in a tree, 22 work items in 3 phases, 40 knowledge files, 5 feedback themes, two people present) in some 13 s, so
that a new screen is tested full, not empty: `const shop = await bigProject()`. `specs/support/measure.ts` measures how crowded
a screen is, and `specs/specs-screen-measures.e2e.ts` holds every page of a project to its numbers
([docs/quality.md](../../../docs/quality.md)).
`support/runners.ts`'s `runnerContainers()` says whether the stack runs cloud workspaces in runner containers
(`NEXGILE_DEV_RUNNERS=provider`, the test process's value, else `infra/.env.local`'s): only then does a workspace made
through platform-api reach Running, so a test that needs one skips otherwise with `NEEDS_RUNNER_CONTAINERS`.
The stack jobs of `web-e2e.yml` have no runner containers. `web-e2e-workspaces.yml` runs the files with that word every night on a stack that has them,
so look there, and not at the run of a push, for whether such a test is green.
`support/gitlab.ts` (RUN-19) is the stack's fake GitLab (`bun run cloud:dev --gitlab=fake`, `stack.fakeGitlab`):
`fakeGitlabAnswers()` (its health check over HTTPS, trusting the fake's own certificate in `infra/.data/fake-gitlab/tls/`;
a test skips without it with `NEEDS_FAKE_GITLAB`), `fakeGitlabToken()` (its group token, read from
`infra/.data/fake-gitlab/token` and never printed) and `fakeGitlabMergeRequests(token)`. `gitlab-task.e2e.ts` (`@gitlab`)
needs it and runner containers; `specs/specs-gitlab-code.e2e.ts` (RPO-2.1) needs only the fake, and works in a folder of
its own in the fake's repository, so that it can run beside others.
`support/notifications.ts` (WEB-15) has `devNotify(org, email, type, data)`, one notification through platform-api's
development script (`apps/platform-api/scripts/dev-notify.ts`, PLT-12's `notify()` as a product calls it),
`freshOwner(label)` for `test.use({ orgOwner: freshOwner('…') })` (a new person each test, for journeys that change a
person's own settings), and Mailpit's messages by address (`mailTo`, `waitForMail`, `unsubscribeLinks`) at
`stack.mail`; neither the script nor Mailpit is on staging (`NEEDS_LOCAL_STACK`).
`support/budgets.ts` (CTL-1) has `budgetsOn(org)` and `seedSpend(org, uses)`: what people spent on models, made up through
`apps/platform-api/scripts/seed-spend.ts`, without a workspace. `seedPeople(org, 1_000)` makes made-up members
(`seed-people.ts`), for the pages of a large organisation.
`apps/platform-api/scripts/seed-reviews.ts` (PRQ-2) makes up what the automatic review did: reviews, findings, answers and cost of each
month, and what a limit left out, or `--repositories 1000` of them, without a model and a runner (`automatic-review.e2e.ts`).
`apps/platform-api/scripts/seed-approvals.ts` (PRQ-9) makes up rules that approve small pull requests, with up to 1,000 entries of what they did
(`approval-rules.e2e.ts`). Its test marked `@slow` asks no made-up rows: agents in real workspaces review, a rule approves at the made-up GitHub.
`apps/platform-api/scripts/seed-public-code.ts` (SCN-7) makes up checks of new code against public code, with or without something that was found
(`cowork-public-code.e2e.ts`).
`apps/platform-api/scripts/seed-attack-tests.ts` (SCN-6) makes up targets, runs, requests and holes of attack tests, up to some thousands
(`cowork-attack-tests.e2e.ts`).
`support/error-tracker-web.ts` (OPS-07) is `startErrorTrackerWeb()`: a fake error tracker that logs every request,
and a Vite dev server of the web app on `localhost:<free port>` whose build names it in
`NEXGILE_WEB_PUBLIC_SENTRY_DSN` (the stack's build has none, so its reporter never loads), with a cache folder of its
own; `privacy.e2e.ts`'s consent case uses it, and `envelopeItemTypes` reads what the tracker got.

## Conventions for a new journey

- **One file per journey**, `<area>.e2e.ts` in this folder (`auth.e2e.ts`, `connect-repository.e2e.ts`,
  `tasks.e2e.ts`, …); the Specs editor's go under `specs/`. A file never imports from another
  journey's file; a helper several journeys need goes in `support/`.
- **Data only through fixtures and the platform client**, in the test's own `org`. Never through
  the database, never in Acme Dev, never shared between tests: three workers run at once in CI.
- **Selectors by role and accessible name** (`getByRole('button', { name: 'Connect repository' })`);
  `data-testid` only where no role fits. User-visible text comes from `en.json`, so a test that names
  a string names the English one.
- **Every journey ends with an axe scan** of its last screen: `await expectNoSeriousViolations(page)`.
- **Under 60 s per test on CI**, or tag it `@slow`. A test that has to wait for a cloud task to finish
  scripts the model with `scriptedModel` so the task is quick.
- **Several people:** sign each one in their own browser context (`browser.newContext()` and
  `signInAs(otherPage, email)`), as `addMember` does.
- **The development provider's page:** when a journey goes through it by hand (the web app's
  sign-in button, a reauth, "Use another account"), wait for it with `atProvider(page)` and press
  its buttons with `pressOnProvider(page, button)` from `support/people.ts`: Firefox sometimes
  delivers the first press after the app sent the tab there as a mouseup alone, and the helper
  presses again. `signInAs` and `signInNew` already do, and wait for the landing page's heading.
- **Strings and checks of WEB-03's journeys** are in `support/session-checks.ts`: `en(key, values)`,
  `recordUnsafeApiCalls` with `expectCsrfOnEveryCall` (replays a call without `X-CSRF-Token` and
  expects 403 `csrf_invalid`), and `browserStorageText`.
- **The app's opener policy** (`Cross-Origin-Opener-Policy: same-origin-allow-popups` on every app
  page, WEB-10) moves a tab to a new browsing context group, which two browser drivers handle badly.
  In WebKit, one navigation that leaves the app, passes the provider on `127.0.0.1` and lands back
  on the app (a signed-in `page.goto('/api/v1/auth/sign-in?…')`) ends the test with a bare
  "Assertion error": follow such redirects with `page.request.get(url, { maxRedirects: 0 })`, as
  `auth.e2e.ts` does. In Firefox, a navigation to an app page often never reports `load` although
  the page has loaded (25 to 28 of 100 fresh tabs on the built app, 0 without the header), so both
  configs start Firefox with its own handling of the header off (`support/firefox.ts`: 0 of 160
  with the header sent). Do not remove the header from the app or the servers for a test.
- **Causing a policy violation on purpose:** WebKit runs `page.evaluate` outside the page's policy,
  so a `fetch` from there is sent and reports nothing. Put an element in the page instead (a frame
  of another site is refused by `frame-src`), as `harness.e2e.ts` does.
- **A `page.route(…, { times: 1 })` set after a page has loaded** can be used up by that page's
  own late request: wait for the page's data first (as the reauth test waits for the sessions list).

A dummy journey, as a second developer should be able to add it with nothing else changed:

```ts
// apps/web/e2e/example.e2e.ts
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'

test('an editor sees the organisation they were added to', async ({ browser, org, addMember, signInAs }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  const page = await (await browser.newContext()).newPage()
  await signInAs(page, 'editor@acme.test', `/o/${org.slug}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expectNoSeriousViolations(page)
})
```

## Tags

Put tags in the test's title (`test('… @slow', …)`) or its `tag` option.

| Tag | Meaning |
|---|---|
| `@smoke` | Runs first in CI and fails the job fast; the harness tests (`harness.e2e.ts`) are `@smoke`. |
| `@nightly` | Needs real GitHub or a real model: runs only in the nightly job. |
| `@slow` | Allowed to take more than 60 s. |
| `@phase4` | SPC-18's Phase 4 acceptance journey (`specs/phase4-journey.e2e.ts`, [docs/specs/phase-4-acceptance.md](../../../docs/specs/phase-4-acceptance.md)): needs runner containers (the runner image and `NEXGILE_DEV_RUNNERS=provider`) and skips without them, saying so; not nightly. Its own CI job waits for a workflow change (see that page). |
| `@quarantine` | Flaky; kept out of both jobs until fixed (see below), always with the issue link in the title. |
| `@perf` | A runtime budget measured in the page (for example WEB-18's audit paging: each page within 300 ms of its answer; SPC-03's editor targets in `specs/specs-editor-perf.e2e.ts`, SPC-16's 500-spec project home and SPC-11's roadmap scroll, whose journeys also run in the stack jobs and only log their numbers there). CI runs them in Chromium in the `speed` jobs, one at a time against the built app (`--web=dist`), and keeps them out of the stack jobs, which open the development version of the app. Locally, run them against `cloud:dev --web=dist`. |
| `@speed` | A test that also holds the page to a time ("1,000 entries are there within a second"). It runs in the stack jobs with all others, where three tests share the machine and the budget does not count, and once more in the `speed` jobs, where it does. Write the budget as `if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)` (`support/perf.ts`) and the numbers into an annotation. `scripts/__tests__/speed-tests.test.ts` fails for a test with such a budget and without the tag: its budget would count nowhere. |
| `@security` | WEB-10's browser checks (`security/`): the headers and fonts, the session cookie, browser storage and sign-out, and the attacker page (`security/attacker-server.ts`, another origin of the same site) trying a form post, a `no-cors` fetch, a WebSocket, a read and a frame. CI runs them in their own job against the built app (`--web=dist`), not in the main stack step. |

## Flake policy

- CI retries a failed test once. A test that passes only on its retry is **flaky**: the job summary
  lists it (`scripts/flaky-summary.ts` reads the JUnit files).
- A test flaky three times in seven days is tagged `@quarantine` with a link to its issue
  (`test('… @quarantine #612', …)`) and leaves the required job until fixed.
- **Targets:** fewer than 2% of test runs flaky over any seven days, and at most 5 tests in
  `@quarantine` at once. The summary prints both; crossing either means no new journey lands until
  the suite is back under.
- **No fixed waits:** ESLint refuses `waitForTimeout` anywhere in `apps/web/e2e`. Wait for what you
  expect (`await expect(locator).toBeVisible()`, `expect.poll`, `page.waitForResponse`,
  `page.waitForFunction`). For something that must not happen, `holds(read, expected, ms)` reads it
  over the window and fails at the first change; for a value you cannot know in advance,
  `steady(read, ms)` returns it once it has settled (`support/waits.ts`).

## Continuous integration

Cloud CI (`.github/workflows/cloud-ci.yml`) calls `.github/workflows/web-e2e.yml` on every push to `main` and on every
pull request that touches the web app, the shared packages it is built from, platform-api, the runner, `infra/` or the
stack scripts. It is OPS-03's deploy gate. On `ubuntu-latest`, in parallel jobs: `dev-runner` runs the
development-runner suite in the three browsers; `stack` runs once per browser and sixteenth of the suite
(`scripts/stack-part.ts <n>/16 --project=<browser>`, 48 jobs, the files shared out by the time they take): `cloud:dev --detach --web=tests`, the `@smoke` tests, then the rest
without `@nightly`, `@quarantine` and `@security`. The suite has about 4,080 tests in each browser (1 January 2027), and a
job has two hours. It runs three tests at a time on the [build for the tests](#the-build-for-the-tests) and records a
video and a trace only of a second try; the error of a failed test stands in the log of the job at once. Each job then scans its reports, traces and stack logs for the job's
secret values (`scripts/scan-logs-for-secrets.ts`: as written, base64 and URL-encoded, inside traces and the
report's zip too) and uploads them only when none is found (`web-e2e-dev-runner-<attempt>`,
`web-e2e-stack-<browser>-<shard>-<attempt>`), kept 14 days, with the flaky summary in the job summary. To run one
job's share locally: `bun apps/web/e2e/scripts/stack-part.ts 2/16 --project=firefox`. `scripts/long-files.json` has the seconds of the long files in Chromium, Firefox and WebKit; one that got longer or shorter only makes the jobs less even. On a pull request a newer push cancels the older run; on `main` a run is never
cancelled, and the newest push waits for the running one (a cancelling run on `main` never
finished while several people pushed).

The same workflow's `security` job (WEB-10) runs beside it: `cloud:dev --detach --web=dist` (the
built app with the headers production gets), the `@security` tests in the three browsers, then
ZAP's baseline scan of the sign-in page (`ghcr.io/zaproxy/zaproxy:2.17.1`, pinned by digest) and
`apps/web/security/check-zap.ts`, which fails on a Medium or High alert that
`apps/web/security/zap-accepted.json` does not accept (each accepted alert has a reason and a date at
most 90 days ahead). The ZAP report is uploaded with the job's results, kept 30 days.

The five `speed` jobs run the budgets of time (`@perf` and `@speed`) in Chromium on the built app, one test at a time.
Until 1 January 2027 they were a step of `security`, behind its tests, so nobody saw a budget while one of those was red.

### Nightly run

`.github/workflows/web-e2e-nightly.yml` runs at 02:00 UTC (and by hand, `workflow_dispatch`)
with `cloud:dev --github=app --llm=real` and runs the `@nightly` and `@smoke` tests
(`NEXGILE_E2E_NIGHTLY=1`; tests on the fake GitHub skip). Afterwards
`scripts/nightly-cleanup.ts` closes the pull requests and deletes the branches the run made in
the test repository (`nexgile/thread-*` since the run's start) and fails if any is left. It
needs these repository Actions secrets, set by the repository owner:

| Secret | What |
|---|---|
| `NEXGILE_E2E_GITHUB_APP_ID`, `NEXGILE_E2E_GITHUB_APP_SLUG`, `NEXGILE_E2E_GITHUB_APP_CLIENT_ID`, `NEXGILE_E2E_GITHUB_APP_CLIENT_SECRET` | The test GitHub App (docs/cloud/local-stack.md, "Test GitHub App") |
| `NEXGILE_E2E_GITHUB_APP_PRIVATE_KEY` | The App's private key, the `.pem` file's text |
| `NEXGILE_E2E_GITHUB_WEBHOOK_SECRET` | The App's webhook secret |
| `NEXGILE_E2E_WEBHOOK_PROXY_URL` | The smee.io channel the App's webhook URL points at (GitHub cannot reach a CI runner) |
| `NEXGILE_E2E_GITHUB_REPO` | `owner/name` of a throwaway repository in a test organisation, with the App installed |
| `NEXGILE_E2E_MODEL_PROVIDER`, `NEXGILE_E2E_MODEL_API_KEY` | A low-cost model for the journeys that run a real task |

Until every one is set (#580), the run's `secrets` job names the missing ones in a notice and the run waits: the
`nightly` job is skipped and the run is not red for an owner item. Its cost is recorded here after its first week.

The golden journey's `@nightly` tests on the fake GitHub (`golden-journey.nightly.e2e.ts`, WEB-05) skip in that job
and run on the local stack with runner containers and a real model key, which the shell gives and nothing writes down:

```bash
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach --web=dist
NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_PROVIDER=deepseek NEXGILE_E2E_MODEL_API_KEY="$DEEPSEEK_API_KEY" \
  bun run test:e2e:web -- golden-journey.nightly.e2e.ts --project=chromium
```

Without the key they skip. Each run makes its own organisation and repository on the fake and deletes them.

`cowork-databases-real.nightly.e2e.ts` runs the same way (two minutes and about 5 cents with DeepSeek): the model asks a made-up shop's
database, where one row tries to give it orders. `screen-real.nightly.e2e.ts` runs the same way (a minute and about 2 cents with DeepSeek): the model looks at a desktop program on
the workspace's screen, repairs the wrong label it finds there and shows a film of it.

`money-real.nightly.e2e.ts` runs the same way (eight minutes and a few cents with DeepSeek): a chat with tools, a helper agent, a summary, a second chat and a
stopped answer, each held against what the provider says that it counted, and a budget of one dollar that ends at one dollar. Prices are entered a hundred times as
high, so that one call too few or too many is seen. Change no file of the platform while it runs: a restart breaks connections, and the page then logs errors.

`guides-alone.nightly.e2e.ts` runs the same way, without a runner (three minutes and about 12 cents with DeepSeek): the model has ten wishes of a person, the
guides of `docs/cloud` and the page as a screen reader has it, and nothing else. A program looks afterwards whether what was wished for is there. Where a guide
and the page do not agree, it writes that down, and the run prints it. `WISH=budget,role` tries some of them, `STEPS=1` prints each step.

`docker-real.nightly.e2e.ts` also runs the same way (about two minutes and two cents with DeepSeek): the model repairs a function
whose test needs PostgreSQL, which it starts with `docker` in the workspace. The test then runs the repaired function with other
values. The workspace needs an image of PostgreSQL that it can pull.

`page-edits-real.nightly.e2e.ts` also runs the same way: twenty changes by hand on the page of a made-up shop, in four kinds of
projects, which the model writes into the code. At least 18 must be the same on the page afterwards. It prints its calls and tokens.

## The idea-to-code eval

The suites above say whether each part works. This run says how good the whole product is: it takes one idea through
requirements, design, tasks, work items, one cloud run for each item and merged pull requests, with a real model and
nobody helping, and scores the result.

```bash
bun run runner:image                       # once, and after a change to code the runner runs (packages/, apps/cloud-runner)
export DEEPSEEK_API_KEY=…                  # or NEXGILE_E2E_MODEL_PROVIDER and NEXGILE_E2E_MODEL_API_KEY
bun run eval:journey                       # starts the local stack when it is not up; 6 to 10 minutes and about $0.30 with DeepSeek
```

It needs Docker and nothing else: GitHub is the stack's fake, and staging is never touched. The model's key goes to the
test process alone. The web app is the last build (`--web=dist`), so run `bun run build` in `apps/web` after a change to it.

`specs/idea-to-code.nightly.e2e.ts` goes through the app as a person new to it would, pressing only what the screens
offer. What it had to work out or do twice is a detour of the run. On the way it keeps every screen at a desktop and a
phone size, and three things judge the run (`specs/support/journey/idea-to-code.rubric.md`, 100 points, pass at 75):

- **Checks**: EARS and placeholders, every criterion in a task, the repository's own tests and the scenario's hidden
  acceptance tests on the merged code (in a container with no network), axe, sideways scrolling, cut text, small targets.
- **A judge model**: whether each fact of the idea is in the criteria, and whether what it left open was asked.
- **A reviewer model** that sees each screen for the first time: it gets the pictures and what the person wants, says what
  it would press and what is wrong. A problem counts only when it quotes text that is on the page.

The report is in `reports/idea-to-code/<run>/report.md` (git-ignored) with the documents, the finished repository (its
code with a `.fixture` suffix, so this repository's tests and type check leave it alone) and the screens beside it, and
`reports/idea-to-code/history.jsonl` has a line for each run. The loop is:

1. Run it. The report starts with what was lost and gained since the scenario's baseline.
2. Fix the biggest loss: the stage that stopped first, then failing acceptance tests, then the reviewer's blockers and
   majors. Look at the picture before believing the reviewer: it is a model, and it is wrong at times.
3. Run it again, and keep a better score with `bun run eval:journey --baseline` (commit `baseline.json`).

One run is one sample: a model's scores move by a few points from run to run, so read a small change twice. The scenarios
are in `infra/dev/fixtures/journeys/`; its README says how to add one. Without a model's key the test skips, so it stays
out of `bun run test:e2e:web`; the nightly job's stack talks to the real GitHub, where it skips too.

## Against staging

With `E2E_STORAGE_STATE_DIR` set (OPS-03's staging run) no stack is started: `signInAs` adds the
cookies of `<dir>/<part of the email before @>.json` (written by OPS-03's sign-in script),
`signInNew` refuses, and `org` keeps the organisations it made and logs their ids.
