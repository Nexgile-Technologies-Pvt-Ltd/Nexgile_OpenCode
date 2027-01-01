/** What a field of another tool's file says (CLI-9). Browser-safe: a file that needs no front matter takes it from here, so that its reader (`gray-matter`, which wants Node) stays out. */

export function textField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** A list, or names with commas between them (a comma inside brackets belongs to the name: `Bash(a, b)`) */
export function listField(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '').map(entry => entry.trim());
  if (typeof value !== 'string') return [];
  return (value.replace(/^\[|\]$/g, '').match(/(?:[^,(]|\([^)]*\)?)+/g) ?? []).map(entry => entry.trim().replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean);
}
