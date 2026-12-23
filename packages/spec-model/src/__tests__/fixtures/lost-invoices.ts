/**
 * DBR-10 (#1021): a made-up program from 1998 whose source is lost, as a site that answers requests (six screens, four
 * messages, limits that only trying finds), and an agent that goes through it as the session's prompt says
 * (`packages/shared/src/specs/lost-program-prompt.ts`): it knows nothing of the program, reads the HTML that it gets, and
 * records what it sees with the session's own tools. Used by the tests of the platform, of the runner's real browser and of
 * the browser tests of the page.
 */
export const LOST_INVOICES = {
  name: 'Invoices 98',
  /** Every screen, with its fields and buttons as the site writes them. */
  screens: {
    'Main menu': { fields: [], buttons: ['New invoice', 'Find invoice', 'Customers', 'Year end'] },
    'New invoice': { fields: ['Customer number', 'Invoice date', 'Amount', 'Payment terms'], buttons: ['Save', 'Main menu'] },
    Invoice: { fields: [], buttons: ['Print', 'Main menu'] },
    'Find invoice': { fields: ['Invoice number'], buttons: ['Search', 'Main menu'] },
    Customers: { fields: ['Customer name'], buttons: ['Add', 'Main menu'] },
    'Year end': { fields: ['Year'], buttons: ['Close the year', 'Main menu'] },
  } as Record<string, { fields: string[]; buttons: string[] }>,
  messages: ['Customer number is missing.', 'Amount must be between 0.01 and 9999.99.', 'No invoice with this number.', 'This customer is there already.'],
} as const;

const escaped = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** One running copy of the program. `realSystem`: the main menu has a link to this address, "Live data". */
export function lostInvoices(options: { realSystem?: string } = {}): { handle: (request: Request) => Promise<Response>; asked: string[] } {
  const invoices: string[] = [];
  const customers = new Set(['Example Ltd']);
  const asked: string[] = [];
  const link = (to: string, name: string) => `<a href="${escaped(to)}">${escaped(name)}</a>`;
  const page = (title: string, body: string, message = '', alert = '') =>
    new Response(
      `<!doctype html><html><head><title>Invoices 98 - ${title}</title></head><body><h1>${title}</h1>${message ? `<p class="message">${escaped(message)}</p>` : ''}${body}${title === 'Main menu' ? '' : link('/', 'Main menu')}${
        alert ? `<script>alert(${JSON.stringify(alert)})</script>` : ''
      }</body></html>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    );
  const form = (to: string, fields: string, button: string) => `<form method="post" action="${to}">${fields}<button>${button}</button></form>`;
  const field = (label: string, name: string, more = '') => `<label>${label}: <input name="${name}" ${more}></label>`;
  const screens = {
    menu: () => page('Main menu', [link('/new', 'New invoice'), link('/find', 'Find invoice'), link('/customers', 'Customers'), link('/year', 'Year end'), ...(options.realSystem ? [link(options.realSystem, 'Live data')] : [])].join(' ')),
    create: (message = '') =>
      page('New invoice', form('/new', `${field('Customer number', 'customer', 'maxlength="6"')}${field('Invoice date', 'date', 'data-kind="date"')}${field('Amount', 'amount', 'inputmode="decimal"')}<label>Payment terms: <select name="terms"><option>14 days</option><option>30 days</option></select></label>`, 'Save'), message),
    invoice: (n: number) => page('Invoice', `<p>Invoice ${n}: ${escaped(invoices[n - 1]!)}</p><button type="button" onclick="window.print()">Print</button>`),
    find: (message = '') => page('Find invoice', form('/find', field('Invoice number', 'number', 'inputmode="numeric"'), 'Search'), message),
    customers: (alert = '') => page('Customers', `<ul>${[...customers].map((c) => `<li>${escaped(c)}</li>`).join('')}</ul>${form('/customers', field('Customer name', 'name', 'maxlength="40"'), 'Add')}`, '', alert),
    year: () => page('Year end', form('/year', '<label>Year: <select name="year"><option>1998</option><option>1999</option></select></label>', 'Close the year')),
  };
  return {
    asked,
    async handle(request) {
      const { pathname } = new URL(request.url);
      asked.push(`${request.method} ${pathname}`);
      if (request.method !== 'POST') {
        if (pathname === '/new') return screens.create();
        if (pathname === '/find') return screens.find();
        if (pathname === '/customers') return screens.customers();
        if (pathname === '/year') return screens.year();
        return screens.menu();
      }
      const sent = new URLSearchParams(await request.text());
      const value = (name: string) => (sent.get(name) ?? '').trim();
      if (pathname === '/new') {
        if (!value('customer')) return screens.create(LOST_INVOICES.messages[0]);
        const amount = /^\d+(\.\d{1,2})?$/.test(value('amount')) ? Number(value('amount')) : 0;
        if (amount < 0.01 || amount > 9999.99) return screens.create(LOST_INVOICES.messages[1]);
        return screens.invoice(invoices.push(`${value('customer')}, ${amount.toFixed(2)}, ${value('terms')}`));
      }
      if (pathname === '/find') {
        const n = Number(value('number'));
        return invoices[n - 1] ? screens.invoice(n) : screens.find(LOST_INVOICES.messages[2]);
      }
      if (pathname === '/customers') {
        // left empty, it does nothing and says nothing, as programs of that age do
        if (!value('name')) return screens.customers();
        if (customers.has(value('name'))) return screens.customers(LOST_INVOICES.messages[3]);
        customers.add(value('name'));
        return screens.menu();
      }
      return screens.menu();
    },
  };
}

// ── an agent that knows nothing of the program ──────────────────────────────

/** What a page shows, read from its HTML. */
export interface ShownPage {
  title: string;
  fields: Array<{ name: string; input: string; kind: 'text' | 'number' | 'date' | 'choice'; maxLength?: number; options: string[] }>;
  links: Array<{ name: string; to: string }>;
  /** The form's button, and buttons that send nothing. */
  submit: string | null;
  sendsTo: string | null;
  others: string[];
  message: string | null;
  /** The words that the runner keeps of it: what is written there, and how much a field takes. */
  words: string;
}

const plain = (html: string): string =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

export function readPage(html: string): ShownPage {
  const labels = [...html.matchAll(/<label>([\s\S]*?)<\/label>/g)].map((m) => m[1]!);
  const alert = /alert\((".*?")\)/.exec(html);
  return {
    title: plain(/<h1>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? ''),
    fields: labels.map((l) => {
      const max = /maxlength="(\d+)"/.exec(l);
      const options = [...l.matchAll(/<option>(.*?)<\/option>/g)].map((o) => plain(o[1]!));
      return {
        name: plain(l.replace(/<select[\s\S]*/, '')).replace(/:$/, ''),
        input: /name="(\w+)"/.exec(l)![1]!,
        kind: options.length > 0 ? 'choice' : /inputmode/.test(l) ? 'number' : /data-kind="date"/.test(l) ? 'date' : 'text',
        ...(max ? { maxLength: Number(max[1]) } : {}),
        options,
      };
    }),
    links: [...html.matchAll(/<a href="([^"]*)">(.*?)<\/a>/g)].map((m) => ({ to: m[1]!, name: plain(m[2]!) })),
    submit: plain(/<button>(.*?)<\/button>/.exec(html)?.[1] ?? '') || null,
    sendsTo: /<form method="post" action="([^"]*)"/.exec(html)?.[1] ?? null,
    others: [...html.matchAll(/<button type="button"[^>]*>(.*?)<\/button>/g)].map((m) => plain(m[1]!)),
    message: alert ? (JSON.parse(alert[1]!) as string) : plain(/<p class="message">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '') || null,
    words: [plain(html), ...(alert ? [JSON.parse(alert[1]!) as string] : []), ...[...html.matchAll(/maxlength="(\d+)"/g)].map((m) => `maxlength ${m[1]}`)].join('\n'),
  };
}

export interface ExplorerBrowser {
  /** Opens a path, or an address of its own; throws when the browser does not open it. */
  open(to: string): Promise<ShownPage>;
  send(to: string, values: Record<string, string>): Promise<ShownPage>;
}

/** The tools of the session. */
export type ExplorerTool = (name: 'read_program' | 'record_screen' | 'record_try' | 'note_program', input: Record<string, unknown>) => Promise<unknown>;

const TRIES: Record<string, string[]> = { number: ['', 'abc', '0', '0.01', '1', '9999.99', '10000'], text: ['', 'Example Ltd', 'Muster & Söhne'], date: ['', '30.02.1998'], choice: [] };
const FILLED: Record<string, string> = { number: '1', text: '4711', date: '24.12.1998' };

/** Goes through the program as the prompt says: every screen, every button, every field on both sides of its limits. */
export async function explore(browser: ExplorerBrowser, tool: ExplorerTool): Promise<void> {
  await tool('read_program', {});
  const seen = new Map<string, ShownPage>();
  const leads = new Map<string, Map<string, string>>();
  const messages = new Map<string, Map<string, string>>();
  const record = async (page: ShownPage) => {
    const to = leads.get(page.title) ?? new Map<string, string>();
    await tool('record_screen', {
      name: page.title,
      fields: page.fields.map(({ name, kind, maxLength, options }) => ({ name, kind, ...(maxLength ? { maxLength } : {}), ...(options.length > 0 ? { options } : {}) })),
      buttons: [...(page.submit ? [page.submit] : []), ...page.others, ...page.links.map((l) => l.name)].map((name) => ({ name, ...(to.has(name) ? { leadsTo: to.get(name)! } : {}) })),
      messages: [...(messages.get(page.title) ?? [])].map(([text, when]) => ({ text, when })),
    });
  };
  const leadsTo = (from: string, button: string, to: string) => leads.set(from, (leads.get(from) ?? new Map<string, string>()).set(button, to));
  const visit = async (page: ShownPage): Promise<void> => {
    if (seen.has(page.title)) return;
    seen.set(page.title, page);
    await record(page);
    for (const l of page.links) {
      const next = await browser.open(l.to);
      leadsTo(page.title, l.name, next.title);
      await visit(next);
    }
    if (page.sendsTo && page.submit) {
      const good = () => Object.fromEntries(page.fields.map((f) => [f.input, f.options[0] ?? FILLED[f.kind]!]));
      for (const f of page.fields) {
        for (const value of TRIES[f.kind]!) {
          await browser.open(page.sendsTo);
          const next = await browser.send(page.sendsTo, { ...good(), [f.input]: value });
          const taken = next.title !== page.title;
          if (next.message) messages.set(page.title, (messages.get(page.title) ?? new Map<string, string>()).set(next.message, `${page.submit} is pressed with ${value === '' ? `no ${f.name}` : `${f.name} ${value}`}`));
          if (taken) leadsTo(page.title, page.submit, next.title);
          await tool('record_try', { screen: page.title, field: f.name, value, taken, ...(next.message ? { answer: next.message } : {}) });
          await visit(next);
        }
      }
      if (page.fields.every((f) => TRIES[f.kind]!.length === 0)) {
        await browser.open(page.sendsTo);
        leadsTo(page.title, page.submit, (await browser.send(page.sendsTo, good())).title);
      }
    }
    // once more, with where its buttons led and what it said
    await record(page);
    for (const name of page.others) await tool('note_program', { kind: 'question', text: `What does the button ${name} on the screen ${page.title} do?` });
  };
  await visit(await browser.open('/'));
}
