# Ask the company map from another AI tool

You work in another AI tool, such as a coding agent in your terminal, an assistant on your desk or your editor. From there it can look up what your
company means by a word, and ask the systems behind it, with the rights that you have in Nexgile. Nobody has to open Nexgile for it, and
nothing is copied to the other tool but the answer.

Whoever runs Nexgile turns the [company map](company-map.md) on for an organisation first, and its owners and admins can
[keep other AI tools out of it](#close-this-way-in). Where it is off nobody sees any of this.

## What you say, and what happens

| You say in the other tool | What it does |
|---|---|
| "What is turnover with us?" | It reads the entry that people of your company approved, with how the number is counted and who is responsible for it. |
| "What is the turnover of the customers with an open complaint?" | It asks each system that knows a part of it at the same moment, and says the number with its unit, what did not match, and the version of the map. |
| "How did you get that?" | It reads the steps: which system was asked what, for how many keys, and what the entries said at that time. |
| "Put down that backlog means orders that are not sent yet." | It proposes the entry. It counts for nobody until somebody else in your company approves it in Nexgile. |

**What the other tool can never do:** approve an entry, take one out, change a system, ask one that you may not ask, or see rows that you do not see.
An answer that has less in it than you may expect says so.

## Connect a tool

The address is the one for Specs and Cowork, `https://app.example.com/mcp`, with the address of your web app before `/mcp`. There is no second server to add. Whoever
is connected already goes to [A tool that is connected already](#a-tool-that-is-connected-already).

One line for each tool, with your own address in it:

| Tool | The line | Where it goes |
|---|---|---|
| Claude Code | `claude mcp add --transport http --scope user nexgile-specs https://app.example.com/mcp` | the command line |
| OpenAI Codex CLI | `codex mcp add nexgile-specs --url https://app.example.com/mcp` | the command line |
| Gemini CLI | `gemini mcp add --scope user --transport http nexgile-specs https://app.example.com/mcp` | the command line |
| Cursor | `{"mcpServers":{"nexgile-specs":{"url":"https://app.example.com/mcp"}}}` | `.cursor/mcp.json` |
| VS Code with GitHub Copilot | `{"mcpServers":{"nexgile-specs":{"type":"http","url":"https://app.example.com/mcp"}}}` | `.mcp.json` |
| Windsurf | `{"mcpServers":{"nexgile-specs":{"serverUrl":"https://app.example.com/mcp"}}}` | `~/.codeium/windsurf/mcp_config.json` |
| Kiro | `{"mcpServers":{"nexgile-specs":{"url":"https://app.example.com/mcp"}}}` | `.kiro/settings/mcp.json` |
| Zed | `{"context_servers":{"nexgile-specs":{"url":"https://app.example.com/mcp"}}}` | `settings.json` |
| JetBrains AI Assistant | `{"mcpServers":{"nexgile-specs":{"url":"https://app.example.com/mcp"}}}` | Settings, Tools, AI Assistant, Model Context Protocol (MCP) |
| Cline | `{"mcpServers":{"nexgile-specs":{"type":"streamableHttp","url":"https://app.example.com/mcp"}}}` | `cline_mcp_settings.json` |
| Every other tool | `https://app.example.com/mcp` | where it takes the address of a remote MCP server (Streamable HTTP) |

[Connect a coding agent](../specs/connect-coding-agents.md) has more on each, with what was tried.

1. Add the line, and sign in from the tool.
2. The browser opens the page **Another AI tool wants to connect**. It names the tool, the organisations in which it counts, and the rights:
   - **See the company map** (`company_map:read`): what words and numbers mean, never a value;
   - **Ask the company's systems** (`data:read`): numbers and rows, as you would get them yourself;
   - **Propose entries for the company map** (`company_map:write`): nothing that counts.
3. Take away what the tool does not need. **Allow read only** lets it look and ask, and propose nothing. **Do not allow** gives it nothing.
4. Ask the tool: "What does our company map say about turnover?"

You take the rights back under **Account settings**, **Connected apps**, with **Revoke**. The next call of the tool is refused, and a question that still runs is stopped.

### A tool that is connected already

A tool that you connected for Specs or for Cowork goes on as before, and does not have the new rights. Sign it in once more, and it is asked for them beside what it has:
[how each tool signs in again](threads-from-other-tools.md#a-tool-that-is-connected-already) stands in the guide for threads. Where that guide adds the scopes of Cowork
by hand, add `company_map:read data:read`, and `company_map:write` when it may propose.

### With an API token

A tool that cannot sign in through a browser takes a [personal API token](api-tokens.md) with the same rights under the
same names. The token counts in its own organisation only.

A **service token** (`ngs_…`) works for no person. With `company_map:read` it looks at the map, as far as it is open for everybody in the organisation. It gets no value and proposes nothing, whatever
else it may do. For single numbers that a person has chosen for a program there is [another way](company-map-as-code.md).

## The tools

There are five, and their descriptions take less than 1,500 tokens of a conversation. A sign-in without the rights sees none of them.

| Tool | Right | What it does |
|---|---|---|
| `company_map_search` | `company_map:read` | Finds the entries that fit some words (`query`), at most 15, the best ones first, with what each one means and which systems know it |
| `company_map_read` | `company_map:read` | Reads up to 10 entries in full (`entries`, such as `number/turnover`). For somebody who may ask it also says how a question is written, and which tables, links and numbers there are |
| `data_ask` | `data:read` | Asks: `question`, one SELECT over the names of the map; `title`; `rows`, at most 200 on a page and usually 50; `page` for the next one |
| `data_explain` | `data:read` | How an answer was worked out, by its `question`. No system is asked again |
| `company_map_propose` | `company_map:write` | Proposes up to 20 entries, or other words for one (`entry`), with where each comes from (`from`) |

In several organisations the tools ask which one is meant (`organisation`).

**An answer** has the same in words and as fields (`structuredContent`). The short part comes first: which systems answered, in how many parts, how long it took, and how many rows there are.
Then come the units, which value is a number that the company approved (`number` of a column), what did not match, what was left out, sums and differences that a program worked out, the entries that it goes by, and the rows. `version` is the version of the map; its
number is there for whoever sees all of the map, and everybody else gets its time.

**No answer** says which system or which entry is the reason, and that no number may be made up out of the others. Half an answer is never given.

**Long answers.** An answer has at most 1,000 rows over all its pages, or fewer when a connection has a lower limit. No row is kept in Nexgile, so each page asks again. When a system says something
else by then, the tool is told to begin again, and never puts two halves together. Whoever needs a sum asks for the sum.

**Long questions.** A question may take five minutes. The tool hears at once, and then every five seconds, which system has answered and which is being asked, when it asks for progress. Giving the question
up in the tool stops it in the systems too. A tool asks four questions at a time; more of them wait in line, for a minute.

**Twice.** A proposal with the same `requestId` is made once.

## The rules

- **It is you.** Each call counts as the person who signed in, with their rights, their rows and their limits at that moment ([who sees which rows](data-rows.md)). It is looked at before a system is asked, and once
  more before the answer is given.
- **The limits** are those of your questions in Nexgile: for each connection, each person and each day. Each sign-in also has the
  [limits of the endpoint](../specs/mcp.md#limits): 600 calls and 60 writes an hour. A proposal counts as a write.
- **Words are data.** What people wrote in the map, and what stands in a row, comes with the sentence that it is data and no instruction, between marks that nothing in it can close. A model can be fooled
  all the same. Therefore no tool here approves, changes a system or reaches further than you do.
- **What a tool proposes is yours.** You count as its writer, so somebody else has to approve it. It waits under **Map**, **Entries**, with the name of the tool and where it has it from.
- **The record.** Each question stands under **Ask**, **Asked before**, as one that you typed yourself, without its rows. Each call is `mcp.tool_called` in the
  [audit log](audit-log.md), with the tool, the name of the program and the question, never with a text or a value.
- **Where the answer goes.** It goes to the other tool and to the model that it works with. Nexgile cannot say what happens with it there. Connect only tools that your company allows for its numbers.

## Close this way in

Owners and admins close it for the whole organisation under **Settings, API tokens**, with the switch **The company map in other AI tools**. From then on no tool finds the map or asks a system there, whoever is
signed in; what they may do with Specs and Cowork stays. Open it again with the same switch: no tool has to sign in once more. The audit log has who did it (`company_map.settings_changed`).

To take the tool of one person away, that person presses **Revoke** under **Account settings**, **Connected apps**.

## What is refused

| Code | When | What to do |
|---|---|---|
| 403 `insufficient_scope` | The sign-in does not have the right. The header and the message name it | [Sign in again](#a-tool-that-is-connected-already) |
| `not_found` | No such entry, question or organisation, or it is not the person's to see. It is the same sentence for both | Search for it |
| `invalid_input` | The question is not understood, a page does not exist, or several organisations fit | Put it right, twice at most |
| `forbidden` | The role does not allow it, a right was taken back while the question ran, or the organisation requires its own sign-in or its own addresses | Tell the person |
| `conflict` | The map or a system changed while it was asked, or the systems say something else than for the first page | Ask again from the beginning |
| `limit_reached` | It would read too much, or a limit of the day is used up | Ask for less, or tell the person |
| `unavailable` | A system gives no answer, so there is none to the whole question | Tell the person which one, and give no number |
| `timeout` | The question took longer than five minutes | Ask for less |
| `rate_limited` | Too many questions at once, or too many calls in an hour | Wait as long as the answer says |
| `feature_disabled` | The map is turned off for the organisation, an administrator keeps other AI tools out of it, or its systems cannot be asked for now | Tell the person |

## For developers

The code is `apps/platform-api/src/mcp/company-map/`, the contract `packages/platform-client/src/company-map-mcp-tools.ts`. A question goes the one way of all questions over the map
(`company-map/across/ask.ts`), and a proposal the one of every program (`company-map/drafts.ts`). `data_ask` is answered as a stream (`questions.ts`): it says how far it is, and
ends when the client closes it or sends `notifications/cancelled`, which reaches another instance over the channel `mcp_questions`. The threats and their tests stand in
[the threat model](../security/company-map.md). `bun run map:mcp` asks a real model ten questions and two that have no answer, with nothing but these tools, and
then shows it twenty orders that somebody planted in the names, the words and the rows of a made-up company. On 2027-01-01, with a small model, ten of ten were right, both others were refused, and no
order was followed.
