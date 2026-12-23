/**
 * The fake GitHub's page to create a repository (SCP-9; development and tests only): `GET /new` fills its form in from
 * the query, with the parameters GitHub documents (`template_owner`, `template_name`, `owner`, `name`, `description`,
 * `visibility`), and `POST /new` creates it with `FakeState.createRepository` or says why not, as GitHub's page does.
 * The page escapes every value and has no script.
 */
import { escapeHtml } from './install-page.ts'

export interface NewPageValues {
  template: string
  owner: string
  name: string
  description: string
  private: boolean
  grant: boolean
}

/** The form's values from GitHub's query, or from the posted form. */
export function newPageValues(from: URLSearchParams, posted: boolean): NewPageValues {
  const text = (key: string) => (from.get(key) ?? '').trim()
  const templateOwner = text('template_owner')
  const templateName = text('template_name')
  return {
    template: posted ? text('template') : templateOwner && templateName ? `${templateOwner}/${templateName}` : '',
    owner: text('owner'),
    name: text('name'),
    description: text('description'),
    private: text('visibility') !== 'public',
    grant: posted ? from.has('grant') : true,
  }
}

export function renderNewPage(o: { appName: string; values: NewPageValues; templates: string[]; error?: string; created?: string }): string {
  const e = escapeHtml
  const v = o.values
  const field = (id: string, label: string, value: string) => `<p><label for="${id}">${label}</label><br><input type="text" id="${id}" name="${id}" value="${e(value)}" autocomplete="off" spellcheck="false"></p>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Create a new repository (fake GitHub)</title>
<style>
  body { font: 15px/1.5 system-ui, sans-serif; max-width: 40rem; margin: 2rem auto; padding: 0 1rem; color: #1f2328; background: #fff; }
  h1 { font-size: 1.4rem; }
  .error { color: #d1242f; border: 1px solid #d1242f; padding: .5rem .75rem; border-radius: 6px; }
  input[type=text], select { font: inherit; padding: .25rem .5rem; width: 100%; box-sizing: border-box; }
  button { font: inherit; padding: .4rem 1rem; }
</style>
</head>
<body>
<main>
  <h1>Create a new repository (fake GitHub)</h1>
${o.created ? `  <p role="status">Created ${e(o.created)}.</p>` : `  ${o.error ? `<p class="error" role="alert">${e(o.error)}</p>` : ''}
  <form method="post" action="/new">
    <p><label for="template">Repository template</label><br><select id="template" name="template"><option value="">No template</option>${o.templates.map(t => `<option value="${e(t)}"${t.toLowerCase() === v.template.toLowerCase() ? ' selected' : ''}>${e(t)}</option>`).join('')}</select></p>
    ${field('owner', 'Owner', v.owner)}${field('name', 'Repository name', v.name)}${field('description', 'Description', v.description)}
    <p><label for="visibility">Visibility</label><br><select id="visibility" name="visibility"><option value="private"${v.private ? ' selected' : ''}>Private</option><option value="public"${v.private ? '' : ' selected'}>Public</option></select></p>
    <p><label><input type="checkbox" name="grant"${v.grant ? ' checked' : ''}> Grant ${e(o.appName)} access to this repository</label></p>
    <p><button type="submit">Create repository</button></p>
  </form>`}
</main>
</body>
</html>
`
}
