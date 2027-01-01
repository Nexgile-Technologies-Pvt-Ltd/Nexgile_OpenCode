# A memory service of your own

What agents remember lies in the database of the Runtime, or in a [memory service that the Runtime knows](memory.md#a-memory-service-of-another-company). Your company may have another one: a graph, a database that other programs read too, a product that nobody here has heard of. Then put a small service in front of it that understands **seven calls over HTTP**. This page has all of them, an example in TypeScript and one in Python, and a command that tries your service before anybody connects it.

You do not have to wait for us, and we do not have to know your memory.

Does your memory have an MCP server already? Then it may need no service in front of it: the Runtime can use [the tools of an MCP server](memory.md#the-tools-of-an-mcp-server) directly.

- [The first ten minutes](#the-first-ten-minutes)
- [The seven calls](#the-seven-calls)
- [What the service has to hold](#what-the-service-has-to-hold)
- [Calls that you can leave out](#calls-that-you-can-leave-out)
- [Try it from outside](#try-it-from-outside)
- [Connect it](#connect-it)
- [The example in TypeScript](#the-example-in-typescript)
- [The example in Python](#the-example-in-python)

## The first ten minutes

You need Node.js 22.18 or later, or Python 3.9 or later, and the [command line of the ADK](command-line.md). Nothing has to be installed for the example itself.

1. Copy [the example in TypeScript](#the-example-in-typescript) into a file `memory-service.ts`, or [the one in Python](#the-example-in-python) into `memory_service.py`.
2. Make a key and start the service. It listens on this machine only:

   ```sh
   export MEMORY_KEY=$(openssl rand -hex 24)
   node memory-service.ts                    # or: python3 memory_service.py
   ```

3. In a second terminal, with the same key, try it:

   ```sh
   NEXGILE_MEMORY_KEY=<the same key> nexgile-agents check-memory http://localhost:8080
   ```

   ```text
   write, find, read, change, delete, list   ok
   forget an owner                           ok
   a text stays as it is                     ok
   the same entry twice stands once          ok
   a long list is whole                      ok
   two owners do not see each other          ok
   two areas do not see each other           ok
   wrong key                                 ok
   no key                                    ok
   answers in time                           ok

   The service does what it should. Its slowest answer took 21 ms.
   ```

4. Then put your own memory in the place of the file in which the example keeps everything, and try it again after each step.

## The seven calls

Every address stands below the address of your service, such as `https://memory.acme.example`. Bodies and answers are JSON in UTF-8.

| Call | Request | What goes there | What comes back |
| --- | --- | --- | --- |
| **write** | `POST /areas/{area}/entries` | `{ "key", "owner", "memory", "agent", "text", "at", "until" }` | `200` or `201` with `{ "id" }` |
| **find** | `POST /areas/{area}/find` | `{ "question", "most", "owner"?, "memory"? }` | `200` with `{ "entries": [{ "id", "likeness"? }] }` |
| **read** | `GET /areas/{area}/entries/{id}` | | `200` with `{ "id", "key", "text" }`, or `404` |
| **change** | `PUT /areas/{area}/entries/{id}` | `{ "text", "until" }` | `200` or `204`, or `404` |
| **delete** | `DELETE /areas/{area}/entries/{id}` | | `200` or `204`, or `404` |
| **list** | `GET /areas/{area}/entries?owner=…&memory=…&after=…` | | `200` with `{ "entries": [{ "id", "key", "text" }], "next" }` |
| **forget** | `DELETE /areas/{area}/owners/{owner}` | | `200` or `204`, or `404` |

An entry has these fields:

| Field | What it is |
| --- | --- |
| `area` | A name for one area of one Runtime, such as `nexgile-0197…`. Nobody can guess it. It stands in every address |
| `owner` | Whom the entry is about: 40 letters and digits that say nothing about them. The same person has the same `owner` in one area, and another one in every other area |
| `memory` | Which memory of which agent, such as `memory-0197…`. Several agents can remember something about one owner |
| `key` | The name of the entry in the Runtime, at most 100 characters. It comes back in `read` and `list` |
| `agent` | Which agent wrote it, such as `refunds/helper`. For people who look into your memory. You need not keep it |
| `text` | At most 2,000 characters |
| `at` | When it was written, such as `2031-05-05T09:30:00.000Z` |
| `until` | From then on nobody reads it any more. The Runtime then deletes it with `delete`. Your service may forget it by itself, but not before that |
| `id` | Your own name for the entry: a text of at most 500 characters, or a number |

An example of a whole talk:

```http
POST /areas/nexgile-0197aa10/entries HTTP/1.1
Authorization: Bearer 8f0c…
Content-Type: application/json

{ "key": "memory-0197bb20/1", "owner": "4be1c2…", "memory": "memory-0197bb20", "agent": "refunds/helper",
  "text": "Wants letters in German.", "at": "2031-05-05T09:30:00.000Z", "until": "2031-08-03T09:30:00.000Z" }

HTTP/1.1 201 Created
Content-Type: application/json

{ "id": "e-1701" }
```

A later version of this page can add fields to a request. Pass over the ones that you do not know. The Runtime does the same with yours.

## What the service has to hold

1. **The key.** Every request has `Authorization: Bearer <key>`. With another key or without one, answer `401`, and do nothing.
2. **Owners apart.** With `owner`, `list` and `find` give the entries of this owner and of nobody else. Without `owner`, those of the whole area. `memory` makes it narrower still; a service that does not know it may pass over it.
3. **Areas apart.** Nothing of one area ever stands in the answer to another one, not even when somebody asks for its `id`.
4. **A text stays as it is.** Give back every character that was given: line breaks, blanks, emoji, `<b>`. No model may write another sentence out of it, because a person may have agreed to exactly this one.
5. **The same key is the same entry.** When an entry comes a second time with a key that is there already, write over it and give the same `id`. So nothing stands there twice when an answer was lost on the way.
6. **What is deleted is gone.** After `delete` and `forget`, `read` answers `404`, and `list` and `find` do not have the entry any more. The Runtime asks again, and only then a person counts as forgotten. Answer when it is written down, not before: what comes back after a restart was not deleted. Delete it in your backups and copies as your company's rules say.
7. **Pages.** Give as many entries on a page as you like. When there are more, `next` is a text or a number, and comes back as `after`. On the last page it is `null`.
8. **The best one first.** `find` gives at most `most` entries. `likeness` is a number from 0 to 1. Without it, the order counts.
9. **Time.** A step of an agent waits two seconds for `list` and `find`, or as long as `memory.waitSeconds` of the area says. After that the agent goes on with the copy in the database.

The status says what is wrong. The Runtime never shows the text of your answer to anybody, because it could hold what an agent remembers:

| Status | What the Runtime does |
| --- | --- |
| `401`, `403` | Tells the operators that the key is not right. Entries wait |
| `404` | For an entry, or an owner who is to be forgotten: it is not there. For `write`, `find` and `list`: the call is not there |
| `429` | Waits as long as `Retry-After` says |
| `507`, `402` | Your service has no room. Nothing new goes there for ten minutes. What is to be deleted still goes there |
| `501` | Your service [does not have this call](#calls-that-you-can-leave-out) |
| `400`, `413`, `422` | For `write` and `change`: keeps this one entry in its own database |
| Every other one, or no answer | Tries it again until it works. Nothing is lost, and what is to be deleted stays open until it is proven |

## Calls that you can leave out

`write`, `read`, `change` and `delete` have to be there. The others make it better. When one is missing, answer `501`, `404` or `405`. For an owner of whom nothing is there, `find` and `list` answer `200` without entries, and not `404`. The page then names it before anybody connects the service, and an administrator says whether that is fine:

| Without | What the Runtime does |
| --- | --- |
| **find** | It compares by itself which entries a question is about, as it does for a memory in its own database |
| **list** | It asks for each entry by its `id`. It does not see what somebody else adds in your service, so it cannot delete that with a person either |
| **forget** | It deletes the entries of a person one by one |

## Try it from outside

`nexgile-agents check-memory <address>` does what the Runtime does, and also what somebody could try who should not get in. It writes made-up entries of made-up owners in an area of its own, about 130 of them, and deletes them at the end.

```text
$ nexgile-agents check-memory https://memory.acme.example --key-file memory.key
write, find, read, change, delete, list   ok
forget an owner                           ok
a text stays as it is                     ok
the same entry twice stands once          ok
a long list is whole                      ok
two owners do not see each other          WRONG: "list" shows one owner an entry of another one
two areas do not see each other           ok
wrong key                                 WRONG: answers 200 to "read", must be 401
no key                                    ok
answers in time                           ok

2 things are wrong. No area can use the service like this.
```

- The key is in the file, or in the variable `NEXGILE_MEMORY_KEY`. It is in no line of the answer, and neither is anything that your service has answered.
- `--seconds 5` says that the area waits five seconds, `--header "X-Tenant: acme"` sends something along that a gateway wants, and `--json` prints everything for a program. With a mistake the command ends with 1, so a pipeline can use it.
- A certificate of your company's own authority counts when this machine trusts it, or with `NODE_EXTRA_CA_CERTS`. The Runtime has such authorities in `network.certificates` of its settings.

The page **Where memories lie** makes the same check before it connects the service, and does not connect one with a mistake.

## Connect it

An administrator of the area opens **Memory**, **Where memories lie**, **Own service**, and presses **Connect**: the address, the key, and a reason. The area needs the parts **Memory** and **Changing settings**, [on the page **New parts**](new-parts.md#turn-a-part-on-and-off) or as `features: [memory, settings]` in the file. An address inside of your network has to stand under `connectionHosts` of the area, because a page cannot open the network of the Runtime:

```yaml
areas:
  finance:
    features: [memory, settings]
    connectionHosts: [memory.acme.example]
    memory:
      services: [own]        # only this one. Left out: every service that the Runtime knows
      waitSeconds: 2
```

To try it on your computer first, start the [local stack](local-stack.md) with `bun run agents:dev --features=memory,settings`: its area **Finance** may lead to `http://localhost:8080`.

From then on everything is as with [every other service](memory.md#what-holds-then): the entries go there, the database keeps the book and a copy, what the rules of the area hide stays here, and everything can be brought back. The page shows the address, when the service was tried the last time, and what came out. **Try it again** makes the check once more, for example after you have changed something.

The guide [How another service is made](memory.md#how-another-service-is-made) is for people who work on the Runtime itself. You do not need it.

## The example in TypeScript

It needs nothing but Node.js, and has under 100 lines. Only the first part knows how entries are kept.

```ts
// A memory service for Nexgile agents. Start it with: MEMORY_KEY=<a long key> node memory-service.ts
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'

const { MEMORY_KEY = '', MEMORY_FILE = 'memory.json', PORT = '8080' } = process.env
if (MEMORY_KEY.length < 16) throw new Error('Set MEMORY_KEY to a key of at least 16 characters.')

// ── Your own memory goes here: a database, a graph, a service that you have. This one keeps everything in a file ──
type Entry = { id: string; area: string; key: string; owner: string; memory: string; text: string; until: string }
let entries = new Map<string, Entry>(existsSync(MEMORY_FILE) ? JSON.parse(readFileSync(MEMORY_FILE, 'utf8')) : [])
/** First the file, then the memory: what could not be written counts for nothing. */
function save(changed: typeof entries): void {
  writeFileSync(`${MEMORY_FILE}.new`, JSON.stringify([...changed]))
  renameSync(`${MEMORY_FILE}.new`, MEMORY_FILE)
  entries = changed
}
const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu))
function likeness(question: string, text: string): number {
  const [asked, there] = [wordsOf(question), wordsOf(text)]
  return [...asked].filter((word) => there.has(word)).length / Math.max(asked.size, 1)
}
const within = (area: string, owner?: string | null, memory?: string | null): Entry[] =>
  [...entries.values()].filter((one) => one.area === area && (!owner || one.owner === owner) && (!memory || one.memory === memory))

// ── The seven calls ──
const PAGE = 100
type Asked = { area: string; id: string; query: URLSearchParams; body: any }
type Answer = [status: number, json?: unknown]
const calls: Record<string, (asked: Asked) => Answer> = {
  // write: with a key that is there already, it is the same entry
  'POST entries': ({ area, body: { key, owner, memory, text, until } }) => {
    const id = within(area, owner).find((one) => one.key === key)?.id ?? randomUUID()
    save(new Map(entries).set(id, { id, area, key, owner, memory, text, until }))
    return [201, { id }]
  },
  'POST find': ({ area, body: { question, most, owner, memory } }) => {
    const found = within(area, owner, memory).map(({ id, text }) => ({ id, likeness: likeness(question, text) }))
    return [200, { entries: found.sort((one, other) => other.likeness - one.likeness).slice(0, most) }]
  },
  'GET entries': ({ area, id, query }) => {
    const one = entries.get(id)
    if (id) return one?.area === area ? [200, one] : [404]
    const from = Number(query.get('after') ?? 0)
    const all = within(area, query.get('owner'), query.get('memory'))
    return [200, { entries: all.slice(from, from + PAGE), next: from + PAGE < all.length ? String(from + PAGE) : null }]
  },
  'PUT entries': ({ area, id, body: { text, until } }) => {
    const one = entries.get(id)
    if (one?.area !== area) return [404]
    save(new Map(entries).set(id, { ...one, text, until }))
    return [204]
  },
  'DELETE entries': ({ area, id }) => {
    if (entries.get(id)?.area !== area) return [404]
    save(new Map([...entries].filter(([other]) => other !== id)))
    return [204]
  },
  // forget everything about one owner
  'DELETE owners': ({ area, id: owner }) => {
    save(new Map([...entries].filter(([, one]) => one.area !== area || one.owner !== owner)))
    return [204]
  },
}

// ── Over HTTP ──
const digest = (text: string): Buffer => createHash('sha256').update(text).digest()
async function answer(request: IncomingMessage): Promise<Answer> {
  if (!timingSafeEqual(digest(request.headers.authorization ?? ''), digest(`Bearer ${MEMORY_KEY}`))) return [401]
  const { pathname, searchParams: query } = new URL(request.url!, 'http://here')
  const [, areas, area = '', what, id = ''] = pathname.split('/').map(decodeURIComponent)
  const call = areas === 'areas' ? calls[`${request.method} ${what}`] : undefined
  if (!call) return [501]
  let text = ''
  for await (const part of request.setEncoding('utf8')) text += part
  return call({ area, id, query, body: text === '' ? {} : JSON.parse(text) })
}
createServer((request, response) => {
  // 400 is a mistake of the one who asks. Everything else, such as a full disk, is one of this service: the Runtime asks again
  const failed = ({ name }: Error): Answer => [/^(Syntax|Type|URI)Error$/.test(name) ? 400 : 500]
  answer(request).catch(failed).then(([status, json]) => {
    response.writeHead(status, { 'content-type': 'application/json' }).end(json === undefined ? '' : JSON.stringify(json))
  })
}).listen(Number(PORT), () => console.log(`The memory service listens on http://localhost:${PORT}`))
```

## The example in Python

The same with nothing but Python.

```python
# A memory service for Nexgile agents. Start it with: MEMORY_KEY=<a long key> python3 memory_service.py
import hmac
import json
import os
import re
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, unquote

KEY, FILE = os.environ.get("MEMORY_KEY", ""), os.environ.get("MEMORY_FILE", "memory.json")
if len(KEY) < 16:
    raise SystemExit("Set MEMORY_KEY to a key of at least 16 characters.")
# -- Your own memory goes here: a database, a graph, a service that you have. This one keeps everything in a file --
one_at_a_time = threading.Lock()
entries = json.load(open(FILE, encoding="utf-8")) if os.path.exists(FILE) else {}

def save(changed):  # first the file, then the memory: what could not be written counts for nothing
    global entries
    with open(FILE + ".new", "w", encoding="utf-8") as file:
        json.dump(changed, file)
    os.replace(FILE + ".new", FILE)
    entries = changed

def likeness(question, text):
    asked, there = (set(re.findall(r"\w+", some.lower())) for some in (question, text))
    return len(asked & there) / max(len(asked), 1)

def within(area, owner=None, memory=None):
    return [one for one in entries.values() if one["area"] == area and owner in (None, one["owner"]) and memory in (None, one["memory"])]

# -- The seven calls. Each gives a status, and what goes into the answer --
PAGE = 100

def write(area, _id, _query, body):  # with a key that is there already, it is the same entry
    id = next((one["id"] for one in within(area, body["owner"]) if one["key"] == body["key"]), None) or str(uuid.uuid4())
    save({**entries, id: {"id": id, "area": area, **{name: body[name] for name in ("key", "owner", "memory", "text", "until")}}})
    return 201, {"id": id}

def find(area, _id, _query, body):
    found = [{"id": one["id"], "likeness": likeness(body["question"], one["text"])} for one in within(area, body.get("owner"), body.get("memory"))]
    return 200, {"entries": sorted(found, key=lambda one: one["likeness"], reverse=True)[: body["most"]]}

def read_or_list(area, id, query, _body):
    if id:
        one = entries.get(id)
        return (200, one) if one and one["area"] == area else (404, None)
    start, all = int(query.get("after", 0)), within(area, query.get("owner"), query.get("memory"))
    return 200, {"entries": all[start : start + PAGE], "next": str(start + PAGE) if start + PAGE < len(all) else None}

def change_or_delete(area, id, _query, body):
    if id not in entries or entries[id]["area"] != area:
        return 404, None
    others = {other: one for other, one in entries.items() if other != id}
    save({**others, id: {**entries[id], "text": body["text"], "until": body["until"]}} if body else others)
    return 204, None

def forget(area, owner, _query, _body):  # everything about one owner
    save({id: one for id, one in entries.items() if (one["area"], one["owner"]) != (area, owner)})
    return 204, None

CALLS = {("POST", "entries"): write, ("POST", "find"): find, ("GET", "entries"): read_or_list, ("PUT", "entries"): change_or_delete, ("DELETE", "entries"): change_or_delete, ("DELETE", "owners"): forget}

# -- Over HTTP --
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def answer(self):
        body = self.rfile.read(int(self.headers.get("content-length") or 0))
        if not hmac.compare_digest((self.headers.get("authorization") or "").encode(), f"Bearer {KEY}".encode()):
            return 401, None
        path, _, query = self.path.partition("?")
        _, areas, area, what, id, *_ = [unquote(part) for part in path.split("/")] + ["", "", ""]
        call = CALLS.get((self.command, what)) if areas == "areas" else None
        if not call:
            return 501, None
        with one_at_a_time:
            return call(area, id, dict(parse_qsl(query)), json.loads(body or "{}"))

    def handle_any(self):
        try:
            status, value = self.answer()
        except (AttributeError, KeyError, TypeError, ValueError):  # a mistake of the one who asks
            status, value = 400, None
        except OSError:  # one of this service, such as a full disk: the Runtime asks again
            status, value = 500, None
        sent = b"" if value is None else json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(sent)))
        self.end_headers()
        self.wfile.write(sent)

    do_GET = do_POST = do_PUT = do_DELETE = handle_any
ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
```
