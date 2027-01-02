/**
 * The hosts that projects in a language download it and its packages from, where a workspace's own list does not have them: the buttons under
 * "To build code" in Settings > Network access (apps/web), and what an agent is told of them (`prompts/environment-section.ts`). Each host was found
 * by a real download: the language itself, its build tools and its packages, with the hosts that they send a download on to (`plugins.gradle.org` to
 * the host of its artifacts, Go's proxy for modules to Google's storage for a large one). Nothing is imported here: the web app reads it too.
 */
export interface BuildHosts {
  id: 'java' | 'dotnet' | 'go' | 'rust' | 'php' | 'ruby' | 'conda' | 'browsers';
  /** What the button says in English. */
  name: string;
  hosts: readonly string[];
}

/** PHP and Ruby themselves come from here too: neither has an archive of its makers for Linux, and a workspace has no root rights for a Debian package. */
const CONDA_FORGE = 'conda.anaconda.org';

/** Composer takes each package as an archive from here. Without it `composer install` ends with an error for every one of them, and only `--prefer-source` helps. */
const GITHUB_ARCHIVES = 'codeload.github.com';

export const BUILD_HOSTS = [
  {
    id: 'java',
    name: 'Java and Kotlin',
    hosts: ['repo.maven.apache.org', 'repo1.maven.org', 'plugins.gradle.org', 'plugins-artifacts.gradle.org', 'services.gradle.org', 'dlcdn.apache.org', 'archive.apache.org', 'api.adoptium.net', 'api.foojay.io'],
  },
  { id: 'dotnet', name: '.NET', hosts: ['api.nuget.org', 'dot.net', 'builds.dotnet.microsoft.com'] },
  { id: 'go', name: 'Go', hosts: ['go.dev', 'dl.google.com', 'storage.googleapis.com'] },
  { id: 'rust', name: 'Rust', hosts: ['sh.rustup.rs', 'static.rust-lang.org'] },
  { id: 'php', name: 'PHP', hosts: ['repo.packagist.org', 'packagist.org', 'getcomposer.org', GITHUB_ARCHIVES, CONDA_FORGE] },
  { id: 'ruby', name: 'Ruby', hosts: ['rubygems.org', 'index.rubygems.org', CONDA_FORGE] },
  { id: 'conda', name: 'conda-forge', hosts: [CONDA_FORGE] },
  {
    id: 'browsers',
    name: 'Browsers for tests (Playwright, Puppeteer, Cypress)',
    hosts: ['cdn.playwright.dev', 'playwright.download.prss.microsoft.com', 'storage.googleapis.com', 'googlechromelabs.github.io', 'download.cypress.io', 'cdn.cypress.io'],
  },
] as const satisfies readonly BuildHosts[];

/** Those of `hosts` that a list of allowed hosts does not let through. */
export const hostsMissingIn = (hosts: readonly string[], allowed: readonly string[]): string[] =>
  hosts.filter((host) => !allowed.some((one) => one === host || (one.startsWith('*.') && host.endsWith(one.slice(1)))));
