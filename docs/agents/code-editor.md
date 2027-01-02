# The files of a project as text

A project of Studio is a [package of files](package-format.md). The picture shows its workflows, and the business map its entries. The view
**Code** shows the files themselves: `/o/<organisation>/studio/projects/<project>/code`. The address keeps the file and the line
(`?file=workflows/refund.yaml&line=12`), so that a link leads to a place.

The code is in `apps/web/src/studio/code`. The editor is CodeMirror 6.

## Changing and saving

- All changes of all files are saved together, as one new version of the project (**Save**, or Ctrl+S). The sentence beside the button
  stands in the list of versions.
- Only what a person typed changes. Comments, the order of the fields, the line ends and the byte order mark of a file stay as they are.
- While a person has changes, they stay on the version they began with. When somebody else saves in between, the page says so, and saving
  puts [both changes together](projects.md).
- A file that nobody can read, such as YAML with a wrong indent, is not saved. The page names the line and the reason, and the text stays.
- What somebody types while a save is on its way is a change of the new version.
- A person whose role may not change the package can read and search the files.

## New files, and files that go

**New file** asks for the kind and the name, and both say where the file lands: an agent `letter-writer` is `agents/letter-writer.yaml`.
It begins with the smallest text of its kind that the [package format](package-format.md) takes (`newFile` of
`@nexgile/agent-spec/starters`). Sentences in it say what to write instead, and where it has to name something else, such as a model or an
object, it names the first one of the package. What a package has once, such as `connections.yaml`, is offered while it is missing.

**Delete this file** takes effect with the next save. Until then the file stays in the list with a line through its name, and can be taken
back. A file that was never saved is gone at once, so the page asks before.

## Words in all files

The field above the list of files finds words in all files, as they stand in the editor and not only as they are saved. Ctrl+Shift+F goes
there from the text. Capital letters make no difference unless the person wants that, and signs such as `$` and `*` are only signs. The page
lists the first 500 places and counts all of them. A place opens its file with the words selected.

## Two people change the same

When both changed the same place, the server refuses the save and changes nothing. The page then puts the person's changes onto the newest
version itself (`joinOrAsk` of `@nexgile/agent-spec/merge`): everything that goes together is in the text, and at the other places the
person's own words stay and are marked. Above the text stands what was saved there meanwhile, with **Keep my text** and **Take the other
text**. The same holds for one person who works in two windows. The person can also write the place anew and keep that. Nothing is saved before every place is decided, and undoing brings the last
question back.

- Whether two changes go together is decided by the fields of the file and not by its lines, as on the server: a limit whose number the one
  changed and whose currency the other is asked about.
- A script is joined line by line. Two changes with no line between them are asked about, because lines of a program belong together.
- When one deleted a file that the other changed, the question is about the whole file.
- **Put both together now** does the same before saving, as soon as the page says that there is a newer version.
- The places that are still to decide are kept with the draft in this browser.

## What is wrong

The [check of a package](checks.md) runs while somebody types, in a worker of the browser, on all files as they stand in the editor. A
mistake gets a line under it and a mark beside its number, the file gets a number in the list, and the bar below the text has all findings.
Each one leads to its place, and F8 and Shift+F8 go from one to the next in the open file. A screen reader says how many there are and what is
wrong in the line of the cursor, as soon as that stays the same for a moment.

- A version may be saved with mistakes. It cannot become a release.
- A key or a password that is new in a file asks before it is saved, because old versions of a project stay.
- A sign that nobody sees is a red dot in the text, and an [error](checks.md#signs-that-nobody-sees). The finding names it.
- The worker loads Cedar (4 MB) only for a package with policies. Without Cedar only the head of a policy is checked here.
- When the check stops, the page says so and saving still works. Then only what looks like a key by itself is found before saving.

"Show in code" beside a step of the picture leads to its lines, and "Show in the picture" above a workflow to the step of the line. The
picture shows what is saved.

## What fits here

While somebody types, and with Ctrl+Space, a list shows what this place can have: the fields that are still missing, with the needed ones
first, the values of the format, the names of things in the package, and what an expression can refer to (`${…}`), with its type. Enter takes
the chosen one, and where that leads to a next choice, the next list opens. So a whole step can be written with the list alone.

- The list comes from the JSON Schema files of the [package format](package-format.md) and from the list of places that the check uses. Both
  are in `packages/agent-spec` (`hintsAt` and `aboutAt` of `@nexgile/agent-spec/hints`), which work for a file that is no YAML at that moment.
- For the input of a step, a reference with the name of the field stands first, and only references with a type that fits are offered.
- In a script, the fields of the step's input stand behind `input["`, `input.` and `input.get("`, also of what a loop goes through, and the
  fields of the result in what the script gives back.
- In a policy, the names between the quotes of `Agent::"…"`, `Workflow::"…"` and `Action::"…"` are offered.
- The list opens by itself behind a letter, `: `, `- `, `${`, a point and a quote. Behind a word that is already whole, Enter makes a new
  line. In the first moment of a list Enter does so too.
- What a word means is shown when the pointer rests on it, and with Ctrl+Shift+Space, also to a person who may only read.
- Below the text, **What fits here** and **What this word means** do the same without a key, for a tablet and a phone, and so do **Undo** and
  **Redo**. Where nothing is known, the page says so at the cursor.
- It runs in a worker of its own, beside the check. When that fails, nothing is offered and writing goes on.

## Nothing is lost

Leaving the page with changes asks first: by a link, by Back, by signing out and when the tab closes. What is not saved also stays in this
browser, in the IndexedDB database `nexgile-studio-drafts`:

| | |
| --- | --- |
| For whom | for the same person in the same project. Somebody else who uses the browser is not shown it |
| When it is written | at most 0.3 seconds after a change, and at the latest when the tab goes away |
| How long | until it is saved or thrown away, at most 30 days |
| Signing out | deletes it. When the session only ended by itself, it stays, and is offered after the next sign-in |
| Two tabs | each writes a draft of its own, and a draft that is open in a tab is not offered in another |
| Studio is turned off, or the right to change projects is gone | it stays, and is offered when the page is back |

### What was typed into a form

The other views hold less: a reason, the input of a try, the message to the assistant. What somebody typed there and did not send stays in the
tab (`sessionStorage`, `apps/web/src/studio/unsent.ts`). It stands in its form again after another page, a reload, a new sign-in and a session
that ended by itself. Sending it or **Cancel** takes it away, and so do signing out and closing the tab.

| View | What stays |
| --- | --- |
| Business map | a change of an entry, a reason, a note, a new owner, for each entry by itself |
| Tests | a new set, and who was right about a case |
| Try it | the input for each workflow or agent, the answer to a question, a no with its reason. An input from a file of more than 200 KB does not |
| Releases | the words of a request, a review and an exception, the name of a key and a public key. Never what may be a private key |
| Assistant | the message and its documents, for each chat |

The key in the browser holds the id of the person, so somebody else who signs in in the same tab is not shown it.

### When the service does not answer

| What happens | What the person sees |
| --- | --- |
| A page or a part of it cannot be read, because the service is away or starts again | why, beside **Retry**, for as long as that is so. A try, the releases and the connected Runtimes look again by themselves, the other pages with **Retry**. One press asks for every part of the page that got no answer |
| The answer to a press gets lost once | nothing: the browser sends the same request again by itself, and the service does nothing twice |
| The answers get lost for longer | that the server cannot be reached, and everything that was typed is still there. The same press once more finishes what it began, and nothing happens twice (`apps/web/src/studio/once.ts`) |
| Something was deleted and the answer got lost, or somebody else deleted it | the next press says that it is deleted |
| Somebody else really was faster | what is true now, and that it was somebody else |

A route of Studio that changes something and may not happen twice says `idempotency: 'supported'`, and its page sends the key with `useOnce`.
A new Runtime has no key, because its answer holds a code that is shown once: after a lost answer the same press makes a new code for the
Runtime that the first one made (`apps/web/src/studio/runtimes/dialogs.tsx`).

### While an answer is on its way

Nobody has to wait for an answer: a person approves an entry and opens the next one, or goes to another view.

| What the person does meanwhile | What the answer does |
| --- | --- |
| Opens another entry, release, try, chat or set, or another view | changes what it is about, and does not pull them back. The words about it do not stand above something else |
| Types into a field, or goes to another button | leaves the focus there. Only when nobody uses it, the focus goes to what the answer brought |
| Presses twice out of habit, and the button is another one by then, such as **Open it again** in place of **Close the note** | the first thing only. The second click of a double click, and Enter held down, do nothing on a button that the first press brought (`packages/ui/src/lib/second-click.ts`, for every page of the web app and of the Console) |
| Filters or searches the list of the map | leaves the filters alone, and the next entry is one of those that they leave |
| Goes on in a form that stays open after it was saved | the form stays locked and shows what was sent until the page has read what holds now, for three seconds at most (`useHolds` in `apps/web/src/studio/seen.ts`). Otherwise it would show for a moment what was there before |
| Goes on, and it did not work | a notice says so on whatever page they are, with the reason and **Go there**. It stays until the person closes it. What they had written is still in its form |
| Goes on, and no answer comes | the same notice says that nobody knows whether it worked, and to look there first |

All of it is in `apps/web/src/studio/meanwhile.ts`: a page or a form calls `usePress` at the press, and gets what the answer may do;
`useStillAt` says whether the person is still where they pressed. A new view goes to another page or moves the focus after an answer only
through these. `e2e/studio/slow-answers.e2e.ts` holds the answers back.

### What a person hears who does not see the page

| What happens | What the screen reader says |
| --- | --- |
| A press changes something | the place where the focus is now, and then one sentence about what became of the press |
| The button does nothing any more, such as **Take it back** after the last change | the focus stays on it, and it is said to be locked (`notNow`, `apps/web/src/studio/not-now.ts`) |
| **Show more** | the first entry that came (`MoreButton`, `useFirstNew`) |
| A form is not sent, because something in it is missing or wrong | the first field that is wrong, with what is wrong about it (`first-wrong.ts`, for every form of Studio) |

A sentence for it stands in a place with `role="status"`: `SaidHere`, which is on the page before its first sentence. The browser does not read
these places out itself. One voice does, for Studio, Specs and the settings (`apps/web/src/shell/voice.ts`, started in `ShellFrame`): it waits
until the focus has rested for a third of a second, because what is read out with the focus cuts off what was said before it, and it leaves out
what the focus has read out. A place with `data-aside` is left out beside other sentences, such as the number of entries after "You approved the
rule". In a dialog the browser reads out what its places say. A place with an `aria-live` of its own is left to the browser too: use it only for
what comes sentence by sentence, such as the answer of an agent.

What went wrong stands in a place with `role="alert"`, which the browser reads out at once.

`e2e/studio/heard.e2e.ts` and `e2e/heard.e2e.ts` test what a page gives to a screen reader. Whether a person hears it, this command answers with
[Orca](https://orca.gnome.org), the screen reader of Linux, in the container of the [Console's tests](console.md#listening-to-it). It needs Docker
and the local stack (`bun run cloud:dev`), and takes about three minutes:

```sh
cd apps/web
bun run test:by-ear --project=firefox      # or chromium
```

For each press it prints everything that Orca said. Run it when you change `voice.ts` or the way in which a page moves the focus. It does not run in
CI.

### Links, tabs and the way back

What is open in a view stands in its address, so a link leads somebody else to the same place, and the title of the tab names it: what is open,
the view, the project, the organisation. `useNameInTitle` (`apps/web/src/studio/project/title.ts`) says what is open; it takes `undefined` as
long as the name is not read yet, so that a screen reader does not hear the name of the view between two entries. A page outside of a project
that shows one entry, such as an agent or a person, says its name with `useEntryTitle`.

| The link names | What the page does |
| --- | --- |
| A workflow or a step that this version does not have | says so and shows another workflow, without one of its steps open (`canvas/linked-place.ts`) |
| An entry, a release, a set, a try or a chat that is gone | says so where it would stand |
| An id that is none, because the link was cut off | says that the link leads nowhere, and shows the list. A view that names something new in its address adds it to `project/link.ts` |

`e2e/studio/addresses.e2e.ts` opens all of them.

"Back", "forward" and a reload bring the place in a long list again: how far down it was, how much of it had been asked for with "Show more" (up
to 1,000 lines), what was unfolded, and the keyboard is at the link that was followed. A visit by a link begins at the top.
`apps/web/src/studio/kept-place.ts` keeps it for each entry of the browser's history, in the tab. A new list that scrolls gets the attribute
`data-keeps-place`; one that comes in pages reads `keptCount` at first and says with `useKeepPlace` how long it is. `e2e/studio/places.e2e.ts`
goes through all of them.

## How large, how fast

Measured on 25 December 2026 with the production build and Chromium on a machine with 4 cores (`code-large.e2e.ts`, `code-findings.e2e.ts`,
`code-hints.e2e.ts`; the 95th percentile of the time from a key to the letter on the screen):

| | A letter | |
| --- | --- | --- |
| A workflow of 5,000 lines | 28 ms | the finding 160 ms after the last key, the list of what fits 194 ms |
| A text of 1 MB, the most that a file may have | 29 ms | pasted in 81 ms |
| A package of 2,000 files, the most that it may have | 19 ms | 19 ms in the field that finds words in all of them |

The budget is 50 ms (`keystrokeToPaintMs` in `apps/web/quality/budgets.json`), and 300 ms for a finding. A text of 1 MB without one empty line
is a single paragraph, which Markdown has to read again at each letter: there a letter takes about 95 ms.

## With the keyboard

Ctrl+S saves and Ctrl+Shift+F finds words in all files, wherever the focus is on the page. Tab indents. Who wants Tab to go to the next part
of the page switches that below the text, and the browser remembers it. Escape first closes what is open in the editor, such as the list or
the search (Ctrl+F), and then leaves the text.

## Tests

- `apps/web/src/studio/code/__tests__`: the changes and how they become a version, what stays in the browser, the languages, the findings, the
  list of hints, the places that two people changed, words in all files.
- `packages/agent-spec/src/hints/__tests__`: what is offered at each kind of place, and everywhere in the examples. `src/starters/__tests__`:
  the new file of each kind.
- `apps/web/e2e/studio/code.e2e.ts`, `code-findings.e2e.ts`, `code-hints.e2e.ts`, `code-together.e2e.ts`, `code-files.e2e.ts`,
  `code-large.e2e.ts` and `code-rights.e2e.ts`: the page in a real browser.
