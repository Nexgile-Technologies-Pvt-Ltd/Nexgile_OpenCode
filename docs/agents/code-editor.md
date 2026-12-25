# The files of a project as text

A project of Studio is a [package of files](package-format.md). The picture shows its workflows, and the business map its entries. The view
**Code** shows the files themselves: `/o/<organisation>/studio/projects/<project>/code`. The address keeps the file and the line
(`?file=workflows/refund.yaml&line=12`), so that a link leads to a place.

The code is in `apps/web/src/studio/code`. The editor is CodeMirror 6.

## Changing and saving

- All changes of all files are saved together, as one new version of the project (**Save**, or Ctrl+S). The sentence beside the button
  stands in the list of versions.
- Only what a person typed changes. Comments, the order of the fields, the line ends and the byte order mark of a file stay as they are.
- While a person has changes, they stay on the version they began with. When somebody else saves in between, the page says so. The server
  [joins both changes](projects.md) or refuses, and never overwrites one.
- A file that nobody can read, such as YAML with a wrong indent, is not saved. The page names the line and the reason, and the text stays.
- What somebody types while a save is on its way is a change of the new version.
- A person whose role may not change the package can read and search the files.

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

## With the keyboard

Tab indents. Who wants Tab to go to the next part of the page switches that below the text, and the browser remembers it. Escape first
closes what is open in the editor, such as the search (Ctrl+F), and then leaves the text.

## Tests

- `apps/web/src/studio/code/__tests__`: the changes and how they become a version, what stays in the browser, the languages.
- `apps/web/e2e/studio/code.e2e.ts`: the page in a real browser.
