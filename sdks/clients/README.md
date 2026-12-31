# Small libraries for programs that use agents

A program starts a run, waits for it and uses what comes out: [python](python/README.md), [typescript](typescript/README.md), [java](java/README.md) and [csharp](csharp/README.md). [The guide](../../docs/agents/program-libraries.md) says what they do and has the same example in each. This page is for whoever keeps them.

## What is made, and what is written

| | Where | |
| --- | --- | --- |
| The addresses of all routes that an access key may call, and the shapes of what the libraries use | `api.py`, `api.ts`, `Api.java`, `Api.cs` | Made from [the description of the API](../../docs/agents/runtime-openapi.json) by `bun run agents:clients`. Never change them by hand |
| Which shapes that are, and their names | [`api.json`](api.json) | |
| Everything else | The other files | Written by hand, and without a package of somebody else. For each language that is under 1,000 lines of code: 800 for runs, files and conversations, 100 for what agents remember, and 100 for answers in pieces and tasks that call back |

`bun run openapi` in `apps/agent-runtime` makes them too. `scripts/__tests__/agent-clients.test.ts` is red when the description has changed and a library has not.

A library reads an answer without a complaint when a field or a word comes that it does not know. So a program goes on with a newer Runtime.

## One list of tests

[`tests.json`](tests.json) says what each library has to do, step by step, and what has to come out. Each language has a small program, its *hand* (`tests/hand.py`, `tests/hand.ts`, `Hand.java`, `Hand.cs`), that does with the library what a step says. `scripts/agent-clients/run.ts` starts `agents:dev` in a folder and on ports of its own, puts a line before it that breaks where a test wants it, and compares.

```sh
bun run test:clients                          # all languages, and the examples: about ten minutes
bun run test:clients java --only "a file"     # one of them, and the tests with these words
bun run test:clients python --keep            # leaves the programs running for the next time
```

It needs what `agents:dev` needs, and Python, Node, a JDK 17 or later and the .NET SDK 8 or later. `PYTHON` names another Python, and `DOTNET_ROOT` the folder of .NET. A language that is not on the machine counts as failed, so nobody believes that it ran. It starts programs of its own at free ports. A stack of `agents:dev` from the same checkout has to be stopped before.

**Something new** begins in the list. Then all four languages fail, and get it.

## Publish them

`bun run libraries:publish --dry-run` builds the four, and the two kits beside them, checks each like its registry does, installs it from there into an empty project and runs its first example. A workflow sends them out, when a person has approved it. [The guide](../../docs/agents/publish-libraries.md) has all of it: how to make a release, how a wrong version is marked, and what whoever owns the names does once.

In the repository every library is `0.0.0`, and `Private :: Do Not Upload` in `pyproject.toml` and `"private": true` in `package.json` hold it back. The command takes both away in a copy, and writes the number of the release there, which is that of the Runtime. The first number changes when a program has to be changed.

What only somebody with a checkout needs to read stands in a README between `<!-- in the repository -->` and `<!-- end -->`. It does not go to the registry.
