# The feedback button

`<nexgile-feedback form="nfb_…">` for a customer's own application (BTN-2): two lines in a page, one script, no dependency. How a customer uses
it is in the guide, [docs/specs/feedback.md](../../docs/specs/feedback.md#the-feedback-button); what it must never do is in
[docs/security/feedback-senders.md](../../docs/security/feedback-senders.md#the-buttons-script-and-its-picture-btn-2).

| File in a page | Made from | When it is loaded | Limit (gzip) |
|---|---|---|---|
| `feedback-<version>.js` | `src/button.ts`: the button, the errors, the loader | with the page, `async` | 6,000 bytes |
| `window-<version>.js` | `src/window.ts`: the window, the picture, sending, English | on the first press | together with the first and one language 20,000 bytes |
| `words-<language>-<version>.js` | `src/words.ts`, one language | on the first press, not for English | |

```sh
bun test                      # what is collected, card numbers, words, sizes, and that released files fit their sources
bun run release               # after "version" in package.json was raised: builds released/<version>/ and adds it to versions.json
bun run release --again       # builds the newest version again, only while it is not on main yet
```

- **A version on `main` is never changed or removed**, since customers' pages name it with its hash. Every change under `src/` therefore needs a new
  version; a test says so. Put the new two lines into the guide as well: a test compares them.
- `apps/web/build/feedback-button.ts` puts every version into the web app's build, at `/button/`, with the headers that let any page load it.
- The behaviour in a browser is tested in `apps/web/e2e/specs/specs-feedback-button.e2e.ts`, with a page of another address.
- `src/button.ts` is built for ES2015, so that an old browser reads it far enough to show a link to the form. No `async` in it.
- Settings are attributes, and none of them may also be a property of the element: React and Vue would then set that instead.
