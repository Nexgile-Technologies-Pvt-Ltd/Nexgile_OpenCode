---
name: code-graph
description: "Load this before you answer how code reaches other code (how does X reach Y, trace a flow or request), who calls a function, what a change would affect or break (impact, blast radius), or where something is implemented in a codebase larger than a few files. It answers with one or two code graph calls and tells you when to stop reading files."
---

# Answering with the code graph

The app keeps a graph of this repository: every symbol, call, import, inheritance edge, route,
message queue and JCL step, parsed from the code itself. Most questions about how code fits
together are answered by one or two calls to it, faster and more completely than by reading
files. Reading files one by one to rebuild a flow is the slow way, and it misses the dynamic
hops (callbacks, events, framework routing) the graph has already joined up.

## The tools

- `nxgraph_explore` (always the first call). Give it a question or, better, a bag of names:
  the symbols, files, routes or programs at both ends of what you want. It returns their source,
  verbatim with line numbers, grouped by file, plus the call paths between them and what
  depends on them.
- `nxgraph_callers`: the exact call sites of one symbol, with file and line; for a table or data
  file, what reads and writes it; for a program, the jobs that run it.
- `nxgraph_callees`: what one function calls, and which tables, data files and programs it reads,
  writes or runs. For a whole program or package, everything inside it counts.
- `nxgraph_impact`: everything that breaks if a symbol changes, grouped by distance, with a
  risk level.

## Recipes

**"How does X reach Y?" / trace a flow.** One `nxgraph_explore` call naming both ends and any
step you know: `"PAYJOB STEP020 PAYROLL TAXCALC"`, `"handleSubmit saveInvoice InvoiceRepository"`.
Read the Flow section it leads with: that is the path. If the path breaks, call again naming the
last symbol it reached and the target. Do not reconstruct the flow file by file.

**"Who calls X?" / "is X still used?"** `nxgraph_callers` on X. For a rename, raise its `limit` to get every site.

**"What breaks if I change X?"** `nxgraph_impact` on X before you edit, with `depth` 2. Then
read only the direct dependents you will actually change. After the edit, run it again to
decide what to test.

**"Which programs read or write table T?" / "what does program P touch?"** `nxgraph_callers` on T,
`nxgraph_callees` on P. That also answers for a table this repository uses but does not declare.

**"Where is X implemented?" / "how does feature Z work?"** `nxgraph_explore` with the feature's
words and any names you know. One call is usually enough; a second, with the names the first
returned, finishes it.

## When to stop reading

- The source `nxgraph_explore` returned is already read. Do not call `Read` on those
  files or re-check them with `Grep`: the graph comes from a full parse.
- Read a file only for what the graph does not cover: configuration, documentation, data
  files, generated code, or a language it cannot parse.
- When a response ends with calls that **may be of** the symbol, or calls **without a link**, the code does
  not say the type of what it calls them on (`self._store.load()`). They are in no number and in no
  risk level: read those lines before you say who calls it, that nothing does, or that a change is safe.
- If a response says that files changed since they were indexed, their source is current but the
  links to and from them may not be: search for what you wrote in this chat.

On a small repository, one call answers a flow question; on a large one, plan for three to five,
each naming more precisely what the last one returned. If you are on your sixth call or
reading file after file, stop and answer with what you have, saying what is still unknown.

## Several repositories

When the chat works in a folder above several repositories, name the one you mean in `repository`
(`owner/name`). An answer without it lists them.

## Without a graph

The first question about a repository starts its graph, which takes from seconds to several
minutes. If the answer says it is being built, work with `Glob`, `Grep` (the symbol's name, its
call pattern `name(`, its import) and `Read` for now, and ask the graph again later. If it says
that this repository has none, do not ask again. When you answered from text search, say so: it
may miss dynamic calls.

## What to answer with

Lead with the answer: the path as a chain (`A → B → C`, each with file:line), the list of
callers, or the impact grouped by "will break", "likely affected", "test". Then the one or two
details that matter, and anything the graph could not resolve (a call through a variable, an
external service).
