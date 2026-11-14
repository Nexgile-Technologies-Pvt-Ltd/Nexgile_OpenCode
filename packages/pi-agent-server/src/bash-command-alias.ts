import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

/** Accept the observed Bash-only `_command` spelling before SDK validation.
 * Canonicalize before the permission wrapper sees it; never infer other names
 * or pick between conflicting commands. Normal command calls are unchanged. */
export function withBashCommandAlias(tool: ToolDefinition<any, any>): ToolDefinition<any, any> {
  if (tool.name !== 'bash') return tool;
  const schema = tool.parameters;
  if (!schema.properties?.command || !Array.isArray(schema.required)) return tool;
  return {
    ...tool,
    parameters: {
      ...schema,
      properties: { ...schema.properties, _command: schema.properties.command },
      required: schema.required.filter((key: string) => key !== 'command'),
      // Preserve any existing schema constraints as well as requiring a command.
      allOf: [...(schema.allOf ?? []), { anyOf: [{ required: ['command'] }, { required: ['_command'] }] }],
    },
    execute: async (id, params, signal, onUpdate, ctx) => {
      const input = params as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(input, '_command')) {
        return tool.execute(id, params, signal, onUpdate, ctx);
      }
      if (typeof input._command !== 'string' ||
          (Object.prototype.hasOwnProperty.call(input, 'command') && input.command !== input._command)) {
        throw new Error('Conflicting or invalid Bash command arguments. Supply command only.');
      }
      const { _command, ...rest } = input;
      return tool.execute(id, { ...rest, command: _command }, signal, onUpdate, ctx);
    },
  };
}
