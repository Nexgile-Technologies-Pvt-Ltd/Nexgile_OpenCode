# The app in other languages

The app is written in British English. Behind the switch `cloud.languages` it is also there in German, French, Spanish, Brazilian Portuguese, Italian, Japanese, Korean and Simplified Chinese (EVR-5, #2399). Specs and Studio stay in English until their turn, and so do the terms every developer knows in English, such as "pull request" and "branch".

A machine made all of these languages. The page **Settings, Languages** says for each one how much is translated and whether a person has read it. Until somebody who grew up with a language has read it, the app says so beside the choice.

## For a person

- **Choose a language:** Account, Profile, **Language of the app**. The page changes at once, without loading anew, on every device where you are signed in. "As the browser says" takes the choice back.
- **Before you choose,** the app takes the standard of your organisation, then the language of your browser, then English.
- **What follows it:** the pages, dates, numbers, amounts, the order of lists, the emails, the messages on your phone, and what stands around a shared app: its bar, the card for a comment and the pages that say why it is not there. Whoever opens a shared app without an account reads them in the language of their browser.
- **What does not:** what people wrote, code, names, Specs, Studio, legal texts, invoices and the log of actions. An agent answers in the language in which you write to it, whatever the pages say. What it leaves in a repository (commit messages, pull requests) is in the language of that repository, unless you or the project's instructions say otherwise.
- A text that is not translated yet stands there in English.
- The desktop app is in English and has no choice of a language yet. It uses the same texts, so it can have one later.

## For an owner or an admin

**Settings, Languages** sets the language in which the app starts for people of the organisation who chose none. Each change is in the audit log (`org.language_changed`). In an organisation without a standard, the browser decides. When somebody else changed it after you opened the page, the page says so and saves nothing until you press again.

Nobody's own choice is changed by it, and it says nothing about the language in which agents write.

## For whoever runs the platform

`cloud.languages` is off by default ([feature flags](cloud/feature-flags.md)). It is asked for each organisation, and a person sees the choice when one of their organisations has it. An organisation that it was taken from (`--deny-org`) reads English also while it is on for everybody else. With the switch off, everybody reads English, whatever they had chosen, and the choice comes back with the switch. English costs nothing extra: a browser that reads English loads no file of another language.

| What | Where |
| --- | --- |
| Which languages there are, and who has read them | `packages/shared/src/i18n/app-languages.ts` |
| The texts | `packages/shared/src/i18n/locales/<language>.json`, one file for each language |
| From which English text each translation was made | `packages/shared/src/i18n/made-from.json` |
| The words that are always translated the same way, and those that stay English | `packages/shared/src/i18n/terms.json` |
| What a translation is held to | `packages/shared/src/i18n/translation-check.ts` |
| Which texts are translated now, and which wait for Specs and Studio | `scripts/i18n/scope.ts` |
| The files that a browser loads: one for each language and part of the app | `apps/web/build/languages.ts` |
| Whose language counts, on the server | `apps/platform-api/src/languages/` |

## When you write or change an English text

Nothing more than before: put it in `en.json`. It is no mistake that the other languages do not have it yet. The page shows English, or the older translation as long as its variables fit, until somebody runs the tool.

Write a date, a number and the order of a list with `shownLocale()` (`@nexgile/shared/i18n/shown-locale`), never with the locale of the browser: `date.toLocaleDateString(shownLocale(), …)`. A test refuses new ones without it.

Some texts are not in the code of a page: an error of the AI service, which a workspace says in English because it cannot know who reads it, an entry of the directory, a recipe, a skill that comes with the app. Show such a text with `builtIn(text)` (`@nexgile/shared/i18n/built-in`), and name its place in `scripts/i18n/built-in-words.ts`. The translation is looked up by the text itself, so what a person wrote stays as it is, and a text that has changed is shown in English until somebody runs the tool.

A question or a reason that a program writes beside a draft of the company map, and what it says when a source changed and an entry is stopped, has names and numbers in it, so it cannot be looked up whole. Write the sentence into `SAYS` of `packages/shared/src/databases/point-words.ts` and its text into `en.json`.

## Translate what is new

```sh
export DEEPSEEK_API_KEY=…              # from your own environment; the tool never prints it
bun run i18n:translate all --dry-run   # how many texts are new or have changed
bun run i18n:translate all             # translates them, reads them a second time, and repairs what is not right
bun run lint:i18n:translations         # what is missing, changed or wrong, for each language
```

A text goes to the model with its key, the file that shows it, the texts beside it, and the terms of its language. What comes back is checked by a program: the variables, tags, addresses and code are the same, no HTML came in, a role keeps its name (a Viewer is a Viewer in every language), no note such as "(der)" is left, the plural has the forms that the language needs, the end mark is the same, and it is not much longer. What is wrong goes back with the reason, three times, and is then left out: the page shows English there. The build checks once more, so that a file somebody edited by hand cannot bring a broken text to a page.

Only the texts of the app go to the model: no customer's data, no code of a customer, no name of a person.

The first run of all eight languages took about 40,000 calls and about 13 US dollars with `deepseek-flash`; a day of new texts costs cents.

## Correct a translation

Change the text in `locales/<language>.json`. It stays as you wrote it until its English text changes. The same holds for a text that the command left in English: write it by hand. To change a word everywhere, change it in `terms.json` first, then:

```sh
bun run i18n:translate de --keys '^web\.data\.' --again
```

**What a screen reader says for a button holds the words on the button.** "End" on the page and "End: this phone" for the ear belong together, so that "press End" works for somebody who speaks to their computer. Each translation keeps that: "Beenden" and "Beenden: dieses Telefon", not "Ende: dieses Telefon". The safest form is the words of the button, a colon, and the rest. `bun run lint:i18n:translations` finds the pairs in the pages (`scripts/i18n/heard-names.ts`) and refuses a name that leaves the words out, and the command that translates asks for such a name again.

**Read a language as a person.** Turn the switch on for a test organisation, choose the language, and work through the pages. Correct what sounds wrong, then set `read: 'person'` for the language in `app-languages.ts`: the note beside the choice goes away. `read: 'agent'` means that an agent has read the pages and samples of the texts, and no person.

## Add a language

1. Add it to `APP_LANGUAGES` in `app-languages.ts`, to `AppLanguageSchema` (`packages/platform-client/src/schemas/languages.ts`), and its dates to `date-locales.ts`.
2. Give it its terms and how it speaks to people in `terms.json`.
3. Run `bun run i18n:translate <language>`.

A language that is written from right to left is not offered yet. The pages already use `start` and `end` instead of left and right, and the direction of the page would have to be set with the language.

## Texts that get longer

Other languages need up to 40 % more room. `apps/web/e2e/cowork-languages-layout.e2e.ts` shows the pages of Cowork, the account and the settings with English texts that are 40 % longer, and looks for a page that scrolls sideways, a text that is cut, a broken word, and buttons that lie on each other. It looks at the same pages in Korean too, whose lines end behind a word and not behind any syllable (`packages/ui/src/styles/languages.css`). When you build a page, let a button grow, let a label wrap, and never set the width of a text in pixels.
