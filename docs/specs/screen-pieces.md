# The pieces of the Specs screens

Every new screen of Specs is put together from the same few pieces, so that a person who knows one screen knows the others.
Each piece is tested once, for contrast, keyboard, screen readers and phones. This page says when to use which one, and when not.

`/dev/pieces` shows the small ones in all their states, in the light and the dark theme beside each other. The page is only in a
development build (`bun run local:dev --detach --local-db`, then http://localhost:5180/dev/pieces).

## The page bar

![The top of a page: Project settings, a chip Organisation, one grey fact, the faces of three people, the buttons Search Specs and Ask the agent, and three dots](assets/page-bar.webp)

`PageBar` (`apps/web/src/specs/components/PageBar.tsx`) is the one line at the top of every page of a project: 38 pixels, at every
width. `ProjectFrame` takes it as `bar`. A page has one, and nothing of its own above the text.

| Part | What stands in it | What does not |
| --- | --- | --- |
| `title` | the name of the page or of the thing that is open. It is the `h1`; `isHeading={false}` where the text below begins with it | a number of things, or a sentence |
| `state` | one chip: where it stands (Draft, Waiting for approval) or who sees it. `good`: done or agreed, `wait`: somebody has to do something, `bad`: something is wrong, `neutral` and `accent`: only a fact | a second chip. What else is true of it is the fact, or stands in the page. `control` puts a control in the place of the words, for a state that is changed here (a work item's) |
| `fact` | the one thing that people look for up here, in a few words: which version, when it changed, whose it is | anything that has to be read before going on: it is the first part to leave the line |
| `people` | who is here, or whose it is; `peopleLabel` says which. Three faces, then a number, which is a button: it opens the list of them all, by name | the people who may see it: that is the project's Members |
| `actions` | the one or two things that most people come for. The one that is next is `primary`. TypeScript refuses a third | what is needed once a month, and what cannot be undone |
| `menu` | everything else, in groups with a name, each entry with a verb. What is not for this person is left out (`false`); what cannot be done just now stays, with `notNow` that says why | what is already a button: the bar puts it there itself when there is no room |
| `back` | on a page that was opened from a list: the way back to it, by its name | the way to the page above: the menu of the project has that |
| `walk` | the steps [through that list](#one-after-the-other) | |

**`menuOpen`** is a ref for a page whose bar is replaced while it loads, such as a document whose editor brings its own: a menu
that somebody opened before stays open.

**A page without a bar of its own** (test runs, demands, releases and the other smaller tools) gives `ProjectFrame` only what is its own, in
`own`: a `state`, a `fact`, the main button as `action` and everything else as `entries` of the menu. The frame adds the name, the search and
**Ask the agent**. The page then has no heading, no sentence about itself and no row of buttons: it begins with its content.

**What has no room** goes into the menu, with the same words: first the fact, then the people, the second button, the first button. The main
button of the page stays longest, wherever in the line it stands. The name and the state stay; when they are cut, the menu says them whole. The bar measures itself and not the window, because the
agent's drawer takes room from the page. No page has to do anything for that, and none should hide a part by the width of the window.

**The same menu elsewhere.** `MoreMenu` of the same file is the menu alone, for a place with a line of its own, such as the
[sheet](#the-side-sheet) of a work item.

**Keys.** `shortcut` is only shown and read out. The page listens for the keys itself, also while the button is in the menu.

**For tests:** `[data-page-bar]`, `[data-bar-action="<id>"]` for a button, `[data-page-bar-menu]` for the three dots,
`[data-bar-entry="<id>"]` for an entry. `data` gives a button or an entry a name of your own, such as one that older tests know.

## One after the other

A page of one thing that people come to from a list has `WalkSteps` in its bar (`walk` of `PageBar`; `apps/web/src/specs/components/walk/`): two arrows with **4 of
23**, in the order and with the filters of the list, and the keys J and K. Feedback, open points and work items have it; the comments of a document
([`comments/walk/`](comments.md)) and the differences have their own.

```tsx
const source = useMemo((): WalkSource<OpenPointDetail> => ({ around, read, open }), […])
const [walk, state] = useWalk(source, pointKey)

<PageBar back={{ to, label }} walk={<WalkSteps state={state} label={…} title={…} onPress={press} />} … />
<WalkNote state={state} onPress={press} onLook={walk.look} list={<a href={…}>…</a>} />
```

- **`around(key)`** answers where it stands, how many there are and the next ones on both sides. A server that can say so is asked for it
  (`specs.feedback.around`). A list that is read page by page is made into one with `pagedAround`; a list that exists only on the screen, such as a board, is
  handed on with the link: `<ShellLink state={handOn(refs, at)}>` or `openFullState` of a `SideSheet`, and `useHandedOn(at)` on the page.
- **`read(ref)`** reads one of them. The next is read beforehand. What is gone (404) is passed over; what cannot be read leaves the person where they are, and
  `WalkNote` says so with **Try again**.
- **After a decision** call `walk.decided()`: it asks for the place anew and, when the thing has left the list, opens what comes after it; `decided(true)` goes on
  in every case. `walk.look()` only counts again, such as after a colleague's change.
- **The page is drawn anew for each thing** (`key`), so that nothing of one stands in the next. The bar with the steps stands above that `key`: the focus stays on a pressed arrow, and
  otherwise goes to the new title. Words that were begun need a place of their own, such as `useUnsentText`.
- **The list** gives its links the filters in the address and calls `useStandAtLastRead` (`last-read.ts`): whoever comes back stands at the row that was read last.
- The arrows replace the step in the browser's history, so Back leaves the page.

## The line above a list

One line stands between the bar and a list: which list it is, the search, and **Filters**. `FilterFold`
(`apps/web/src/specs/components/FilterFold.tsx`) makes it: what people choose most is given as its children, the other filters as `fields`.
They are folded behind the button, which says how many of them are set, with **Clear filters** beside it while one is. `after` stands at
the end of the line: how many there are, or their order. `LineSearch` (`ListSearch.tsx`) is the search for that line; its name is read out,
not drawn. `besideTabs` of `ProjectFrame` puts the line beside the lists of a project (Specs, Features, Product).

**For tests:** `[data-filters-open]` is the button, with the number of the filters that are set; `[data-filter-fields]` holds the folded
ones. `apps/web/e2e/specs/support/own-bar.ts` opens the menu or the filters where a test needs what is in there, on both kinds of screens.

**What is chosen in that line is in the address.** `useInAddress(read, write)` (`hooks/useInAddress.ts`) is a `useState` whose value the
address holds: `read` makes it from a query, `write` makes the query. A reload, a copied address and Back from a row show the same list. It
goes the other way round too: whoever moves to another address of the same page, such as with the page's own entry in the menu, sees what
that address says. The address changes in place, so Back leaves the page and does not undo each choice. `e2e/specs/specs-addresses.e2e.ts`
does this with every list; a new one gets a line in its `LISTS`.

## A long list while others work

A list that is read page by page, with **Load more**, is `useLongList` (`apps/web/src/specs/components/use-long-list.ts`); one of a table in the
settings is `usePagedList`. Both have the same rules, and a page does not write its own:

- Read it again with `reads.refresh()` when a colleague changed something. It is read as long as it is shown, and swapped in at once: whoever stands in
  the third page stays there.
- **Load more** and reading again are one reading, whichever began first. The page that somebody asked for comes, once, and the button comes back.
- What changes while the list is read is read once after it. A long list comes to its end, also while a pipeline writes several results a second.
- Reading again that fails says nothing, and the rows stay. A page that somebody asked for says it, and the press can be repeated.
- Another filter is another list (`of`). The rows of the one before are shown only with `keeps`.

After an action of the person, call `reads.refresh()` too, never `reads.load()`: that one is for **Retry** after the first page failed.

## Cards, chips, counters, empty pages and tips

All are in `apps/web/src/specs/components`. A title has at most 60 characters and a sentence 160: a longer one is cut with "…" for
the eye and read out whole, so nobody should have to rely on the end of a long name.

| Piece | Use it | Do not use it |
| --- | --- | --- |
| `AlertCard` | when something is wrong or waits for this person, and there is **one** thing to do about it. `warning`: something does not fit. `question`: an answer is needed. `info`: good to know. `done`: it is finished, go on. At most one quiet way beside it, such as "Not now" | for a request that failed (`SpecsProblemNotice`), for three choices, or for a fact that nobody can act on: write it into the text |
| `KindChip` | to say what kind of problem a finding is: **Contradicts**, **Missing**, **Unclear**, **Written twice**, **Differs**. With `count` it is the number of a kind ("2 contradict"), and none shows nothing | for the state of a page or an item, or for a word of your own: these five words mean the same everywhere |
| `CountChip` | for how many things wait at a place of the menu or the tree. `waiting`: a person has to look. `quiet`: how many there are. Always with the words that a screen reader needs ("3 open flags"). 0 shows nothing | inside a sentence, or for a number that is the point of the screen: write it as text |
| `EmptyWays` | in a list inside a page where nothing is yet: what the place is for in one sentence, the way that is best for most people, and up to three others. A field can take the place of the main way. `note` says who can do it, for a person who cannot | for a whole place of a project (`PlaceEmpty`), or when a search or a filter finds nothing (`NothingFound`) |
| `PlaceEmpty` (`apps/web/src/specs/help`) | for a place of a project with nothing in it. It has the words of the place, and shows the card of the page's word beside them | see [What a place says while it is empty](#what-a-place-says-while-it-is-empty) |
| `NothingFound` (`apps/web/src/specs/help`) | when a search or a filter finds nothing: it repeats what was looked for, names the filters, and one press shows everything again | when nothing was looked for: that is an empty place |
| `CodeReadState`, `CodeReadList` (`apps/web/src/specs/code`) with `useCodeReads` | wherever it matters whether the agent has read the code: **Waiting**, **Reading**, **Ready**, **Partly read**, **Failed**, with the numbers of files, what was left out, and **Try again** for who may. All places of a project share one source, so they say the same at the same time. `size="line"` where the page is about something else | for the code that belongs to one design (`CodeCoveragePanel`), or for a word of your own about the reading |
| `WordTip` with `WordTipButton` | for a word of the product that a new person cannot know. A closed card stays closed for this person, in every project and tab of the browser; the small (i) beside the heading opens it again. `useWordTip('requirement-page', byItself)` joins the two: `byItself` says whether it opens before the person touched it, which is right where the first one is made | for help with one button (its words should say it), or for a rule that matters every time: that belongs into the page. The ten words that have a card are in `help/words.ts`; do not add one without a reason, each is one thing more to read |

A press on a button of a card or an empty page may give back a promise. Until it is answered the button shows that it is going on, and
no button of the piece can be pressed again. What went wrong is for the page to say.

`data` gives a button of a card or an empty page the `data-…` marks of the page's own button that it stands for, so that tests and links
that look for that button find it here too.

An `AlertCard` that comes while the page is open gets `appeared`: a screen reader then reads it out once, without interrupting.

### What a place says while it is empty

`ProjectFrame` takes `word`, one of the ten words: the page then has the small (i) beside its name, and the card under its line when somebody
opens it. With a mouse the (i) is drawn while the pointer or the focus is there, so that a page at rest has no control more. In the place of an empty list stands `PlaceEmpty` with the name of the place (`help/places.ts` has the words) and `ways`:

- **The first way is the one for most people.** With the agent it is usually to begin with it: `useAskAgent` opens a new chat with the
  request filled in, and nothing is sent before the person sends it. It gives `null` where the agent is switched off; leave the way out then.
- **What rests on a requirement** uses `PlaceAfterRequirement`: while the project has no requirement page, "Begin with a requirement" stands
  in the place of the first way, which would have nothing to draft from.
- **Only what this person can do.** Leave out (`false`) what would be refused. Without a way of their own they read who can do it, and get a
  good example. `mayMake={false}` says so where the ways that are left make nothing, such as "See all files".
- **The page around it is quiet.** No search, no filters and no second main button while there is nothing to search: hide them while
  `items.length === 0` and no filter is on. Wait for the answer before you call a place empty: "nothing yet" for a second frightens people
  who have a hundred.
- **Archived is not empty.** When all that there is has been archived or decided, say that (`sentence`) and lead to it.

A page where somebody begins and that is no list, such as **New change**, puts `BesideWord` around its content: the card stands beside it the
same way.

In a dialog `useWordHelp(word, byItself)` gives the (i), the card, and `seen()` to call when the dialog closes, so that the card opens by
itself only once.

## Rows of one line

`RowList` (`apps/web/src/specs/components/RowList.tsx`) is a list with one quiet line for each thing. Use it for every list of things that a
person opens or acts on. Not for a table whose cells are changed in place (`TableView`), and not for texts that have to be read whole.

What stands in a line, from the start to the end:

| Part | What for | When there is little room |
|---|---|---|
| `symbol` | what kind of thing it is | stays |
| `name` | a link (`href`), or a button (`onOpen`); with both, a plain press does `onOpen` and the address is for another tab. `told` is what a screen reader says right after it, for a fact that people choose by | cut last, the whole name in a tooltip |
| `second` | more about it, in grey | cut, then left out |
| `chips` | at most two: a state, a kind | the second is left out first |
| `facts` | at most two short facts at the right end: a day, a number, a person | left out before the chips; `brief` says the first one in a word or two where there is no room for it, such as on a phone |
| `actions` | everything that can be done with it, in the menu at the end | stays |

What is left out on a small screen must stand on the page that the row opens. A row is 32 pixels high, 40 for a finger. The menu shows while
somebody is at the row, and always for a finger. The right button, or the key for menus, opens the same one.

**An action** has words that begin with a verb and an `href` or a `run`. When `run` gives a promise, the row waits: its button turns, a second
press does nothing. When the promise is refused, the row says why below its line (`problemOf` finds the words), until the next action. An action
that asks first opens a dialog and gives no promise. Put what takes something away last, `danger` and `apart`.

**Choosing** is there when the page gives `chosen` and `onChosen`. A box takes the place of the symbol while somebody is at the row, and in all
rows once something is chosen.

What can be done with the chosen ones stands in `ChosenBar`, and what came of it in `SaidAtFoot` or, when it was refused, in `RefusedAtFoot`
(`apps/web/src/specs/components/AtFoot.tsx`). All of them stand in one `AtFoot`, at the foot of the window over the list, so they are in sight
wherever in a long list somebody ticks, and no row moves when they come. The list gets `CLEAR_OF_FOOT`: a row that gets the focus is not under
the bar. After a change the page reads as many rows again as it showed, not the first page.

| Key | What it does |
|---|---|
| Tab | enters the list at the row where somebody was, and leaves it |
| Up, Down, Page Up, Page Down, Home, End | another row |
| Right, Left | the menu of the row, and back to its name |
| Enter | opens |
| Space, with Shift | chooses the row; all rows between |
| Escape | lets go of what is chosen |

When a row goes away, the one that takes its place has the focus. A list with more than 200 rows draws only the ones in view; give `rowOf` the
same function on every drawing (`useCallback`) then. The first page with rows is [Questions for people](question-sets.md).

## Long texts

`ReadOn` (`apps/web/src/specs/components/ReadOn.tsx`) folds a long text to its first lines (`lines`, twelve from the start) with **Read on** under it. What
fits is shown whole, without a button. The whole text stands in the page also while it is folded: the browser's search finds it, and whoever
comes to a link in the hidden part with the keyboard sees it unfold.

## The side sheet

![A list of work items on the left with the row SHOP-2 marked, and the sheet of SHOP-2 over the right two thirds: key and state, buttons for the item before and after, as a page and close, the text, and the fields at the side](assets/side-sheet.webp)

`SideSheet` (UIK-2) shows one thing of a list, or what belongs to a text, beside the page. The page stays as it is: its scroll
position, filters and ticked rows do not change, and another row can be pressed while the sheet is open.

- **Use it** for what a person looks at one after the other and then goes back: a work item, a map of connections, a difference.
- **Do not use it** for a question that has to be answered now (a dialog), for the agent (its drawer), or for a page that people work
  in for a long time: give that a page, and let the sheet lead there with `openFull`.

```tsx
const sheet = useSheet()

<SheetLink sheet={{ kind: 'item', id: item.key }} href={workItemPath(…)}>{item.title}</SheetLink>
{sheet?.kind === 'item' && (
  <SideSheet sheet={sheet} title={…} is={…} before={…} after={…} openFull={workItemPath(…)}>…</SideSheet>
)}
```

**The address.** What is open is one parameter of the query: `?sheet=<kind>:<id>`, such as `?sheet=item:SHOP-2`. The kind is a word of
small letters and dashes that says which screen draws the sheet. The id is what the screen knows the thing by, at most 200
characters; it may hold any character, also a colon. A kind that a page does not know shows nothing. In use:

| Kind | Id | Drawn by |
| --- | --- | --- |
| `item` | the key of a work item | `items/ItemSheet.tsx`, on the table, the board and the roadmap of work items, in My work and on the Epics page |
| `passage` | the id of a comment thread | `comments/PassageSheet.tsx`, on the page of a document: the place that a finding contradicts |
| `links`, `links-map`, `links-list` | what the [connections](connections.md) are of, as `<kind>:<id>`; then the open box and the kinds that are unfolded | `connections/ConnectionsSheet.tsx`, on every page of a project. Without `-map` or `-list` the width says which it is |
| `difference` | the number of a difference | `differences/DifferenceSheet.tsx`, on the page of a document: the question, the sides and the answers |
| `difference-place` | the number of a difference and the position of the side, as in `12/3` | `differences/PlaceSheet.tsx`, on the page of a difference and of a document: the passage or the lines of code |
| `box` | which part of it (`text`, `code`, `work`, `arrows`) and the id of a box on the map of the system, as in `code:name:orders` | `design-map/BoxSheet.tsx`, on the Designs page |
| `result` | a number of the results: `agreed`, `merged`, `sentBack`, `tested`, `differences` or `cost` | `results/ResultSheet.tsx`, on the Results page of a project: what the number was counted from |
| `past-item` | the id of a finished item | `items/past/PastSheets.tsx`, on the page [Work that is already done](work-items.md#the-page): everything that it was written from |
| `past-left-out` | why work is not told, such as `versions` or `typo` | `items/past/PastSheets.tsx`, on the same page: that work |

Whoever adds a kind adds its line here. So that the address, Back and the list go together:

- `SheetLink` (or `openSheet`) opens it: a new step in the browser's history, so **Back** closes it. Another row, and `before` and
  `after`, take the place of that step. A link inside of the sheet that opens a further thing passes `{ isInside: true }`: Back then
  leads to what the sheet showed before, and closing it still leads to the list.
  A button for the way back in the sheet itself is `backInSheet(sheet)`: it goes back that step, or to `sheet` when the address was opened
  by a link.
- A page that writes its own filters into the query puts them through `keepSheet(search)`, and writes them again when `useSheet()`
  changes. Without that the sheet closes with the next filter.
- With Ctrl or Cmd a `SheetLink` opens its `href` in a new tab, so that is the address of the thing as a page.

**What it has.** `is` says whether the content is there: `'ready'`, `'loading'`, `'missing'`, or `{ problem, onRetry }` with a button
to try again. `'missing'` is one sentence for what does not exist and for what the person may not see, without a title: a screen
never tells the two apart. Show at once what the row already knows, and read the rest behind it.

**Its line.** `beside` stands right after the title, such as the chip with the state; `actions` before the buttons of the sheet, such as a
`MoreMenu`. `SHEET_BUTTON` gives a button of yours the look of the others.

**Words that are not stored yet.** With `isUnsaved` the sheet asks once before it closes or goes to another thing. Without it, it never
asks, so set it only while there is something to lose. `keepsText` says that the content keeps the words of each thing by itself: then only closing asks.
`focusNext` says that the person deleted the thing, and where the focus goes when the sheet closes, for the row of the thing is about to go.

**Widths.** Half, two thirds or all of the page. The person drags or presses the edge, or uses the arrow keys on it, and the choice is
kept in the browser; `startWidth` counts before the first choice. Where the page has less than 900 pixels the sheet covers it, and
under 640 it is a page with an arrow back. While the page is covered nobody can reach what is behind. The agent's drawer
stands beside the sheet in a window from 1440 pixels on; in a smaller one it is folded to its edge until the sheet closes.

**Pixels and letters.** All of these widths are for letters of 16 pixels. The style's widths are in `rem`, which follow the size that a person
has set in the browser. What a page measures itself has to follow it too: `roomIn`, `roomInWindow`, `windowFrom` and `inLetters` of
`components/text-scale.ts` do that.

**Beside a text.** With `makesRoom` the page gets narrower instead of being covered, so a text can be read, scrolled and written beside
the sheet. The panels of the text (outline, comments, sources) are hidden meanwhile; whoever asks for one of them
(`showSpecSidePanel`) closes the sheet. The agent's drawer is folded in a window of less than 1800 pixels.

**Keys.** Enter on a row opens, Escape closes, J and K go to the next and the previous thing while nobody types. The focus goes to
the title, and back to the row when the sheet closes. A press on `before` or `after` leaves the focus there and says the new title.
