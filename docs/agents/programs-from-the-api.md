# A program made from the description of the API

The Runtime, Studio and Cowork describe their APIs in a file of the format OpenAPI. Many programs read such a file: generators write a client in nearly any language from it, gateways put the routes behind your own address, and automation tools show them as steps.

**Look for a library first.** For Python, TypeScript, Java and C# there is [one of ours](program-libraries.md) for the Runtime. It knows when a request may be sent again, waits for a run, and goes on where a line broke. What a generator writes knows the routes and nothing else. Take it for Go, Ruby, PHP or another language, for a route that our library does not have, and for Studio and Cowork.

## Get the file

| Of | Address | Who may get it |
| --- | --- | --- |
| A Runtime | `https://<your Runtime>/api/v1/openapi.json` | Everybody who reaches it. It has the address of the Runtime in it, and nothing else of your installation |
| Studio and Cowork | `https://<your Studio>/api/v1/openapi.json`, and with `?area=studio` the part of Studio alone | Everybody |

It always describes the version that runs there. The whole file is large: 101 groups of routes of a Runtime are 2.8 MB, and those of Cowork are nearly twice that. So say what you need, with `?` and `&` behind the address:

| Setting | What it does |
| --- | --- |
| `groups=runs,files` | Only these groups of routes. A group is a tag in the file, and the first part of the name of a route: `runs.start` is in `runs`. Those of Studio, of specs and of settings have two parts, such as `studio.pipeline`, and `studio` means all that begin with it. A name that is not there is answered with the list of all |
| `version=3.1` | The version of OpenAPI: `3.1`, `3.0` or `2.0`, which is also called Swagger. 3.1 when it is missing. [Which one](#which-version) |
| `for=programs` | Only for a Runtime: the routes that an access key can call, without those for which a person signs in in a browser. Version 2.0 has only these. The file of Cowork never has others |
| `words=open` | Where an answer has one of some words, such as the state of a run, the file says that a later version can have another one. Take it for [each language that is strict about that](#a-later-version) |

```sh
curl "https://agents.example.com/api/v1/openapi.json?for=programs&groups=runs,files&words=open" -o api.json
```

## Make a program

Each line below was tried with the version of the generator that stands there, and what it made did this with a real Runtime: begin a run, wait while a person answers, read a long list to its end, hand a file in and take it out again, and hear why something was refused.

| Language | Generator | File | Line |
| --- | --- | --- | --- |
| TypeScript, only the types | openapi-typescript 7.13 with openapi-fetch 0.17 | 3.1 | `openapi-typescript api.json -o api.d.ts` |
| TypeScript | openapi-generator 7.29 | 3.1 | `openapi-generator generate -i api.json -g typescript-fetch -o made` |
| Python 3.10 | openapi-generator 7.29 | 3.1, `words=open` | `openapi-generator generate -i api.json -g python -o made` |
| Python 3.10 | openapi-python-client 0.30 | 3.1, `words=open` | `openapi-python-client generate --path api.json` |
| Go 1.23 | openapi-generator 7.29 | 3.1, `words=open` | `openapi-generator generate -i api.json -g go -o made --additional-properties=disallowAdditionalPropertiesIfNotPresent=false --name-mappings=has_test=alreadyTest` |
| Java 17 | openapi-generator 7.29 | 3.1, `words=open` | `openapi-generator generate -i api.json -g java -o made --additional-properties=library=native,useSingleRequestParameter=true --parameter-name-mappings=wait=waitUntil` |
| C# on .NET 8 | openapi-generator 7.29 | 3.0, `words=open`, `for=programs` | `openapi-generator generate -i api.json -g csharp -o made --additional-properties=targetFramework=net8.0,disallowAdditionalPropertiesIfNotPresent=false` |

With `@hey-api/openapi-ts` 0.99 what it makes was only built, and not run.

What the long options are for:

- **`disallowAdditionalPropertiesIfNotPresent=false`**: without it what is made for Go and C# refuses an answer with a field that it does not know, so it would stop with the next version of the Runtime.
- **`--name-mappings`**: two numbers in one answer are called `test` and `has_test`, and the Go for both is `HasTest`. Without this option the whole file does not compile. Some groups do not need it.
- **`useSingleRequestParameter=true`**: a route can take many settings. In Java they would be as many places in a row, and each new one would move the others. The settings are then a class, and no class in Java can have a `wait()` of its own: `--parameter-name-mappings` gives this setting of some routes of Studio another name in your program.
- **Version 3.0 for C#**: from 3.1 this generator writes C# that does not compile where a field is always `true`.

The access key, or the API token of Cowork, goes where the generator has the place for a bearer token: in Python `Configuration(host=…, access_token=…)`, in C# and Java as the header `Authorization: Bearer …`.

## What a made program does not know

- **When to come again.** An answer with 429 or 503 has the header `Retry-After` in seconds. Wait so long and ask again.
- **That the same request twice is one start.** Send `Idempotency-Key` with each start of a run, with a name that the thing itself has, such as the number of the letter: [the same key is the same start](programs.md).
- **How to wait.** Ask for the run until its `state` is `done`, `failed` or `canceled`, or use the [events](starts.md). Most generators make a text of a stream of events and give it back at its end, which never comes: ask such a route without them.
- **Where a list ends.** A list that comes in pages has `next`, or `nextCursor` in Cowork. Send it for the next page until it is empty.

## A later version

A newer Runtime has fields, routes and words that are not there today. A program that you made before goes on with it when its language lets it:

- **A new field** hinders only a program that refuses what it does not know. The lines above leave that out.
- **A new word**, such as one more state of a run, stops most programs in Python, Java, C# and Go that were made from a fixed list, because there is no place for it. With `words=open` the field is a text, and the file says which words there are today (`x-extensible-enum`). In TypeScript a list is only a type, and nothing stops.

The test behind this page puts a Runtime of a later version in front of each program, with a field and a word that nobody knew, and each goes on.

## Which version

| For | Take |
| --- | --- |
| A generator | 3.1, and 3.0 for C# |
| Azure API Management | 3.0. It takes 3.1 only in part, and at most 4 MB |
| Power Automate and Power Apps | 2.0, with some groups: less than 1 MB |
| Amazon API Gateway | 2.0. It knows no choices (`oneOf`), which 2.0 has none of |
| Google Cloud API Gateway | 2.0 or 3.0 |

- **3.1 and 3.0 say the same**, but for a few things that 3.0 has no word for. Those stand in the description of the field.
- **2.0 says less.** It has no choices: where a body or an answer can have several forms, the file has one with the fields of all of them, and says so. It has one kind of key, the header `Authorization`, with `Bearer ` before the key.
- **What the gateway takes stands with its maker**, and changes. We read [Azure](https://learn.microsoft.com/en-us/azure/api-management/api-management-api-import-restrictions), [Power Automate](https://learn.microsoft.com/en-us/connectors/custom-connectors/define-openapi-definition), [Amazon](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-known-issues.html) and [Google](https://docs.cloud.google.com/api-gateway/docs/openapi-v3-limitations) on 1 January 2027. None of the four was tried with an account.

The checker of Redocly takes the files in all three versions, and `openapi-spec-validator` for Python those of 3.1 and 3.0. It takes the type `file` of 2.0 for a mistake, which it is not.

## For whoever changes the API

- The routes say it all: `apps/agent-runtime/src/http/openapi.ts` and `apps/platform-api/src/http/openapi.ts` make the description from their schemas. `packages/agent-spec/src/api-file` writes it so that generators get on with it, and in the older versions. Nobody writes the file by hand.
- **Each answer that is not our JSON says its type**, such as `text/csv`. Each route is asked in a test whether it sends what it says, and a Runtime that sends something else writes [`answer_not_described`](log.md) into its log.
- **Each route of Cowork has a sentence** in `apps/platform-api/src/http/route-words.ts`, or for Studio in `studio/programs/words.ts`. A test refuses a route without one.
- `bun run test:made-programs` takes the file from a running Runtime, lets each generator above make a program, builds it, and runs it with this Runtime and with a later one. `bun run test:made-programs go` is for one language, and with `--whole` everything in the file is built, which takes some minutes for each. It loads the generators itself. Java, Maven, Go, .NET, Node.js and Python have to be there.
