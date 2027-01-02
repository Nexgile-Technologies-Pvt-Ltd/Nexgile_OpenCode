# Libraries for your programs

A shop, an ERP or a script wants to start a run, wait until it is over, and use what comes out. It can do that with a few HTTP requests ([over the API](starts.md#a-person-or-a-program-over-the-api)). But then it has to know by itself when a request may be sent again, how long to wait, and where to go on after a line has broken. These libraries know it. There is one for **Python**, **TypeScript**, **Java** and **C#**, with the same words in each, and none of them needs a package of somebody else.

For another language, [a generator makes a client](programs-from-the-api.md) from the description of the API.

They are for programs that **use** agents. To **write** an agent package, take the kit for [TypeScript](kit-typescript.md) or [Python](../../sdks/python/README.md).

## Six lines

An administrator makes an [access key](runtime.md#access-keys) of the area for the program. Take the kind **Operator** when the program needs what comes out. With the kind **Builder** it starts runs and waits for them, but `output` is empty, and `values` of the result says `hidden`. The library takes it from the variable `NEXGILE_ACCESS_KEY`, and the address of the Runtime from `NEXGILE_RUNTIME`.

```python
from nexgile_runtime import Runtime

finance = Runtime().area("finance")
run = finance.start("refund", LETTER, key="letter-104")
for event in run.events():
    print(event.name)
print(run.result().output)
```

```js
import { Runtime } from '@nexgile/runtime'

const finance = new Runtime().area('finance')
const run = await finance.start('refund', LETTER, { key: 'letter-104' })
for await (const event of run.events()) console.log(event.name)
console.log((await run.result()).output)
```

```java
var finance = new NexgileRuntime().area("finance");
var run = finance.start("refund", LETTER, "letter-104");
run.events().forEach(event -> System.out.println(event.name()));
System.out.println(run.result().output());
```

```csharp
var finance = new NexgileRuntime().Area("finance");
var run = await finance.StartAsync("refund", Letter, key: "letter-104");
await foreach (var happened in run.EventsAsync()) Console.WriteLine(happened.Name);
Console.WriteLine((await run.ResultAsync()).Output);
```

`letter-104` is the **key** of this start. Take a name that the thing itself has, such as the number of the letter. The same key is the same start for 30 days, also from another machine: there is one run, however often your program asks. With another input under the same key the answer is a no, so nobody gets the result of another letter.

The events are only for a program that wants to show or keep what happens. Without them, `result` waits.

The same stands to copy in the Console, on the page **For programs** of an area that has it, there with the area and the address of your Runtime, and in Studio under **Studio for programs**.

## Get one

**They are on no public registry yet.** The first release brings them there, and until then you [take them as a file](#without-internet). Whoever offers a package with one of these names today is not Nexgile. The page **For programs** of your Runtime shows the line to copy as soon as there is one, with the version that goes with this Runtime.

| | Needs | One line, from the first release on | Registry | Page |
| --- | --- | --- | --- | --- |
| Python, also with `async` | Python 3.10 | `pip install nexgile-runtime` | PyPI | [sdks/clients/python](../../sdks/clients/python/README.md) |
| TypeScript and JavaScript | Node.js 20, Bun, or a page in a browser | `npm install @nexgile/runtime` | npm | [sdks/clients/typescript](../../sdks/clients/typescript/README.md) |
| Java | Java 17 | `com.nexgile:nexgile-runtime`, in the `pom.xml` or for Gradle | Maven Central | [sdks/clients/java](../../sdks/clients/java/README.md) |
| C# | .NET 8 | `dotnet add package Nexgile.Runtime` | NuGet | [sdks/clients/csharp](../../sdks/clients/csharp/README.md) |

A mirror of your company in front of the registries needs nothing special. [How to check where a package was built](publish-libraries.md#check-where-a-package-was-built).

### Which library for which Runtime

A library has the number of the Runtime with which it came out. It goes with that Runtime, with the one before and with the one after. So bring either of them up first.

| Library | Runtime |
| --- | --- |
| 1.8 | 1.7 to 1.9 |
| 1.7 | 1.6 to 1.8 |

These two rows are an example: the page **For programs** shows the versions that there are, and names those that are marked as wrong. A program can ask for the same with `GET /api/v1/areas/{area}/libraries`.

### Without internet

A network without internet, or a rule that nothing comes from outside, needs no registry. Take the files, look where they were built, and carry them in.

1. Get them, on a machine with internet. The workflow [Agents, libraries](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/workflows/libraries-publish.yml) keeps the files of each run for 14 days, at the end of its page under **Artifacts**. Or build them from a checkout of this repository, which needs [Bun](https://bun.sh) 1.4.4 and what each language needs to build:

   ```sh
   bun install
   bun run libraries:publish --build --out ~/libraries
   ```

2. [Check where they were built](publish-libraries.md#check-where-a-package-was-built), if they come from the workflow.
3. Install the file. Its name has the number of its build, such as `1.0.0-rc.1`, which Python writes `1.0.0rc1`:

   | | |
   | --- | --- |
   | Python | `pip install --no-index nexgile_runtime-1.8.0-py3-none-any.whl` |
   | TypeScript | `npm install --offline ./nexgile-runtime-1.8.0.tgz` |
   | Java | Put `nexgile-runtime-1.8.0.jar` on the class path. Into the store of Maven on this machine: `mvn install:install-file -Dfile=nexgile-runtime-1.8.0.jar -DpomFile=nexgile-runtime-1.8.0.pom` |
   | C# | Put the `.nupkg` into a folder, such as `packages`: `dotnet add package Nexgile.Runtime --version 1.8.0 --source ./packages` |

A company with a store of packages of its own puts the same files there, and everybody installs them with the usual line. The kits come the same way: [TypeScript](kit-typescript.md#without-internet), [Python](../../sdks/python/README.md).

### Try it on your machine

The [stack on your machine](local-stack.md) has everything: the Runtime, a made-up finance system and a scripted model.

1. `bun run agents:dev --detach --features=programs,files,chat,a2a`
2. Sign the example of a refund. It is installed within ten seconds:

   ```sh
   bun packages/adk/src/cli/main.ts sign packages/agent-runtime/examples/refund --released-by person:mia@acme.test \
     --key-file infra/.data/agents-releases.pem --out infra/.data/agents-releases/finance/refund.tar.gz
   ```

3. In the Console at http://127.0.0.1:5182, sign in as `admin@acme.test`. Under **Releases**, open `refund 1.0.0` and press **Activate 1.0.0**. Under **People and keys**, make an access key with the role operator.
4. Give both to your program, and run the first example of your language. Its page says how:

   ```sh
   export NEXGILE_RUNTIME=http://127.0.0.1:4150 NEXGILE_ACCESS_KEY=nxr_…
   ```

A second time it prints the same at once, because the same key is the same start. The example `more` runs with the same two values. The others show another door, so they need one thing more, and are refused without it:

| Example | Needs |
| --- | --- |
| `helpdesk` | The [help desk](local-stack.md#a-help-desk-to-talk-with), signed and active. The program `made-up-platform`, [added and allowed to ask its agent `Refunds`](asked-by-others.md#switch-one-on). And in place of the access key a [token in the name of Mia Member](local-stack.md#the-runtime), who has signed in to the Console once |
| `remember` | `memory` among the `--features`, and an access key with the role **Program for the memory** that may write and read about customers |
| `guard`, in Java and C# `AskBefore` | `organization_rules` and `settings` among the `--features`, and [a policy and a key](checks-for-programs.md#in-ten-minutes). The policy has the name `shop`, and stays as the page proposes it |

## What a library does by itself

- **It asks again when that is safe.** The machine is not reached, the line breaks, or the answer is 429, 502, 503 or 504: it waits a little, each time longer, and asks again. When the Runtime says with `Retry-After` how long to wait, it waits so long. After two minutes without an answer it gives up (the *patience*). A wait that is longer than that is told at once, with the time.
- **Nothing starts twice.** Each start goes out with a key. Without one of yours the library makes one, so a request that is repeated finds its run. For a start of your program that is repeated after a crash, give your own.
- **It never repeats what could do something twice**, such as a `call` of your own that is no reading and has no key.
- **What it has done itself is no error.** You delete a file or lift a stop, and the line breaks before the answer is there. The library asks once more, and nothing being left to delete then means that it is done. If it was gone before you asked, you hear that, as always.
- **It waits for the work, and not for one run.** When an agent was repaired and [the work goes on as a new run](programs.md#when-the-work-goes-on-as-a-new-run), the number that your program has stays good: `result` gives what the new run brings out.
- **Events come once and in their order.** After a break it goes on behind the last one. An area where [`programs`](programs.md) is off gives them page by page, and your program sees no difference.
- **It never follows an address that the answer names.** A key goes only to the address that you gave.
- **The key stands in no error**, in no `toString` and in no log of the library.

## Wait, but not for ever

A run can wait for days, because a person has to agree. So say how long your program waits. When the time is over the library raises *took too long*, **and the run goes on**. Ask for its result later, by its id or with the same start.

| | A limit | Stop it from outside | Go on later |
| --- | --- | --- | --- |
| Python | `run.result(limit=600)` | `stop = Stop()`, `with stop: run.result()`, and from another thread `stop()`. With `async`, cancel the task | `finance.run(run_id)` |
| TypeScript | `run.result({ limitMs: 600_000 })` | `run.result({ signal })` | `finance.run(id)` |
| Java | `run.result(Duration.ofMinutes(10))` | Interrupt the thread | `finance.run(id)` |
| C# | `run.ResultAsync(TimeSpan.FromMinutes(10))` | `cancellationToken` | `finance.Run(id)` |

To hear of the ends of many runs, do not wait for each: [follow all of them](#follow-all-your-runs), or let the Runtime [call your program](#a-call-of-the-runtime).

## What can go wrong

Every error of a library is a `NexgileError` (Java and C#: `NexgileException`).

| What | Python, TypeScript | Java | C# |
| --- | --- | --- | --- |
| The Runtime says no. `reason` is the word to look at, such as `input_wrong`, `other_input` or `not_found`, and `fields` names what is wrong in the input | `Refused` | `NexgileException.Refused` | `RefusedException` |
| Nobody answers, or the certificate is not trusted | `NotReached` | `NexgileException.NotReached` | `NotReachedException` |
| The time that you gave is over | `TookTooLong` | `NexgileException.TookTooLong` | `TookTooLongException` |
| It was stopped | `Stopped` | `NexgileException.Stopped` | `OperationCanceledException`, as everywhere in .NET |
| The run has failed, was canceled or came too late: `state`, `code`, and the id of the run | `RunFailed` | `NexgileException.RunFailed` | `RunFailedException` |
| A file was refused after a look into it, such as one with a virus | `FileRefused` | `NexgileException.FileRefused` | `FileRefusedException` |
| A call is not from the Runtime, or it is old | `WrongSignature` | `NexgileException.WrongSignature` | `WrongSignatureException` |

A "no" of the Runtime also has the number of the request (`requestId`, in Python `request_id`). With a mistake of the Runtime itself, a status of 500 and above, the number stands in the text of the error too, so it gets into the log of your program. Whoever runs the Runtime [finds the line with it](log.md#from-a-number-to-the-line).

A run that is over with a result such as "refused by the rule" has not failed. That is in its `output`.

## Everything it can do

| | Python | TypeScript | Java | C# |
| --- | --- | --- | --- | --- |
| Start | `area.start(…)` | `area.start(…)` | `area.start(…)` | `area.StartAsync(…)` |
| Start with [one of several accounts](connection-choices.md) | `area.start(…, connections={"supplier": "south"})` | `area.start(…, { connections: { supplier: 'south' } })` | `area.start(…, new Area.Start(…, Map.of("supplier", "south")))` | `area.StartAsync(…, connections: new() { ["supplier"] = "south" })` |
| Wait | `run.result()` | `run.result()` | `run.result()` | `run.ResultAsync()` |
| Its events | `run.events()` | `run.events()` | `run.events()` | `run.EventsAsync()` |
| How it stands | `run.info()` | `run.info()` | `run.info()` | `run.InfoAsync()` |
| Its files | `run.files()` | `run.files()` | `run.files()` | `run.FilesAsync()` |
| All runs that you started | `area.follow()` | `area.follow()` | `area.follow(…)` | `area.FollowAsync()` |
| Look for runs | `area.runs(state="failed")` | `area.runs({ state: 'failed' })` | `area.runs(Map.of("state", "failed"))` | `area.RunsAsync(…)` |
| What can be started | `area.starts()` | `area.starts()` | `area.starts()` | `area.StartsAsync()` |
| Tell a run what it waits for | `area.tell(event, key, value)` | `area.tell(event, key, value)` | `area.tell(event, key, value)` | `area.TellAsync(event, key, value)` |
| [Hand in a file](#files) | `area.send_file(path)` | `area.sendFile(blob, name)` | `area.sendFile(path)` | `area.SendFileAsync(path)` |
| [Hand in a link](files.md#a-link-to-a-larger-file) to one that is larger | `area.link_file(place, path)` | `area.linkFile(place, path)` | `area.linkFile(place, path)` | `area.LinkFileAsync(place, path)` |
| Fetch one | `area.fetch_file(file)` | `area.fetchFile(file)` | `area.fetchFile(id)` | `area.FetchFileAsync(id)` |
| Ask an agent | `area.agent(name).send(…)` | `area.agent(name).send(…)` | `area.agent(name).send(…)` | `area.Agent(name).SendAsync(…)` |
| Talk with one | `area.agent(name).talk()` | `area.agent(name).talk()` | `area.agent(name).talk()` | `area.Agent(name).Talk()` |
| [Check a text or a call of a tool](#checks-for-a-model-of-your-own) | `area.guard("shop").prompt(…)` | `area.guard('shop').prompt(…)` | `area.guard("shop").prompt(…)` | `area.Guard(["shop"]).PromptAsync(…)` |
| Have something remembered | `area.memory.put(…)` | `area.memory.put(…)` | `area.memory().put(…)` | `area.Memory.PutAsync(…)` |
| The same for many | `area.memory.put_all(…)` | `area.memory.putAll(…)` | `area.memory().putAll(…)` | `area.Memory.PutAllAsync(…)` |
| What is remembered | `area.memory.entries({"customer": "cus-1001"})` | `area.memory.entries({ owner })` | `area.memory().entries(owner, Map.of())` | `area.Memory.EntriesAsync(owner)` |
| Find some of it | `area.memory.find("days to pay")` | `area.memory.find('days to pay')` | `area.memory().find("days to pay", Map.of())` | `area.Memory.FindAsync("days to pay")` |
| One entry with all its versions | `area.memory.get(id)` | `area.memory.get(id)` | `area.memory().get(id)` | `area.Memory.GetAsync(id)` |
| Change it, delete it | `area.memory.change(entry, text=…)`, `delete(id)` | `area.memory.change(entry, { text })`, `delete(id)` | `area.memory().change(id, version, Change.text(…))`, `delete(id)` | `area.Memory.ChangeAsync(id, version, text)`, `DeleteAsync(id)` |
| Check a call | `check_webhook(…)` | `checkWebhook(…)` | `Webhook.check(…)` | `Webhook.Check(…)` |
| Any other route | `area.call("schedules.list")` | `area.call('schedules.list')` | `area.call("schedules.list", Map.of())` | `area.CallAsync("schedules.list")` |

The last line takes each route that an access key may call, by the name that it has in [the description of the API](runtime-openapi.json).

**Amounts are texts**, such as `"1250.10"`, in what goes in and in what comes out, so that no place gets lost. **A time has a zone.** One without is refused before it is sent. A name that is a word of the language, such as `for` or `class`, is written in the input as it is.

### Follow all your runs

`follow` gives the ends of all runs that this key has started, also through other runs, from now on. With names it gives other [events](programs.md#the-names). Keep the `id` of the last one, and give it as `after` when your program starts again: then nothing is missed. The Runtime keeps the places for 30 days.

### Files

A file is handed in first and stands in the input like any other value: `area.start("claim", {"photo": photo})`. The library sends it in pieces, goes on after a break and waits until the [look into it](files.md) is over. A file that comes back is compared with its checksum. The area needs the part `files`.

A piece has 1 MB, which every proxy lets through that nobody has set tighter ([proxies](runtime.md)). A file has 50 MB at most, or [as much as the area takes](files.md#how-large-files-can-be), up to 100 MB. For a large one the library says after each piece how far it is, and a program that has ended in the middle goes on with the same file when it runs again:

| | Python | TypeScript | Java | C# |
| --- | --- | --- | --- | --- |
| Hears how far it is | `on_piece=lambda far: print(far.sent, far.size)` | `{ onPiece: (far) => bar(far.sent / far.size) }` | `new Sending().onPiece(far -> …)` | `new SendingFile { Progress = bar }` |
| Goes on with one | `goes_on_with=far.file` | `{ goesOnWith: far.file }` | `new Sending().goesOnWith(far.file())` | `new SendingFile { GoesOnWith = far.File }` |

```python
import json
from pathlib import Path

note = Path("on-its-way.json")
earlier = json.loads(note.read_text())["file"] if note.exists() else None
plans = finance.send_file("plans.pdf", on_piece=lambda far: note.write_text(json.dumps({"file": far.file})), goes_on_with=earlier)
note.unlink(missing_ok=True)
```

What is there is not sent again: at most one piece goes twice. Only the access key that began a file goes on with it, another file is refused, and one that nobody finishes is deleted after a day.

A file that is larger than the area takes stays where it is. `area.link_file("plans", "Hall 2/measurements.csv")` hands in [a link to it](files.md#a-link-to-a-larger-file), and what comes back stands in the input as every other file. `"plans"` is the name that the area has for the system. `info["linked"]["stays"]` says whether the file stays there; one that is small enough comes in as a copy.

### What agents remember

A CRM or a contract system knows what an agent should know in its next case. In an area with the part `memory` your program writes it down, and [every agent of the area reads it that works on the same customer, person or case](memory.md#what-programs-know). It needs an [access key](runtime.md#access-keys) of the kind **Program for the memory**, which does nothing else and says about whom it may write and read.

```python
sent = finance.memory.put(owner={"customer": "cus-1001"}, kind="agreement", text="30 days to pay", key="crm-8817", source="CRM")
print(sent["is"])

# all that has changed since yesterday, also thousands
for one in finance.memory.put_all(CRM):
    print(one["key"], one["is"], one["message"] or "")

# what is remembered about a customer
for entry in finance.memory.entries({"customer": "cus-1001"}):
    print(entry["text"], "from", entry["source"])

# a correction
found = finance.memory.find("how many days to pay", {"customer": "cus-1001"})["entries"][0]
finance.memory.change(found, text="14 days to pay")
```

```js
const sent = await finance.memory.put({ owner: { customer: 'cus-1001' }, kind: 'agreement', text: '30 days to pay', key: 'crm-8817', source: 'CRM' })
console.log(sent.is)

// all that has changed since yesterday, also thousands
for (const one of await finance.memory.putAll(CRM)) console.log(one.key, one.is, one.message ?? '')

// what is remembered about a customer
for await (const entry of finance.memory.entries({ owner: { customer: 'cus-1001' } })) console.log(entry.text, 'from', entry.source)

// a correction
const found = (await finance.memory.find('how many days to pay', { owner: { customer: 'cus-1001' } })).entries[0]
await finance.memory.change(found, { text: '14 days to pay' })
```

```java
var sent = finance.memory().put(Remembered.about("customer", "cus-1001").kind("agreement").text("30 days to pay").key("crm-8817").source("CRM"));
System.out.println(sent.is());

// all that has changed since yesterday, also thousands
for (var one : finance.memory().putAll(CRM)) System.out.println(one.key() + " " + one.is() + " " + (one.message() == null ? "" : one.message()));

// what is remembered about a customer
finance.memory().entries(Map.of("customer", "cus-1001"), Map.of()).forEach(entry -> System.out.println(entry.text() + " from " + entry.source()));

// a correction
var found = finance.memory().find("how many days to pay", Map.of("customer", "cus-1001")).entries().get(0);
finance.memory().change(found.id(), found.version(), Memory.Change.text("14 days to pay"));
```

```csharp
var sent = await finance.Memory.PutAsync(new Remembered { Owner = new { customer = "cus-1001" }, Kind = "agreement", Text = "30 days to pay", Key = "crm-8817", Source = "CRM" });
Console.WriteLine(sent.Is);

// all that has changed since yesterday, also thousands
foreach (var one in await finance.Memory.PutAllAsync(Crm)) Console.WriteLine($"{one.Key} {one.Is} {one.Message}");

// what is remembered about a customer
await foreach (var entry in finance.Memory.EntriesAsync(new { customer = "cus-1001" })) Console.WriteLine($"{entry.Text} from {entry.Source}");

// a correction
var found = (await finance.Memory.FindAsync("how many days to pay", new { customer = "cus-1001" })).Entries[0];
await finance.Memory.ChangeAsync(found.Id, found.Version, text: "14 days to pay");
```

- **The same `key` of the same `source` is one entry.** So send what you have every night: what has not changed stays as it is, and what has changed gets its next version.
- **It is no error when an entry is not kept.** `is` says what became of it: `kept`, `changed`, `known`, `waits` for a person, or `refused`, and then `why` and `message` say the reason. `hidden` names what the rules of the area have hidden in the text.
- **Many entries go 100 at a time.** You get the answers in the order in which you gave them. When it fails in between, send all of them again.
- After a line that broke, an entry that has just been kept can come back as `known`: the first try had done it.
- With `{"customer": True}` as the owner, `entries` gives those of all customers, and without an owner all that the key may read.

### Questions, approvals and conversations

A run stops where a person has to decide, and **an access key never decides**. Your program can bring the answer of a person when it comes in the name of that person: instead of the key, it shows a token of your sign-in service, and the person has the role that is asked for. That goes over the door for [other platforms](asked-by-others.md): an administrator opens the workflow or the agent there, and puts your program on its list.

```python
desk = Runtime().area("finance").agent("refunds").talk()
answer = desk.stream("Is inv-1011 paid?")
for piece in answer:
    print(piece, end="", flush=True)
print("", answer.task.state)

said = desk.say("Then please refund it.")
if said.approval:
    print("It asks for a yes:", said.approval["action"], said.approval["amount"])
    said = said.refuse("Please send the parcel once more.")
print(said.text)
```

`stream` gives the answer in pieces, while the agent writes it. After the last one, `task` is what `say` gives: the whole answer as it counts, or what the agent asks for. A line that breaks is opened again, and no word comes twice. When the agent writes again what it had written, the whole new text comes on a new line. The pieces need the part `programs` in the area. Without it, the whole answer comes at its end.

A program that does not want to wait begins a task with `begin` in place of `send`, and goes on. It asks for the task by its `id` later, or gives the address where the Runtime calls it at each change, as `webhook`. The host of that address is one that [an administrator has allowed](programs.md#a-call-when-something-happens).

`question` holds the fields that are asked for, and `answer({…})` gives them. `approval` says what would be done, and `approve()` and `refuse(reason)` answer it. Whoever has asked for something cannot approve it, as everywhere, except for the small actions that a policy names. To give a fresh token each time, hand the library a function instead of a key.

### Checks for a model of your own

A program that talks with a model of its own can have each text and each call of a tool [looked at before and after](checks-for-programs.md), with the rules of your company. It needs a key with the role **Program with its own model**.

```python
guard = Runtime().area("finance").guard("shop")
asked = guard.prompt("My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?", talk="chat-7")

if asked["result"] in ("go_on", "changed"):
    print(guard.reply(my_model(asked["text"]), talk="chat-7")["text"])
else:
    print(asked["says"] or asked["ask"]["question"])
```

`prompt`, `tool_call`, `tool_answer`, `reply` and `restore` have the same names in all four languages, written as each language does it, and there is a whole talk among the examples of each. While the Runtime is away they raise an error, so nothing goes on unchecked. A program that has to go on says so with `when_away` (`whenAway`), a function of yours that hears of each text that nobody has looked at.

### A call of the Runtime

When a run is over, the Runtime can [call your program](programs.md#a-call-when-something-happens). The library says whether a call is from the Runtime, and not older than five minutes. Give it the bytes as they came, before anything reads them as JSON. The same call can come twice: keep its `webhook-id` for a day, and do nothing a second time.

## Behind a proxy, and with certificates of your company

| | The proxy | Certificates of your company |
| --- | --- | --- |
| Python | `Runtime(proxy="http://name:password@proxy.acme.example:3128")`. Without it, `HTTPS_PROXY` and `NO_PROXY` hold | `Runtime(ca_file="acme.pem")` |
| TypeScript, in Node and Bun | `new Runtime({ fetch: overProxy({ proxy, ca }) })` with `import { overProxy } from '@nexgile/runtime/node'` | The same `ca`: the text of the file |
| Java | `NexgileRuntime.with().proxy("http://…").build()`. Without it, the settings of the Java machine hold | `.certificates(Path.of("acme.pem"))` |
| C# | `new RuntimeOptions { Proxy = "http://…" }`. Without it, the settings of the machine hold | `Certificates = "acme.pem"` |

They are trusted besides those of the machine. There is no way to switch the check off.

## In a web page

**Never put an access key into a page.** Everybody who opens it can read the key. Let the page ask a server of yours, and the library runs there.

A page that comes from the address of the Runtime itself, such as one that your company has put beside the Console on the same name, needs no key: without `accessKey` the library asks with the session of the person who is signed in, and that person sees and starts what they may in the Console.

## What was tried, and what was not

One [list of tests](../../sdks/clients/README.md#one-list-of-tests) runs in all four languages against the real programs: lines that break at every place, 200 starts over such a line, a Runtime that is away for half a minute, 200 entries for the memory over a line that breaks, proxies with a password, certificates of an own authority, files that stop in the middle, and that the key stands in no error. It ran on Linux with Python 3.10 to 3.13, Node, Bun, Java 21 (built for 17) and .NET 8 and 10. It did not run on Windows and macOS yet, and not against a proxy that asks for a Windows sign-in.
