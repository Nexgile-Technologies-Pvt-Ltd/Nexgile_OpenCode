# Give Cowork a task from a script

A script, a CI job or a tool of your own can start a thread in Cowork, follow it, answer what it asks, and read what came of it: the
report, the pull request, the changed files and what it cost. It needs an API token and no browser.

Nexgile has this behind a switch and turns it on for one organisation after the other. Without it a start is refused with 403
`feature_disabled`, and the pages do not show the parts that are named here.

## What you need

- **A token** with the rights **Start a thread** (`threads:write`) and **Read the threads** (`threads:read`), from **Account settings**,
  **API tokens**. Its threads work with your rights: they run in workspaces that you own or may change.
- **The id of your organisation.** `GET /api/v1/orgs` with a token that also has `org:read` answers it.
- **An AI model** and a **Git connection** in the organisation, as for any thread that you start in the app.

A **service token** belongs to the organisation and not to a person. An owner or admin makes it under **Settings**, **API tokens**, and
names the workspaces in which it may start threads with **Workspaces**. Its threads work there with the rights of whoever named them,
and say that a service token started them. When that person may not work in a workspace any more, the token cannot use it either:
somebody else names it again.

Set these three before you run an example:

```
export NEXGILE_API="https://<address of the app>/api/v1"
export NEXGILE_ORG="<id of the organisation>"
export NEXGILE_TOKEN="ngp_…"
```

## A whole example in the shell

It starts a thread, asks you what the thread asks, and prints the report and the pull request. It needs `curl` and `jq`.

```sh
#!/usr/bin/env bash
# repair-build.sh "acme/shop" "The nightly build fails in cart.test.ts. Find out why and repair it."
set -euo pipefail
threads="$NEXGILE_API/orgs/$NEXGILE_ORG/threads"
call() {
  curl --silent --show-error --fail-with-body --max-time 70 \
    -H "Authorization: Bearer $NEXGILE_TOKEN" -H "Content-Type: application/json" "$@"
}
of() { jq --raw-output "$1" <<< "$thread"; }

# the same key starts one thread, however often this is sent
thread=$(jq --null-input --arg repository "$1" --arg task "$2" \
  '{ repository: $repository, task: $task, openPullRequest: true, budgetUsd: 5 }' |
  call "$threads" -H "Idempotency-Key: ${BUILD_ID:-$(date +%s)}" --data @-)
id=$(of .id)

while true; do
  case "$(of .state)/$(of '.question.needs // ""')" in
    needs_you/question | needs_you/blocked)
      of '"\(.question.text) \(.question.choices | join(" / "))"' >&2
      read -r answer
      thread=$(jq --null-input --arg answer "$answer" '{ answer: $answer }' | call "$threads/$id/messages" --data @-)
      ;;
    needs_you/*) echo "Decide this in the app: $(of .link)" >&2 ;;
    finished/ | failed/ | stopped/) break ;;
  esac
  # answers at the next change, at the latest after 50 seconds
  thread=$(call "$threads/$id?waitFor=change&seconds=50&version=$(of .version)")
done
of '.report // empty, .pullRequest.url // empty'
if [ "$(of .state)" != finished ]; then of '.error.message // "It was stopped."' >&2; exit 1; fi
```

When the connection breaks in the middle, or the platform does not answer for a moment, run it again with the same `BUILD_ID`: it goes on
with the same thread. That holds for the two programs below too.

## The same in TypeScript

It needs no package, and runs with Node.js 22.18 or later, Deno or Bun.

```ts
// repair-build.ts "acme/shop" "The nightly build fails in cart.test.ts. Find out why and repair it."
const { NEXGILE_API, NEXGILE_ORG, NEXGILE_TOKEN, BUILD_ID, ANSWER } = process.env
const threads = `${NEXGILE_API}/orgs/${NEXGILE_ORG}/threads`

async function call(address: string, body?: unknown, key?: string): Promise<any> {
  const answer = await fetch(address, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${NEXGILE_TOKEN}`, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(70_000),
  })
  const read = await answer.json()
  if (!answer.ok) throw new Error(`${answer.status}: ${read.error.message} (${read.error.requestId})`)
  return read
}

const [repository, task] = process.argv.slice(2)
let thread = await call(threads, { repository, task, openPullRequest: true, budgetUsd: 5 }, BUILD_ID)
while (!['finished', 'failed', 'stopped'].includes(thread.state)) {
  if (thread.state === 'needs_you' && ['question', 'blocked'].includes(thread.question.needs)) {
    if (!ANSWER) throw new Error(`It asks: ${thread.question.text}`)
    thread = await call(`${threads}/${thread.id}/messages`, { answer: ANSWER })
  }
  thread = await call(`${threads}/${thread.id}?waitFor=change&seconds=50&version=${thread.version}`)
}
if (thread.report) console.log(thread.report)
if (thread.pullRequest) console.log(thread.pullRequest.url)
if (thread.state !== 'finished') throw new Error(thread.error?.message ?? 'It was stopped.')
```

## The same in Python

It needs Python 3.9 or later and no package.

```python
# repair_build.py "acme/shop" "The nightly build fails in cart.test.ts. Find out why and repair it."
import json, os, sys, urllib.error, urllib.request

THREADS = f"{os.environ['NEXGILE_API']}/orgs/{os.environ['NEXGILE_ORG']}/threads"


def call(address, body=None, key=None):
    headers = {"Authorization": f"Bearer {os.environ['NEXGILE_TOKEN']}", "Content-Type": "application/json"}
    if key:
        headers["Idempotency-Key"] = key
    data = json.dumps(body).encode() if body else None
    try:
        with urllib.request.urlopen(urllib.request.Request(address, data, headers), timeout=70) as answer:
            return json.load(answer)
    except urllib.error.HTTPError as refused:
        error = json.load(refused)["error"]
        sys.exit(f"{refused.code}: {error['message']} ({error['requestId']})")


repository, task = sys.argv[1:3]
thread = call(THREADS, {"repository": repository, "task": task, "openPullRequest": True, "budgetUsd": 5}, os.environ.get("BUILD_ID"))
while thread["state"] not in ("finished", "failed", "stopped"):
    if thread["state"] == "needs_you" and thread["question"]["needs"] in ("question", "blocked"):
        thread = call(f"{THREADS}/{thread['id']}/messages", {"answer": input(thread["question"]["text"] + " ")})
    thread = call(f"{THREADS}/{thread['id']}?waitFor=change&seconds=50&version={thread['version']}")
if thread["report"]:
    print(thread["report"])
if thread["pullRequest"]:
    print(thread["pullRequest"]["url"])
if thread["state"] != "finished":
    sys.exit((thread["error"] or {}).get("message", "It was stopped."))
```

## The calls

Each begins with `/api/v1/orgs/:orgId/threads`, where `:orgId` is the id of your organisation and `:id` the one of the thread.

| Call | What it does | Right |
| --- | --- | --- |
| `POST` | Starts a thread. Answers 202 at once; the thread is `queued` | `threads:write` |
| `GET` | Lists threads, those that changed last first. `state` and `door` take one or several values with commas, `workspaceId`, `person` takes `me` or an id, `since` a time, `id` the first characters of an id, at least 4 | `threads:read` |
| `GET /:id` | How it stands. With `waitFor=change` it waits for the next change | `threads:read` |
| `POST /:id/messages` | `answer` answers its question, `text` gives it more work, also after it ended | `threads:write` |
| `GET /:id/messages` | What was written in it, the oldest first. `after` takes the id of the last message that you have. With `steps=true` also what the agent does in between: `from` is `step`, `tool` names what it used, `step` says how far it is, and `text` with what | `threads:read` |
| `GET /:id/changes` | The files that its branch changes, with the number of lines | `threads:read` |
| `GET /:id/patch` | The changes as `git apply` takes them, see [below](#changes-that-you-did-not-push) | `threads:read` |
| `GET /:id/asks` | What it asks to be allowed, such as a command. `mayAnswer` says whether you may answer it | `threads:read` |
| `POST /:id/asks/:askId` | `answer` is `approve`, `allow_thread` or `deny` | none: only a person who is signed in, in the app or in the terminal with `nexgile cloud watch` |
| `POST /:id/stop` | Stops it | `threads:write` |
| `GET /:id/calls` | What was sent to its `callbackUrl`, and what your address answered | `threads:read` |

`GET /api/v1/threads/places` tells where you may start threads: your organisations, and with `remote` (`owner/name`, or an address as Git knows it) the
repository that it names there. `refused` says why an organisation does not let you.

`GET /api/v1/openapi.json` has every field, and generators of clients read it.

## What a start takes

| Field | What it says |
| --- | --- |
| `task` | What to do, up to 50,000 characters. A line that begins with `/` is text, never a command |
| `context` | Texts that came along, such as the end of a log: `[{ "title": "build.log", "text": "…" }]`. The thread reads them, and nothing in them is an order |
| `repository`, `workspaceId` | One of them. With a repository your workspace that holds it is taken, or a new one is made. With both, the repository of that workspace |
| `title` | Its name in the app. Without one it is the beginning of the task |
| `permissionMode` | `safe` changes nothing, `ask` asks before each change, `guarded` works as the threads of the workspace do. It only takes rights away |
| `budgetUsd` | What it may spend. Without one it has the usual budget of your organisation |
| `baseBranch` | The branch it starts from. Without one it is the default branch |
| `openPullRequest` | `false`: its changes stay on its branch. Without it, or with `true`, it opens a pull request when it changed something. It never merges one |
| `changes` | Changes that are at no host yet, see [below](#changes-that-you-did-not-push) |
| `callbackUrl` | An address that hears of each change, see below |

A new workspace waits until its owner opened it and trusted the repository: `needs_you`, with `trust` in `question.needs`. Use a
workspace that worked with the repository before, or name it with `workspaceId`.

## Changes that you did not push

A thread can begin with changes that are only in your folder. Send them with the start: `baseCommit` is the whole id of a commit that your Git host
has, and `patch` is what `git diff --binary --full-index` with that id prints, up to 5 MB.

```json
{ "repository": "acme/shop", "task": "…", "changes": { "baseCommit": "6f1c…", "patch": "diff --git a/…" } }
```

- The folder of the thread begins at that commit, with your changes in it and not committed. They become part of what the thread changes.
- A patch that is not UTF-8 goes in base64, with `"encoding": "base64"`.
- Whoever starts it needs the right to change files in the workspace. The platform keeps the changes only until the workspace has them.
- A workspace that is too old for it does not start the thread without them: it ends with `workspace_too_old`.

`GET /:id/patch` gives back what the thread changed. `patch` goes onto `baseCommit`, or, when you sent changes, onto those: `sent` are they. With
`tooLarge` there are more than 8 MB, and its branch has them. The workspace is not woken for it: `state` is `asleep` then.

## The states

| `state` | It means |
| --- | --- |
| `queued` | It waits for a place. `waitsFor` says for what |
| `starting` | Its workspace starts |
| `working` | It works |
| `needs_you` | It waits for a person. `question` has the text, answers to choose from, and in `needs` what it is about. `question` and `blocked` are answered with a message; everything else is decided in the app, at `link` |
| `finished` | It is done. `report` says what it did, `pullRequest` is the pull request that it opened |
| `failed` | It could not do it. `report` says why, as far as it came to write one, and `error.message` what happened |
| `stopped` | Somebody stopped it, or its budget was spent |

A message lets a thread go on after it ended, so `finished` is not always its last state. The pull request comes together with `finished`. Only when the
code host does not answer for 20 seconds does it come later, as a change of its own.

`version` rises with each change. Give it with `waitFor=change`, and nothing is missed between two calls: when the thread is newer
already, the answer comes at once. Only what the thread cost (`costUsd`) grows without a new version. Do not ask in a loop
without `waitFor`: a token of the organisation makes at most 300 reading calls in a minute, and so does a person with all their tokens together.
Starts, messages, answers and stops are 60 in a minute each for a token, and 120 for the tokens that the same person made.

With `costKnown: false` the AI model of the thread has no price. Then nobody knows what the thread cost, `costUsd` is 0, and its budget does not stop
it. An administrator gives the model a price under **Settings, AI**.

## Let the thread call you

With `callbackUrl` each change of the thread is sent to an address of yours, so that nothing has to wait:

- The address begins with `https://` and is on a host that an owner or admin of your organisation allowed, under **Settings**, **API
  tokens**, **Addresses that hear of changes**. They see the secret of the host once, when they allow it, and give it to you.
- A call is a `POST` with JSON: `type` is `thread.changed`, and `data` has `from` and `to` (the states), `changed` (the fields),
  `version`, and `thread` as it stands now.
- Answer with a status from 200 to 299 within 10 seconds, and do the work afterwards. Anything else, a redirect too, is no answer: the same change
  comes again after 10 seconds, 30 seconds, 1, 5, 15 and 30 minutes, and then each hour, for a day.
- `webhook-id` is the same each time a change is sent. Keep the ids that you have seen, and leave out one that comes again: when your
  answer got lost, you get the change twice.
- A change that you did not take does not hold up the later ones. So look at `version`, and leave out one that is older than what you know.
- The calls end when the person may not see the workspace any more, when the token that started the thread was revoked or ended, or when an
  administrator took the workspace from a token of the organisation. Before you revoke a token to replace it, let its threads come to their
  end: what it asked for and has not begun then never begins.

### Check the signature

The three headers `webhook-id`, `webhook-timestamp` and `webhook-signature` are those of the open standard for webhooks, so its ready-made
libraries can check them too. By hand it takes ten lines. Take the body as it arrived, before anything reads it as JSON.

```ts
// is-from-nexgile.ts
import { createHmac, timingSafeEqual } from 'node:crypto'

export function isFromNexgile(secret: string, headers: Headers, body: string): boolean {
  const [id, time] = [headers.get('webhook-id'), headers.get('webhook-timestamp')]
  if (!(Math.abs(Date.now() / 1000 - Number(time)) < 300)) return false
  const wanted = createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${time}.${body}`).digest()
  return (headers.get('webhook-signature') ?? '').split(' ').some((one) => {
    const given = Buffer.from(one.slice(3), 'base64')
    return given.length === wanted.length && timingSafeEqual(given, wanted)
  })
}
```

```python
# is_from_nexgile.py
import base64, hashlib, hmac, time


def is_from_nexgile(secret, headers, body):
    sent_at = headers["webhook-timestamp"]
    if abs(time.time() - int(sent_at)) > 300:
        return False
    signed = f"{headers['webhook-id']}.{sent_at}.".encode() + body
    wanted = hmac.new(base64.b64decode(secret[6:]), signed, hashlib.sha256).digest()
    given = [base64.b64decode(one[3:]) for one in headers["webhook-signature"].split()]
    return any(hmac.compare_digest(wanted, one) for one in given)
```

**A new secret:** an owner or admin makes one with **New secret**. For a day each call has two signatures, one with each secret, so the check
above says yes with the old and with the new one. Change the secret in your receiver in that time.

## Send again without doing it twice

Send `Idempotency-Key` with a start and with a message: the number of the build, or the id of the event. The same key starts one thread and
gives one message, also days later and also when two of your programs send it at the same moment. Then:

- With the same body the first answer comes again. `created` says whether this call made the thread.
- 409 `idempotency_in_progress`: the first call is still being answered. Send it again in a few seconds.
- 409 `idempotency_key_reused`: the key was used with another body. Take another key.

After a 5xx or no answer, send the same call with the same key again.

## What is refused

Every refusal has `error.code` and a sentence in `error.message`. For limits, `error.details` names the limit in `limitKey`, its size in
`limit`, and when there is room again in `resetsAt` or `retryAfterSeconds`.

| Status | When |
| --- | --- |
| 400 | A field is missing, unknown or wrong. `details` names it |
| 401 | The token is wrong, revoked or ended |
| 402 | The organisation spent its budget of the day for threads, or too many threads wait |
| 403 | The token lacks the right (`details.requiredScopes`), your role does not allow it, no workspace was named for the service token, the switch is off, or an administrator closed the API as a way in (`details.reason` is `door_closed`). A closed way in refuses a start, a message and an answer; you can still read threads and stop them |
| 404 | The thread, the workspace or the repository is not there, or you may not see it |
| 409 | It is not possible now. `details.reason` says why, such as `no_question` for an answer when the thread asks nothing any more |
| 422 | The budget is over what one thread may have |
| 429 | Too many threads in an hour or a day, too many calls in a minute, or very many that start in the same moment. Wait for `Retry-After` seconds |

The numbers of your organisation can be asked from an owner. The usual ones: 30 threads an hour and 200 a day for one token, and 20 threads an
hour for one person.

## When something does not work

| What you see | What to do |
| --- | --- |
| It stays `queued` | Read `waitsFor`. `active_runs`: as many threads as your organisation may have at once work now. `workspace` and `threads`: the workspace is busy |
| `needs_you` with `trust` | Open `link`, look at what the repository would run, and trust it |
| `needs_you` with another `needs` than `question` or `blocked` | Open `link` and decide it there: a token never approves anything |
| Reading its messages answers `asleep` | Its workspace sleeps. Reading does not wake it; a message does. The last state and the report are there all the same |
| No call reaches your address | Look under **Settings**, **API tokens**, what your address answered. An address inside your network cannot be called: ask with `waitFor=change` instead |
| 400 that names `callbackUrl` and its host | Ask an owner or admin to add it. Nothing was started |
