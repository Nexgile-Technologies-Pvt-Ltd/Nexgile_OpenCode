# The command line `nexgile-agents`

One command for a laptop and for a build server: it makes, checks and packs [agent packages](package-format.md). It is one file that needs Node.js 22 or later, and nothing else.

The kit is not on npm yet. Build the file from this repository, with [Bun](https://bun.sh) 1.4.4 or later:

```sh
bun install
bun packages/adk/scripts/build.ts ~/bin      # writes ~/bin/nexgile-agents.mjs
alias nexgile-agents="node ~/bin/nexgile-agents.mjs"
```

## Begin

```sh
nexgile-agents init my-agent     # a small package that works: an agent, a workflow, a test
nexgile-agents check my-agent    # every mistake, with its file and line
nexgile-agents build my-agent    # one file: my-agent/.nexgile/my-agent-0.1.0.tar.gz
```

## Commands

`nexgile-agents <command> --help` shows the options, the exit codes and an example of each.

| Command | Does | Options |
| --- | --- | --- |
| `init [folder]` | Writes a small package. It never changes a file that is there | `--name <name>`: another name than that of the folder |
| `check [folder]` | Names every mistake of a package | |
| `build [folder]` | Checks the package and packs it into one archive, with the same bytes on every system. Prints the path of the archive, and the digest on the error output | `--out <file>`: a place of your choice, but not in the package itself |
| `version` | The version of the command and the format of packages that it reads | |

Every command has these options too:

- `--json` prints one JSON object on the standard output, also for an error: `{ "ok": false, "error": { "code", "message" } }`. New fields can come, and none goes away.
- `--yes` asks nothing. Without a terminal nothing is ever asked.
- `--help`

A folder is the one in which `agent-package.yaml` stands; without one, the current folder. Names that begin with a dot, such as `.git` and `.nexgile`, are no part of a package. A link is an error, because its other end would not be in the archive.

## Findings

One line for each, as compilers write them, so that editors and terminals make a link of it:

```
my-agent/workflows/sort-letter.yaml:19:11 wrong_value steps[0].kind: The kind of a step is one of "agent", "read", …
```

That is the file from where you stand, the line and the column, the code, the place in the file, and what to write. `check` prints them on the standard output; every other command prints them on the error output, because there they are why it did not work. A warning has the word `warning` before its code, and does not stop anything.

## Exit codes

| Code | Means |
| --- | --- |
| 0 | Good |
| 1 | The package, or what you asked for, has a problem |
| 2 | Wrong use: a command, an option or a folder that does not exist |
| 3 | The Runtime does not know you, or does not let you |
| 4 | The Runtime cannot be reached, or cannot answer now |
| 130 | Stopped with Ctrl+C |

A file is written whole or not at all. After Ctrl+C, on a full disk or without the right to write, the old file is there as it was, and nothing lies beside it.

There are no colours and no moving signs, so a log of a build server reads like a terminal.

## Check every pull request

For GitHub Actions. Put `nexgile-agents.mjs` into the repository of your package, here as `tools/nexgile-agents.mjs`, and this file as `.github/workflows/agent-package.yml`:

```yaml
name: Agent package
on: pull_request
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - name: Check the package
        run: node tools/nexgile-agents.mjs check my-agent
      - name: Pack it
        run: node tools/nexgile-agents.mjs build my-agent --out "$RUNNER_TEMP/my-agent.tar.gz"
```

A finding ends the step with code 1, and the pull request shows a red check. In another build system, the last two lines are all that is needed.
