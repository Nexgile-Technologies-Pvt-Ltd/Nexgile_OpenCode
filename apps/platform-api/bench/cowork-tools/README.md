# Does a model pick the right tool for a thread of Cowork? (DOR-3)

[Another AI tool can start and follow threads of Cowork](../../../../docs/cloud/threads-from-other-tools.md) with six tools. They stand in
one list with the tools of Specs, and the model of that other tool chooses. This measures the choice: 20 plain sentences
(`sentences.json`, two of them in German), each asked once, with the instructions, names, descriptions and schemas exactly as a client
hears them. Nothing is called, and nothing leaves but made-up words.

```sh
cd apps/platform-api
bun bench/cowork-tools/choose.ts --kind=openai-compatible --address=<https://…/v1> --model=<model> --key=<name of the variable> --prices=<in>,<out>
```

`--prices` is in US dollars for a million tokens. A line says `right` (the tool and what the sentence calls for), `part` (the right tool
without one of its arguments) or `WRONG`. Only a key of your own counts, never one of a customer. A run costs less than 0.20 US dollars
with a small model.

## Measured on 2026-12-31

| | Target | `deepseek-flash` |
|---|---|---|
| Right tool, of 20 | 18 | 20 |
| … with the arguments that the sentence calls for | | 19 |
| Tools in the list | | 65 |
| Cost of the run | | 0.18 US dollars |

The first run found 12 of 20. Two things were changed after it, one in the product and one in the measurement. The descriptions now say
what a person says ("red build", "how is it doing"), and which tool is for what. And the list now holds the tools that a tool of somebody
else can really have, not all of `/mcp`, after a conversation in which a thread was really started. The two were not measured apart.
