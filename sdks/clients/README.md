# Small libraries for programs that use agents

A program starts a run, waits for it and uses what comes out: [python](python/README.md), [typescript](typescript/README.md), [java](java/README.md) and [csharp](csharp/README.md). [The guide](../../docs/agents/program-libraries.md) says what they do and has the same example in each. This page is for whoever keeps them.

## What is made, and what is written

| | Where | |
| --- | --- | --- |
| The addresses of all routes that an access key may call, and the shapes of what the libraries use | `api.py`, `api.ts`, `Api.java`, `Api.cs` | Made from [the description of the API](../../docs/agents/runtime-openapi.json) by `bun run agents:clients`. Never change them by hand |
| Which shapes that are, and their names | [`api.json`](api.json) | |
| Everything else | The other files | Written by hand, under 800 lines of code for each language, and without a package of somebody else |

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

Nothing here is published, and nothing does it by itself: `Private :: Do Not Upload` in `pyproject.toml` and `"private": true` in `package.json` hold it back. Whoever owns the names of the company at the four registries decides when. These are the steps.

1. **One version for all four**, in `python/pyproject.toml`, `typescript/package.json`, `java/pom.xml` and `csharp/src/Nexgile.Runtime.csproj`. It has nothing to do with the version of the Runtime. The first number changes when a program has to be changed.
2. `bun run test:clients` with no failure, on the commit that gets the tag.
3. **Get the names once.** They are not taken by anybody through this text: look first.

   | Registry | Name | What to do there once |
   | --- | --- | --- |
   | PyPI | `nexgile-runtime` | A [trusted publisher](https://docs.pypi.org/trusted-publishers/), so that no token lies anywhere |
   | npm | `@nexgile/runtime` | The organization `nexgile`, and a [trusted publisher](https://docs.npmjs.com/trusted-publishers) (npm 11.5.1 and Node 22.14 or later). From a public repository it writes by itself where the package was built |
   | Maven Central | `com.nexgile:nexgile-runtime` | The namespace `com.nexgile`, proved with an entry in the DNS of the domain, and a [GPG key](https://central.sonatype.org/publish/requirements/) for the signatures |
   | NuGet | `Nexgile.Runtime` | [Trusted publishing](https://learn.microsoft.com/nuget/nuget-org/trusted-publishing), and the [prefix](https://learn.microsoft.com/nuget/nuget-org/id-prefix-reservation) `Nexgile.` |

4. **Build and send.** Take the line with the lock away first (`Private ::`, `"private"`).

   | | Build | What comes out |
   | --- | --- | --- |
   | Python | `uv build sdks/clients/python` | `dist/*.whl` and `*.tar.gz` |
   | TypeScript | `npm pack` in `typescript`, which builds first | `nexgile-runtime-<version>.tgz` |
   | Java | `mvn -P central verify` in `java` | The library, its sources and its documentation in `target`. Signatures and the upload come with the [plugin of the registry](https://central.sonatype.org/publish/publish-portal-maven) |
   | C# | `dotnet pack -c Release sdks/clients/csharp/src` | `bin/Release/Nexgile.Runtime.<version>.nupkg` |

   What stands in a package besides the code is its `README.md`, `LICENSE` and `NOTICE`.
5. **Afterwards**, install each from its registry in an empty folder, run its first example, and take the sentence "on no public registry yet" out of the guide.

A company that wants them today sends the same four files to its own store of packages. It needs no step of number 3.
