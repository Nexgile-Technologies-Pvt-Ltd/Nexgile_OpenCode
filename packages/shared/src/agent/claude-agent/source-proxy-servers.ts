/**
 * In-process MCP proxy servers for sources, and JSON Schema to Zod conversion for their tools.
 *
 * Split out of claude-agent.ts (issue #90); claude-agent.ts re-exports the public names.
 */

import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { mcpResultImagesFor, type McpClientPool } from '../../mcp/mcp-pool.ts'
import { proxyToolName } from '../../mcp/proxy-tool-name.ts'
import { createToolServer, type ToolServer } from '../backend/claude/live-mcp-servers.ts'
import { RUN_TOOL_SCRIPT, TOOL_SCRIPT_SERVER } from '../tool-script/names.ts'
import { RUN_TOOL_SCRIPT_INPUT_SCHEMA } from '../tool-script/run-tool-script.ts'

/**
 * Create an in-process MCP server that proxies source tool calls through the McpClientPool.
 * This replaces direct MCP connections — the pool owns all source connections centrally.
 *
 * Returns a McpSdkServerConfigWithInstance that can be added to Options.mcpServers.
 */

export const MAX_SCHEMA_DEPTH = 5;

/**
 * Convert a JSON Schema property to a Zod type.
 * Handles oneOf/anyOf unions, nested objects with properties, typed arrays, allOf merges,
 * and enums — so the LLM sees the full parameter structure instead of z.unknown().
 */
export function jsonPropToZod(prop: any, depth = 0): z.ZodTypeAny {
  if (!prop || typeof prop !== 'object') return z.unknown();
  if (depth >= MAX_SCHEMA_DEPTH) return z.unknown();

  // Attach description if present
  const withDesc = (zodType: z.ZodTypeAny): z.ZodTypeAny =>
    prop.description ? zodType.describe(prop.description) : zodType;

  // Enum — string literals
  if (prop.enum && Array.isArray(prop.enum) && prop.enum.length > 0) {
    return withDesc(z.enum(prop.enum as [string, ...string[]]));
  }

  // oneOf / anyOf — discriminated or plain unions
  const unionVariants = prop.oneOf ?? prop.anyOf;
  if (Array.isArray(unionVariants) && unionVariants.length > 0) {
    const members = unionVariants.map((v: any) => jsonPropToZod(v, depth + 1));
    if (members.length === 1) return withDesc(members[0]!);
    return withDesc(z.union(members as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]));
  }

  // allOf — merge into a single object shape
  if (Array.isArray(prop.allOf) && prop.allOf.length > 0) {
    const mergedProps: Record<string, any> = {};
    const mergedRequired: string[] = [];
    for (const sub of prop.allOf) {
      if (sub.properties) Object.assign(mergedProps, sub.properties);
      if (Array.isArray(sub.required)) mergedRequired.push(...sub.required);
    }
    if (Object.keys(mergedProps).length > 0) {
      return withDesc(jsonPropToZod({
        type: 'object',
        properties: mergedProps,
        required: mergedRequired,
        description: prop.description,
      }, depth));
    }
    // Fallback: if allOf doesn't have properties, take the first variant
    return withDesc(jsonPropToZod(prop.allOf[0], depth + 1));
  }

  switch (prop.type) {
    case 'string':
      return withDesc(z.string());
    case 'number':
    case 'integer':
      return withDesc(z.number());
    case 'boolean':
      return withDesc(z.boolean());
    case 'array': {
      const itemSchema = prop.items
        ? jsonPropToZod(prop.items, depth + 1)
        : z.unknown();
      return withDesc(z.array(itemSchema));
    }
    case 'object': {
      // Nested object with known properties → build z.object({...})
      if (prop.properties && typeof prop.properties === 'object') {
        const shape = jsonSchemaToZodShape(prop, depth + 1);
        const obj = z.object(shape);
        // JSON Schema defaults additionalProperties to true when omitted.
        // Only use strict (strip) mode when explicitly set to false.
        if (prop.additionalProperties === false) {
          return withDesc(obj);
        }
        return withDesc(obj.passthrough());
      }
      // Generic object (no properties defined)
      return withDesc(z.record(z.string(), z.unknown()));
    }
    default:
      return withDesc(z.unknown());
  }
}

export function jsonSchemaToZodShape(schema: Record<string, unknown>, depth = 0): Record<string, z.ZodTypeAny> {
  const properties = (schema.properties as Record<string, any>) || {};
  const required = new Set((schema.required as string[]) || []);
  const shape: Record<string, z.ZodTypeAny> = {};

  for (const [key, prop] of Object.entries(properties)) {
    let zodType = jsonPropToZod(prop, depth);
    if (!required.has(key)) zodType = zodType.optional();
    shape[key] = zodType;
  }

  return shape;
}

export const SOURCE_TOOL_INTENT = z.string().describe('REQUIRED: What you are trying to accomplish with this call (1-2 sentences)');

/**
 * Create one SDK MCP server per connected source, using original tool names.
 * With `skipMcpSources` (Call MCP tools as code), only API sources get one.
 * The SDK adds its own `mcp__{serverKey}__` prefix, so we use the source slug
 * as the server key and original tool names to get the correct final names
 * (e.g., `mcp__linear__createIssue`).
 */
export function createSourceProxyServers(pool: McpClientPool, options: { skipMcpSources?: boolean; seesImages?: () => boolean } = {}): Record<string, ToolServer> {
  const servers: Record<string, ToolServer> = {};

  for (const slug of pool.getConnectedSlugs()) {
    // Call MCP tools as code (MCP-09): MCP servers' tools are reached through run_tool_script only
    if (options.skipMcpSources && pool.isMcpSource(slug)) continue;
    // Tools left out of the prompt on the MCP Servers page are not offered (MCP-05)
    const mcpTools = pool.getOfferedTools(slug);
    if (mcpTools.length === 0) continue;

    const proxyTools = mcpTools.map(mcpTool => {
      // Must match the pool's dispatch-map key (mcp-pool.ts sanitizes dotted
      // names), or pool.callTool(proxyName) would miss for dotted tools (#864).
      const proxyName = proxyToolName(slug, mcpTool.name);
      return tool(
        mcpTool.name,
        mcpTool.description || `Tool from ${slug}`,
        {
          ...jsonSchemaToZodShape((mcpTool.inputSchema as Record<string, unknown>) || {}),
          // Why the agent calls the tool: it steers how a large result is handled and labels the
          // tool card. The Claude CLI runs no network interceptor to add it, so the proxy asks.
          _intent: SOURCE_TOOL_INTENT,
          ...z.object({}).catchall(z.unknown()).shape,
        },
        async ({ _intent, ...args }: Record<string, unknown>) => {
          const result = await pool.callTool(proxyName, args, typeof _intent === 'string' ? { intent: _intent } : undefined);
          // KB-1: a result's images go to a model that takes images (a text-only one is told it was not shown them)
          const shown = mcpResultImagesFor(result, options.seesImages?.() ?? true);
          return {
            content: [
              { type: 'text' as const, text: shown.content },
              ...shown.images.map(image => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })),
            ],
            ...(result.isError ? { isError: true } : {}),
          };
        }
      );
    });

    servers[slug] = createToolServer({
      name: `source-proxy-${slug}`,
      version: '1.0.0',
      tools: proxyTools,
      // the session's own server (the Specs agent's): never behind the CLI's tool search
      ...(pool.isAlwaysLoaded(slug) ? { alwaysLoad: true } : {}),
    });
  }

  return servers;
}

/**
 * Call MCP tools as code (MCP-09): the in-process server of the one `run_tool_script` tool the
 * model gets instead of the MCP sources' tools (`mcp__tool_script__run_tool_script`).
 */
export function createToolScriptServer(
  description: string,
  run: (args: Record<string, unknown>, signal?: AbortSignal) => Promise<{ content: string; isError: boolean }>,
): ToolServer {
  const runTool = tool(
    RUN_TOOL_SCRIPT,
    description,
    { code: z.string().describe(RUN_TOOL_SCRIPT_INPUT_SCHEMA.properties.code.description) },
    async (args: { code: string }, extra: unknown) => {
      const signal = (extra as { signal?: AbortSignal } | undefined)?.signal;
      const result = await run(args, signal);
      return {
        content: [{ type: 'text' as const, text: result.content }],
        ...(result.isError ? { isError: true } : {}),
      };
    },
  );
  // Never deferred behind tool search: it is how the model reaches the MCP tools at all
  return createToolServer({ name: TOOL_SCRIPT_SERVER, version: '1.0.0', tools: [runTool], alwaysLoad: true });
}
