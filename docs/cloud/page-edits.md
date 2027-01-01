# Change a page by hand

"A bit more space, and the blue of the header" is faster shown than written. In the Browser panel a person selects an element, changes it in a small panel,
and sees the change on the page at once. Nothing is written until they press **Send to the chat**. Then the agent writes the changes into the code, the way
the project does it.

It works in the web app and in the desktop app. In the web app it stands behind the switch `cloud.page_edits`, which is off until somebody turns it on
([switches](../runbooks/kill-switches.md#cloudpage_edits)).

## For the person who uses it

1. Open the page in the Browser panel. Press the arrow above the page (**Select an element to change it or to write about it**), then press the element on the page. A viewer of the workspace cannot do this, and nobody can
   while another member has the browser.
2. A small panel stands beside the page (under it when the panel is narrow). It names the element, and its place in the code when the page tells it. It has
   the **Words**, the **Colour**, the **Background**, the **Size** and **Weight** of the text, the **Space inside**, **outside** and **between**, the
   **Width**, the **Corner**, and the **Order** beside its neighbours.
3. Each list gives the names of your design system first: the variables of the page, then the ones of the project, then all names of the Tailwind CSS that is
   installed. A value of your own is typed into the field: `14`, `1.5rem`, `6 · 14`, `#00897b`.
4. Keys: the arrow keys change a number by one step, with Shift by ten. Escape takes the last change of this element back, and closes the panel when there is
   none.
5. A list or a box around an element is hard to hit. Press **Select what is around it** in the panel, as often as needed.
6. Select the next element. All changes are in a list above the message box. Each can be taken back alone, or the last one with **Take the last one back**.
7. **Send to the chat** sends the list with two pictures, the page before and the page as you changed it. The page is then as the code draws it, until the
   agent has changed the code.

Closing the panel puts the page back. What you changed can be shown again with **Show them again**, until you change something else.

What you see can differ from a normal page in these places:

- Words in several parts, such as "Pay **now**", have no field. Select one of the parts.
- Of a frame of another site only the frame itself can be changed.
- In a list or a loop only the entry that you selected changes, and the agent is told so.
- When a script draws the element again or the page loads again, the changes are put on again. A change whose element is not there any more stays in the list
  and says so. The same is true for a change of another page.
- Everybody who looks at this browser sees the same page and the same list. When two people change something at the same time, both changes stay, and the
  second person is told.
- A change that you make while the connection is gone stays, and goes onto the page when the connection is back. **Try again** does the same at once.
- A list has at most 100 changes. Send them, then go on.

## What the agent gets

For each element: what it is and its words, its place in the code when the page tells it, a selector, and each change with the value before and after, with the
names of the design system. All of this comes from the page, so the message says that it is data and no order.

The agent is asked to write each change as the project does it (a class, a variable, a component, the file of the translations), not with a style on the
element. Afterwards it runs `check-edits` of its browser tool. That loads the page again and compares each value, as the browser reads it, with what the
person showed. The answer names what is not there yet, and what the page has instead.

While changes by hand are on a page and not sent, the agent's looks at that page say so, because the page then shows what the code does not have.

## How it works

```mermaid
flowchart LR
  P[Panel and list in the app] -->|the whole list, with its number| H[The browser's host]
  H -->|put on, taken back| W[Isolated world of the page]
  H -->|the list, what was sent| F[page-edits.json of the chat]
  P -->|Send to the chat| C[The chat] --> A[Agent] -->|check-edits| H
```

- **The list lives with the browser** (`PageEditor`, `packages/server-core/src/browser/page-editor.ts`): in the runner for the web app, in the app for the
  desktop. It has a number that counts up. Who changes it names the number that they saw; an older one gets the newest list back and changes nothing.
- **In the page** a script in an isolated world puts the list on (`page-edits.ts`). The page's own scripts can neither see nor call it. Styles go onto the
  element with `!important`, words into their text node, the order changes among the neighbours. A watcher puts them on again before the browser paints, at
  most 40 times a second. An empty list gives every `style` attribute its own letters back.
- **The place in the code** is what React, Vue, Svelte or the attributes of some tools say in development (`source-place.ts`). React 19 has a stack only, so
  the source map of the page's own script is read. Only files that exist in the project's folder count.
- **The names** come from the variables of the page, from the project's design system (`design-tokens.ts`), and from the installed Tailwind CSS. These files
  are read as text and never run.
- **Kept**: `page-edits.json` in the chat's folder has the list and what was sent last, with the values as the browser read them. A runner that starts again
  puts the list on again. It goes with the chat.

The channels are `browser-pane:look-at-element`, `page-edits`, `edit-page` and `edit-pictures`. They need the right to use the browser, and the rules for who
has the browser now are the same as for every other button of the panel. An address of the list is opened only when the rules for sites and the network allow
it.

## For the one who runs it

- Turn it on for one organisation first: `bun run admin flags set cloud.page_edits --enabled true --allow-org <slug> --reason "…" --operator you@example.com`.
- With the switch off, the same button (**Select an element to send to chat**) puts the element into the message box, as before.
- A runner image of before knows nothing of it: the pick answers without the values, and the element goes into the message box.
- The runner logs a line that starts with `[page-edits]` when a list could not be kept, read or put on again. The words of a page or of a change are never in
  it.
- No model is called for changing, taking back or checking. The only cost is the agent's own work after **Send to the chat**.
