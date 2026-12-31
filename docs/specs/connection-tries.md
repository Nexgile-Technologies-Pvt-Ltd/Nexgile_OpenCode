# Try a connection with a real account, then switch it on

Meetings, recordings, emails, threads of a chat and folders of other systems can arrive in Specs by themselves. Each of these connections was
built and tested against a made-up service. Whether the real one does the same is known only after somebody tried it with a real account. Until
then the connection is off for everybody.

One page leads through that try, step by step, and switches the connection on: first for one organisation, then for all (SWI-2, #2272).

## Who this page is for

For the people who run the product. The setting `PLATFORM_OPERATORS` names them by the email addresses of their accounts, separated by commas
([platform-api.md](../cloud/platform-api.md)). Their address has to be confirmed. They open the menu of the organisation in the bar at the top and
press **Connections to other systems**, or open `/operate/connections`.

Everybody else has no such page: every address of it answers 404, for an Owner of an organisation as well. An Owner decides about their own
organisation under **Settings, Connections**, once the connection is on for it.

## What can be tried

| Connection | Its switch | Needed over there | Costs there |
| --- | --- | --- | --- |
| Meetings from Microsoft Teams, Zoom, Google Meet, each by itself | `specs.arriving_meetings` | An account with transcripts, a second person | A paid plan |
| Recordings that are written down | `specs.knowledge_recordings` | A machine of ours with the speech models, a recording | That machine |
| Emails that people forward | `specs.knowledge_mail` | The domain for emails, two mailboxes | Nothing |
| Threads from Slack, from Microsoft Teams, each by itself | `specs.knowledge_threads` | A workspace or a tenant, a second person | Nothing for Slack, a paid plan for Teams |
| Folders of SharePoint, Google Drive, Notion, Confluence Cloud and Data Center, each by itself | `specs.knowledge_connected_sources` | An account, some made-up files | Nothing for Notion and Confluence Cloud |

The page of a connection names all of it, with the time that a first try takes.

**Each system is tried and opened by itself.** That Teams was tried opens nothing for Zoom, also where both stand behind one switch.

## One try

1. **Begin.** Choose the organisation in which you try it. You are an **Owner** or **Admin** there. As long as the try goes on, the connection is on
   for this organisation and for nobody else. Use an organisation of your own, with a made-up project: what arrives is really there.
2. **Do each step.** It says what to press in the other system and what to enter here, under **Settings, Connections** and in the project, with a
   link to that page of the organisation, which opens in a new tab. This page asks for no secret and has no field for one.
3. **Press Check.** The step looks at the connection, at the other system through it, or at what arrived since the try began, and says what it saw
   in numbers: 1 meeting, after 9 minutes, 2 people who spoke. What no program can see is a question to you. More than four of five steps check
   themselves.
4. **If it did not work,** the step says what is wrong, what the other system calls it, and the three things that are usually the reason. A step
   that waits for a change over there says it as well when the connection is not let in any more, or when somebody paused it.

**Sync now** can be pressed once in five minutes for a source, so the last two steps of threads and folders need a short break between them. Notion
tells nobody who may open a page there: its steps ask you to choose the readers, and to look whether the copies are closed to everybody else.

The steps can be done in any order, and a step that was seen once stays seen in this try. The try goes on where it was: tomorrow, on another
computer, and for another person who runs the product. With the last step it ends by itself, and the proof is kept. **End the try** gives it up: the
connection is off again in this organisation, and what arrived stays.

One connection is tried in one organisation at a time. Another connection can be tried beside it.

## The proof

It says who tried it, on which day, with which version, and what each step saw. It holds words of a fixed list, numbers and times: no secret, no
name of a meeting or a file, no address and no text. What a step meets beyond that is not kept, and not logged either.

**It counts for the code that was tried.** `apps/platform-api/src/specs/connection-tries/code.ts` names the files that speak with each system and a
version. Whoever changes one of these files meets a red test (`code.test.ts`) and decides: could the real system answer differently to it? Then the
version goes up, the page says **tried with an older version**, and the connection cannot be switched on for more people until somebody tried it
again. Where it is on already, it stays on.

## Switch it on, and off

- **For one organisation.** Enter its address, the part after `/o/`. It is on within a few seconds. Beside it stands what came since then, of the last 7 days: how many
  arrived, how many failed, how many came late.
- **For all.** After the numbers of the first organisation look right. The page asks once more before.
- **Off** works at any time, for one organisation or for all, without a proof. What arrived stays, and people read that the connection is turned off.
  Back on, it goes on with what was missed: meetings of the last 14 days, and changed files with the next look.

Each press stands in the record of the platform, and of the organisation that it is about: `admin.connection_try_started`,
`admin.connection_try_ended` and `admin.connection_switched`.

### With the command line

The page writes `places` into the rules of the switch ([feature-flags.md](../cloud/feature-flags.md#rules)). The command `flags` of
[kill-switches.md](../runbooks/kill-switches.md) still works beside it:

- `flags kill <key>` turns every system behind the switch off, at once and for everybody. The page then says that it was turned off by hand, and begins
  and opens nothing. `flags set <key> --enabled true` gives back what was on before.
- `flags set <key> --allow-org <slug>` opens every system behind the switch for one organisation, without a proof. The page shows it as **by hand**.
- `flags set <key> --percent 100` is refused as long as one of the systems behind the switch was not tried with the code that runs.

## The steps are data

Each connection keeps its steps beside its own code, so that whoever changes one changes the other: `apps/platform-api/src/knowledge/meetings/try.ts`,
`recordings/try.ts`, `mail/try.ts`, `threads/try.ts` and `connections/try.ts`. A step has a name and a function `check`, which gives back `passed`,
`waiting` or `failed` with numbers and one word of `CONNECTION_TRY_WRONGS`. A step without `check` is a question. The words are strings:
`specs.tries.step.<family>.<step>`, `specs.tries.there.<place>.<step>`, `specs.tries.wrong.<word>` and `specs.tries.why.<set>`. The tests in
`apps/platform-api/src/specs/connection-tries/__tests__` say when one is missing.

| Route | What it does |
| --- | --- |
| `GET /api/v1/me/connection-tries` | Every connection, and where it stands |
| `GET /api/v1/me/connection-tries/:place` | One, with its steps, its proof, and for whom it is on |
| `POST …/:place/start` | Begins in an organisation, or goes on with the try there |
| `POST …/:place/steps/:step` | Checks a step, or takes the answer to a question |
| `POST …/:place/end` | Gives the try up |
| `POST …/:place/switch` | On or off, for one organisation or for all |

To try the page on your own machine, see [local-stack.md](../cloud/local-stack.md): `operator@nexgile.test` runs the product there.
