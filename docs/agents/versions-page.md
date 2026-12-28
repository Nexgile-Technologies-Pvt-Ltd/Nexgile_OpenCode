# The versions of a project, and what is different between two

The view **Versions** of a [project](projects.md) in Studio, `/o/<organisation>/studio/projects/<project>/versions`, lists all versions, the
newest first: who made each one, when, by hand, with the assistant or from the customer's Git, and with which words. It is for the person
who has to say yes to a new version and who does not read YAML. The code is in `apps/web/src/studio/changes`.

What one person changed in one [sitting](projects.md#sittings) is one line: "Versions 9 to 308", from when to when, the last change, and one
comparison over all of it. **Each of its 300 versions** opens the line and shows them all. A line says when a release was made of its version,
when its tests ran, when it is in Git, and when somebody compared it. Undo on the canvas goes on after a look at this list, and goes back over
everything that the list shows as one line: the page of the project keeps what can be undone while it is open.

## From one version to another

| Address | What it shows |
| --- | --- |
| `versions` | the list |
| `versions?from=3&to=7` | what is different between version 3 and version 7 |
| `versions?from=7&to=3` | what changes by going back to version 3 |
| `versions?from=3` | the same as with `to` and the newest version. A page that knows which version runs in a Runtime needs no more |
| `versions?to=1` | everything in version 1, because there is nothing before it |

`show=picture` and `show=files` choose another form of the same comparison, `workflow`, `step` and `side=before` a place in the picture, and
`file`, `line` and `side=before` a line in a file. So each sentence, step and line has a link that shows the same to somebody else. An address
with something else than a version number shows the list, and one with a version that was [put together](projects.md#room-for-new-versions) with
others says which version has its changes now.

## In words

The [comparison of the server](projects.md#what-is-different-between-two-versions) becomes sentences: one for each key and kind of
[`describeChanges`](changes.md), `studio.changes.say.<key>.<kind>` in the languages of the app, with amounts, times and days in the person's format.

1. **Look at these first**: what gives the agents more freedom or takes a check away. What nobody can judge stands here too, marked "Check this".
2. **What else changed.**
3. **What is safer now.**
4. **Only the form changed**, folded in: files with other comments, spaces or another order, which mean the same.

Within each part, actions stand first, and the changes of one file stand together. Each sentence says where it is, who made the change, when and
how, which agents, workflows and tests use what changed, and leads to its line and its step. When several versions changed the same value, the
newest one is named and the others are folded in. When it cannot be known which one it was, that is said.

Of a long text only the words that are different are shown, with a few around them. What came is underlined and what went is struck through, and
a screen reader hears "New" and "Deleted". A source that the person may not open is named without its words.

A sign that nobody sees is written out, here, in the files and on the pages of the [business map](map-review.md): `re[U+200B]fund`. So two texts that
only look the same are told apart, and a sentence that is hidden in an instruction is there to be seen. The [check](checks.md#signs-that-nobody-sees)
refuses a package with such signs.

What people did with the [notes on the picture](notes.md), such as "Olivia Owner answered a note at the step “Look at the invoice”", stands below all of it in lines of its
own (switch `studio.gaps.flw`). It is no change of what an agent does.

The search wants every typed word: in the sentence, in its place, in the name of the file or in the name of the person.

## In the picture

The [picture](canvas.md) of one of the two versions, with a word on each step: **New**, **Deleted**, **Changed**, **Moved**, and **Uses a change** when the
step is the same but its action, agent, look-up, rule or workflow is not. The newer version cannot show a deleted step, so it says how many
there are, and the older version shows them. The word is on the card and in the list, the search finds it, and the open step says what changed in it.
A workflow whose file has a mistake in one of the versions has no such words, because nobody can know them.

## In the files

The files that are different, and the lines of one of them. Equal lines are folded in, except three around each difference. It also works when a
file cannot be read, and when two versions are too large to be compared in words.

## How large

Measured on 25 December 2026 with the development server on 4 cores, from the click to the sentences on the screen: 201 files with 188 changes in
435 to 563 ms, 501 changes in 1.3 seconds. The limits of one answer are in `STUDIO_COMPARISON_LIMITS`; the page says when there are more changes than
it shows.

## Tests

`apps/web/src/studio/changes/__tests__` has a table over all kinds of change, the words on the steps and the lines. `apps/web/e2e/studio/changes.e2e.ts`
does the same as a person in a browser: a raised limit, the first version, 30 and 500 changes, 200 files, a phone, a browser at 200%, the keyboard, and
axe in both themes.
