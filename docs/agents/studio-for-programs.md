# Studio for programs

A build server, a script or a page of your own can do in Studio what you do there by hand: make a project, save a version, start its tests, read the
report and ask for a release. It calls the same REST API as Studio itself, with an [API token](../cloud/api-tokens.md). What somebody has to answer for
stays with people: no token approves anything. [From a build server to Studio](build-server.md) shows the whole way, from the package to the release.

This part of Studio is behind the switch `studio.gaps.opn` ([switches of the new parts](new-parts.md)). While it is off for your organisation, no token
reaches Studio (403 `feature_disabled`), and none can be made with a right for it.

## The page in Studio

**Studio for programs** on the start page of Studio leads to `/o/<organisation>/studio/programs`. It shows the three rights and what only people do.
Tick what the program needs and press **Make a token**: the token shows once, so copy it into the secrets of your build server. Making one needs a
sign-in of the last 15 minutes: when you are asked for it, the form is open afterwards with what you typed. What your role does not allow cannot be
ticked. Under it stand [the request and the examples for a build server](build-server.md) with the address of your organisation, and the OpenAPI file
with every request and an example of it (`/api/v1/openapi.json?area=studio`), from which [other programs make a client](programs-from-the-api.md). **All your tokens** leads to your account page, where you take a token
back.

**Libraries for your programs** on the same page is for another kind of program: a shop or an ERP that starts runs in a Runtime and uses what comes out.
It shows a run and its result in Python, TypeScript, Java and C#, to copy. [Libraries for your programs](program-libraries.md) says how to get one. A
token of Studio opens no Runtime: such a program needs an access key of its area.

**Ready code for one agent or one workflow** is not on this page but where that one is open: [Use it from a program](ready-code.md#in-studio) above its picture or in
its form shows how a program calls it in the area where it works.

**Checks for a program with a model of its own** has the request with which a chat or an assistant of another team [asks our checks](checks-for-programs.md) before
its model reads a text, and before the answer goes out. It is an example: the page **For programs** in the Console of an area has it with the names of that area, and can try it.

## The three rights

You can make the token on your account page too, under **API tokens**, and choose under **Studio** what it may do. A route takes exactly one of the three:

| A token may | What it opens |
| --- | --- |
| `studio:read` | Look: projects, versions and their files, the map, tests, tries, reports, releases, the library, the app store, the Runtimes, [the page over all of them](all-runtimes.md) and [who builds](who-builds.md#for-programs), also as a file for a table |
| `studio:write` | Make a project, save a version, draw a branch, start tests and tries, [try models for an agent and put one into the draft](models.md#studio-proposes-one), bring files in, write judges, shared texts and notes, turn on [the look at an agent that begins by itself](improve.md#it-begins-by-itself), and say what is with a finding |
| `studio:release` | Ask for a release, follow it to a Runtime, and withdraw what was asked for |

The right to write does not hold the right to read: give a build server all that it needs, and nothing else.

Four routes ask for a right of the organisation instead, because they are for whoever checks: the [report for a time](rules-for-laws.md#the-report-for-a-time) over the laws and standards and its files, and
the [findings of all projects](improve.md#for-auditors) without a word of a case and their file, take
[`audit:read`](../cloud/api-tokens.md), with the token of an Owner, an Admin or an auditor.

**A token never has more rights than you.** Your role in the organisation and [your right on the project](project-members.md) are asked at each request.
A Viewer's token saves nothing, a project that you do not see is not there for it (404), and when you leave the organisation, it does nothing any more.

**What it does counts as yours.** A version that your token saves is your work, so somebody else has to approve the release. That is why Studio takes only
the token of a person: a service token belongs to nobody, cannot be made with a right for Studio (400) and is refused (403).

## What only people do

No right opens these routes, not even for the token of an Owner. They answer 401 with the reason `session_only`:

| Only people | Why the program has to stop here |
| --- | --- |
| Approve, refuse, sign or take back a release, or allow an exception from the rules of its tests. Approve, refuse or sign [content rules](content-rules.md#in-studio) of the organisation | A second person says yes to what works for real |
| Approve or refuse an entry of the business map, a version of a [table in the library](decision-tables.md#the-library-of-the-organisation) or the [program of a judge](judges.md#a-program-of-your-own), and say how the map is reviewed | Whoever knows the business says what is right |
| Set the key that signs releases, and say how long a test report counts | Whoever has the key can sign anything |
| Say who sees a project and who may do what in it, change groups and [units](units.md) and what belongs to them, and look up whom a [note](notes.md) can name or to whom a [finding](improve.md#give-a-finding-to-somebody) can be given | A program could give itself more, and has no need for a list of people |
| Lock and unlock tests, say that a case is right, and accept or decline [real runs](test-sets.md#sets-of-real-runs) for the project | A program could take away the test that it fails, or let one in that nobody has looked at |
| [Lock and unlock a project](project-locks.md) or a part of it. A program can ask for it | Whoever locked it has a reason, such as an audit |
| Mark an answer, to see whether a [judge](judges.md) says the same as people do | A judge is measured against people, not against a program |
| Accept, withdraw or delete something in the app store | Everybody builds on it |
| Give a project of the app store to other organisations, take it back, or report one of another organisation | It leaves the organisation, and somebody answers for it |
| Take entries of the [company map](from-company-map.md) into a project, or give some to it | The map shows each person what they may see of it, and a right for Studio says nothing about that |
| Approve or refuse a version of a [skill](skills.md) | Every project can take it, and somebody has to have looked at it |
| Connect a Runtime or a repository, bring one branch of a project into another one or bring that back, and choose a side when both were changed. Choose the [way](ways.md) of a project from development to live, and write the values of its steps. Order, change and end a Runtime [hosted by Nexgile](hosted-runtime.md), bring it back to a moment, say when it gets another version, take everything of it along, say where a break of it is told, and let our support look inside | It opens a way to another system |
| Talk with the assistant, and take what it proposes. Have a model propose [names and descriptions of tools](drafts-from-openapi.md), and take them | It proposes, and a person decides |
| Take over or refuse a change that a Runtime wrote after [what went wrong](improve.md). A program can let one be tried | The same |
| Say what holds for all agents of the organisation, such as its content rules, its [ways from development to live](ways.md), [from which addresses](skills.md#which-addresses-are-allowed) skills may come, how bad a finding of a [judge](judges.md) is and which [new parts](new-parts.md) are on, and take the file with the rules. Say who hears of [findings](improve.md#messages), into which chats they go, and whether the page of [who builds](who-builds.md) shows names | It holds for everybody |

## Files that are no text

The folder of a [skill](skills.md) can hold files of any kind: a form as PDF, a picture, a table of an office. Studio sends and takes the `content` of a file
as words. For a file that is no text, these words are the bytes in Base64 behind `data:application/octet-stream;base64,`. To save one, write its content in
the same way:

```json
{ "path": "skills/refund-letters/assets/form.pdf", "content": "data:application/octet-stream;base64,JVBERi0xLjcK" }
```

`sha256` and `sizeBytes` are those of the file itself, not of the words. Outside of the folder of a skill, a package has only texts: such bytes are refused
there with 400, and the answer names each file.

## Limits

- A token has 600 requests in a minute, and all tokens of an organisation together have 3,000. After that they answer 429 with `Retry-After`.
- A route can have a limit of its own, as in the browser. It counts for the person: two tokens of yours are not twice as much, and a script that asks too
  often makes you wait too. For a build server that works a lot, make an account of its own in your organisation, with the role Editor.

## For whoever builds a new route

Each route of Studio says in `packages/platform-client/src/schemas/studio*.ts` who may call it: `...studioRead`, `...studioWrite` or `...studioRelease`, or
`...studioPeople('<why>')` from `studio-rights.ts`. A route without one of them fails `packages/platform-client/test/routes.test.ts`, and the server does not
start with it. `apps/platform-api/src/studio/programs/__tests__/every-route.integration.ts` asks every route with every right, so it needs nothing new, but a
route for people only has to be added to the list there and to the table above. A route that a program reaches takes `idempotency: 'supported'` when it makes
something, and its handler takes the person from `actorOf(ctx)`, never from the principal, so that the record names the token.

A route that a program reaches also has one sentence in `STUDIO_ROUTE_WORDS` (`apps/platform-api/src/studio/programs/words.ts`), which the OpenAPI file
shows beside an example made from its schemas. `bun test apps/platform-api/src/http` names a route without one. Then write the file again:
`cd apps/platform-api && bun scripts/openapi.ts`.
