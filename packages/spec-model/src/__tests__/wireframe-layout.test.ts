/**
 * UX-2 (#775): `wireframeLayoutOf`, what a wireframe page shows of a reference's layout, read from its markup and CSS
 * without a DOM, and `nearColour`, how close one of its colours is to a reference's. Rubric criterion 10 of Wireframe
 * this requirement scores the second run's page with them.
 */
import { describe, expect, it } from 'bun:test';
import { nearColour, WIREFRAME_COLOUR_TOLERANCE, WIREFRAME_SCENARIO, wireframeColoursMatched, wireframeLayoutMisses, wireframeLayoutOf } from '../skills/rubric-checks.ts';

const MESSAGE = WIREFRAME_SCENARIO.states.error;

/** A sign-in page in the look of the two reference screens; `css` replaces its rules, `top` what comes before the card. */
function page(css: string, top = '<header class="bar"><span class="logo">[logo]</span><span>[menu]</span></header>', body = ''): string {
  return `<!doctype html><html lang="en"><head><title>x</title><style>${css}</style></head><body>
<nav aria-label="States"><button data-go="form">State: empty form</button></nav>
${top}
<main class="card"><h1>Sign in</h1><p class="banner" role="alert" hidden>${MESSAGE}</p>
<label for="e">Email</label><input id="e"><label for="p">Password</label><input id="p" type="password">
<button id="go" class="primary">Sign in</button>${body}</main></body></html>`;
}

const LOOK = `body{background:#dde3ea}.bar{background:#1f3a5f;color:#fff}.card{max-width:400px;margin:24px auto;border-radius:12px}
label{display:block}.primary{width:100%;background:#0f766e;color:#fff}.banner{background:#fee2e2}`;

describe('UX-2: wireframeLayoutOf', () => {
  it('reads every fact and the four colours from a page in the screens\' look', () => {
    const layout = wireframeLayoutOf(page(LOOK), MESSAGE);
    expect(layout).toEqual({ topBar: true, logoPlaceholder: true, card: true, labelsAbove: true, fullWidthButton: true, messageFirst: true, colours: { bar: ['#1f3a5f'], button: ['#0f766e'], page: ['#dde3ea'], message: ['#fee2e2'] } });
    expect(wireframeLayoutMisses(layout)).toEqual([]);
    expect(wireframeColoursMatched(layout, WIREFRAME_SCENARIO.references.colours)).toEqual(['bar', 'button', 'page', 'message']);
  });

  it('reads the other ways of writing the same look: rgb(), short and upper-case hex, rem, margin-inline, inline styles, a column', () => {
    const css = `body{background:RGB(221, 227, 234)}.bar{background-color:#1F3A5F}.card{max-width:25rem;margin-inline:auto}.f{display:flex;flex-direction:column}`;
    const html = page(css).replace('<button id="go" class="primary">', '<button id="go" style="width: 100%; background: rgba(15,118,110,1)">');
    const layout = wireframeLayoutOf(html, MESSAGE);
    expect(wireframeLayoutMisses(layout)).toEqual([]);
    expect(layout.colours).toEqual({ bar: ['#1f3a5f'], button: ['#0f766e'], page: ['#dde3ea'], message: [] });
    // fields shown as blocks put their labels above them too
    expect(wireframeLayoutOf(page('input{display:block;width:100%}'), MESSAGE).labelsAbove).toBe(true);
    expect(wireframeLayoutOf(page('input{width:100%}'), MESSAGE).labelsAbove).toBe(true);
    // a button by its id
    expect(wireframeLayoutOf(page('#go{width:100%}'), MESSAGE).fullWidthButton).toBe(true);
    expect(wireframeLayoutOf(page('main button.primary{width:100%}'), MESSAGE).fullWidthButton).toBe(true);
  });

  it('misses each fact a page leaves out, naming it', () => {
    const plain = wireframeLayoutOf(page('body{font-family:system-ui;max-width:960px;margin:0 auto}', ''), MESSAGE);
    expect(wireframeLayoutMisses(plain)).toEqual(['a top bar before the form', 'a placeholder where the logo sits', 'a centred card at most 480 pixels wide', 'labels above the fields', 'a button as wide as the card']);
    // the logo drawn as the reference's name, not a placeholder
    expect(wireframeLayoutOf(page(LOOK, '<header class="bar">Readwell</header>'), MESSAGE).logoPlaceholder).toBe(false);
    // a bar after the form is no top bar
    const late = page(LOOK, '').replace('</main>', '</main><header>[logo]</header>');
    expect(wireframeLayoutOf(late, MESSAGE)).toMatchObject({ topBar: false });
    // a card too wide, or not centred
    expect(wireframeLayoutOf(page(LOOK.replace('max-width:400px', 'max-width:720px')), MESSAGE).card).toBe(false);
    expect(wireframeLayoutOf(page(LOOK.replace('margin:24px auto', 'margin:24px')), MESSAGE).card).toBe(false);
    expect(wireframeLayoutOf(page(LOOK.replace('max-width:400px', 'max-width:300px')), MESSAGE).card).toBe(false);
    // labels beside their fields
    expect(wireframeLayoutOf(page(LOOK.replace('label{display:block}', 'label{display:inline-block;width:30%}')), MESSAGE).labelsAbove).toBe(false);
    // a button of its own width; a full-width rule for something else
    expect(wireframeLayoutOf(page(LOOK.replace('.primary{width:100%;', '.primary{width:auto;')), MESSAGE).fullWidthButton).toBe(false);
    expect(wireframeLayoutOf(page('.other{width:100%}'), MESSAGE).fullWidthButton).toBe(false);
  });

  it('takes each colour only from the rules that select its part', () => {
    // the screens' colours used elsewhere (an outline, a link, the card) are not the parts'
    const elsewhere = page('body{background:#fff}.card{background:#dde3ea}button:focus{outline:3px solid #0f766e}a{color:#1f3a5f}.primary{background:#2563eb}');
    const layout = wireframeLayoutOf(elsewhere, MESSAGE);
    expect(layout.colours).toEqual({ bar: [], button: ['#2563eb'], page: ['#ffffff'], message: [] });
    expect(wireframeColoursMatched(layout, WIREFRAME_SCENARIO.references.colours)).toEqual([]);
    // each part by its element, class, id, attribute or inline style; a button's other states are listed too
    const ways = page('html{background:#dde3ea}header{background:#1f3a5f}#go{background:#0f766e}.primary:disabled{background:#6b7280}[role=alert]{background:#fee2e2}');
    expect(wireframeLayoutOf(ways, MESSAGE).colours).toEqual({ bar: ['#1f3a5f'], button: ['#0f766e', '#6b7280'], page: ['#dde3ea'], message: ['#fee2e2'] });
    const inline = page('').replace('<header class="bar">', '<header style="background: #1f3a5f">').replace('<p class="banner" role="alert" hidden>', '<p style="background-color:#fee2e2" hidden>');
    expect(wireframeLayoutOf(inline, MESSAGE).colours).toMatchObject({ bar: ['#1f3a5f'], message: ['#fee2e2'] });
    // a rule for another class of the same element does not colour it
    expect(wireframeLayoutOf(page('button.other{background:#0f766e}'), MESSAGE).colours.button).toEqual([]);
  });

  it('puts the message first only when its text, or the alert a script writes it into, comes before the first field', () => {
    const below = page(LOOK).replace(`<p class="banner" role="alert" hidden>${MESSAGE}</p>`, '').replace('</main>', `<p class="banner">${MESSAGE}</p></main>`);
    expect(wireframeLayoutOf(below, MESSAGE).messageFirst).toBe(false);
    const written = page(LOOK).replace(`<p class="banner" role="alert" hidden>${MESSAGE}</p>`, '<div aria-live="polite" id="msg"></div>').replace('</html>', `<script>msg.textContent = '${MESSAGE}'</script></html>`);
    expect(wireframeLayoutOf(written, MESSAGE).messageFirst).toBe(true);
  });

  it('reads nothing from comments, and a page with no style or no field has no fact', () => {
    const commented = page(`/* .card{max-width:400px;margin:0 auto} */ body{color:#111}`).replace('<header', '<!-- <header>[logo]</header> --><div');
    expect(wireframeLayoutOf(commented, MESSAGE)).toMatchObject({ card: false, topBar: false });
    expect(wireframeLayoutOf('', MESSAGE)).toEqual({ topBar: false, logoPlaceholder: false, card: false, labelsAbove: false, fullWidthButton: false, messageFirst: false, colours: { bar: [], button: [], page: [], message: [] } });
    expect(wireframeLayoutOf('<p>no fields</p><header>[logo]</header>', MESSAGE)).toMatchObject({ topBar: false, messageFirst: false });
  });
});

describe('UX-2: nearColour', () => {
  it(`takes a colour within ${WIREFRAME_COLOUR_TOLERANCE} of a reference's on each channel, in any notation`, () => {
    expect(nearColour('#1f3a5f', '#1f3a5f')).toBe(true);
    expect(nearColour('#1e3a60', '#1f3a5f')).toBe(true);
    expect(nearColour('#37526f', '#1f3a5f')).toBe(true); // 24 off on red
    expect(nearColour('#38526f', '#1f3a5f')).toBe(false); // 25 off
    expect(nearColour('rgb(15, 118, 110)', '#0f766e')).toBe(true);
    expect(nearColour('#FFF', '#ffffff')).toBe(true);
    expect(nearColour('#2563eb', '#0f766e')).toBe(false);
    expect(nearColour('teal', '#0f766e')).toBe(false);
  });
});
