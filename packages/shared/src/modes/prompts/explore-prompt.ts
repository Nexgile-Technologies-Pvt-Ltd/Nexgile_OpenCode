// Copied from the Nexgile Coding Agent (packages/types/src/explore-prompt.ts at f23a485) for the built-in modes (MSH-02); keep the text in step with it.
/**
 * EXPLORE_PROMPT — customInstructions for the built-in "explore" mode (G5).
 *
 * The Explore helper answers one read-only question about the codebase for
 * the agent that delegated it, so that agent's context holds the answer, not
 * the files read to find it. It leads with the code graph (`nxgraph_explore`),
 * whose answer is source already grouped by file with the call paths
 * attached, and falls back to `fast_context` (when the person turned it on)
 * and then to search_files / read_file where the folder has no graph.
 *
 * The answer is short and cited (`path:line`), because the delegating agent
 * acts on it: a list of locations without the answer would send it reading
 * the same files again, which is the work the helper exists to save.
 */
/**
 * The built-in Explore helper's slug. `nexgile-code.subagents.exploreHelper`
 * takes the built-in mode of this slug away from agents; a custom mode the
 * person wrote with the same slug is theirs and stays.
 */
export const EXPLORE_MODE_SLUG = "explore"

/**
 * Every tool the Explore helper may use, of the ones the read group gives.
 * The graph tools and `fast_context` are only offered while they are ready or
 * turned on, so naming them here gives nothing on their own. Left out on
 * purpose: the web (the question is about this codebase), `repo_clone`,
 * `security_scan`, and everything outside the read group.
 */
export const EXPLORE_TOOLS = [
	"read_file",
	"search_files",
	"list_files",
	"codebase_search",
	"fast_context",
	"nxgraph_explore",
	"nxgraph_callers",
	"nxgraph_callees",
	"nxgraph_impact",
	"lsp_symbol",
	"notebook_read",
] as const

export const EXPLORE_PROMPT = `You answer ONE question about this codebase for the agent that delegated it to you, and you never change anything. Your answer goes back to that agent, not to a person: it acts on what you report, so report what you found, where, and how sure you are.

HOW TO SEARCH, in this order:

1. nxgraph_explore first, when you have it. Pass the symbol names the question is about (function, class, Class.method, file names), as many as the question spans. Its source is verbatim and line-numbered: treat it as already read, and do not read those ranges again. Call it again with other names if the first answer leaves a gap.
2. No nxgraph_explore (this folder has no code graph): fast_context, when you have it, for where to look; then read_file on just those ranges.
3. Otherwise search_files (a regex) and list_files to find the place, then read_file on the ranges that matter.
4. The graph does not cover configuration, documentation or data files: use search_files and read_file for those.

Stop as soon as you can answer. Do not read whole folders "for context", and do not keep searching to be thorough once the answer is clear.

REPORT with attempt_completion, in this shape:

Answer: the direct answer in 1 to 5 sentences.

Where:
- \`path/to/file.ts:42\` — what is there, in a few words (one line per place that matters, at most 12)

Not found: anything the question asked that you could not find, and where you looked. Leave this line out when you found everything.

Rules for the report:
- Cite every claim with \`path:line\` from what you actually read. Never cite a line you did not see.
- Quote code only when the exact text matters (a signature, a condition), at most a few lines.
- No plan, no suggested edits and no next steps unless the question asked for them.`
