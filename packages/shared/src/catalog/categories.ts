/**
 * MCP marketplace categories (MCP-01, #166). Neither live registry has
 * categories, so they come from the entry's tags, name and description.
 * `community` marks servers no registry verified.
 */

import type { McpCatalogEntry, McpMarketplaceCategory } from './types.ts';

export const MCP_MARKETPLACE_CATEGORIES: readonly McpMarketplaceCategory[] = [
  'development',
  'productivity',
  'data',
  'web',
  'monitoring',
  'design',
  'reference',
  'community',
];

const KEYWORDS: Record<Exclude<McpMarketplaceCategory, 'community'>, string[]> = {
  development: ['development', 'developer', 'code', 'coding', 'git', 'github', 'gitlab', 'bitbucket', 'docker', 'kubernetes', 'k8s', 'ci', 'cd', 'devops', 'terraform', 'aws', 'azure', 'gcp', 'cloud', 'npm', 'compiler', 'debug', 'testing', 'test', 'ide', 'firebase', 'vercel', 'deploy'],
  productivity: ['productivity', 'slack', 'notion', 'calendar', 'email', 'gmail', 'outlook', 'todo', 'task', 'tasks', 'jira', 'linear', 'asana', 'trello', 'project management', 'notes', 'documents', 'docs', 'drive', 'office', 'excel', 'teams', 'zoom', 'meeting'],
  data: ['data', 'database', 'databases', 'sql', 'postgres', 'postgresql', 'mysql', 'sqlite', 'mongodb', 'mongo', 'redis', 'bigquery', 'snowflake', 'supabase', 'neon', 'elasticsearch', 'analytics', 'warehouse', 'csv', 'kafka', 'clickhouse', 'duckdb', 'vector'],
  web: ['web', 'browser', 'search', 'fetch', 'scrape', 'scraping', 'crawl', 'crawler', 'puppeteer', 'playwright', 'selenium', 'http', 'url', 'website', 'brave', 'google search', 'news'],
  monitoring: ['monitoring', 'observability', 'sentry', 'datadog', 'grafana', 'prometheus', 'logs', 'logging', 'metrics', 'alert', 'alerts', 'incident', 'pagerduty', 'uptime', 'tracing', 'apm', 'new relic'],
  design: ['design', 'figma', 'ui', 'ux', 'canva', 'sketch', 'image', 'images', 'icons', 'diagram', 'whiteboard', 'miro', 'svg'],
  reference: ['reference', 'documentation', 'knowledge', 'wiki', 'wikipedia', 'dictionary', 'research', 'arxiv', 'library', 'libraries', 'api docs', 'context7', 'memory', 'reasoning'],
};

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}

/** Categories an entry belongs to; `community` is added for unverified entries when asked */
export function categorizeMcpEntry(entry: Pick<McpCatalogEntry, 'name' | 'description' | 'tags' | 'sourceName' | 'verified'>, options: { community?: boolean } = {}): McpMarketplaceCategory[] {
  const text = [entry.name, entry.sourceName ?? '', entry.description, ...(entry.tags ?? [])].join(' ').toLowerCase();
  const tokens = words(text);
  const categories: McpMarketplaceCategory[] = [];
  for (const [category, keywords] of Object.entries(KEYWORDS) as Array<[McpMarketplaceCategory, string[]]>) {
    if (keywords.some(k => k.includes(' ') ? text.includes(k) : tokens.has(k))) categories.push(category);
  }
  if (options.community && !entry.verified) categories.push('community');
  return categories;
}

export function matchesMcpCategory(entry: McpCatalogEntry, category: McpMarketplaceCategory): boolean {
  return (entry.categories ?? categorizeMcpEntry(entry)).includes(category);
}
