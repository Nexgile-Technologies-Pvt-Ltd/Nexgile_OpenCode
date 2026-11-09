/**
 * The curated registry that ships with the app (#63). It works offline: the
 * entries are listed without a network call; installing a plugin clones its
 * repository, and adding a connector writes a workspace source.
 */

import type { CatalogEntry, CatalogRegistryDocument } from './types.ts';

export const BUILTIN_REGISTRY_ID = 'nexgile';
export const BUILTIN_REGISTRY_NAME = 'Nexgile curated';

const OFFICIAL_PLUGINS = 'https://github.com/anthropics/claude-plugins-official.git';

function officialPlugin(id: string, name: string, description: string, tags: string[]): CatalogEntry {
  return {
    id,
    kind: 'plugin',
    name,
    description,
    publisher: 'Anthropic',
    homepage: `https://github.com/anthropics/claude-plugins-official/tree/main/plugins/${id}`,
    tags,
    install: { type: 'git', url: OFFICIAL_PLUGINS, path: `plugins/${id}` },
  };
}

const ENTRIES: CatalogEntry[] = [
  // Plugins (Claude Code plugin format)
  officialPlugin('commit-commands', 'Commit Commands', 'Commands for committing, pushing and opening pull requests.', ['git', 'development']),
  officialPlugin('code-review', 'Code Review', 'Reviews pull requests with several specialized agents and confidence scores.', ['review', 'development']),
  officialPlugin('feature-dev', 'Feature Development', 'A guided feature workflow with agents for exploring the codebase, designing and reviewing.', ['development']),
  officialPlugin('pr-review-toolkit', 'PR Review Toolkit', 'Review agents for comments, tests, error handling, types and code quality.', ['review', 'development']),
  officialPlugin('code-simplifier', 'Code Simplifier', 'An agent that simplifies code while keeping its behaviour.', ['development']),
  officialPlugin('frontend-design', 'Frontend Design', 'A skill for building polished user interfaces.', ['design', 'development']),
  officialPlugin('skill-creator', 'Skill Creator', 'Create, improve and test skills.', ['skills', 'productivity']),
  officialPlugin('plugin-dev', 'Plugin Development', 'Skills and agents for building plugins: commands, agents, MCP servers and structure.', ['plugins', 'development']),
  officialPlugin('mcp-server-dev', 'MCP Server Development', 'Skills for designing and building MCP servers.', ['mcp', 'development']),
  officialPlugin('claude-md-management', 'Project Memory Management', 'Audit and improve CLAUDE.md project memory files.', ['memory', 'productivity']),

  // MCP servers
  {
    id: 'context7', kind: 'mcp', name: 'Context7', publisher: 'Upstash', icon: '📚',
    description: 'Up-to-date documentation and code examples for libraries and frameworks.',
    homepage: 'https://context7.com', tags: ['documentation', 'development'],
    mcp: { type: 'http', url: 'https://mcp.context7.com/mcp', authType: 'none' },
  },
  {
    id: 'github', kind: 'mcp', name: 'GitHub', publisher: 'GitHub', icon: '🐙',
    description: 'Repositories, issues, pull requests and Actions.',
    homepage: 'https://github.com/github/github-mcp-server', tags: ['development', 'git'],
    mcp: { type: 'http', url: 'https://api.githubcopilot.com/mcp/', authType: 'bearer' },
    setup: 'Sign in with a GitHub personal access token.',
  },
  {
    id: 'gitlab', kind: 'mcp', name: 'GitLab', publisher: 'GitLab', icon: '🦊',
    description: 'Projects, issues, merge requests and pipelines on GitLab.com.',
    homepage: 'https://docs.gitlab.com/user/gitlab_duo/model_context_protocol/mcp_server/', tags: ['development', 'git'],
    mcp: { type: 'http', url: 'https://gitlab.com/api/v4/mcp', authType: 'oauth' },
    setup: 'Sign in with your GitLab account.',
  },
  {
    id: 'linear', kind: 'mcp', name: 'Linear', publisher: 'Linear', icon: '📐',
    description: 'Issues, projects and cycles in Linear.',
    homepage: 'https://linear.app/docs/mcp', tags: ['project management'],
    mcp: { type: 'http', url: 'https://mcp.linear.app/mcp', authType: 'oauth' },
    setup: 'Sign in with your Linear account.',
  },
  {
    id: 'notion', kind: 'mcp', name: 'Notion', publisher: 'Notion', icon: '📝',
    description: 'Search, read and edit Notion pages and databases.',
    homepage: 'https://developers.notion.com/docs/mcp', tags: ['documents', 'productivity'],
    mcp: { type: 'http', url: 'https://mcp.notion.com/mcp', authType: 'oauth' },
    setup: 'Sign in with your Notion account.',
  },
  {
    id: 'sentry', kind: 'mcp', name: 'Sentry', publisher: 'Sentry', icon: '🛡️',
    description: 'Errors, issues and performance data from Sentry.',
    homepage: 'https://docs.sentry.io/product/sentry-mcp/', tags: ['monitoring', 'development'],
    mcp: { type: 'http', url: 'https://mcp.sentry.dev/mcp', authType: 'oauth' },
    setup: 'Sign in with your Sentry account.',
  },
  {
    id: 'hugging-face', kind: 'mcp', name: 'Hugging Face', publisher: 'Hugging Face', icon: '🤗',
    description: 'Search models, datasets, Spaces and papers on the Hugging Face Hub.',
    homepage: 'https://huggingface.co/settings/mcp', tags: ['ai', 'research'],
    mcp: { type: 'http', url: 'https://huggingface.co/mcp', authType: 'none' },
  },
  {
    id: 'playwright', kind: 'mcp', name: 'Playwright', publisher: 'Microsoft', icon: '🎭',
    description: 'Drive a browser: open pages, click, type and take snapshots.',
    homepage: 'https://github.com/microsoft/playwright-mcp', tags: ['browser', 'testing'],
    mcp: { type: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
    setup: 'Needs Node.js (npx) on this computer.',
  },
  {
    id: 'memory', kind: 'mcp', name: 'Memory', publisher: 'Model Context Protocol', icon: '🧠',
    description: 'A local knowledge graph the agent can store and recall facts in.',
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/memory', tags: ['memory'],
    mcp: { type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
    setup: 'Needs Node.js (npx) on this computer.',
  },
  {
    id: 'sequential-thinking', kind: 'mcp', name: 'Sequential Thinking', publisher: 'Model Context Protocol', icon: '🪜',
    description: 'Structured step-by-step problem solving.',
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking', tags: ['reasoning'],
    mcp: { type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking'] },
    setup: 'Needs Node.js (npx) on this computer.',
  },
  {
    id: 'fetch', kind: 'mcp', name: 'Fetch', publisher: 'Model Context Protocol', icon: '🌐',
    description: 'Fetch web pages and convert them to Markdown.',
    homepage: 'https://github.com/modelcontextprotocol/servers/tree/main/src/fetch', tags: ['web'],
    mcp: { type: 'stdio', command: 'uvx', args: ['mcp-server-fetch'] },
    setup: 'Needs uv (uvx) on this computer.',
  },
  {
    id: 'firebase', kind: 'mcp', name: 'Firebase', publisher: 'Google', icon: '🔥',
    description: 'Manage Firebase projects, Firestore, Auth and more.',
    homepage: 'https://firebase.google.com/docs/cli/mcp-server', tags: ['cloud', 'development'],
    mcp: { type: 'stdio', command: 'npx', args: ['-y', 'firebase-tools@latest', 'mcp'] },
    setup: 'Needs Node.js (npx) and a Firebase CLI sign-in.',
  },

  // API connectors
  {
    id: 'open-meteo', kind: 'api', name: 'Open-Meteo Weather', publisher: 'Open-Meteo', icon: '🌦️',
    description: 'Weather forecasts and history for any place, no key needed.',
    homepage: 'https://open-meteo.com/en/docs', tags: ['weather', 'data'],
    api: { baseUrl: 'https://api.open-meteo.com/v1', authType: 'none' },
  },
  {
    id: 'hacker-news', kind: 'api', name: 'Hacker News', publisher: 'Y Combinator', icon: '📰',
    description: 'Top stories, items and users from Hacker News.',
    homepage: 'https://github.com/HackerNews/API', tags: ['news'],
    api: { baseUrl: 'https://hacker-news.firebaseio.com/v0', authType: 'none' },
  },
  {
    id: 'wikipedia', kind: 'api', name: 'Wikipedia', publisher: 'Wikimedia', icon: '📖',
    description: 'Page summaries and content from English Wikipedia.',
    homepage: 'https://en.wikipedia.org/api/rest_v1/', tags: ['knowledge', 'research'],
    api: { baseUrl: 'https://en.wikipedia.org/api/rest_v1', authType: 'none' },
  },
  {
    id: 'rest-countries', kind: 'api', name: 'REST Countries', publisher: 'REST Countries', icon: '🗺️',
    description: 'Facts about countries: capitals, currencies, languages and borders.',
    homepage: 'https://restcountries.com', tags: ['data'],
    api: { baseUrl: 'https://restcountries.com/v3.1', authType: 'none' },
  },
  {
    id: 'github-rest', kind: 'api', name: 'GitHub REST API', publisher: 'GitHub', icon: '🐙',
    description: 'The GitHub REST API with a personal access token.',
    homepage: 'https://docs.github.com/rest', tags: ['development', 'git'],
    api: { baseUrl: 'https://api.github.com', authType: 'bearer', defaultHeaders: { Accept: 'application/vnd.github+json' } },
    setup: 'Add a GitHub personal access token after adding it.',
  },
];

export function getBuiltinRegistry(): CatalogRegistryDocument {
  return { name: BUILTIN_REGISTRY_NAME, entries: ENTRIES };
}
