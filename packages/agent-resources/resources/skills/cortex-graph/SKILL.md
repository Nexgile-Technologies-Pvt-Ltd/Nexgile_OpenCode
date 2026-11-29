---
name: cortex-graph
description: "Load this before you answer how code reaches other code (how does X reach Y, trace a flow or request), who calls a function, what a change would affect or break (impact, blast radius), or where something is implemented in a codebase larger than a few files. It answers with one or two Cortex code graph calls and tells you when to stop reading files."
---

# Answering with the Cortex code graph

Cortex keeps a graph of this workspace: every symbol, call, import, inheritance edge, route,
message queue and JCL step, parsed from the code itself. Most questions about how code fits
together are answered by one or two calls to it, faster and more completely than by reading
files. Reading files one by one to rebuild a flow is the slow way, and it misses the dynamic
hops (callbacks, events, framework routing) the graph has already joined up.

## The tools

- `nxgraph_explore` (always the first call). Give it a question or, better, a bag of names:
  the symbols, files, routes or programs at both ends of what you want. It returns their source,
  verbatim with line numbers, grouped by file, plus the call paths between them and what
  depends on them.
- `nxgraph_callers`: the exact call sites of one symbol, with file and line.
- `nxgraph_callees`: what one function calls.
- `nxgraph_impact`: everything that breaks if a symbol changes, grouped by distance, with a
  risk level.

The last three are offered only when the workspace turns them on. When they are not in your
tools, ask `nxgraph_explore` the same question ("what calls computePay", "what depends on
EMPREC"): its blast-radius summary covers it.

## Recipes

**"How does X reach Y?" / trace a flow.** One `nxgraph_explore` call naming both ends and any
step you know: `"PAYJOB STEP020 PAYROLL TAXCALC"`, `"handleSubmit saveInvoice InvoiceRepository"`.
Read the Flow section it leads with: that is the path. If the path breaks, call again naming the
last symbol it reached and the target. Do not reconstruct the flow file by file.

**"Who calls X?" / "is X still used?"** `nxgraph_callers` on X (or `nxgraph_explore "what calls
X"`). For a rename, raise its `limit` to get every site.

**"What breaks if I change X?"** `nxgraph_impact` on X before you edit, with `depth` 2. Then
read only the direct dependents you will actually change. After the edit, run it again to
decide what to test.

**"Where is X implemented?" / "how does feature Z work?"** `nxgraph_explore` with the feature's
words and any names you know. One call is usually enough; a second, with the names the first
returned, finishes it.

## When to stop reading

- The source `nxgraph_explore` returned is already read. Do not call `Read` on those
  files or re-check them with `Grep`: the graph comes from a full parse.
- Read a file only for what the graph does not cover: configuration, documentation, data
  files, generated code, or a language it cannot parse.
- If a response starts with a staleness banner, read only the files it lists; trust the rest.
- "Already sent earlier in this conversation" means the lines are above: scroll back.

On a small repository, one call answers a flow question; on a large one, plan for three to five,
each naming more precisely what the last one returned. If you are on your sixth call or
reading file after file, stop and answer with what you have, saying what is still unknown.

## Without an index

If `nxgraph_explore` says the workspace is not indexed, or the graph tools are not offered,
stop calling them for the rest of the task. Use `Glob`, `Grep` (the symbol's
name, its call pattern `name(`, its import) and `Read`, and say in the answer that the
result comes from text search and may miss dynamic calls. Mention once that the person can
build the index from the Cortex panel.

## What to answer with

Lead with the answer: the path as a chain (`A → B → C`, each with file:line), the list of
callers, or the impact grouped by "will break", "likely affected", "test". Then the one or two
details that matter, and anything the graph could not resolve (a call through a variable, an
external service).
