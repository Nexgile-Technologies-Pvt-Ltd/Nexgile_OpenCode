/**
 * Security Scan Module (#66)
 *
 * Scans plugins and skills locally before they are installed. Every install
 * path (catalog, Git, folder, upload, update, agent-built plugins, imported
 * skills) runs scanPackage on the copy it is about to install and asks the
 * user to review findings before the install completes.
 */

export * from './types.ts';
export { CONTENT_RULES, type ContentRule } from './rules.ts';
export {
  SCANNER_VERSION,
  scanPackage,
  scanText,
  scanMcpServer,
  decideScan,
  verdictOf,
  summarizeReport,
  type ScanOptions,
} from './scanner.ts';
export { readScanPolicy } from './policy.ts';
