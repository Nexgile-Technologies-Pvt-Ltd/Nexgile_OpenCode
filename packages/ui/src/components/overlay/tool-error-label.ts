import i18n from 'i18next'
/** Identify the failed operation, not the Markdown renderer used to display it. */
export function toolErrorLabel(name?: string, displayLabel?: string): string {
  const normalized = (name ?? displayLabel ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (normalized === 'websearch' || normalized === 'search') return i18n.t('preview.failed.searchFailed');
  if (normalized === 'webfetch' || normalized === 'fetch') return i18n.t('preview.failed.fetchFailed');
  if (normalized === 'write' || normalized === 'writetofile') return i18n.t('preview.failed.writeFailed');
  if (normalized === 'read' || normalized === 'readfile') return i18n.t('preview.failed.readFailed');
  if (normalized === 'edit' || normalized === 'multiedit') return i18n.t('preview.failed.editFailed');
  return i18n.t('preview.failed.toolFailed');
}
