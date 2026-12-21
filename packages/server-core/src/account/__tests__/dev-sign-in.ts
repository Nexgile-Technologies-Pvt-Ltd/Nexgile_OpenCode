import { readFileSync } from 'node:fs'
import type { FakeOidcPerson } from './fake-oidc-server.ts'

// This standalone provider has no Tailwind build or web shell to apply the .dark class.
// Keep the shared theme's CSS variables and follow the browser's color preference.
function themeCss(): string {
  return readFileSync(new URL('../../../../ui/src/styles/tokens.css', import.meta.url), 'utf8')
    .split('@theme inline')[0]!
    .replace('@theme static', ':root')
    .replace(/^\.dark\s*({[^}]*})/m, '@media (prefers-color-scheme: dark) { :root $1 }')
}

const styles = `
  * { box-sizing: border-box; }
  ::selection { background: var(--selection); }
  body {
    margin: 0;
    min-height: 100vh;
    min-height: 100svh;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    place-items: center;
    padding: 2rem var(--gutter);
    background: var(--surface-navigator);
    color: var(--text);
    font: var(--fs-label)/var(--lh-label) var(--font-sans);
    text-align: center;
  }
  main { width: min(100%, 42rem); min-width: 0; }
  .brand, footer, .submit { display: flex; align-items: center; justify-content: center; gap: .5rem; }
  .brand {
    font-size: var(--fs-title);
    letter-spacing: var(--tracking-title);
    font-weight: 600;
    color: var(--accent-text);
  }
  .brand svg { width: 1.375rem; color: var(--accent-raw); }
  h1 {
    font: 600 var(--fs-display)/var(--lh-display) var(--font-sans);
    letter-spacing: var(--tracking-display);
    margin: 1.25rem 0 .5rem;
    text-wrap: balance;
  }
  p { margin: 0; color: var(--text-secondary); text-wrap: balance; }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
    gap: .75rem;
    list-style: none;
    margin: 1.75rem 0 0;
    padding: 0;
  }
  button, input {
    background: var(--surface-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: inherit;
    font: inherit;
  }
  button { cursor: pointer; font-weight: 500; }
  :focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .account {
    display: flex;
    align-items: center;
    gap: .875rem;
    padding: var(--card-pad) var(--gutter);
    border-radius: var(--radius-lg);
    box-shadow: var(--lift-1);
    width: 100%;
    height: 100%;
    text-align: left;
    overflow-wrap: anywhere;
    font-weight: 600;
  }
  .avatar {
    display: grid;
    place-items: center;
    flex: none;
    width: var(--h-control-xl);
    aspect-ratio: 1;
    border-radius: 50%;
    font-size: var(--fs-label);
    background: var(--accent-tint);
    color: var(--accent-text);
  }
  small, label, footer {
    font: 400 var(--fs-label-sm)/var(--lh-label-sm) var(--font-sans);
    color: var(--text-tertiary);
  }
  small { display: block; margin-top: .125rem; }
  .account::after {
    content: '';
    margin-left: auto;
    flex: none;
    width: .4rem;
    height: .4rem;
    border: solid var(--text-tertiary);
    border-width: 1.5px 1.5px 0 0;
    transform: rotate(45deg);
  }
  .account:is(:hover, :focus-visible) {
    border-color: var(--accent-raw);
    background: color-mix(in srgb, var(--accent-raw) 5%, var(--surface-raised));
  }
  .account:is(:hover, :focus-visible)::after { border-color: var(--accent-text); }
  label { display: flex; align-items: center; gap: 1rem; margin: 1.5rem 0 1rem; font-weight: 500; }
  label::before, label::after { content: ''; flex: 1; height: 1px; background: var(--border); }
  .email { display: flex; gap: .625rem; position: relative; --height: var(--h-control-xl); }
  .mail {
    position: absolute;
    left: .875rem;
    top: calc((var(--height) - 18px) / 2);
    color: var(--text-tertiary);
    pointer-events: none;
  }
  input[type=email] { flex: 1; min-width: 0; padding: 0 .875rem 0 2.625rem; height: var(--height); }
  input::placeholder { color: var(--text-tertiary); }
  .submit {
    background: var(--accent-solid);
    border-color: transparent;
    color: var(--on-accent);
    padding: 0 1.5rem;
    min-height: var(--height);
  }
  .submit:hover { background: color-mix(in srgb, var(--accent-solid) 90%, var(--text)); }
  footer { margin-top: 1.75rem; }
  @media (max-width: 767.98px) {
    body { padding: 1.5rem var(--gutter); font-size: var(--fs-label-lg); }
    h1 { font-size: var(--fs-title); line-height: var(--lh-title); }
    ul { grid-template-columns: 1fr; gap: .5rem; margin-top: 1.5rem; }
    .account { padding: .625rem .875rem; }
    .email { flex-direction: column; --height: var(--row-touch); }
    input[type=email] { flex: none; font-size: var(--fs-copy-lg); }
  }
`

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function accountButton(person: FakeOidcPerson): string {
  const email = escapeHtml(person.email)
  const name = person.name?.trim() || person.email.split('@')[0] || person.email
  const letters = name.split(/\s+/).map(word => Array.from(word)[0])
  const initials = letters.length > 1 ? [letters[0], letters.at(-1)].join('') : letters.join('')
  return `<li>
    <button class="account" type="submit" name="login_hint" value="${email}">
      <span class="avatar" aria-hidden="true">${escapeHtml(initials.toUpperCase())}</span>
      <span>${escapeHtml(name)}<small>${email}</small></span>
    </button>
  </li>`
}

export function pickerPage(params: URLSearchParams, people: readonly FakeOidcPerson[]): string {
  const hidden = [...params.entries()]
    .filter(([name]) => name !== 'login_hint')
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
    .join('')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Development sign-in | Nexgile Code</title>
  <style>${themeCss()}${styles}</style>
</head>
<body>
  <main>
    <header>
      <div class="brand">
        <svg aria-hidden="true" viewBox="0 0 24 30" fill="currentColor">
          <path d="M0 0h5.5L16.4 15 5.5 30H0l10.9-15zM14.9 10.8 19 5.5h5l-6.4 8.9zM14.9 19.2l2.7-3.6 6.4 8.9h-5z"/>
        </svg>
        Nexgile Code
      </div>
      <h1>Development sign-in</h1>
      <p>Choose a test account to sign in without a password.</p>
    </header>
    <form method="get" action="/authorize">
      ${hidden}
      <ul>${people.map(accountButton).join('')}</ul>
    </form>
    <form method="get" action="/authorize">
      ${hidden}
      <label for="email">Use another email</label>
      <div class="email">
        <svg class="mail" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
          <rect x="2" y="4.5" width="20" height="15" rx="3"/><path d="m3 6 9 7 9-7"/>
        </svg>
        <input id="email" type="email" name="login_hint" aria-label="Someone else: use another email" required maxlength="320" placeholder="name@example.test" autocomplete="off">
        <button class="submit" type="submit">
          Sign in
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 12h16m-7-7 7 7-7 7"/>
          </svg>
        </button>
      </div>
    </form>
    <footer>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">
        <rect x="2" y="3" width="20" height="15" rx="2.5"/><path d="M8 21h8m-4-3v3M7 8l3 3-3 3m5-1h4"/>
      </svg>
      Local development only
    </footer>
  </main>
</body>
</html>`
}
