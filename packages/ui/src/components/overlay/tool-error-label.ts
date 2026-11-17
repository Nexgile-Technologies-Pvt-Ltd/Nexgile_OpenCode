/** Identify the failed operation, not the Markdown renderer used to display it. */
export function toolErrorLabel(name?: string, displayLabel?: string): string {
  const normalized = (name ?? displayLabel ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (normalized === 'websearch' || normalized === 'search') return 'Search Failed';
  if (normalized === 'webfetch' || normalized === 'fetch') return 'Fetch Failed';
  if (normalized === 'write' || normalized === 'writetofile') return 'Write Failed';
  if (normalized === 'read' || normalized === 'readfile') return 'Read Failed';
  if (normalized === 'edit' || normalized === 'multiedit') return 'Edit Failed';
  return 'Tool Failed';
}
