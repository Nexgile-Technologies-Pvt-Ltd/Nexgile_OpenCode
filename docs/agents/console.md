# The Console

The Console is the web page of the Runtime: people sign in there, choose an area and see what their roles allow. The Runtime serves it at its own address (`address` in the [settings](runtime.md#settings)), so there is nothing else to install, and it loads nothing from another host. It works in the [supported browsers](../cloud/supported-browsers.md), in English and German. Whoever only talks with agents, sends forms and looks at their own cases has [pages of their own](work.md) at `/work`.

`apps/agent-console` holds its code: React, Tailwind and the design tokens of `packages/ui`. It is built into `apps/agent-console/dist`, which the Runtime reads once when it starts. Without that folder the Runtime works and its log says `no_console`. The files of other versions, for which a page asks during or after an update, come from the object store (`console-builds.ts`).

```sh
bun run agents:dev --detach                      # the whole stack; open http://127.0.0.1:5182 and pick a person
cd apps/agent-console
bun run build                                    # fails when a start needs more than 200 KB, or the page for employees more than 250 KB, compressed
bun run test                                     # units
TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:<port>/postgres bun run test:e2e --project=chromium   # the built Console on the real Runtime
```

`bun run test:by-ear` tests it with a [real screen reader](#listening-to-it).

## What it does by itself

| When | Then |
| --- | --- |
| Nobody is signed in | A page with **Sign in**. After it, the person is at the address that they opened, such as that of a link in an email, also when the first try [took too long](runtime.md#signing-in) |
| A mail program took the full stop or the bracket after a link into it, or a chat has added something behind the id | The entry opens all the same: an id is read without such signs, and in capital letters too. When a part of the address of a list is missing, the page says so |
| Somebody opens an address that a colleague sent them, and their role does not show the page | The page says for which roles it is, which ones they have in the area, and whom to ask. Where only a part of a page is not for them, it says the roles for that part. When there is no such thing, or they may not know of it, the page says only that, and as whom they are signed in, because some people have two accounts. Whoever works on the pages for employees reads nothing of the other pages and their roles (`src/shell/OtherRole.tsx`, `src/ui/AsWhom.tsx`) |
| Somebody may open pages of more than one kind | The list of pages has headings: **Work** for every day, **Knowledge and files** for what the agents know, **Set up** for what an administrator changes seldom. Whoever sees the pages of one kind only sees no heading |
| Somebody has a role in more than twelve areas | The choice of the area opens a list with a search by name or id and **Where you were last**, the last five of this browser. Whoever opens the Console without an area for the first time gets the same list as a page. Up to twelve, it is a plain choice (`src/shell/AreaChoice.tsx`) |
| Somebody has a role in more than one area, and something waits for them in another one than the one that is open | Beside the choice of the area stands **2 wait in other areas**: which areas, how much in each, and the way to the inbox there. The inbox and the cases of an employee name them too, so nobody reads **Nothing waits for you** and goes home. It counts approvals and questions that are theirs to answer, and for the role `operator` the results that nobody knows, up to 100 in each area. It asks every 30 seconds, and with more than twelve areas every two minutes (`GET /api/v1/me/waiting`, `src/shell/OtherAreas.tsx`) |
| Somebody takes the last role in an area away from them while they have it open | Within a minute, or at the next step: **You have no role in Finance any more**, whom to ask, and their other areas to go on with. After a reload, or from a link, the same address says only **There is no such area, or you have no role in it**: it tells nobody which areas there are |
| They choose another area | The same page is open there. Where they have none, because its part is off or their role there is another one, it is the first page of that area (`pageIn` in `src/shell/areas.ts`) |
| Two areas have the same name | The id of each stands behind its name, in every list and in the title of the tab |
| The window is narrower than 768 pixels, as on a phone, or than 1,536 in a browser that writes all letters twice as large | The pages of the area stand behind the button **All pages**, beside the name of the page that is open. So each page begins at its top |
| The person goes back to a list with the button of the browser | It is at the place where they were, and the keyboard is at the link through which they went |
| Somebody is on a later page of a list, and others have meanwhile decided or deleted what stood there | The page says that nothing is on it, and leads to the beginning of the list. It says nothing about the whole list, such as that nothing waits |
| The session ends while a page is open | A dialog. The person signs in in another tab, and the page goes on with what was written into it. When it is another person, it starts anew |
| The Runtime does not answer | After 2 seconds, a notice since when: what is over sooner moves no page. What is shown stays, with its age. The page asks again after 1 second, then more and more seldom up to 15 seconds, and at once when the person comes back to the tab |
| Something in the network of the company answers in place of the Runtime, such as its own sign-in or a filter (a page of HTML with a status below 500, or the way to another address) | The notice says that, and has a link that opens the same page in another tab. After a sign-in there this page goes on by itself. Nothing says that the person may not do it, or that something is gone. The window for visitors says that there is no connection, and never that a conversation is deleted (`isFromBetween` in `src/api/client.ts`) |
| Nobody has touched an open page for ten minutes, as on a screen that is left on overnight | It still shows what is new, and asks for it every 30 seconds at most, where it asks every 1.5 to 10 seconds while somebody is there. With the first movement of the mouse, or a key, it asks at once (`@nexgile/ui/last-use`) |
| The Runtime makes a mistake while it looks for what a page shows (an answer from 500 on) | One sentence with the number under which its log has more, and **Try again**, which asks for everything on the page that failed. When a part of the page is away and has no sentence of its own, the page says above that a part is missing. The page asks again by itself after 30 seconds too, also for what it asks for once an hour otherwise. Where somebody fills in a form, the form stays |
| No answer comes to a click that changes something | The page says that nobody knows whether it was done, asks the Runtime, and says it as soon as it knows. What was written stays until it was done ([how a new button does it](#a-new-button-that-changes-something)) |
| Somebody sends something, such as a yes, and goes on to another page before the answer comes | They stay where they went. When it was not done, or no answer came, a notice says so over that page: on which page they sent it, why it was not done, and the way back. It stays until they close it or go back (`src/state/left-behind.ts`) |
| Somebody presses a button and types on in another field before the answer comes | The keyboard stays in that field, also where the page would bring it to what came of the press (`installFocusWhileTyping` in `@nexgile/ui/focus-soon`) |
| The Runtime refuses a field a moment after the press, such as a name that is taken | The keyboard goes to that field and its sentence comes into the window, or is read out where the keyboard stands in it already (`installRefusedField` in `@nexgile/ui/refused-field`). The field needs `aria-invalid` and the id of the sentence in `aria-describedby` |
| Somebody types a 31 February, or a day without its year, and saves | Nothing is sent. The field says what it needs: for the browser such a day is an empty field, and a secret would never end (`installHalfDates` in `@nexgile/ui/half-dates`). What is saved without a form around the field asks `saysHalfDate` first |
| **Sign out** gets no answer | A notice that it is not known whether the person is signed out, and not to leave the computer to others yet |
| **Sign out**, with more than one tab open, and then the button Back | Every tab goes to the first page, and Back shows nothing of what was there. Only a tab in which something is not saved asks first. When the person stays there, it says within a minute that they are signed out |
| Somebody else signs in at the same computer, after a sign-out or after a session that ended by itself | They begin anew: the names of files that were half sent, the last areas and what was typed into a search are gone, also behind the button Back. The language of the computer stays. Nothing that the Runtime answers about your work is written to the disk of the computer, pictures included. The browser does not offer them either what was typed into a field (`installFieldHistory` in `@nexgile/ui/field-history`). It does keep the addresses of the pages, with the words of a search in them, and downloaded files: only a guest window of the browser forgets those |
| A session ends by itself while a page is open | **You are signed out** stands on an empty page: whoever passes by sees nothing of what stood there. After the sign-in in another tab everything is there again, also what was being written |
| Conversations stand open in many tabs, and the way to the Runtime speaks only HTTP/1.1 | Each tab opens. A browser has six lines to such a server, for all its tabs together, so a conversation in a tab that nobody sees gives its line back after three seconds. In front again, it shows at once what has come |
| Something was done, or the page changes by itself, and the person does not see it | The screen reader reads out one sentence about it, once, after the place where the keyboard is then. It is not said again because time goes by or the language changes |
| Another version of the Runtime answers | A notice with **Load again**. Nothing is loaded anew without a click. The answers of the Runtime to a signed-in caller have their build in the header `x-runtime-build` |
| The database came back from a backup | Over every page of an area whose actions wait: since when, what waits, and for the role `operator` the way to [open the area](restore.md#what-an-operator-does) (`src/shell/AfterRestore.tsx`) |
| The browser forbids storage | The language and the last area last as long as the tab |
| The browser translates the page, for somebody who reads neither English nor German | The page goes on working, and what changes on it is translated again (`@nexgile/ui/translated-page`). What the person writes is not translated, and neither is what they copy or type as it stands there: a command, a key, the name of a field, the name of an account |
| Somebody pastes a text that is longer than its field | What fits stands in the field, and a notice says how many characters were left out |
| Somebody pastes two lines or cells into a field of one line | They stay two words, with a blank between them |
| Somebody pastes a name or a search out of a chat, a web page or a PDF, and signs that nobody sees come along | They are left out of every field of one line (`@nexgile/ui/one-line-paste`). What a language or a joined emoji needs stays: a name in Persian or Hindi is written as it was |
| Somebody pastes a key with what stood around it: a blank, quotation marks, `Bearer`, or `NAME=` out of a file of settings | The key goes in alone, and a notice under the field says what was left out, because nobody sees it behind the dots (`@nexgile/ui/pasted-key`). A file of several lines, such as the key of a certificate, goes in as it is |
| Somebody pastes an address in brackets or with the full stop of its sentence, or a colleague as a mail program copies them, `Fischer, Lena <lena@shop.test>` | The field takes the address. A list of recipients takes several of them (`src/alerts/addresses.ts`) |
| Somebody types a name into a search without its accents, as `muller` or `strasse`, or the name comes from a program that writes "ü" as two signs, as a Mac does with names of files | The search finds Müller and Straße all the same, in lists of the browser and in those that the Runtime searches (`lookedFor` of `@nexgile/agent-spec/signs`). Only the search for a case by the beginning of its key wants the accents |
| Somebody turns the wheel of the mouse while the pointer stands on the number that they have just written | The page moves, and the number stays |
| Somebody writes an amount of money as 1.500 or 1,500: fifteen hundred to one person, and one and a half to another | The form asks again, and nothing is sent. With two or four digits behind the sign, or with none, it is clear. The price of a model is the exception: it is for a million tokens, so 1.500 is one and a half |
| A list changes by itself in the last third of a second before a press: a line comes in above, a colleague takes one away, a button becomes another one | The press does nothing, because it meant what stood there before. The next one presses what stands there now |
| A file is dragged onto the page and falls beside the field that takes it | Nothing happens, and what was written stays. In a conversation and in a knowledge base it may fall anywhere on the page |

The address says which area and which page are open, `<address>/areas/<area>/<page>`, so each tab can have another area. The title of the tab names what is open first: a page gives `Page` the name as `open`, also the name of its part when it has several. For somebody with several areas the title names the area too, so two tabs with the inbox of two areas are not called the same. Only the language and the last area are kept in the browser. A language that somebody has chosen also stands in the cookie `nexgile_console_language`, so that the few pages of the Runtime itself, such as the one on which an account is connected, speak it too. The page shows what a person's roles allow; what they may do, the Runtime decides with each request.

### Browsers

| Who | Browser |
| --- | --- |
| Employees and administrators, on the pages of the Console | Chrome or Edge 113, Firefox 125, Safari 16.4, or a newer version. Each of these was tried with every page |
| People without an account, in [the window on a website](public-agents.md#on-your-website) and on the page with a link | Chrome or Edge 113, Firefox 112, Safari 16.4, or a newer version |

- **Whoever has an older one reads so**, in English and German, and no empty page: at once when the browser runs our code (`src/older-browser.ts` says what it has to know; only a browser of before the summer of 2024 loads it), and after 15 seconds when it does not even understand it. The same sentence comes when the files do not arrive.
- **On a website** an older browser shows no button, and its console says why. The website itself stays as it is.
- **A browser that does not allow everything**, as some companies set it up: cookies are needed, because without them nobody can sign in, and the sign-in says so. Everything else may be forbidden: the store of the browser, the clipboard, second windows, notifications. Every page works without, and what could not be copied is marked, so that the person copies it.
- **What is only a small function** of a newer browser, such as `Map.groupBy`, is filled in by `@nexgile/ui/older-browsers`. When a page needs another one, add it there: the build stops at what it knows to be too new (`scripts/older-browsers.ts`). When it needs more than that, such as a new kind of style, the page has to work without it, or the table above changes, with the two documents (`src/index.html`, `src/talk.html`) and `src/older-browser.ts`.
- **To try an older one:** every browser test also runs in an older Chromium. Each image of Playwright holds the one of its time, and version 1.33 has Chromium 113:

  ```sh
  id=$(docker create mcr.microsoft.com/playwright:v1.33.0-jammy) && docker cp $id:/ms-playwright/chromium-1060 /tmp/ && docker rm $id
  NEXGILE_E2E_CHROMIUM=/tmp/chromium-1060/chrome-linux/chrome bun run test:e2e --project=chromium
  ```

### The first day of an area

As long as no release is active in an area, its first page begins with **What comes first** (`src/pages/FirstSteps.tsx`). It names the three things that an agent needs before it can work there, says of each whether it is there, and leads whoever may do it to the page for it. Everybody else reads who does it.

| What | It is there when | Who does it |
| --- | --- | --- |
| Somebody who installs agents | somebody has the role `operator` in the area. Whoever gets it through a group counts from the first sign-in | An administrator, on the page [People and keys](#people-and-keys) |
| A model | a role such as `main` has one | An administrator on the page [Models](#models), in an area with the parts `models` and `settings`. Elsewhere the [settings file](runtime.md) names it |
| A release that is active | the list goes away | An operator, on the page [Releases](#releases), from a file or from Studio |

`GET /api/v1/areas/<area>` says the same under `firstSteps`, and leaves it out once a release is active. Which connections an agent needs depends on its release, so [the page of the release](#releases) says that.

### Short tours

The first time somebody opens Knowledge bases, Cost, Quality or the pages for employees, a card offers to show the page in a few steps. It comes once, and stands under **Help** at the top of the page afterwards ([Short tours](tours.md)). An area has them with the switch `tours`.

## Runs

The page **Runs** (`areas/<area>/runs`) lists the runs of the area, the newest first (for somebody who has only a role that a package names, the runs in their own name, and the page says so): the case, its state, whom or what it waits for, when it began and what its models cost. Beside a person this can be an event of another system, a time, or an action worker that does not take its call, with the time at which the wait ends. While the pages of [a long scan](files.md#a-long-scan) are read, it says how many are done, and the page of the run has a bar. The key of an event is there for the roles `operator` and `auditor`, and for nobody when the area hides it. The search finds the beginning of a case, the whole number of a run, and [a number that another system shows](#from-a-number-in-another-system), such as that of a refund or a ticket. Beside it stand the state, and when a run ended: in the last 24 hours or 7 days, however long ago it began. All of it stands in the address, so a link comes to the same list.

With the switch `run_questions`, **Ask about runs** stands beside the list, and folded above it where the window is narrower than 1,280 pixels: somebody asks in their own words, and each number in the answer opens the runs behind it ([Ask about runs in plain language](run-questions.md)).

A run that another run has started for one item of a list is called by [what it is about](interpreter.md#a-run-for-each-of-many), such as the number of an invoice, and beside it stands of which case it is a part. The Inbox and **Problems** call it the same, and the search finds it by both. Its page has a link to the run that started it, and that one lists what it has started.

A run of an agent of another kit is marked "open door" in the list, and "open door, one call without a case" when its program named no case. Such a case is called `call` and the number of its run. The page of the run says the same above its depths. It has no steps: it holds the reads and actions that the agent asked for.

One run (`runs/<run>`) has these depths, each with an address of its own:

| Depth | Shows |
| --- | --- |
| What happened | Sentences that code makes from the record, never a model (`src/runs/story.ts`), with the values beside them: for a decision the rule with its version, the data as it was then, and the person. The items of an `each`, branches side by side and the helpers of an agent stand together and can be opened |
| Steps (`/steps`) | Every step with its state, how long it took, and what its models cost. What is inside of another step is set in |
| Files (`/files/<file>/<page>`) | In an area with the part `files` or `sealed_box`: what came in with the case, [what the agents made](calculate.md#charts-and-tables), and beside it a chart, the first rows of a table, or the pages of a scan or a photo, with the words that a person has to check and the places where the values of the agents stand ([files](files.md#a-person-says-what-a-word-is)) |
| Agents and costs (`/agents`) | In an area with the part `models`, [where the time went](#where-the-time-went) and each call of a model. Then who asked whom: each agent below the workflow or the agent that asked it, also in the runs inside, with how often it was asked, how that ended, and what its models cost, alone and with those it asked |
| Plan (`/plan`) | Only when a step of the run [plans its own work](plans.md): the parts of the plan with their workers as they are now, each version with its reason, and what the plans, the workers and the end have cost. An operator stops one worker here, or says something to the planner |
| Everything (`/events`) | Every event as it stands in the record: input, output, model, tokens |

- **Live**: the page asks for new events every 1.5 seconds while the run goes on (`src/runs/follow.ts`), and every 30 seconds after its end, because a person can let a failed step go again.
- **Who sees the values**: `operator` and `auditor`. For everybody else the Runtime leaves them out, and the page says so. Whoever has started the run in their own name reads what is theirs: what they gave it, what was read with their own access, and the sentence with which it ended. An operator does not see what was read with the own access of another person ([the rule](database.md#who-reads-what-was-read)). After the personal data of a case was deleted, nobody sees them, and their place says that too.
- **Very large values**: an answer of a business system with more than 250 KB is not on the pages, because a browser would stand still over it. Its line says how large it is, and has a link to the event under **Everything**. There it can be saved as a file. The page for paper leaves it out too, with its size.
- **Check the record** reads every event again and says whether it is as it was written ([record.md](record.md)). **Save as a file** gives the whole record as JSON with this check. **For paper or PDF** opens everything on one page, checks the record, and prints.
- **Stop**: for operators, while the run is open. It holds or ends this one run; its workflow and the whole area are in the same list. What holds the run now stands above everything. It works as [on the pages about agents](#agents).
- **Run it once more**: below each program that [an agent wrote](calculate.md#run-it-again). It runs again with the same files, and the page says whether the same comes out. The run stays as it is.
- **Decision record**: a run that decided about a person has a link to a page for that person, in English and in German ([telemetry.md](telemetry.md#the-decision-record)). It shows for whoever may read it.
- **How good was it?** With the part [`quality`](quality.md), the page of a run that is over asks everybody who sees it: a thumb up or down, and one line why. What the judges said about the run stands beside it. An operator [makes a test of the case](case-tests.md#in-the-console) there.
- **Times** are those of the person's own time zone. Where a page is about what holds in an area, such as the last day of a certificate, the last test of a connection or a change of its settings, they are those of the area. When the clocks change during a run, each time says how far it is from UTC, and so does a moment in the hour that comes twice in autumn.
- A long run shows its first 200 entries and its last 20, and more on request.

### From a number in another system

Somebody in accounting stands before a refund over there and asks who did this. They type its number into the search of **Runs**, or of [**Find runs**](#finding-runs-by-everything), and read above the list, under **Done in other systems under “RF-2207”**, for each action that has to do with it: what it is called, whether it was done, when, for whom or by whose start, who approved it or that nobody had to, and whether somebody took it back since. From there a link leads to the run, and for operators and auditors one to what was sent and answered. The newest 20 stand there, and the list below has the runs of all of them.

- **Which numbers.** The key fields of the action, what looks like a number in the answer of the system, the key against repeats that it got (`nxg-…`), and the number of the action itself. Of an answer, its own fields and those of the things in it count, no deeper, and at most 30 numbers of one action: the key fields first, the lines of a list last. An action whose end nobody knows is found by its key fields and its key. One that counted as not done, and that the system shows after all, is found by the number that it has there, and its line says so in place of “Done” or “Not done”.
- **How it is written** does not matter: `rf-2207` finds `RF-2207`, and `4711` finds `#4711` and `0000004711`. It has to be the whole number.
- **What is not kept**: amounts, days, mail addresses, telephone numbers, bank accounts, and everything whose field sounds secret, unless the package itself has named the field as a key of the action.
- **Who finds it**: whoever may read the run. Another area hears nothing, and who has only a role that a package names finds what was done in their own name.
- **Actions from before** are found too: the numbers are taken out of their kept answers when the Runtime is brought up to date. Of an answer that lay outside of the database, such as one of several megabytes, only actions from then on are found by what stands in it.
- **How long**: until the values of the case are deleted. Then the numbers go with them.
- What was only read has no number over there. It is found by the number of its run, when the system [hears that](http.md#our-number-in-their-log).

A program asks the same with [`GET /actions?number=`](runtime.md#reading-runs).

### How an answer over several sources was made

When an agent asked [several sources](questions-across.md) for one question, a card of its own stands above **What happened** (`src/runs/pages/AcrossSources.tsx`), and on the page for paper. It says how the number came about, also months later. Code makes it out of the record of the run and out of nothing else, so a release that is gone, a connection that is not there any more and an entry of the map that says something else today change nothing of it.

| Part | What it says |
| --- | --- |
| The table | A line for each source, in the order in which they were asked: what it was asked for in the words of the map, how many rows it gave, how much it had to read, how long it took, and by how many keys of another source it was asked. The last line is the putting together, with the things and links by which the rows belong together |
| **Statement** | What the source was sent, with a press, for whoever sees the values of the run. For everybody else the page says why it is not there |
| The picture | The same as boxes and lines: who was asked first, and whose keys went on to whom. A screen reader hears the sentence that the table says |
| Marks | Whether everything found its partner, and whether the person may see only some rows of a source, and whose rows they are |
| What found no partner | For each two things that belong together, how many of how many rows, for how many different keys, and whether the number said so or was not given because of it. Where nobody counted them, why. A source that was asked only for this stands last in the table and is not in the picture |
| The entries of the map | Each thing, object, link and number on which it rests, and since when the version counts that it had then. At the top right stands the day of the newest of them |
| No answer | Why, in one sentence, and whether any source was asked before. A question that was tried several times has a line for each time before the last one |

- The card holds no row of a source, because there is none in the record. A statement can hold a value that somebody asked for, so it follows the rule for values above.
- Of a run with more than three such questions, the first three are there at once.
- A run of a Runtime from before shows what its record has, and says that the entries of the map were not written down then.

### Where the time went

In an area with the [part](runtime.md#new-parts-of-an-area) `models`, **Agents and costs** begins with the time of the run (`src/runs/pages/RunTimes.tsx`). The Runtime works it out of the record (`packages/agent-runtime/src/runs/times.ts`), with the runs that the steps of this one have started. Every moment from the beginning to the end belongs to one part, so the numbers at the top are the whole time together.

| Part | What it says |
| --- | --- |
| The numbers at the top | How long until the first word, how long altogether, and how much of it was for models, for tools, for a person who was asked, and for the queue before the run began. Of an answer in a conversation, the first number is the time until the person saw the first word, and otherwise until the model had written it. A wait for a day or an event, and the time of the program itself, stand there when they are more than 1 in 100 |
| The picture | A line for each step that asked a model, for each tool, each rule and each person, with what it took. The rounds of a loop and the items of a list are on one line. The mark on a bar is the first word of the model. When more than one mark has no room, the line has the first one only. A bar under the mouse says from when to when it was, and a screen reader hears that with each line |
| Calls of the model | Each call with its first word, its [words in a second](models.md#how-long-a-model-takes), the tokens that went in and came out, those from the cache, those for thinking with what they cost, and why it stopped. A sentence below says which call another model has answered, and why the first one did not |
| Models, last 7 days | How long the models of this run take in the area until their first word. The [page of the models](models.md#the-page-models) has more of it |
| What it thought | Below a call, where the role [keeps it](models.md#what-a-model-thinks), for whoever sees the values of the case |

- When two things happened at once, such as two items of a list, the moment counts once: for the model before a tool, for a tool before a person, then for the queue, a wait, and a rule.
- **Not told by the vendor** stands where a vendor does not say a number. It is never 0. **Not measured** stands in runs from before this part was there, and with calls that were made while the area had it off. Their time counts for the program itself, and the page says so.
- **A call that was broken off**, because its run was canceled or the time of its step was over, has a line too: "it was broken off". Its time, its first word, its tokens and its cost are those until then ([the stop switches](stops.md#a-call-of-a-model)). It counts for the run, but not for how long the model takes.
- When a model gave no answer and the step asks once more after a pause, the pause counts for the model. The table has each of these calls, with why it failed and after how long the step asked again. From one second on, a sentence below says how long all pauses were together.
- Of a very long run the picture has the 200 longest lines and the table the first 1,000 calls, and the page says how many more there are. The numbers at the top count all of it.
- While the run goes on, all of it is asked for again every three seconds.
- A program reads the same with `GET /api/v1/areas/<area>/runs/<run>/times` ([the description of all routes](runtime-openapi.json)). It has no word of the case.

### Finding runs by everything

An area with the [new part](runtime.md#new-parts-of-an-area) `runs` has more on this page (`src/runs/pages/FindRuns.tsx`). It begins with the last seven days; an address that asks for something else, such as one from before, still finds runs of any time. What is asked for stands in the address (`src/runs/filter.ts`), so a link, "Back" and a reload come to the same runs.

| Part | What it does |
| --- | --- |
| Filter | Time, agent, state, slower than, model and tool stand there always. **+ Filter** has the others: tokens, first word later than, dearer than, more thinking than, score of a judge, error, what stands in its record (a text in which something was found, a yes or a no of a person, an answer, a decision of a rule, a stop, a fault), mark of a person, tag, conversation, case, a [document of a knowledge base](knowledge-bases.md#something-in-a-document-was-wrong) that it has read, in one version or in any, what a run has (a file, a first word, thinking, a score, a wait for a person, and where agents may ask [several sources](questions-across.md) a question over them, one that got no answer, or an answer in which too much found no partner, and where the part `answer_sources` is on an answer that went on with [sentences that no source says](sources-of-answers.md), with [work said to be done that nothing shows](sources-of-answers.md#what-was-done), or with [something left out that was asked](sources-of-answers.md#what-was-asked)), who, what kind of start, chat program, language, workflow, package, release, [cost centre](usage.md#cost-centres), [with which of several connections](connection-choices.md) it worked, and when it ended. Each lists only what the runs of this time have. The words at the right say how many runs fit, and of how many. The days are those of the area, also when its clocks change |
| Several values | **Several, or all but some …** at the end of a list opens it with ticks. The runs have one of the values that are ticked, or none of them with **All but these**. Tokens, times, costs and scores take a number from and a number to. **Runs with** takes what a run has to have and what it must not have. Different filters hold all at once |
| Six numbers above it | [Each beside the time before](#six-numbers-above-the-runs) |
| How long a run takes | Half of the runs, 95% and 99% of them are over within this time. It is the time in which a run works, without the times at which it waits for a person, an event or a day. Runs that are not over do not count here |
| Runs with an error | Those that failed or became overdue |
| Cost | What the models of these runs cost |
| A press on a time in a chart | Asks for the runs of that time, in the second chart only for those with an error. The same stands under **The numbers as a table**, with a link for each time, for whoever uses a keyboard or a screen reader |
| Numbers by tool and by model | How often it was called, by how many runs, how long one call takes, how many went wrong or were refused, and the cost of a model. Its name leads to its runs |
| **Save as** | **This view** keeps the filter and the arrangement of the table under a name. It can be shared with everybody of the area: each of them finds the runs that they may see, with numbers of these runs only. Its owner and an administrator change and delete it. When two change it at the same time, the second one is told. The words of the search are not kept, because they can be the name of a customer. The other two save what is found [as a file](#the-list-as-a-file) |
| Tags | Everybody with a role of the Runtime puts words of their own on a run, on its page, and finds it by them. Somebody who has only a role that a package names does not see them. They are deleted with the personal data of the case |
| The list | [A table](#rows-and-columns) with rows by run, conversation or case, and columns of one's own |
| Two runs that are chosen in the list | **Compare the two** shows them [beside each other](#two-runs-beside-each-other) (`runs/compare/<run>/<run>`) |

- **The numbers are those of the list**: one short row for each run is written in the same moment as the run itself ([database.md](database.md)). So they are never behind, nothing counts twice after a program was killed, and a filter over a million runs answers within a second. After the update that brought it, the Runtime counts the runs of before beside its other work, the newest first, in areas that have this part. Until all are counted, the page says from when on its numbers are complete.
- The page asks again every five seconds, for the charts, and for a table with sums or in the order of a number, of an area with more than 50,000 runs every 30.
- **An answer that takes more than five seconds** has a line above the table that says so, with what makes it faster, and **Stop it**. The numbers and the list that stood there before stay, paler.
- Programs read the same with an access key: `GET /api/v1/areas/<area>/runs?with=facts`, `/runs/numbers`, `/runs/uses` and `/runs/choices` ([the description of all routes](runtime-openapi.json)).

### Rows and columns

The list is a table (`src/runs/pages/RunTable.tsx`, SEE-2):

| Part | What it does |
| --- | --- |
| **By run, By conversation, By case** | Each run for itself, or a row for all runs of a conversation or a case together, with their sums. The triangle in front of a row opens its runs below it. The page says how many of the runs that are found belong to no conversation |
| The name of a column | The rows go by it, the largest first. With one more press the smallest come first |
| **Columns 8 of 33** | Which columns stand there, and in which order: pulled at the handle, with the arrow keys on it, or with the buttons beside the name. They are kept for the person, for each area and each kind of row, so they are there in another browser too. The line between two names makes a column wider or narrower, with the pointer or with the arrow keys, and a double click gives it its own width back. Whoever can press but not pull chooses the width from the list beside the name |
| The columns of a view or a link | They come with it, and those of the person stay as they are. The page says how many of them are not for the role of whoever looks |
| The sign at the end of a name | Opens the run beside the table (`src/runs/pages/RunBeside.tsx`): what went in and what came out, its numbers, what the judges say, and the way to its page. Of a row that adds up several runs, such as a conversation, it is the newest one, and the panel says so. The arrow keys go to the run above and below, and Escape goes back into its row. On a window narrower than 1,280 pixels it lies over the page |

- The arrangement stands in the address beside the filter (`rows`, `sort`, `order`, `columns`, `open`), only where it is not as usual.
- **"At least"** stands before a number when one of the runs of the row has not told its own. A dash stands where nobody has told one. Neither is ever a 0.
- New runs that begin while somebody goes through the pages stand on the first page only, so no run is shown twice and none is left out.

A program reads the same rows with `GET /api/v1/areas/<area>/runs/rows` and the filter of the list (`apps/agent-runtime/src/routes/run-rows.ts`):

- **`rows`**: `run`, each run for itself, `conversation`, the runs of a conversation together with those that they have started, or `case`. A row of several runs has their sums, but for the time to the first word, which is the longest, and the score, which is the lowest. It says how many of its runs fit the filter (`runs`), and of how many in the case (`of`). With `conversation`, `outside` says how many of the runs that fit belong to none.
- **`sort` and `order`**: by `at`, when the newest run of the row was made, or by one of 14 numbers. What nobody has told, such as the tokens of a model that does not count them, comes last in both directions.
- **`next`** goes on behind the last row. All pages show the runs that were there when the first one was read. So no page skips a row or shows it twice because new runs begin meanwhile.
- **`untold`** names the numbers of a row that are "at least so much", because one of its runs has not told its own.
- Whoever has only a role that a package names sees their own runs, without cost, savings, scores, marks, tags, cost centres and the names of others, and cannot order the rows by them.

The columns of a person are kept at `/run-look`. There are 36 to choose from, and `offered` says which of them somebody may see. A view that is kept has the rows, the order and the columns too (`look`). Whoever opens the view of a colleague sees it without the columns that are not shown to them, and `hidden` says how many these are.

### The list as a file

What a filter finds can be saved as a file with commas (CSV) or with a JSON object on each line, with the columns of the table and up to 100,000 rows. **Save as** opens the place for it above the numbers (`src/runs/pages/RunFiles.tsx`). It says how far the file is while the person works on, the browser saves it as soon as it is ready, and the files of the last day stand beside it. A program asks for it like this:

```sh
curl -H "Authorization: Bearer <access key>" -H "Content-Type: application/json" https://agents.example.com/api/v1/areas/finance/run-files \
  -d '{ "filter": { "last": "30d", "moreTokensThan": "4000" }, "rows": "conversation", "sort": "tokens", "columns": ["name", "last", "runs", "tokens", "cost"], "format": "csv" }'
```

- **It is made in the background.** Ask `/run-files/<id>` until its `state` is `done`, and open it at `/run-files/<id>/content`. 100,000 rows take about ten seconds. `isCut` says that the filter finds more rows than a file can have, so it has the first ones.
- **It has the runs of one moment.** Which rows go into it is written down at once, and then the lines of 1,000 rows after the other. A program that is killed is followed by another one after half a minute, which goes on behind the last lines that are there: no line is lost and none stands there twice.
- **It can be opened for a day**, only by the person or the access key that asked for it, and only as long as they still see what is in it. Then it is deleted. When the personal data of a case or the record of a run is deleted, the files that name it go too.
- **For a spreadsheet**: `language` gives headings and words to read, times by the clock of the area and what a German or an English spreadsheet takes between two cells. `separator` chooses that by itself, as in the [reports of the use](usage.md). Without a language the file is for a program: names of columns that never change, times in UTC and in milliseconds, and several values of a cell with the end of a line between them. A text that begins like a formula gets a `'` in front of it, so no spreadsheet runs it.
- The last column, `at_least`, names the numbers of a row that are "at least so much".
- Whoever asks for a file stands in the [record of the area](record.md) (`runs.saved`: who, which rows and columns, and by which fields they were filtered, never what somebody looked for).
- One person or key has three files on their way at most, and keeps the newest twenty.

### A sample by lot

An auditor does not read 40,000 cases. They draw 25, and then they want to see everything about each of these. Nobody may have chosen them, and that has to be provable. **Save as**, **Some of them, drawn by lot for an audit …** draws from what the filter finds: runs, conversations or cases, up to 500 of them. What was drawn has a page of its own (`runs/drawn/<file>`, `src/runs/pages/DrawnRuns.tsx`) for 30 days:

- **Check all records** checks each one, one after the other, and says at each whether its record is as it was written.
- **Save all records (ZIP)** has the whole record of each run as `runs.export` gives it (`runs/`), the list, `checks.csv` with the result of each check, `README.txt` with the word and the commands below, and `SHA256SUMS`. It is made while it is saved, so it has the records as they are then.
- **For paper or PDF** shows each run with everything about it on pages of its own, 25 at a time. The button that prints waits until all of them are there and checked.

**How nobody can choose.** The person who draws types a word, or lets the auditor type it. The lot of each run is the SHA-256 of the word, a colon and the id of the run, and those with the smallest lots are drawn. So the same word draws the same runs out of the same ones, whoever asks and however the table is sorted, and nobody can make a certain run come, or stay away, without trying one word after the other. Each try stands in the [record of the area](record.md): `runs.saved` with the word when somebody asks, and `runs.drawn` with the word, out of how many it was (`of`), and the SHA-256 of all their ids (`digest`). So do not write the name of a person into the word.

A program draws like this, and then asks `/run-files/<id>`, `/run-files/<id>/drawn` for the rows with their lots and their runs, and `/run-files/<id>/records` for the archive:

```sh
curl -H "Authorization: Bearer <access key>" -H "Content-Type: application/json" https://agents.example.com/api/v1/areas/finance/run-files \
  -d '{ "filter": { "from": "2026-01-01", "to": "2026-12-31" }, "columns": ["name", "agent", "state"], "lot": { "count": 25, "word": "Audit 2026" } }'
```

**How somebody else works it out.** Save all that the same filter finds as a file for programs (JSON lines), and run this, with no part of the Runtime:

```sh
jq -r .id runs-finance-2027-01-02-0915.jsonl > ids.txt
LC_ALL=C sort ids.txt | sha256sum
while read -r id; do echo "$(printf '%s' "Audit 2026:$id" | sha256sum | cut -c1-64) $id"; done < ids.txt | LC_ALL=C sort | head -n 25
```

The second line gives the `digest` when these are all of them. The third one gives what was drawn, the first one first.

- **Take days that are over.** With "the last 30 days", other runs are found tomorrow, and the same word draws other ones. The digest says so.
- A run that was drawn stays in the sample when its state is another one meanwhile. Of a conversation or a case, the sample has the runs that fit the filter, and of more than 200 the newest 200.
- When there are fewer than somebody wants to draw, all of them come, and the page says that nothing was left out.
- Whoever may see the list may draw from it, and sees in the records what they see on the page of a run. Nobody else can open what was drawn. When somebody sees less of the area than when they drew, it does not open any more.
- When the personal data of a case that was drawn is deleted, the sample goes too. The same word draws the same runs again, and the page of that run says that its data was deleted.
- A file with a list can have 100,000 rows. Out of more than that, the lot draws all the same, and the commands above need several lists.

### Six numbers above the runs

In an area with the part `runs`, six numbers stand above the runs, each beside the same number of the time before (`src/runs/cards.ts`, `src/runs/pages/RunCards.tsx`). They stand on the page of an agent and on the overview of the area too, there with a time of their own.

| Card | What it counts | What is worse |
| --- | --- | --- |
| Runs | How many there are | Neither: more runs are not better and not worse |
| Failed | Which part of the runs failed or was not ready in time, and how many these are. Whoever asks only for failed runs reads how many there are | More |
| Middle time | Half of the runs worked no longer than this, and 95% no longer than the number below it. Without the times at which they waited | Longer |
| First word | The same for the time until a person could read the first word | Longer |
| Tokens | What the models read and wrote | Neither |
| Cost | What the models cost, in US dollars | Neither |
| Conversations | How many there were. Each of them has one or more runs | Neither |
| People | Who started a run, or in whose name one works. Each counts once | Neither |
| Scores | The mean of what [judges](quality.md) gave the runs that the lot chose, from 1 to 5. For whoever sees all runs, in an area with the part `quality` | Lower |
| Waited for a person | How long half of the runs that asked somebody had to wait. Two questions at the same time count once | Longer |
| Calls of tools | What the runs read with tools, and did with them, also what was refused | Neither |
| Saved by the cache | What the models would have cost more without the cache of their vendor, by the prices of the day of the call. It can be below 0, because writing into a cache costs | Neither |

- **Choose six of twelve**: everybody chooses their own, for each area, and finds them in each browser. The first six are the usual ones.
- **The time before is as long as this one, and ends at the same hour of the clock**: at 10:14, the last 7 days are the six days before today and today until 10:14. Beside them stand the seven days before, also until 10:14. A month stands beside the month before, the last 24 hours beside the 24 before, and days that somebody chose beside as many days before them. **Same days a year ago** compares with those. The hours are those of the area, so on the day on which its clocks change, "until 10:14" is until 10:14 on both days.
- **Good and bad are words and a sign**, never a colour alone. A screen reader hears one sentence for each card: "Failed: 12, 4 more than in the 7 days before, worse". When there are more failures because there are more runs, the card goes by their part of the runs, and the sentence says both.
- **Too few before**: with fewer than ten runs to count from in the time before, a card shows its number and no change. Three in place of one are no 200%. For a part of the runs and for a middle time, the same holds for now. **Nothing to count** stands where no run has the number, for example without a price for the model.
- **A press on a card** opens the runs that it counts, with the same filter: "First word" those in which somebody read an answer, "People" those with a person. The list then has as many runs as the card has counted. The same choice stands under **+ Filter** as **Runs with**.
- **Show the time before as a pale line** puts it into the charts, day beside day, and its numbers into the table below them. It stands in the address, as everything that is asked for.
- The numbers of the time before are asked for on their own. When they come late or not at all, those of now stand there all the same, and **Try again** asks once more.
- Everybody sees the numbers of the runs that they may see. Who sees a run sees its cost, and so the change of the cost comes from no other run.
- After the update that brought them, the Runtime counts the waits, the calls of tools and the caches of older runs beside its other work. Until it is done, the cards say "still being counted". What a cache saved is known only of calls since this update.
- A program reads the same with `GET /api/v1/areas/<area>/runs/numbers?with=tokens,firstWord&against=before` (or `against=year_ago`), and what a person chose stands at `/run-look`.

### A run on its picture

In an area with the part `runs`, the page of a run has **List** and **Picture** at its top. The list is the page of before. The picture (`runs/<run>/picture`, `src/runs/picture`) is that of the workflow as the release of this run has it, drawn as in Studio ([canvas.md](canvas.md)), and each step says how it went.

| On the picture | What it says |
| --- | --- |
| A step | A sign, a word for a screen reader and the outline say how it stands: done, failed, under way, waits, skipped, stopped, not reached. Beside it stands how long it took, and below its title one line: what came out, why it failed, whom it waits for, or how often it was tried |
| A red time | The step in which more than half of the working time went by, when that was more than a second. A step that waits for a person or for a day is never the one |
| `each` and `repeat` | One card with the number of rounds, and how many of them failed. The card beside the picture has the choice of the round, the first that failed and the longest one. Everything inside of the loop then shows this round |
| The card beside it | The step that is chosen: what went in, what came out, why it failed, each try, the models with their tokens and their cost, and what the record tells about it. A step that has started another run leads to it, on its own picture |
| **Play from the start** | Goes through the events of the record, in time or step by step, forward and back. Each moment shows the steps and the values as they were then. A wait longer than two seconds takes two seconds |
| **Put another run beside it** | The last runs of the same workflow, or those that a search finds |

- At first it shows what went wrong, or what the run waits for, or where the time went.
- The address holds the step, the round and the moment (`?step=book&round=each-line.3&at=41`), so a link shows a colleague the same.
- **It is computed from the record in the browser** (`run-times.ts`), from the same events as the list. So it shows the same, and what somebody [may not see](#runs) is missing on it too. What went into a step is the one thing that the events do not have: it comes when a step is chosen (`runs.step_input`), and whoever may not see it gets the reason.
- **When the release was deleted**, the picture shows the steps that the record names, below each other, and says so. **When events are missing**, for example after the database came back from a backup, the step beside the gap says so.
- A run of the open door has no steps, so it has no picture.
- **The arrow keys** go from step to step, Enter chooses one, plus and minus change the size. For a screen reader the list says the same.

### Two runs beside each other

`runs/compare/<run>/<run>` says what is different, and shows both runs on their pictures or as a list (`?show=list`).

| Part | What it says |
| --- | --- |
| The table | State, time, cost, model, the values with which they began, and the way. Beside them stand the step that took the most of the difference in time, with the run in which it took longer, how many more calls of models there were, and what is different at the step where they part. **More about both runs** has the rest, such as how long each tool took |
| First difference | The first step in the order of the workflow at which something is not the same: only one of the releases has it, only one of the runs came to it, a person was asked in one of them, it ended in another way, it was tried more often, another model answered, or other values came out. A step in a loop is named with its round. Another time alone is no difference |
| Here they go different ways | The first step at which they part, when that is a later one |
| Both pictures | A step that is different has the mark ≠, and one that only one release has says so. Branches to which neither of them came are left out; **Every step** shows them. A press on a step chooses it in both |
| The card beside them | The step that is chosen, each value here and there. What is not the same stands out |

Steps are the same when they have the same id (`compare.ts`), also in two releases and at another place of the workflow. The comparison is made by code, never by a model. Values that somebody may not see are not compared, and the page says so.

### Trying a failed step again

An operator who opens a run that failed has the button **Try the step again**, with a reason (`src/runs/pages/RunAgain.tsx`). The run goes on from the step at which it failed, and the page says before what that means for this one: the agent begins its task from the start, those who have to approve are asked once more, the budget begins from zero. What was done stays done, so an action that has happened does not happen a second time. When the step fails once more, what the workflow does after a failure is done anew: a person is asked again, and the page shows that step as "done again, time 2". Who did it, when and why stands in the story of the run. When the step fails again, it can be tried once more.

There is no button where it would not help, and the page says why:

| The run failed because | What to do |
| --- | --- |
| A run that its step had started has failed too | Let that one go on first; the page has the link. Then the button comes by itself |
| A run that its step had started was ended | Start a new run |
| The workflow came to an end that says "failed", such as a refusal | Nothing: no step has failed |
| It failed at a step, and by now the time that the workflow gives a run is over | Start a new run |
| The personal data of its case was deleted, or its record after its time | Start a new run |

Two operators at the same moment: the step runs once more, and the second one reads that somebody was faster.

### Repeating a run from a step

Where the part `flows` is on, an operator repeats a run that is over from one of its steps ([repeat a run](repeat.md)): from the card "Repeat"
beside the picture, from the list of steps, or from the card "Do it again from here" beside two runs. All of them lead to
`runs/<run>/repeat?step=<step>`.

- **The page asks nothing twice.** It shows what the Runtime found out: the results that stay, one line for each action, message and question that
  comes again, and at each action what became of it. "Look in the system" asks the business system now, and changes nothing there.
- **Other values** are behind a switch. The fields begin with what the step got. What nobody writes in goes as it was, with the seconds of a time
  that a field does not show. Files cannot be changed.
- **The release** is the one of the run, or the active one when it does the same before this step. When it does not, the page names the first step
  that differs.
- **When no answer comes**, the form stays with everything in it, and a second press begins no second run.
- **The head of a run** names the run that it repeats, and those that repeat it. A failed run that somebody has repeated has no button "Try the step
  again" any more, and says where it went on.

### Many failed runs at once

When a business system was away for two hours, a hundred runs fail for the same reason. The page `areas/<area>/problems/failed` (`src/runs/pages/FailedTogether.tsx`) puts them together: one part for each step of a workflow and each kind of error, with how many there are, from when to when, and their names. **Problems** and the list of the runs that failed lead there. An operator presses **Let 100 runs go on**, writes one reason, and each of them goes on as it does from its own page: with the same checks, and with the name and the reason in its own record.

- **Take some out.** Each run has a box, and all are ticked. Whoever has done one by hand in the meantime takes it out, because the Runtime does not know of it. The dialog asks for that.
- **Not together:** runs to which somebody has said no. Going on would ask them once more, and that is decided for each one on its own page.
- **Not yet:** a run whose step has started another one that is not done, and one of whose action nobody knows whether it has happened. They stand there with the way to what comes first, without a box, and get one by themselves when that is done.
- **200 at a time**, those that failed first. The next ones come when these are gone. 200 take about a second. How many of them work at the same time, the workers decide as for every run, and a business system that gets [too many calls](gateway.md#when-a-system-takes-no-more-calls) says so.
- **Afterwards** the page says how many go on, and names each one that does not, with the reason: somebody else was faster, its time is over, its data was deleted. When the answer gets lost, the page finds out by itself. A second press does no harm: a run that goes on already stays as it is.
- **The cause is still there?** Then they fail again and stand there again, with the new time. The page advises to let one go on first.

It looks at the 5,000 that failed last in the last 24 hours, 7 or 30 days. Those that never go on are only counted.

### Looking again at runs that are done

An agent was wrong for a while, and several people look at the runs of that time again ([rechecks](rechecks.md)). The code is in `src/rechecks`.

- **The way in:** above the list of the runs, **Recheck these runs** takes the filter, and the ticked ones have the same button. `runs/recheck` says what it will have in it before anybody begins. Open rechecks stand
  above the list of the runs with how far they are, and a run names those that it is in.
- **The page** `runs/rechecks/<recheck>` has one run before the person, with the numbers, the people and the list beside or below it. The address has the run in it, so a link to a colleague shows the same one. The run
  comes as a code file of its own.
- **Whoever opens a run from the list** has it for half an hour too, when nobody else has it. Whoever closes the page leaves it to the others after that time.
- **The next run comes by itself** after a press, and the line above it says what was said of the one before, with the way back to it.
- **No answer came after "Say what came of them"?** The page asks for these runs alone: they may stand on other pages of the list, or in none of it as soon as it was done.

### What came later for its case

When something else came for the case of a run after it had begun, such as a second letter about the same invoice, its page has the part **Came later for this case**: the last 20 things, what each of them says otherwise than the run has, and who has read them. An operator presses **I have read it**. [How it works](came-again.md). The code is in `src/came`: `CameLater.tsx` on the page of the run, and `CameNotice.tsx` above the buttons of a yes, in the inbox, in a conversation and on the bench. With [a letter that only says thanks](only-thanks.md), and with [the same letter that came to another address as well](the-same-letter.md), stands that nobody has to read it. When the letter with which a run began had come before, its page says when, with the way to the run that began with it then.

### What a run left behind

The page of a run has the card **What stands in other systems** as soon as it has done something there or has ended in the middle ([what it says, and what to do](stops.md#a-run-that-ends-in-the-middle)). The code is in `src/runs/behind.ts`, `LeftBehind.tsx` and `Settle.tsx`; `BeforeEnd.tsx` is the same in the window **Stop**, and `EndedRuns.tsx` beside a stop.

- **It is read for itself.** The page stands there before, and when this part cannot be read, the card says so and asks again. In the window **Stop** nobody waits for it: the button works from the first moment.
- **Nothing is left to do here …** stands on the card for operators, and in the bar below ticked runs when the list asks for **Something left behind in other systems**. When no answer comes, the sentence stays, and the button sends the same once more.
- **On paper** the card has everything, without its buttons.

### Taking an action back

Below the sentence about an action that its package can [take back](gateway.md#taking-an-action-back) stands the link "Can this be taken back?", for operators and auditors. It opens `runs/<run>/actions/<receipt>` (`src/runs/pages/ActionPage.tsx`):

- What was done, with its values and what the system answered.
- What takes it back, with the values that this will get. An operator has the button for it; an auditor only looks.
- How it stands, before everything else: nobody has done it yet, who did it and when, another person has to say yes first (with the way to the approval), it goes on at this moment, nobody knows whether it happened (with the way to [say so](#a-result-that-nobody-knows)), or it cannot be taken back and why.

It happens once, also after a double click, in two tabs, or when the connection breaks after the click. After the yes of another person the operator comes back and presses the button again. No reason is asked for: the record of the run has the person and the time.

When a run or an agent asks for the same work after that, a person has to say yes first ([gateway.md](gateway.md#asked-again-after-it-was-taken-back)). The page of this approval in the inbox says who took it back and when.

## Agents

The page **Agents** (`areas/<area>/agents`), for operators, auditors, builders and administrators, lists the agents of the area: who answers for each, whether a stop holds it, how many runs it had today and what they cost, and what is wrong with it. The search finds a name, a package or a person, and stands in the address. Above the list stands everything that is stopped now. [agents.md](agents.md) says what each word and number means.

One agent (`agents/<package>/<agent>`) shows what it may do, in sentences made from the package and never by a model: what each tool changes, what takes that back, who has to say yes, and how much of each limit is used. Below stand its workflows and its last actions.

### Which agents read personal data

**Which ones: Reads personal data** in the list of the agents answers it for the whole area: under each agent stand the fields, by the business object, and the workflows for which it reads them. The page of the agent says the same, and which reads they come from.

It is worked out from the active package, never by a model. A field counts when its business object says `personal: true` ([package-format.md](package-format.md#business-objects)) and it reaches the agent in one of two ways:

- One of its tools gives it. Of a [question over tables](questions.md) only the columns count that agents may use.
- A step of a workflow hands it on, also through an item of a list, a list that a step `rank` has put in order, a step `data`, a script, a function (`code`), a file that is written, a workflow that another one starts, on the way there and on the way back, and what a workflow remembers.

What nobody can know from a package stands there too: the reads that name no business object, by their titles, and that a letter, an email or a document can hold personal data. What another agent answers is such a text, and what a workflow of another package gives is known only to that package. [What is looked for in texts](content-checks.md) says what happens with it.

Each agent has a **level**. **Native**: it runs in this Runtime. **Governed**: a program that was built with another kit works as this agent through the [open door](open-door.md). An agent is shown as governed while an access key of the role `agent` for it is valid, and for 24 hours after it last began a run through the door. The list then says how many runs it began through the door in 24 hours. Its page has the part **The open door**: how many keys open the door for it now, how often it came, and the list **What this level does not give**, so that nobody takes a governed agent for a native one. When calls came without a case id, the list and the page say how many, and what that means: each such call is a case of its own, limits for a case do not hold for it, and no action in it is checked against what the agent read before. "Today" counts the calls of models of this Runtime, so it shows no run and no cost of a governed agent.

**Stop** is red and stands at the right of the heading on every page about agents, releases, cost and problems, and on that of an open run, for operators. It needs one click, a reason and one confirmation:

- The dialog begins with what the page is about. Another part, such as one tool, one workflow or the whole area, is chosen from a list; nobody has to type a name.
- It says before what becomes of the open runs, and that an action which is at a business system now is not called back.
- A pause can have an end, a day and a time on the clock of the area. Then it ends by itself. **Change the end** on a pause that holds moves it, or takes it away.
- After it the stop stands on the page with the person, the reason and how many runs wait. It also has the actions that were at work in that moment: how many are still running, and how the others ended.
- When no answer comes, the dialog says that nobody knows whether it was stopped, and gives the [command for the server](stops.md) that does the same. As soon as the Runtime answers, the page looks for the stop in the list: either the dialog goes away as after an answer, or it says "Nothing was stopped".

**Let it go on** takes one stop away, with a reason. Two operators who stop the same thing set two stops, and it goes on when both are gone. When a newer version is active than the one with which waiting cases or open conversations began, the dialog asks with which one [they go on](stops.md#cases-that-wait). A stop of the whole Runtime can only be taken away on the server.

Did cases that wait begin with an older version than new ones take? Then the dialog asks with which version they go on, and the version of today is chosen ([cases that wait](stops.md#cases-that-wait), `src/agents/pages/Lift.tsx`). It reads that before it opens its button, so nobody presses past it.

**Cases at a stop** (`areas/<area>/runs/stopped/<stop>`, `src/stopped`) opens with the number of cases beside a stop:

- It has the cases that wait, the oldest first, each with since when it waits, until when it has time, its version when this is an older one, and what was decided. **Time was over** has those that ended while they waited.
- Above the list stands what nobody sees in it: when the time of the first one is over, how many began with an older version, how many stand in line behind them because [only some begin at once](starts.md#limits-and-the-line), and how many messages in conversations wait.
- Operators tick up to 100, or take all: **Let them go on…**, **Done by hand…**, **Let them begin again…**. Others read the page.
- No answer to a press? The page asks the Runtime for these cases alone, and says what it knows.
- A stop that was taken away stays on the page of the agents as long as a case waits there, and says how many need a decision.

**Pauses and maintenance** is the card for the hours in which a system is down and somebody knows it before ([a pause that is planned](stops.md#a-pause-that-is-planned)). It stands on the page of a connection under **More**, with what is planned for it and for the area, and below the list of the agents with everything that is planned in the area. Everybody with a role in the area reads it, operators plan and delete. While something holds a connection back, its page says so on top.

`ReasonDialog` in `src/ui` is the button with the question. Use it for everything that needs a reason and a confirmation. When it saves a form that stays open behind it, give it `stays`: then the dialog goes only when the page knows what holds now, or after three seconds. Without it the form shows for a moment what stood there before, and takes away what somebody writes into it meanwhile. Whoever presses such a button while the page has not heard yet what became of the last change gets the dialog as soon as it has, so nobody changes a value that they changed a moment ago from what it was before that.

A dialog begins in its first field. In a low window, such as a telephone on its side, the text above the field can be higher than its room. Then the field has the keyboard all the same, but the text stays at its beginning, so that nobody misses it, and what somebody writes brings the field into sight (`beginAt` in `src/ui/open-dialog.ts`). A text that is higher than its room is a stop for Tab, and the arrow keys scroll it.

## Releases

The page **Releases** (`areas/<area>/releases`), for operators, auditors, builders and administrators, says which release of each package works now, since when, who activated it and why, and which one it replaced. Below stand all that are installed, 50 at a time, and with more than that a choice of the package. Operators install one here from a file, or take one that [Studio](connect-studio.md) has released for this Runtime.

One release (`releases/<release>`) shows who released it (in Studio the second person, who approved it), with which key it was signed, what its tests say, what stands in the way of activating it here, and which of its agents and workflows may not use a system yet. Then it says what it does that the active one does not, in words and with both values: first what lets the agents do more or lets fewer people look at it, then what lets them do less, and folded in what is only different. For the active release itself, the other one is the release that it replaced.

- **Activate** shows this comparison again, beside the reason and the confirmation. It says how many open runs stay with the old release.
- **Step back to 1.0.3** stands beside each active release, and in one click and one confirmation goes back to the one before it. It shows what that changes in the same way.
- When another operator was faster, nothing changes. The page says so, and compares with the release that is active now.
- **Retire** and **Delete** say what they mean for open runs. [releases.md](releases.md) has the rules.

The name of each kind of change is a text of the Console, `agents.change.<key>`, with the keys of [changes.md](changes.md). A new field of the package format needs one in each language, and `changes.test.ts` says so.

## Cost

The page **Cost** (`areas/<area>/cost`), for the same people, says what the calls of models cost: in all, day by day, and by agent, workflow and model, the dearest first. The sums come from the record of the runs ([agents.md](agents.md)), so each of the lists adds up to the whole, and a price that changes counts from the call on that was made with it. Test runs count too. What models cost that no run has asked, such as judges, stands [beside the runs](usage.md#beside-the-runs). Whoever has the bill of the maker in the other hand finds the same by account under **Compare with the bill of the maker** ([usage.md](usage.md#beside-the-bill-of-the-maker)).

- The days stand in the address: `?days=7`, `30`, `90` or `1` goes on with the calendar, `?from=2026-12-01&to=2026-12-24` stays. At most 92 days. They are days of the area, also for a person in another time zone.
- A click on a column shows that day alone, with its agents, workflows and models. The table below the chart has the same days as links, for the keyboard and for a screen reader.
- **Calls without a price** stand there loudly, because the real cost is higher than the sum. Put the price into the settings ([models.md](models.md)). It counts from then on.
- Agents that have used at least 80 % of a limit stand above everything, each with the way to its page. These are the limits of actions. A step of an agent has a budget of its own. What an area, a package, an agent, a person or a key may use in an hour, a day, a week or a month is said by a [budget](budgets.md).
- **Limits** stand beside the page when the area has the part [`budgets`](budgets.md#the-page): the five that are reached or nearest to it, with a link to all of them. The page **Limits** (`src/pages/Limits.tsx`, `src/budgets`) has the whole list, the box for a new one, the way to give more until a time, and what a program hears. `cost/budgets` leads there.

In an area with the part [`usage`](usage.md#the-page) the page is called **Use** and shows a report of any days instead (`src/usage`): `?time=last_quarter&beside=before&by=cost_centre&then=agent&columns=runs,cost`. Without an address it is this month by agent, beside the month before. An address from before, such as `?month=2026-12&by=person`, still leads to the same report. Days that are over stay there for years, also when their runs are deleted.

- **Save as Excel** and **Save as CSV** give what the page shows, with every line and every digit, in the language of the reader. They wait until the runs from before the part was switched on are counted.
- A report that takes the database longer than eight seconds is made while the page waits: it says so and asks again. Its file is made first too, and then saved.
- Where there is no room for the columns, the table can be moved sideways and its first column stays. With less than 640 points the lines stand below each other.
- **For programs** has the address of the same report for the program of finance, and the way to an [access key](runtime.md#access-keys) that can only read costs.
- A person sees by whom only as an administrator or an auditor of the area. The others have no choice **Person** in `by` and `then`, and an address with it says why.
- A list with more than 20 lines shows the 20 dearest, with a field to find another one and a button for all.
- **The cost day by day** leads to the page with the days, `?days=30`. An address with days that somebody has kept opens it as before.

## Problems

The page **Problems** (`areas/<area>/problems`), for the same people, is the one place to look at in the morning. A part is there only when something is in it, and "nothing is wrong" stands there only when the Runtime has answered for every part.

| Part | What is in it | What somebody does |
| --- | --- | --- |
| Runs that hang | Open runs that nobody works on, with a step that fails and is tried again, or with one that takes more than 10 minutes, and what the system said last | [engine.md](engine.md#for-the-operator) has it for each |
| Runs that failed in the last 24 hours | Those that failed or became overdue in this time, the last one first, also when they began weeks ago, without those that were [tried again](tries.md) or [repeated](repeat.md) since, those that will be tried again by themselves, and those in which [nothing is left to do](stops.md#nothing-is-left-to-do-here): 20 of them, the way to all, and the way to [many at once](#many-failed-runs-at-once) | Opens the run, where an operator can [try its step again](#trying-a-failed-step-again) |
| Came later for a case | In an area with the part `runs`: for how many cases of the last 90 days [something else came](came-again.md) after their run had begun, and nobody has read it | Opens the list, and reads it on the page of each run |
| Half done in other systems | In an area with the part `runs`: how many runs of the last 90 days ended in the middle and [have left something](stops.md#a-run-that-ends-in-the-middle) that nobody has seen to | Opens the list, and decides about each, or about many at once |
| Results that nobody knows | How many | [Looks at the business system](#a-result-that-nobody-knows) |
| Systems keep something else | How many fields of actions stand in a system [otherwise than they were sent](kept-otherwise.md), such as a text that was cut | Opens the list (`problems/kept`), which says what to change, and says when it is put right |
| Agents | Those that nobody answers for, without access or model, or near a limit | Opens the agent, which says it in full |
| What the Runtime has noticed | A connection that fails, a key that is refused, an [access key](runtime.md#access-keys) or a [release key](releases.md#when-the-time-of-a-key-ends) that ends soon, a release that was taken back, and all else that the Runtime writes down for operators, in its own English words below a title | Repairs it, on the page that a link leads to when the person may open it, and an operator presses **I have seen it**. When it happens again, it is new again. What happened again while somebody read stays. Most entries go away by themselves as soon as the matter is over: [which do, and when](problems.md) |
| Changed tools, changed sources | How many entries of packages are not as they were approved | [Their pages](#changed-tools) |

A new code of `addTrouble` needs its title in `src/agents/troubles.ts` and in each language, else the page shows the code, and its row in [problems.md](problems.md).

## Inbox

The page **Inbox** (`areas/<area>/inbox`) lists what waits for the person, the next deadline first, or [the day that a letter has set](promises.md#where-you-see-it) where that is nearer, 50 at a time. The search and the filters stand in the address: a part of the case or of what a run is about, asked by name or by one of their roles, approvals or questions, and how near the deadline is. New entries wait behind a button (**Show 2 new entries**), and what somebody else has decided stays in its place and says so, so nothing moves under the eyes. For a person with only a role of a package, such as `finance-lead`, it is the first page. Above the list stand [results that nobody knows](#a-result-that-nobody-knows), [changed tools](#changed-tools) and changed sources of the business map ([map-watch.md](map-watch.md)) that wait for this person.

**I am away…** above the list asks for the first and the last day. What waits goes to those who are here, and nothing is sent to the person until they are back ([when somebody is away](approvals.md#when-somebody-is-away)). Then the days stand there, with **Change the days** and **I am back**.

An email links to `inbox/<id>`, an approval or a question.

Builders, operators, auditors and administrators have a link **Which rules ask people most** below the list (`inbox/asked-often`): [approvals.md](approvals.md#a-rule-that-asks-too-often).

### An approval

| In this order | From |
| --- | --- |
| What happens after a yes, whether it can be undone, the amount, and what the limits have left now and after a yes | The action in the package, and the ledger |
| How far it is above the ones before that got a yes, when it is: a notice that the buttons wait for, and a mark in the list | [approvals.md](approvals.md#far-above-the-ones-before) |
| The values of the action, [the files with which the run began](files.md#who-can-open-a-file), and the data behind them with their source and time | What the run asked for, and its receipts |
| What is different in that data now | The business system, which is asked while the page is open: [observations.md](observations.md#while-an-approval-waits) |
| What is different from the last request for the same step, with the old value beside the new one. At most 50 values, and the page says when there are more | The request before |
| The rule that asked for a person, and its condition | The package |
| What the agent did before, in sentences without the values | The record. At most the last 200 events |
| Questions and answers, and earlier requests with their decisions | [approvals.md](approvals.md) |
| The decision. What happens, the amount and whether it can be undone are said once more before the buttons, and they are the description of the button for a screen reader | |

- **The newest answer counts.** When a run asked a system the same several times, as a run with rounds does, the page shows the newest answer. The earlier ones are folded behind it, and the page says when one of them was another one. It shows at most 30 answers, the newest one to each question first, and says how many are left out.
- **The button says what happens**, such as "Book the refund: EUR 800.00". It is red when the action cannot be undone. The page says before how long the decision can be [taken back](approvals.md#i-have-pressed-the-wrong-one), or that it counts at once.
- **The last decisions stay in sight.** The next request stands there at once, so a bar at the bottom of the window says over every page what was decided and when it counts, with **Take it back** (Ctrl+Z, ⌘Z) (`src/shell/HeldBar.tsx`). It lies above a field that stays at the bottom, such as the one of a conversation, and the page gets room behind its end, so that no button stays below the bar. Nothing in the page moves when it comes or goes. Several that were decided together are one line, and at most three lines stand there, on a phone the newest. What becomes of a press whose answer gets lost, the bar asks the Runtime itself
- **When** stands before the buttons where the page shows what goes out, such as a post: as soon as somebody says yes, tomorrow at nine, or another day and time in their time zone. Until then the request stands in the list **Goes out later** (`?later=yes`), and its page has **Do not send it** and, for whoever has said yes, **Another time** ([approvals.md](approvals.md#a-yes-for-later)).
- **No** needs a reason, and can carry the values that the person wants instead. **Change the text** does both at once for a text that an agent wants to send: the person writes it as it should be, and the agent gets it. **Ask first** puts a question to who started the run. **Give it to the stand-in** is there before the deadline.
- **In another language** stands beside the texts of an approval and of a question where the area has the part `translations`: **Translate** puts them into the language that the person chooses, and each translation stands below its text, paragraph beside paragraph. What is only in one of the two, such as a wrong amount, stands there in red. The decision is about the text itself ([approvals.md](approvals.md#in-another-language)).
- **Several at once** only when the package has `approval.together`: at most 50, each in a list with its amount and the first six values that are not the same in all of them. The line says how many more there are and when a text is cut, and **All values** below it shows the whole request. A person ticks each of them. There is no "select all".
- **After a decision the next one opens**, with a sentence about the last one. A page takes no decision in its first 0.7 seconds, so the second click of a double click never decides the next request. Whoever has written or chosen something on it is heard at once. The buttons stay off until the next page is there.
- **The page asks every 5 seconds what holds.** When somebody else was faster, or the time is over, or the run does not need it any more, it says so and has no buttons. When people said yes and a rule or a limit refused the action all the same, it says that nothing was done, and why.
- **No answer to the click**: the page says that nobody knows whether it arrived, asks the Runtime, and takes no second click until it knows. Then it says of an answer, a question, a file or the way to the stand-in that it arrived, that it did not arrive, or that somebody was faster. For **several at once** it says what became of each, and what still waits stays ticked. That list stays until the person goes on.

**Who sees what.** Before the stand-in is asked, they see that something is coming, and no values. Data that was read with a person's own access is shown to that person and to auditors; for everybody else, also for operators, the page says whose access it was ([the rule](database.md#who-reads-what-was-read)). The Runtime leaves out what is hidden, and does not send it.

**Text from outside.** Values and texts stand in a box that says "From outside, shown as text". Nothing in it becomes a link, a button or a format, signs that nobody sees are written out (`[U+202E]`), and nothing reaches out of the box over the page. A new part of the inbox puts such values into `OutsideBox` or `Quote` (`src/inbox/pages/Values.tsx`).

**Names from right to left.** A browser lays a number that follows a name in Arabic or Hebrew on the other side of the name: "Anna pays <name> 12.50 EUR" would read "Anna pays 12.50 <name> EUR". So `visible` (`src/ui/outside.ts`) and the values of `t` hold such a name in its place with two signs that nobody sees (`packages/ui/src/lib/from-right.ts`). They are for the eyes only: what somebody copies goes without them, and nothing that comes from `t` or `visible` goes to the Runtime or into a file. `e2e/from-right.e2e.ts` looks at pages whose names are all in Arabic.

Studio and Specs do the same with each text whose key begins with `studio.` or `specs.` (`apps/web/src/names-in-place.ts`). Some of these texts are saved or sent: the message of a version, what Studio asks its assistant, the first title of something new. Those go without the signs. A text for a version has `message` in its key, and every other text that is saved stands in `SAVED` there. What a button of Specs asks the agent loses them in the chat (`specs/agent/chat/store.ts`), and what it copies in `copyText`. Where code puts two names beside each other itself, `apart` (`apps/web/src/shell/display.ts`) holds each of them. `apps/web/e2e/studio/from-right.e2e.ts` looks at Studio's pages.

**What the Runtime itself asks**, such as whether a card number may go to a model, or whether an action happened before a restore, has no package behind it. Its title, its sentences and the words of its form stand in the language of the reader, outside that box, also in the list, in a conversation and in the story of the run. What a system, a model or a check has said about it stays as it was said, in the box, with a line that says whose words they are. The record and the API keep the English words. [One place](approvals.md#a-question-of-the-runtime-itself) holds all of these questions.

**What a value looks like.** Two different values never look the same, because a yes rests on what the page says. What the package knows about a field comes with the values (`inputFields`, `fields`):

- **A decimal** (`format: decimal`) is written in the reader's language, with the currency that the package names or that stands in the field beside it: `1.250` dinar are `KWD 1.250` in English and `1,250 KWD` in German. Without `format: decimal` it is a text and stays as it is. In a **No** with other values, a decimal can have a point or a comma, and what can be read in two ways, such as `1.250`, is asked again.
- **A moment** (`format: date-time`) stands in the reader's time zone, with the original beside it.
- **Two fields with one title** have their names behind it: `Account (from)`, `Account (to)`.
- **No value, an empty text, an empty list and an empty group** have words of their own. A text that is one of these words stands in quotation marks.
- **A sign that nobody sees** has a mark, and so has a space or a line break at the beginning or the end of a text. Joiners in Persian or Hindi, emoji and flags are not marked, because there the sign belongs to what is written.
- **Letters of another alphabet that look like Latin ones**, such as a Cyrillic "а" in `pаypal`, are named below the text. A text that is written in that alphabet has no such note.

What has no mark: another kind of space inside a text, such as one that does not break, an accent that is a sign of its own, and letters that look alike in one alphabet, such as `l` and `I`. The rules for signs are in `packages/agent-spec/src/signs`, and the text that the record keeps uses them too.

### A question

The page makes the form from the `form` of the step, in the order and with the words of the package: labels, help, the words of each choice, the possible days, and which files. What does not fit is said beside the field. A number that can be read in two ways, such as "1.250", is not sent. A file goes to the Runtime when it is chosen, and becomes a part of the answer when the answer is sent. From then on [whoever may see it](approvals.md) saves it with a click on its name, here and wherever else its number stands: in the values of an approval, in the text of a later question, and on the page of an action.

When a run waits for the [own account of a person](person-access.md), the question has the button **Connect your account**. It leads to the page where they agree, and back to the question. Nobody has to write an answer: with the account, the run goes on by itself.

When a business system [asks something back](mcp.md#a-server-that-asks-back), the page names the system above its words, and has the button **Do not answer** beside **Send the answer**.

### A result that nobody knows

When a system did not say whether an action happened, and the Runtime cannot ask it, a person has to look there (`inbox/unknown`). The page shows what was sent, with which number the system got it, and what the system said last. The person says "It happened", "It did not happen" or "I cannot tell", and writes where they looked and what they saw. After "I cannot tell" it stays open, and the next person reads the sentence. Operators answer, auditors read. When the system was asked with the own access of a person, only this person and auditors read what it said; the others read its code and whose access it was. What turned out otherwise later (it happened after all, or twice) stands in the same list until an operator has taken note of it.

## A conversation

`areas/<area>/conversations/<id>` shows a [conversation](conversations.md) to the person whose it is, in an area with the part `chat`. For everybody else it does not exist. The [page for employees](work.md) has all conversations of the person, and shows each of them with the same parts.

| What | How |
| --- | --- |
| An answer | Its words appear while the agent writes them, with lists, tables and code. It is a text and nothing else: HTML, pictures and links in it are only their letters. The page stays at its end, unless the person has gone up to read or is filling in a card |
| What the agent used | One line, such as "looked up 2 things, did 1 thing". Behind it a line for each tool, with how long it worked, and behind that what it was asked and what came back, for whoever may see that |
| Charts and tables | What a program of the agent [has made](calculate.md) stands below the answer: a picture, and of a table the first rows, with a link that saves the file |
| A card | Where the agent asked, between its words. The person who may say yes sees the values that will be used, whether it can be undone, and until when. **More about it** has what the page of [an approval](#an-approval) shows besides. A question has its form there, with the same fields as in the inbox |
| Somebody else has to decide | The card says who, and nothing of the values. The person goes on writing. What becomes of it stands behind that, with the message to which it belongs |
| **Stop** | Ends what is being written. **Stop this answer** ends one that waits for somebody, and takes back what they were asked |
| Nothing was done after a yes | The card says why, for example that others have used up a limit meanwhile |
| An answer that failed | Why, in one sentence, and **Try again** when that can help |
| A source | Opens beside the text, at the place that the agent has read |
| Below an answer | Copy it, a thumb up or down ([quality.md](quality.md#what-people-think)), one line why, and of an answer out of tables [what was wrong](questions.md#was-that-right) |
| At the top | How long it is kept, **Rename**, **Export** and **Delete**. Above a long conversation, its summary, which the person can correct |
| Another agent has gone on with it [at Vertex AI Sessions](conversations.md#kept-at-vertex-ai-sessions-too) | What it added stands below the last answer, with its name, until the next message takes it along. **Also at Vertex AI Sessions** at the top has the address of the copy |

- **It is one approval, in two places.** An answer in the conversation is in the inbox within two seconds, and the other way round, also when an entry is open there.
- **Before a yes goes out**, the page asks the business system once more. When something is different from what the card shows, the yes is not sent, and the card shows what is different. The Runtime asks a system at most every 10 seconds; if something changes in between, the gateway sees it right before the action, does nothing, and the agent asks anew.
- **A message is sent once**, however often somebody presses, and what was written stays until the Runtime has it.
- **Read out** are each answer, once and when it is whole, and each new card. Words that come one after the other are not.

The code is in `src/chat`: `talk.ts` keeps the messages and follows what happens, `entries.ts` puts the answers and the cards in their order, `words.ts` says how things stand, and `pages/TalkView.tsx` draws it. A page that shows a conversation somewhere else, such as beside a list, takes `useTalk` and `<TalkView>`. The cards, and what stands behind a tool, are loaded when the first one comes, with parts of the inbox.

## Starts

The page **Starts** (`areas/<area>/starts`) lists what starts runs in the area, for each workflow of the active releases: people, programs, the events of other systems with their address, and schedules with their next and their last time, in the zone of the schedule. It says how many letters began no run because they [only say thanks](only-thanks.md), how many runs wait in the line of a start and since when, which ones wait for a person because [one sender has sent so many](starts.md#one-sender-with-very-many), with what the last of them brought and two buttons for an operator, when a stop holds a schedule, when the settings name no secret for a start, so that all of its events are refused, and which roles may use a start beside operators and builders. With more than ten starts the page has a search for the workflow, the package and the name of a start, and the address keeps it. [starts.md](starts.md) explains each of them.

**By the clock.** Where the area has the part [`schedules`](schedules.md), the page has three tabs: by hand, by the clock, and by other systems. `starts/clock` lists every schedule with its next and its last time, with **Start now**, **Pause** and **Go on** for operators. `starts/clock?open=<package>.<workflow>.<start>` opens one below the list, with its form for administrators and its history, and `starts/clock?new=yes` a new one. A form that nobody has kept yet stays while you look at another page of the Console. The code is `src/schedules`: `form.ts` turns fields into a setting and back, `when.ts` the lines of five fields into words, and `words.ts` says everything in English and German. [What is tried again when it fails](tries.md) is `src/schedules/tries.ts` for the form and `src/tries` for the history and the page of a run.

**By other systems.** Where the area has the part [`event_addresses`](event-addresses.md), `starts/systems` lists the address of each start for events and those that the area has made. `starts/systems?open=<address>` opens one below the list: its form and its secret for administrators, and beside it what arrived, with **Take again** and **Send an example** for operators. `starts/systems?new=yes` is a new one. The code is `src/event-addresses`: `form.ts` turns fields into a setting and back, `places.ts` finds the places in a message, and `words.ts` says everything in English and German.

**Start a run by hand.** Operators and builders have the button **Start** at each start that is for a person, and so has everybody with a role that [the start names](starts.md#for-people-who-are-no-operators). Whoever has only such a role sees no other start here. Without one that is open to them, and without a run in their name, the pages **Starts** and **Runs** are not in the navigation. The page (`starts/<package>.<workflow>.<start>`) is a form of the `input` of the workflow, with the titles and descriptions of its file: groups of fields, and lists to which rows are added. An empty field is left out. What does not fit is said at its field, also in a group and in a row, and nothing is started then. Afterwards the page leads to the run.

- When the case has a run already, nothing new is started, and the page has the way to that run. Whoever sees only their own runs reads that the case was started before, when that run is not theirs.
- When no answer came, the button can be pressed again: the same values start no second run, also when each start is a case of its own.
- When another release became active meanwhile, the page says so and shows the new fields. What was written stays.
- When the workflow or one of its agents is [stopped](stops.md#who-hears-of-it-before), the page says it above the form, with the time until when.
- A field of the format `file` takes files where the area has the part [`files`](files.md); without it, the field is a text.
- The run of an operator or a builder acts as the agents do, and not in the name of the person, unless the workflow needs somebody: it uses a system with [the account of a person](person-access.md), or an action with a limit for each person. Then the page says so, names the systems and the actions, and starts the run in the name of whoever presses the button. For everybody else who may use the start, it always works in their name, and the page says that too.

**Files.** A person drops a file on its field, chooses it, or takes a photo on a phone. The field says which kinds it takes, up to which size, and which program looks for viruses in them, or that nobody does. Each file has a row: how far it is, what was found, and why it is not taken, with what to take instead. A list takes several at once, up to its `maxItems`.

- What the field does not take is not sent: the page itself looks at the size and into the content, as the Runtime does once more.
- The file goes in small pieces, three files at a time. When the line breaks, the session ends or the Runtime makes a mistake, the row says so, and the file goes on by itself behind what is there. **Try again** does not wait for that.
- The run can be started when every file is there and somebody has looked into it. While the program for viruses is away, the file waits.
- What is taken out, and what is left when the person goes away without a run, is deleted at the Runtime too. A person who loads the page again begins anew: a browser does not keep the files.
- The page shows nothing of what is in a file, only its name, its size and its kind.
- Operators, builders and administrators read beside the form what a program sends to do the same.

The code is `src/starts`, and that of the files is `src/files`: `sending.ts` brings them to the Runtime, and `FileField.tsx` is the field. The field for everything else (`src/ui/FormField.tsx`) is that of a question in the inbox.

**For each line of a table.** Where the area has the part [`start_lists`](start-lists.md), the page of a start leads to `starts/<package>.<workflow>.<start>/table`: the table, its columns beside the fields of the form, what would begin, and the button. `starts/lists` has the lists that were begun, and `starts/lists/<list>` one of them, with how far it is, why it waits, and what came of each line (`?state=failed` for some of them). The page of a run says for which line of which list it began. The code is `src/start-lists`: `table.ts` brings the table of a person to the lines that the Runtime gets, and `reasons.ts` says what does not fit.

## Changed tools

The page **Changed tools** (`areas/<area>/tools`) lists the tools of MCP servers that are not the approved ones any more, with the read or the action that waits for them ([mcp.md](mcp.md#when-a-tool-changes)). One of them (`tools/<package>/<kind>/<entry>`) shows the old and the new name, description and schemas side by side, with the changed words marked. Signs that a server can hide in a text are written out, such as `[U+202E]`. Only the owner of the entry gets the button to confirm. When the tool changes while somebody reads, the text on the page stays as it is, and the confirmation is refused, because it is for the text that was read.

A prompt of a server stands there in the same way, with its text as the instructions get it.

## Changed sources

The page **Changed sources** (`areas/<area>/sources`) lists the entries of the business map whose database, service or document is not as it was when they were approved, or whose last day is near or over, those of the reader first ([map-watch.md](map-watch.md)). It also names the sources that could not be read at the last look, and tells whoever looks after the area why, such as an account that sees no table. A source that nobody has set up yet stands on its own as **Nobody watches these sources yet**, with the way to its connection, and is no problem on the page **Problems**. One entry (`sources/<package>/<kind>/<entry>`) shows for each source what has changed in full sentences, whether the entry is still used, and which workflows and agents use it. Only the owner gets the button **It is still right**. As with a changed tool, the text on the page stays as it is while somebody reads, and a confirmation is for the text that was read. The sentences about a change are English in the German Console too. Below the list stand the numbers and tables with [answers that somebody found wrong](questions.md#was-that-right), until their owner has looked at them.

## Approved documents

The page **Approved documents** (`areas/<area>/pages`) is for the owners of documents ([knowledge.md](knowledge.md#who-approves-a-page)). It lists first what needs the reader: a document with a new version, and one whose last day is near or over. The Inbox has their number too. Below stands the search. It finds only what the person may read with their own account.

The page of a document shows what is approved now, and the text as an agent gets it. The text is read once, when the page opens, and never changes by itself: otherwise somebody would approve what they have not read. When the document has changed since, nothing is approved, and a button reads the new version. The last day is one year away until the person writes another one, also for a document whose last day is near. An owner approves and withdraws. An administrator only withdraws, and does not see the text there. Builders, operators and auditors see what is approved and change nothing.

`pages/answers` shows what an owner has said when two sources disagreed. The owners of one of the two and auditors read both passages there, and save the draft of a rule as a file. Builders, operators and administrators read which document is right and why, without the words of the documents.

On the page of a run, a read of documents names each document with its owner and its date, and what was found and not used, with the reason.

## Knowledge bases

The page **Knowledge bases** (`areas/<area>/knowledge-bases`) is there where the area has the part `knowledge`, for whoever sees at least one of them or may make one. [Knowledge bases of an area](knowledge-bases.md#on-the-page) says what each part of it does. How it is built (`src/knowledge`):

- `adding.ts` holds the files on their way. It belongs to the Console and not to a page, so it goes on while the person is elsewhere. Up to 200 files are one change of the base. What has arrived is written down in the tab, for the case that the page is loaded anew.
- `sources.ts` holds the rules of the form for a website and the words for its report. `scripts/__tests__/sources-page.test.ts` compares both with the Runtime, so a new reason of the Runtime needs its sentence here. `e2e/knowledge-sources.e2e.ts` tries the page with made-up sites.
- What this person may do comes with the base (`may`). `e2e/knowledge-bases.e2e.ts` compares for nine roles what the pages offer with what the routes let them do.
- What a person does there can take the page itself away, such as the base that they delete. Its dialog stays until it is known how it went, also when the answer got lost (`kept.ts`).
- Each tab but the first loads its own code and texts when somebody opens it (`BasePage.tsx`), so that a new one does not make the others slower.
- `saved-base.ts` reads a [saved base](knowledge-bases.md#a-base-as-a-file) in the browser, slice by slice, and believes nothing of it: the routes check each document again. `taking-in.ts` belongs to the Console as `adding.ts` does, and takes the settings, the documents and the questions in, one after the other. `e2e/saved-base.e2e.ts` goes the whole way.
- **Test a search** keeps the question out of the address and out of the storage of the browser, because it can hold a name. It is remembered while the Console is open, and no longer (`TestSearch.tsx`). The numbers of a measurement are said in `testing.ts`, whose tests count them against lists made by hand.
- **Several bases as one** are a page of their own under the list (`TestAsOne.tsx`), and a choice in the field **Search in** of **Test a search**. What both show is said in `together.ts`. The address names the group, and never the question. `e2e/knowledge-base-together.e2e.ts` tries it.

## Memory

The page **Memory** (`areas/<area>/memory`) shows operators and auditors [what agents remember](memory.md) from one case for the next one. They search by the subject, such as the number of a customer, or by words of an entry. An operator corrects an entry, deletes it, or deletes everything that an agent remembers about a subject, each with a reason. Somebody who was slower than another person or than an agent hears so, and nothing is written over.

Where the area has the part [`memory`](kept-values.md), a search on this page finds [entries that say the same in other words](memory.md#found-by-its-meaning), with how each was found. It also shows [how the memory grows](memory.md#how-it-grows-and-what-nobody-uses) by month and agent, with a list of what nobody has used for a year, to delete together. An operator deletes everything about a subject with every agent at once, and says what [has to stay for a legal case](memory.md#what-has-to-stay-for-a-legal-case).

**What is kept about me** (`areas/<area>/memory/me`) is for everybody who signs in, also without a role: [the entries about themselves](memory.md#what-is-kept-about-me), to correct, delete and save as a file. Whoever has no role anywhere finds the way there on the first page of the Console.

There is one more part, **Values of workflows**: what each workflow keeps from one run for the next one, when it changed last, and its history. An operator puts a value right, deletes it, or takes one entry out of a long list.

## Models

The page **Models** (`areas/<area>/models`) is there when the area has the part [`models`](models.md#models-in-their-order). It shows [which model plays each role, and which ones step in](models.md#the-page-models). Administrators and operators test them. Beside the roles stand [the providers](models.md#providers-on-the-page): how the Runtime signs in at each one, and which of its models have passed a test. With the part `settings`, administrators change the order and the values, and change providers, each time with a reason. [**Add a provider**](models.md#add-a-provider) is a page of its own (`models/add`): the makers of models that are ready to choose, what each can and where its data goes, its models with their prices, and a test before anything is saved. **Its models** on the card of a provider leads to the same list for one that is there. More than six roles or eight providers have a search. **Choose a model** leads to [every model that the area can have](models.md#choose-a-model), with its price, its size and your own test results, to compare up to four of them, to try them in the chat of Studio, and to give one to a role.

With the part `translations`, administrators and auditors see below the roles which model [puts a text into the language of its reader](approvals.md#in-another-language), and what its translations of a day may cost. With the part `settings`, administrators change both there.

## Quality

The page **Quality** (`areas/<area>/quality`) is there when the area has the part [`quality`](quality.md). Administrators, operators, builders and auditors see [how good the real work of each agent is](quality.md#the-page-quality), day by day, with the releases and the work that a judge did not find good. Runs, answers, whole conversations and calls of tools have a tab each, and the tab of the calls sets the tools side by side. **What is judged** (`quality/judged`) says whose work it is, by which judges and for how much money. With the part `settings`, administrators change it there, each time with a reason. More than twelve agents have a search. **Judge these runs** in the list of the runs leads to `quality/judge-runs`, where somebody has [the runs that they chose](quality.md#judge-the-runs-that-you-choose) judged at once. `quality/rounds` lists all of these rounds, 50 at a time and with a search, and `quality/rounds/<round>` is one of them. **Tests from real cases** (`quality/tests`) lists every [test that was made of a case](case-tests.md#in-the-console), for operators and auditors, 50 at a time and with a search.

## Channels

The page **Studio** (`areas/<area>/studio`) is there when the settings file has `studio.onPages: true`. Administrators of every area [connect the Runtime with Studio there, and decide whose signature under a release counts](connect-studio.md#the-page-studio). The page **Releases** says under **New in Studio** when the key that signs there does not count here yet, with the way to this page.

The page **Channels** (`areas/<area>/channels`) is there when the area has the part [`channels`](channels.md). Administrators, operators and auditors see each chat program in which agents of the area answer: whether it works, how many people are linked, which agents answer, and when the last message came. Administrators and operators send themselves a test message. Administrators [add, change and remove a channel](channels.md#set-one-up) there, and auditors see how it is set up. **Who is who** shows administrators and auditors which account belongs to each person who has written to a bot, 50 at a time and with a search; administrators undo a link. Everybody with a role sees and undoes their own.

## Connections

The page **Connections** (`areas/<area>/connections`) is there when the area has the part `connections`, `a2a` or `mcp`. With more than one, each has its list: **All**, **Ready connections**, **Agents of other platforms** and **MCP servers**.

With `connections`, administrators, operators, builders and auditors see [every connection of the area](connections.md#the-page), those of the settings file included, with its kind, its state and who uses it. `connections/all/<name>` is one of them. Administrators and operators test it. Administrators also give and replace its secret, change it, copy it to another area, take it over from the settings file and remove it, with the part `settings` too. **Add a connection** (`connections/new-connection`) has a form for each kind; `connections/new-http` and `connections/new-database` lead to two of them.

With the switch `questions`, the page of a database leads to **Questions in plain language** (`connections/all/<name>/questions`): what its tables mean and who sees which rows, a place to ask an agent about them, and, for administrators, a first description of what is in the database ([questions.md](questions.md#in-the-console)).

Where agents may ask [several sources](questions-across.md) (the part `across`), the page of a connection also says what **of the company map** stands on it, in the packages in use: first the things, numbers, links and objects about which no question has an answer any more without this connection, then the things that lie elsewhere too and would lack a part. Beside each one stands which other connections it needs. The question before a removal says it too.

**Ready connections** (`connections?list=ready`) are the [systems with which agents can work](ready-connections.md#the-pages-in-the-console), found by their name or by a task such as "send a mail". For each of them stands what it can do, which connections of the area lead to it, whose account they have, and who works with them. Administrators connect an account and take it back.

With `a2a`, the same people see the agents of other platforms that agents of the area may ask (`connections?list=agents`), how ours sign in there, and how much of it may be used. With the part `settings` too, administrators add one (`connections/new-a2a`) and change it (`connections/a2a/<name>`): the page reads the card of the other agent and shows whether its signature is right ([other-agents.md](other-agents.md#add-an-agent-on-the-page)). Beside it, **They ask ours** shows which of our workflows and agents others may ask, who may, how often that happened and what was refused. Administrators switch them on and off there, and send the address of a card to the other side ([asked-by-others.md](asked-by-others.md#switch-one-on)).

With `mcp`, the same people see the MCP servers that agents of the area use (`connections?list=mcp`): the address, how the Runtime signs in, and how many tools, texts and prompts are open. With the part `settings` too, administrators add one there and change what is open ([mcp.md](mcp.md#add-a-server-on-the-page)). A connection of the settings file is shown and not changed. When a change waits for a second administrator, the list says for which connection, and the page [Changes](#changes) has it.

## For programs

The page **For programs** (`areas/<area>/programs`) is there when the area has the part [`programs`](programs.md). Administrators, operators and auditors see how another program follows runs, which addresses the Runtime calls, for which events, and how the last call to each went. More than ten addresses have a search. `programs/<id>` is one address, and `programs/calls` lists what was sent and what waits, 50 at a time. Administrators and operators send a test, and send a call once more. Administrators add an address or allow a host, change it, switch it off and on, give it another secret and remove it, each time with a reason. A secret is shown once: when the answer with it got lost, the page says that nobody has it, and that a new one is needed.

### Use it from a program

With the part `programs`, each agent on the list and on its own page, each workflow and each start under **Starts**, and each conversation has the link **Use it from a program** (its address is that of the page it is on, with `/code` at the end). The page has ready code for this one agent or workflow in cURL, Python, TypeScript, Java and C#, a key that can do only this, and a try beside it. [Ready code](ready-code.md#the-page-use-it-from-a-program) describes it.

### gRPC

The page has the card **gRPC**, for the [gRPC interface](grpc.md). While it is off, the card says so, and who turns it on. `areas/<area>/programs/grpc` has the file from which a program makes its client, an example in Go, Java, C# and Python, how the interface stands in the settings, which programs of the area are joined to an access key, and each call beside the request that it is in REST. Without the setting, the page says how to turn it on, and no other page leads to it.

### Guardrails as a service

In an area with the part `organization_rules` the page **For programs** has the card **Guardrails as a service**, also where the part `programs` is off. `areas/<area>/programs/guard` is for [programs with a model of their own](checks-for-programs.md): the request in cURL, Python, TypeScript, Java and C# with the names of the area, **Try it**, how much was asked today, and the policies. Administrators write a policy with fields or as text, and see all of its versions under `policies/<name>`. `calls` lists each request without its text. The same numbers stand under **Content rules**. Builders and operators see everything but the names of the people who have tried one.

## Public agents

The page **Public agents** (`areas/<area>/public-agents`) is there when the area has the part [`public_agents`](public-agents.md): people without an account talk with these agents. Administrators, operators and auditors see for each one where it stands, how many talks there were today and how many questions had no answer, what they cost of the amount for the day, who was refused and why, how many cases went to a person, which walls hold, and what the agent may use. More than six agents have a search.

- **Administrators open an agent** of an active release, with a reason: in a window on the websites that they name, on a page of its own with a link, or for programs of others over A2A, when that part of the area is on. They change its limits, and what somebody else has changed in the meantime is not overwritten.
- **Close now** closes it for everybody in the same second. Nobody has to say why first. **Open it again** has the terms of before.
- **`public-agents/<id>`** is one agent: the line of script for the website, the websites that wanted the window today and may not show it, the address of the page, the address of the card for programs, and the questions without an answer. What a visitor wrote is shown one question at a time, to the roles that may read talks (`conversations.textsFor`), and each look stands in the [record of the area](record.md).

## People outside

The page **People outside** (`areas/<area>/outside`) is there when the area has the part [`flows`](outside-answers.md). Administrators, operators and auditors see at which domains people without an account may be asked, by which packages, who allowed it, when and why, and which kinds of values an email may say. Administrators change both, each time with a reason. More than ten domains have a search. The block **Design of emails** shows the [designs](mail-designs.md) of the organisation: which one the area uses, how an email looks in it, and which pages of the organisation may stand in front of ours. What is asked at the moment stands with its question or its approval in the [Inbox](#inbox).

The page behind the link of an email (`answer/<area>`) is for whoever is asked. It belongs to the Console and has nothing of it: no menu, no sign-in, and no way to another page. It has the design of the email.

## Alerts

The page **Alerts** (`areas/<area>/alerts`) is there when the area has the part [`alerts`](alerts.md): somebody is told by email, in Teams or Slack, or with a signed call when agents fail, cost too much or get worse. Its guide says what an alert can ask, and what a message holds.

- **For administrators** each alert has a switch, and its form opens beside the list (`alerts?open=<name>`, `alerts?new=yes`). An area without alerts gets the proposed ones with one press. Every change asks for a reason and stands under **Changes**.
- **Operators, builders and auditors** see the same without the form. Everybody else sees the page as soon as they were told of an alert, and only what they were told.
- **`alerts/<id>`** is where the link of a message leads: what is wrong, since when, who was told, and **I take it**. `alerts/told` has the last ninety days.
- **Secrets.** The address of a chat and the secret of a webhook are typed or made there once, and nobody reads them back. The page keeps an unfinished form while the person looks at another page, but never the address of a chat.

## Sealed box

The page **Sealed box and computers** (`areas/<area>/sealed-box`, in the list of pages **Sealed box**) is there when the area has the part [`sealed_box`](sealed-box.md) or [`computers`](computer.md). It begins with [where code and browsers of the area run now](outside-places.md) and what leaves the network with them, and with a card in which somebody [tries a search in the web](web.md). Below it, for the own box, administrators, operators and auditors see what code in a box can do, what a program of the Runtime tried from the inside on this server and was refused, which walls are in use, how many boxes are at work, and what was broken off today in the area. When the service does not work or does not answer, the page says why, and something that was *not* refused stands there in red. Administrators allow code in the area, and forbid it again, each time with a reason for the record.

## Changes

The page **Changes** (`areas/<area>/changes`) is there when the area has the part [`settings`](area-settings.md). Administrators and auditors see each setting that a page can change, whether its value comes from the settings file, from here or from both, and every change with who, when and why, the newest first. A long list has a search by setting, person and words of the reason. `changes/<number>` is one change: what it made different, compared with what held before it or with what holds now.

An administrator changes a setting with a reason and goes back to any older value, which makes a new change. When another administrator has to agree, the change stands on top of the page until somebody agrees, refuses it or takes it back. Whoever is slower than another administrator reads that change first and keeps what they have written. A setting that the settings file fixes has no button.

With the part `changes_overview` too, the page begins with the [overview](audit-overview.md#in-the-runtime): the changes of a time in numbers and charts, what is worth a look in the record of the area, and whether that record is whole. `changes?days=90&name=<setting>&result=refused` leads to the same numbers and the same list for everybody, and `changes/print` is the overview for paper.

## Requests of people

The page **Requests of people** (`areas/<area>/requests`) is there when the area has the part [`organization_rules`](runtime.md#new-parts-of-an-area). Operators note there what somebody asks about their own data, see where something of
them is, delete it, and say what the person was told. Auditors read it. [How it works](requests-of-people.md).

**Promises and deadlines** (`areas/<area>/promises`) has what agents have promised by a day, such as "a colleague will call you on Friday", and what letters want by one, and nobody has in hand. [How it works](promises.md).

**Mails that came back** (`areas/<area>/came-back`) has the mails of agents that could not be delivered after their run was done, such as because there is no such address. An operator says that somebody has seen to it, or that the address is right. [How it works](came-back.md).

**Who has said no to agents** (`areas/<area>/requests/said-no`) is the list that agents ask before each action: who does not want that a program decides about them alone, that an agent writes to them, or that an agent does anything about them. It
shows no name and no address, and finds somebody by their whole address or number. [How it works](said-no.md).

## Evidence

The page **Evidence** (`areas/<area>/evidence`) is there when the area has the part [`organization_rules`](runtime.md#new-parts-of-an-area), for administrators and auditors. It shows for a time of up to 400 days how often each kind of thing that proves
a rule happened, what was not as the rule says, with its run, and who changed what. Without a time it is this month. **Save the files** makes an archive for an auditor. [What each part means](rules-for-laws.md#the-evidence-of-an-area). A report of Studio leads
here with its days and one kind (`?from=2026-10-01&to=2026-12-31&kind=approvals`).

## People and keys

The page **People and keys** (`areas/<area>/access`) is for administrators and auditors. It lists who has which role, since when, who gave it and why, when they were here for the last time (only the day, where the area [does not say what one person has used](single-people.md)), and the [access keys](runtime.md#access-keys) of programs: what each one may do, who made it, until when it is valid, and when it was used for the last time.

When somebody else signs in with the address of a person who was not here since then, the page says so beside that person, and since when: their account gets no emails any more, because they would reach the other one ([what else goes with an address](runtime.md#when-somebody-leaves)). Press **Has left** when they have.

Both lists have 50 at a time. An area with more has a search above each: for people by a part of the name or the address, and by role; for keys by a part of the name or the beginning of the key, and those that still work alone.

**Give a role, and take it back.** Administrators have **Give a role** at everybody in the list, and **Take back** at each role that was given by hand. Both ask for the reason. It stands beside the role and in the [record of the area](record.md), which nobody can change, so write what an auditor may read there and nothing private. Before the role is given, the page says for which approvals of the active packages people with it are asked. A role that comes from a group of the sign-in service or from an address in the settings has no such button: take the person out of the group, or change the [settings](runtime.md#who-may-do-what). When somebody has a role in both ways and it is taken back, the page says that they still have it, and why. The last administrator of an area keeps the role until somebody else has it.

**A role for some days.** The dialog has a field for the last day, for somebody who stands in or who is here for a project. After that day the role is gone by itself, and the list of who had which role says "its last day was over". **Last day…** beside a role that was given by hand changes it, or takes it out. The last administrator who stays cannot get one.

**Somebody is away.** **Is away…** at everybody but themselves is for somebody who is ill and cannot say it. It asks for the days and for no reason ([when somebody is away](approvals.md#when-somebody-is-away)). The line of the person says until when, and **Is back** ends it after a second look. For oneself it stands above the inbox.

**Somebody without a role** is not in the list. An administrator writes the whole address with which they sign in, and gives the first role there. They must have signed in once, which shows them that they have no role here.

**Who had which role, and when** (`areas/<area>/access/roles`) answers "who could approve payments on 3 November?". For each role it says from when until when somebody had it, who gave it and took it back, and with which words. Look for a person by a part of the name or the address, for a role, and for a day: then it lists whoever had the role at some time on that day, by the clock of the area. It is read from the record of the area. What the settings gave stands there since the update that brought this page: for the time before, their roles have the day on which they began, and those that ended before are not there.

**Two people with the same name.** Wherever a page, a file or a message to a colleague names somebody of whom there are two, the address stands behind the name: "Anna Meyer (anna.meyer@acme.com)". It does so for who said yes to a payment, who changed a setting, whose costs these are, and in the files for an auditor. Small and large letters, a second space and the two ways to write an "ü" make no difference. Somebody who has left still counts, because old decisions name them. Two accounts with one address are one person, such as after a move to another sign-in service. Two of the same sign-in service are two people, so behind the address stands the day on which each was here first: "Anna Meyer (anna.meyer@acme.com, 2027-01-04)". Who has no address gets the end of their number instead. A name that only one person has stays as it is, and a greeting, the instructions of a model and a visitor of an open agent never get an address that was not there before.

**Somebody has left.** Administrators have the button **Has left** at everybody but themselves. After a second look it takes every role in the area away at once, also those of a group, and no group gives one back. Close the account at the sign-in service too ([when somebody leaves](runtime.md#when-somebody-leaves)). **Who has left** below the list names them, with who said it, when, and whether they were here again since then. **Is here again** lets the groups count from their next sign-in on. Auditors read the list.

**Make an access key.** Only administrators have the button. They write what the program is called, choose what it may do and the last day, a year from now at the latest. The key works until the end of this day, by the clock of the administrator. Three roles ask for more:

| Role | The page also asks for |
| --- | --- |
| **Action worker** ([workers.md](workers.md#let-it-in)) | The connection, and the functions that the worker may offer. The page lists those that the active packages call and those that the settings name, with the secrets that each one gets. Others are written, one in each line |
| **Agent of another kit** ([open-door.md](open-door.md#set-it-up)) | The agent of an active package, and the workflow whose cases it works on. When some tools of the agent need a person for whom they are used, the page names them: such an agent [does not get them](open-door.md#what-this-level-does-not-give) |
| **Program with its own model** ([checks-for-programs.md](checks-for-programs.md)) | With which policies the program may ask, and at most how often in a minute |

The role **Program of finance** is there in an area with [reports of what agents cost](usage.md#for-finance-programs). Its key reads them and nothing else.

**The key is shown once**, until the administrator says that they have kept it. It is not in the list, not in the address and not in the storage of the browser. When no answer came, nobody has seen the key: the page says whether it was made, and then it is taken back.

**Take a key back.** The next request of the program is refused. The key stays in the list with the day on which it ended. An [action worker](workers.md) ends, and what it had begun counts as lost.

### Who answers for agents, and what they may use

An agent, or a workflow whose steps call a system themselves, may use a business system only when a person answers for it and an administrator has given it the access ([identities.md](identities.md)). So a new release needs this once, after it was activated, and its page says who of it has no access yet. The list has everybody of the active releases, and first those who cannot work: nobody answers for them, a system is missing, the last day is over, or the person has left. Two that use the same account are told so.

An administrator presses **Give access** or **Change**, and chooses the person, the last day, and for each system the connection of the area whose account is used. It holds from the next call on. The page of an agent leads here when one of these things is wrong with it. **Take away** refuses each call from then on.

When two administrators change the same agent, the second is told and sees what the first wrote. Their own words stay in the form, and take the other's place only when they send them again.

## A file in your spreadsheet

The files that a person of the office opens are the list of files, the report of the cost of a month, the questions of a knowledge base and the results of a measurement, and a table that an agent shows. They have the words of the language in which you read the Console, and the signs of the region of your computer, which can be another one: a semicolon between two cells and `4,5` in Germany or France, a semicolon and `4.5` in Switzerland, a comma and `4.5` in the United States or the United Kingdom. The page goes by the language of your browser, because it cannot see the region. If everything stands in one column, your browser speaks another language than your spreadsheet: load the file there with **Data**, **From Text/CSV**.

- A text that would run as a formula begins with `'`. In a file with semicolons one such as `1.2.0` does too, or a release would become the first of February 2000.
- A spreadsheet takes the zeros in front of a number away: a cost centre `004711` stands there as 4711. To keep them, choose **Text** for that column when you load the file.
- A program that asks a route for the file gets commas and `4.5`, and names of columns that never change. It can ask for the others with `separator`: `comma`, `semicolon` or `semicolon_point`.

## A new page

1. Write `src/pages/<Name>.tsx`, a component that takes `ConsolePageProps` (`area` with the person's roles in it, `me`, and `rest`, the parts of the address after the page) and begins with `<Page title={…} known={…}>`.
2. Add a line to `PAGES` in `src/pages/index.ts`: its `path`, its title, and in `needs` the route whose callers see it. Its code is loaded when somebody opens it.
3. Put its texts into `src/i18n/locales/en.json` and `de.json`. A browser loads only the one that is read, so a unit test takes `textsOf` and `LOCALES` from `src/i18n/all.ts`, which has both. A text whose key ends with a word of the Runtime is found with `keyNamed`.
   A start loads less than 200 KB, and the texts are a third of it. `bun run build` counts them with the compression of Bun, as the image of the Runtime does; Node's makes them up to 1 KB smaller. When only this page and a few others show the texts of its beginning (`budgets.…`, `runs.find.…`), add the beginning to `LATE` in `src/i18n/late.ts`, and write `withLateTexts(import(…), 'budgets')` in `PAGES`, with each beginning that the page shows: they then come with the page, and no others. The title (`budgets.title`) stays with the start. A large part of a page, such as the pages of a scan, can do the same for itself with `OpenPage` (`src/inbox/pages/GivenFiles.tsx`). `late.test.ts` follows the imports and says what is missing.
   Whatever says that the page still reads or could not has `data-not-yet`, as `Waiting`, `KnownPart` and `ErrorNotice` with `isPage` have it: a [short tour](tours.md#for-whoever-writes-one) waits for that. The first page of a larger part gets a tour of its own.
4. Add a test in `e2e/`, with `expectAccessible(page)` on each state of the page. `fits(page)` at 390 and 320 pixels says when something is beside the window, or when a box is so narrow that a word of it is broken (`e2e/support/fits.ts`; in Studio `expectNoSidewaysScroll`). At these widths it also names what is too small for a thumb: every button, field and link that stands alone needs 24 pixels, with its label and with the room that `style.css` gives it on a touch screen (in Studio `apps/web/src/index.css`; `every-page.e2e.ts` there asks it of each page). `bench.signInAs(context, 'Ada', { finance: ['auditor'] })` signs a person in.
   A page is printed too, and saved as a PDF. `lostOnPaper(page, { words: true })` (`@nexgile/ui/on-paper`) says what is cut off on a sheet of A4, what lies over its text, and which words are too pale for white paper. `Button` and `LinkButton` are not printed; what else only helps on a screen gets `print:hidden`, and light words on a dark ground get `print:text-foreground`. `e2e/every-part.e2e.ts` looks at each page of the menu, `e2e/paper.e2e.ts` at single things.
   The same file opens each page in a browser that keeps nothing and refuses what it can, in one without room, and as a page without encryption (`@nexgile/ui/strict-browser`). So whatever the page keeps in the browser, or sends into its clipboard, stands in a `try`, and an id comes from `newUuid` (`src/api/names-of-requests.ts`), not from `crypto.randomUUID`.
   A field for a code, a path or an address says `spellCheck={false}`, and a box where Enter sends `enterKeyHint`, for the keyboard on the screen of a telephone. A dialog counts its height in `var(--seen, 100dvh)`, so that it stands above that keyboard on an iPhone too ([quality](../quality.md), `e2e/phone-keyboard.e2e.ts`).
5. Put each button that changes something into `e2e/support/buttons.ts`. `e2e/buttons.e2e.ts` presses all of them while the answer goes wrong, and fails when a request of the Console that changes something is not in this table. A button may turn into another one under the pointer: the second click of a double click does nothing there (`@nexgile/ui/second-click`), so a page needs no lock of its own for that. Nor does a press hit what has come to its place by itself in the last third of a second, such as the next line of a list into which a colleague has just put one (`@nexgile/ui/moved-under`). That is off in a browser that a program drives: a test for it takes `navigator.webdriver` away first.

| Name | From | Use |
| --- | --- | --- |
| `useAnswer(id, input, { every })` | `src/state/console.tsx` | What a `GET` route answers: `data`, `at` (when it came), `error`, `isLoading`, `refresh()`. It asks every 30 seconds while somebody looks at the page, and again when the Runtime is back. Parts of a page that show the same answer do not each ask: one does it for all |
| `useConsole().client(id, input)` | `src/state/console.tsx` | One request, for what changes something. It throws `ApiError` when the Runtime says no, and `Unreachable` when no answer came. With `mayHaveHappened` in it, nobody knows whether the change was done: read what holds before you send it again |
| `useTexts()` | `src/state/console.tsx` | `t(key, values)` and the `language` |
| `inWords(t, LIST, word, values)` | `src/i18n/in-words.ts` | The text for a word of the Runtime out of a list, such as a state or a kind. A page that was opened before the Runtime was replaced meets words that are newer than its list: then the word itself stands there. So a list is never read with `LIST[word].…` alone, and a `switch` over such a word has a `default` with `plainWord(word)`. `e2e/newer-words.e2e.ts` puts a newer word into every answer of each page |
| `serverNow()`, `useNow(everyMs)` | `@nexgile/ui/server-clock`, `src/state/console.tsx` | What time it is, for everything that a page counts or sends: an age, when it asks again, the last day of a key. The clock of the person's computer can be hours or days off, so `Date.now()` and `new Date()` stand on no page (`src/__tests__/server-clock.test.tsx`). `NEXGILE_E2E_WRONG_CLOCK` runs the browser tests with such a computer (`apps/web/e2e/README.md`) |
| `useConsole().address.go(areaPath(area, 'inbox', id))`, `<Link to={…}>` | `src/state/address.ts`, `src/ui/Link.tsx` | To another page. An entry of a list needs a real link (`Link`), so that the keyboard finds it again after "back" |
| `ListForm`, `ListField`, `ListPages`, `useIsLong` | `src/ui` | A search above a list and the ways to its other pages. What is asked stands in the address. The focus stays in the form after a search, and goes to the heading of the list with another page. `found` says how many entries the list shows then, and the form reads it out. What an empty page says comes from `nothingOn` (`src/ui/empty-page.ts`), so that a page behind the first one says nothing about the whole list. The route asks for one entry more than it shows (`pageOf` of the store), so `next` is null when nothing follows |
| `Question` in `Lingers` | `src/ui` | A button that asks once more, without a reason ([below](#what-is-read-out)) |
| `<Said>`, `useHeard`, `useConsole().voice.say(text)` | `src/ui/Voice.tsx`, `src/state/voice.ts` | What a person hears who does not see the page ([below](#what-is-read-out)) |
| `useKeptBar()` | `src/ui/use-kept-bar.ts` | For the `ref` of a bar that stays at the bottom of the window, with `data-kept-bar`. What the keyboard comes to is scrolled above the bar and is never behind it. Studio has the same in `apps/web/src/studio/kept-bar.ts` |
| `Page`, `Button`, `ButtonLink`, `ReasonDialog`, `Notice`, `ErrorNotice`, `NoAnswer` | `src/ui` | The parts of a page. `Page` shows the heading, the age of old data, and what stands there without an answer |

### A new button that changes something

An answer can get lost, a request may never arrive, and a session can be over at the moment of the click. The page finds out by itself what holds, and says it. It never says "it did not arrive" without knowing it, because the person would do it a second time.

| When | The page |
| --- | --- |
| The answer came | Goes on: the next page, or a sentence. When the button is gone, the heading of its part has the keyboard |
| No answer came | Keeps `new Lost()` in its state (`failureOf(error)` makes it, `src/state/lost.ts`), calls `refresh()`, and shows `<NoAnswer text="….unsure" at={known.at} lost={state} />`: nobody knows it |
| Then the Runtime answers, and it was done | Sees it in what it has read, and goes on as after an answer. For a row that is gone then, `useLostRemoval` in the list says it: the row calls its first function when the answer came, and the second when it got lost |
| Then the Runtime answers, and it was not done | `NoAnswer` says so. Everything that was written is still there |
| The session was over | Shows `ErrorNotice`. After the person has signed in again, it says that nothing was done and that it can be sent now |
| The page hears that it is done before the answer comes, such as of a deletion | Says it once, and never that the thing "does not exist": it remembers at the press that its person is leaving (`isGone` in `src/state/lost.ts`) |
| The person has gone on to another page before the answer came | Takes nobody away: `address.go` of a page works only while that page is open. Where one page shows one of several things, such as the alert that is open, what leads on goes over `useWayOn()`, which also knows whether the person is still there. |

- `Button` keeps the keyboard at its place: a button that is `disabled` while its request is on its way gets the focus back afterwards. Nobody has to write this again (`src/ui/use-kept-focus.ts`).
- `ReasonDialog` does all of it for a button with a reason: give it `at`, `refresh` and `hasArrived`, or `goesAway` when the button is not there any more after it was done, and in `said` the sentence that is read out when it is closed. When somebody else can change the thing meanwhile, `onOpen` is the moment to remember what the person has before them: send that version, and never put a newer text over what they write. `useSaw(version)` (`src/ui/use-saw.ts`) does it: `open` for `onOpen`, `send` around the request, and `saw` for what the question is about. The page asks again behind the dialog too, so the version that it knows at the press can be one that nobody has read; only after the refusal has been shown does the next press take it. `e2e/somebody-faster.e2e.ts` plays that for one button of each page, and with `NEXGILE_E2E_EVERY_BUTTON=1` for every button that stands in a dialog.
- `useSend` and `SendingNotice` (`src/inbox`) are for what must not be sent before the page knows what holds.
- When the page cannot find out, a second press has to be harmless, and the page says so. To start a run by hand is the only one of this kind: the same values start no second run.
- The name of the sentence for "nobody knows" ends in `.unsure`, by which the test finds it.
- After each button a sentence is read out that says what became of it. The entry of the button in `e2e/support/buttons.ts` has it in `hears`, and the test fails when the page does not say it, says it twice, or moves the keyboard after it.
- A button that stands there may be pressed. Who may press it is asked of its route, with `maySee({ needs: 'limits.set' }, area.roles)`, and not of a list of roles in the page. Somebody who reads that there is something to do, and may not do it, reads also who can: an administrator sees no memories, so the page says that it takes the role “Operator” or “Auditor” as well. `e2e/each-role.e2e.ts` opens one or two places of each part of the Console as somebody who has another role and no more; `NEXGILE_E2E_EACH_ROLE=all bunx playwright test --config e2e/playwright.config.ts each-role --project=chromium` opens every button with every such role, which takes an hour. A new part gets a line in its `ONE_OF_EACH`.
- A sentence that says who does something, such as "An operator installs one", names a role that may do it, and in German by the name that the role has on the first page: “Verwaltung” (or *Administrator*), “Betrieb”, “Freigabe”, “Prüfung”, “Entwicklung”. `src/i18n/__tests__/who-does-it.test.ts` holds both. Where a new kind of sentence belongs to one route, add a line to its `DOES`.

### What stays in its place

Each part of a page asks for its own answer. One that comes late would push down what stands below it already, and the button that somebody is about to press would be somewhere else. So what comes together with a part that waits, and stands below it, is not seen yet: until the part above has its answer, for two seconds at the most, and until the person does something (`packages/ui/src/lib/from-above.ts`; the pages of Studio have it too). What was seen once never goes away. A page does nothing for it: `Waiting` and `KnownPart` say that they wait (`data-answer-waits`). Where nobody knows yet whether there is such a part at all, `<MayCome known={…} />` stands in its place. `e2e/jumps.e2e.ts` opens some pages with answers that come in another order, and a run of the other tests with [`NEXGILE_E2E_JUMPS`](../../apps/web/e2e/README.md#what-jumps) writes down what moves on any page.

### What is read out

The Console has one voice: a box with `role="status"` that stands in it from the first moment (`VoiceBox`). A box of a page's own is not enough. Firefox reads nothing out of a box that was hidden while it was empty, or that comes together with its sentence, and in each browser the screen reader breaks off when the keyboard goes to another place in the same moment, as it does after most buttons. So the voice waits until the keyboard has rested for a third of a second, and until no dialog is open. It also waits as long as a page or a card says that it is loading (`Waiting`), and as long as an answer is on its way that a page asked for within a second after it changed something: over a slow line a page comes in steps, its code, a list and then the one entry, and with each the keyboard goes to another heading. Each step has five seconds. A `Waiting` with words of its own (`label`) stands for an answer that somebody asked for on the page, such as a search, and holds nothing back.

| What | How |
| --- | --- |
| A sentence that stands on the page and comes or changes | `<Said>` around the place where it stands. What stands there when the page opens is not read out, unless it `isAnswer`: the person has just asked for it |
| A sentence with a time or a number in it that changes | `<Said when={…}>`: it is read out when this value changes, and not each minute |
| What came out of a press and can stand below the window, such as the result of a test | `<Said isResult>`: the page also brings it into the window for whoever sees it. A box of another kind gets `data-press-result`. `e2e/buttons.e2e.ts` fails when nothing in the window is different after a press |
| The page has changed by itself, such as an approval that somebody else gave | `isAside`: it is left out when the person hears at that moment what became of their own button |
| A sentence that nobody needs who sees the page | `useHeard(() => …)`, or `voice.say(…)` in the handler of the button |
| What went wrong | A box with `role="alert"`, which is read out at once. Each refusal of the Runtime has a number of its own, so a page that asks again by itself keeps the first of the same refusals (`newsIn`): otherwise the box would be read out every few seconds, and nobody could note the number down. A dialog is opened with `openDialog`: otherwise Chromium has each box behind it read out again when the dialog closes After a press the page also brings it into the window (`packages/ui/src/lib/answer-in-sight.ts`). A sentence that answers no press has `data-not-yet`. |
| Something is on its way, such as a file that is being checked | A `<Said isAside>` of its own, and not the one of the result. It is taken back when the result is there, and is not read out after it |
| A list shows something else, after a search, on its next page, or after "back" | `found` of `ListForm`: "The list shows 3 entries." It does not compile without it |
| A link or a button with the same name as others, such as three requests for the same tool, or "Delete" in each entry of a list | `aria-describedby` with the line that tells them apart, or `of` with its id for a `ReasonDialog`. `src/ui/__tests__/which-of-them.test.ts` finds one in a list that does not say it. In a table the first cell of the row is read out anyway |

`role="status"` and `aria-live` stand nowhere else: `src/__tests__/borders.test.ts` holds this.

A press can also replace the button that has the keyboard, such as "Take back" by the question whether it is meant. If the old button goes away in the same moment, the person hears nothing at all: Orca loses its place, finds the new button by itself, and says nothing when the page then moves the keyboard to the same button. So the old part has to stay until the screen reader knows the new place:

```tsx
<Lingers isShown={state === 'idle'}>
  <Button autoFocus={wasAsked.current} onClick={ask}>{t('keys.takeBack')}</Button>
</Lingers>
<Lingers isShown={state !== 'idle'}>
  <Question text={t('keys.takeBack.more')} sure={t('keys.takeBack.sure')} isSending={state === 'sends'} onSure={takeBack} onBack={goBack} />
</Lingers>
```

`Lingers` keeps a part for 300 ms after its end, unseen. `Question` is a group whose name is the question, and its first button has the keyboard, so the person hears both. `autoFocus` stands in no other place but the filter of the runs, whose fields open below the choice that had the keyboard, which stays; the same test holds this.

### Listening to it

`e2e/buttons.e2e.ts` and `e2e/heard.e2e.ts` test in every browser what a page gives to a screen reader. Whether a person hears it is another question, and this command answers it with [Orca](https://orca.gnome.org), the screen reader of Linux:

```sh
cd apps/agent-console
bun run build
TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:<port>/postgres bun run test:by-ear --project=firefox      # or chromium
```

It needs Docker, and nothing else on the machine. It builds an image with the browsers of Playwright, a desktop without a screen and Orca (`e2e/by-ear/Dockerfile`), presses each button of the table with the keyboard, and compares what Orca says with `hears`. Then it does the same with what pages do by themselves (`e2e/support/stories.ts`) and with presses that move the keyboard (`e2e/support/moves.ts`). The last one is a whole case in both languages, from the link in the email over the sign-in to the decision (`e2e/by-ear/case.e2e.ts`). `-g "<part of a name>"` runs one of them. Only one page can be heard at a time, so all of them take seven minutes in one container; `--shard=1/3`, `2/3` and `3/3` in three terminals take three. For each test it prints everything that Orca said. With `BY_EAR_LOG=<file>` you also get what the browser told Orca, and why Orca said nothing.

Orca does not read the whole page here when it opens, as it does for a person until they press a key. The keys of Playwright go past it, so it would never stop, and it leaves out the names of groups, lists and dialogs as long as it reads.

Run it when you change `src/ui/Voice.tsx`, `src/state/voice.ts`, `ReasonDialog`, `Lingers` or the way in which a page moves the keyboard, and when Playwright brings other browsers. It does not run in CI. Nobody has listened yet with NVDA, JAWS or VoiceOver.

### Where the routes come from

The routes and their types are in `src/api/routes.ts`, which `bun run openapi` in `apps/agent-runtime` writes together with the [description of the API](runtime-openapi.json). The table of all of them would be 5 KB of every start, so `bun run build` lets each file bring the lines of the routes that it names (`scripts/late-routes.ts`). Write the name of a route in one piece, `'runs.list'`, in the file that gives it to `client` or `useAnswer`.

The description also says every error that a route answers with, because customers write their programs after it. A new error stands in `errors` of its route. An answer that the description does not have leaves the line `answer_not_described` in the log, with the route and the status.

The document allows no script and no style that is written into it (`style={…}` works, `dangerouslySetInnerHTML` does not), and nothing from another host. `src/__tests__/borders.test.ts` holds this.
