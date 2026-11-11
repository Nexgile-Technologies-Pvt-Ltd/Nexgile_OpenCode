/**
 * Names of the tool-scripting tool (MCP-09, "Call MCP tools as code"). Browser-safe constants:
 * the permission and mode rules import them.
 *
 * Both backends see the tool as `mcp__tool_script__run_tool_script`: Claude through an
 * in-process MCP server named `tool_script`, Pi as a proxy tool of that name.
 */

/** The in-process MCP server (Claude) and name prefix (Pi) of the script tool. */
export const TOOL_SCRIPT_SERVER = 'tool_script'

/** The tool's own name, as the reference calls it. */
export const RUN_TOOL_SCRIPT = 'run_tool_script'

/** The name both backends give the model. */
export const RUN_TOOL_SCRIPT_TOOL_NAME = `mcp__${TOOL_SCRIPT_SERVER}__${RUN_TOOL_SCRIPT}`

/** True for the script tool's name in either form. */
export function isRunToolScriptName(toolName: string): boolean {
  return toolName === RUN_TOOL_SCRIPT_TOOL_NAME || toolName === RUN_TOOL_SCRIPT
}
