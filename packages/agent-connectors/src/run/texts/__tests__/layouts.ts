/**
 * Pages as people make them, in both ways in which Confluence keeps a text: the cloud's document and the storage
 * format of a data center. Each has more on it than an agent sees: colours, widths, numbers of remarks, settings of
 * parts, columns.
 */
type Node = Record<string, unknown>
/** The sentence that a test changes. It stands in another place of each page. */
export const AIM = 'The date is the third of March.'

const t = (text: string, ...marks: Node[]): Node => ({ type: 'text', text, ...(marks.length > 0 ? { marks } : {}) })
const p = (...content: (Node | string)[]): Node => ({ type: 'paragraph', attrs: { localId: 'a1b2' }, content: content.map((one) => (typeof one === 'string' ? t(one) : one)) })
const cell = (attrs: Node, ...content: Node[]): Node => ({ type: 'tableCell', attrs, content })
const colour = (color: string): Node => ({ type: 'textColor', attrs: { color } })
const macro = (key: string, attrs: Node = {}): Node => ({ type: 'extension', attrs: { layout: 'default', extensionType: 'com.atlassian.confluence.macro.core', extensionKey: key, parameters: { macroParams: {}, macroMetadata: { schemaVersion: { value: '1' }, title: key } }, localId: `m-${key}`, ...attrs } })

/** One part of a page: in the cloud, and in a data center. */
type Piece = readonly [cloud: Node[], own: string]
const PIECES = {
  title: [[{ type: 'heading', attrs: { level: 1, localId: 'h1' }, content: [t('Plan & more '), { type: 'emoji', attrs: { shortName: ':rocket:', id: '1f680', text: '🚀' } }] }], '<h1 class="auto-cursor-target">Plan &amp; more <ac:emoticon ac:name="blue-star" ac:emoji-shortname=":rocket:" ac:emoji-id="1f680" ac:emoji-fallback="🚀" /></h1>'],
  parts: [[{ type: 'heading', attrs: { level: 2 }, marks: [{ type: 'alignment', attrs: { align: 'center' } }], content: [t('What is '), t('open', { type: 'em' }), t(' today')] }], '<h2 style="text-align: center;">What is <em>open</em> today</h2>'],
  toc: [[macro('toc')], '<ac:structured-macro ac:name="toc" ac:schema-version="1" ac:macro-id="0a-1"><ac:parameter ac:name="maxLevel">3</ac:parameter></ac:structured-macro>'],
  coloured: [[p('Costs are ', t('far too high', colour('#ff5630'), { type: 'strong' }), ' and ', t('marked', { type: 'backgroundColor', attrs: { color: '#fedec8' } }), '.')], '<p>Costs are <strong><span style="color: rgb(255,86,48);">far too high</span></strong> and <span style="background-color: rgb(254,222,200);">marked</span>.</p>'],
  remark: [[p('Look at ', t('these words', { type: 'annotation', attrs: { annotationType: 'inlineComment', id: 'c0-1' } }), ' again.')], '<p>Look at <ac:inline-comment-marker ac:ref="c0-1">these words</ac:inline-comment-marker> again.</p>'],
  people: [[p('For ', { type: 'mention', attrs: { id: '5b10-a', text: '@Mara Lind', accessLevel: '' } }, ' until ', { type: 'date', attrs: { timestamp: '1772496000000' } }, ', ', { type: 'status', attrs: { text: 'LATE', color: 'red', localId: 's1', style: '' } })], '<p>For <ac:link><ri:user ri:userkey="ff80" /></ac:link> until <time datetime="2026-03-03" />, <ac:structured-macro ac:name="status" ac:schema-version="1" ac:macro-id="0a-2"><ac:parameter ac:name="colour">Red</ac:parameter><ac:parameter ac:name="title">LATE</ac:parameter></ac:structured-macro></p>'],
  links: [[p('See ', t('the guide', { type: 'link', attrs: { href: 'https://acme.test/guide?a=1&b=2' } }), ' and ', { type: 'inlineCard', attrs: { url: 'https://acme.test/wiki/spaces/A/pages/9' } }, '.')], '<p>See <a href="https://acme.test/guide?a=1&amp;b=2" data-card-appearance="inline">the guide</a> and <ac:link><ri:page ri:space-key="A" ri:content-title="Other page" /><ac:plain-text-link-body><![CDATA[the other page]]></ac:plain-text-link-body></ac:link>.</p>'],
  lines: [[p('First line', { type: 'hardBreak' }, 'second line, H', t('2', { type: 'subsup', attrs: { type: 'sub' } }), 'O ', t('under', { type: 'underline' }))], '<p>First line<br />second line, H<sub>2</sub>O <u>under</u></p>'],
  empty: [[{ type: 'paragraph' }], '<p><br /></p><p />'],
  indented: [[{ type: 'paragraph', marks: [{ type: 'indentation', attrs: { level: 2 } }], content: [t('Further in.')] }], '<p style="margin-left: 60.0px;">Further in.</p>'],
  info: [[{ type: 'panel', attrs: { panelType: 'info', localId: 'p1' }, content: [p('Only for the north.'), p('And the east.')] }], '<ac:structured-macro ac:name="info" ac:schema-version="1" ac:macro-id="0a-3"><ac:parameter ac:name="icon">false</ac:parameter><ac:parameter ac:name="title">Mind this</ac:parameter><ac:rich-text-body><p>Only for the north.</p><p>And the east.</p></ac:rich-text-body></ac:structured-macro>'],
  own: [[{ type: 'panel', attrs: { panelType: 'custom', panelIcon: ':cat:', panelIconId: '1f431', panelIconText: '🐱', panelColor: '#eae6ff' }, content: [p('A box in our colour.')] }], '<ac:structured-macro ac:name="panel" ac:schema-version="1" ac:macro-id="0a-4"><ac:parameter ac:name="bgColor">#eae6ff</ac:parameter><ac:parameter ac:name="borderStyle">dashed</ac:parameter><ac:rich-text-body><p>A box in our colour.</p></ac:rich-text-body></ac:structured-macro>'],
  opens: [[{ type: 'expand', attrs: { title: 'How we counted', localId: 'e1' }, content: [p('By hand.'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('twice')] }] }] }], '<ac:structured-macro ac:name="expand" ac:schema-version="1" ac:macro-id="0a-5"><ac:parameter ac:name="title">How we counted</ac:parameter><ac:rich-text-body><p>By hand.</p><ul><li>twice</li></ul></ac:rich-text-body></ac:structured-macro>'],
  list: [[{ type: 'bulletList', attrs: { localId: 'l1' }, content: [{ type: 'listItem', content: [p('north', t(' (new)', colour('#97a0af'))), { type: 'orderedList', attrs: { order: 3 }, content: [{ type: 'listItem', content: [p('third')] }, { type: 'listItem', content: [p('fourth')] }] }] }, { type: 'listItem', content: [p('south'), p('with a second paragraph')] }] }], '<ul class="alternate"><li>north<span style="color: rgb(151,160,175);"> (new)</span><ol start="3"><li>third</li><li>fourth</li></ol></li><li><p>south</p><p>with a second paragraph</p></li></ul>'],
  tasks: [[{ type: 'taskList', attrs: { localId: 'tl' }, content: [{ type: 'taskItem', attrs: { localId: '7', state: 'TODO' }, content: [t('Pack the box')] }, { type: 'taskItem', attrs: { localId: '8', state: 'DONE' }, content: [t('Call them')] }] }], '<ac:task-list>\n<ac:task>\n<ac:task-id>7</ac:task-id>\n<ac:task-uuid>u-7</ac:task-uuid>\n<ac:task-status>incomplete</ac:task-status>\n<ac:task-body><span class="placeholder-inline-tasks">Pack the box</span></ac:task-body>\n</ac:task>\n<ac:task>\n<ac:task-id>8</ac:task-id>\n<ac:task-status>complete</ac:task-status>\n<ac:task-body>Call them</ac:task-body>\n</ac:task>\n</ac:task-list>'],
  decided: [[{ type: 'decisionList', attrs: { localId: 'dl' }, content: [{ type: 'decisionItem', attrs: { localId: 'd1', state: 'DECIDED' }, content: [t('We take the blue one')] }] }], '<ac:adf-extension><ac:adf-node type="decision-list"><ac:adf-attribute key="local-id">dl</ac:adf-attribute><ac:adf-node type="decision-item"><ac:adf-attribute key="local-id">d1</ac:adf-attribute><ac:adf-attribute key="state">DECIDED</ac:adf-attribute><ac:adf-content>We take the blue one</ac:adf-content></ac:adf-node></ac:adf-node></ac:adf-extension>'],
  table: [[{ type: 'table', attrs: { layout: 'align-start', width: 760, localId: 't1', isNumberColumnEnabled: false }, content: [
    { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colwidth: [200], background: '#f4f5f7' }, content: [p('Name')] }, { type: 'tableHeader', attrs: { colwidth: [560] }, content: [p('Price')] }] },
    { type: 'tableRow', content: [cell({ background: '#ffbdad' }, p('Laser 300')), cell({}, p('1,200 €'))] },
    { type: 'tableRow', content: [cell({ colspan: 2 }, p('Together ', t('1,200 €', { type: 'strong' })))] },
  ] }], '<table class="wrapped relative-table" style="width: 60.5%;"><colgroup><col style="width: 200.0px;" /><col /></colgroup><thead><tr><th class="highlight-grey" data-highlight-colour="grey">Name</th><th><p>Price</p></th></tr></thead><tbody><tr><td class="highlight-red" data-highlight-colour="red">Laser 300</td><td><p>1,200 €</p></td></tr><tr><td colspan="2">Together <strong>1,200 €</strong></td></tr></tbody></table>'],
  full: [[{ type: 'table', attrs: { layout: 'default' }, content: [
    { type: 'tableRow', content: [cell({}, p('Step'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('cut')] }, { type: 'listItem', content: [p('glue')] }] }), cell({}, { type: 'codeBlock', attrs: { language: 'sql' }, content: [t('select 1')] })] },
    { type: 'tableRow', content: [cell({ rowspan: 1 }, p('Next')), cell({}, macro('chart'))] },
  ] }], '<table><tbody><tr><td><p>Step</p><ul><li>cut</li><li>glue</li></ul></td><td><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">sql</ac:parameter><ac:plain-text-body><![CDATA[select 1]]></ac:plain-text-body></ac:structured-macro></td></tr><tr><td rowspan="1">Next</td><td><ac:structured-macro ac:name="chart" ac:macro-id="0a-6"><ac:rich-text-body><table><tbody><tr><td>1</td></tr></tbody></table></ac:rich-text-body></ac:structured-macro></td></tr></tbody></table>'],
  code: [[{ type: 'codeBlock', attrs: { language: 'python', uniqueId: 'k1', localId: 'cb' }, content: [t('def a():\n    return "<b>" # ]]')] }], '<ac:structured-macro ac:name="code" ac:schema-version="1" ac:macro-id="0a-7"><ac:parameter ac:name="language">python</ac:parameter><ac:parameter ac:name="title">a.py</ac:parameter><ac:parameter ac:name="linenumbers">true</ac:parameter><ac:plain-text-body><![CDATA[def a():\n    return "<b>" # ]]></ac:plain-text-body></ac:structured-macro>'],
  quote: [[{ type: 'blockquote', attrs: { localId: 'q1' }, content: [p('As they said.')] }], '<blockquote class="wide"><p>As they said.</p></blockquote>'],
  rule: [[{ type: 'rule', attrs: { localId: 'r1' } }], '<hr class="thin" />'],
  picture: [[{ type: 'mediaSingle', attrs: { layout: 'wrap-right', width: 40, widthType: 'percentage' }, content: [{ type: 'media', attrs: { type: 'file', id: 'f-1', collection: 'contentId-7', alt: 'plan.png', width: 400, height: 300, localId: 'md' } }, { type: 'caption', content: [t('The plan')] }] }], '<p><ac:image ac:thumbnail="true" ac:width="300" ac:align="right"><ri:attachment ri:filename="plan.png" ri:version-at-save="2" /></ac:image></p>'],
  files: [[macro('attachments', { layout: 'wide' })], '<ac:structured-macro ac:name="attachments" ac:schema-version="1" ac:macro-id="0a-8"><ac:parameter ac:name="upload">false</ac:parameter></ac:structured-macro>'],
  // own servers keep a table in a cell as it is, and the editor of the cloud as a text in an extension
  nested: [[{ type: 'table', attrs: { layout: 'default', localId: 't9' }, content: [
    { type: 'tableRow', content: [cell({}, p('Sizes')), cell({}, { type: 'extension', attrs: { layout: 'default', extensionType: 'com.atlassian.confluence.migration', extensionKey: 'nested-table', localId: 'n1', parameters: { adf: '{"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","content":[{"type":"paragraph","content":[{"type":"text","text":"small"}]}]}]}]}' } } })] },
  ] }], '<table class="wrapped"><tbody><tr><td><p>Sizes</p></td><td><p>See here</p><table class="fixed"><tbody><tr><th>small</th><td style="text-align: right;">1&nbsp;cm</td></tr><tr><th>large</th><td><ul><li>9 cm</li></ul></td></tr></tbody></table></td></tr></tbody></table>'],
  facts: [[{ type: 'bodiedExtension', attrs: { layout: 'default', extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'details', parameters: { macroParams: { id: { value: 'x' } } }, localId: 'be' }, content: [{ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [p('Owner')] }, cell({}, { type: 'paragraph', content: [{ type: 'mention', attrs: { id: '5b10-b', text: '@Tom Berg' } }] })] }] }] }], '<ac:structured-macro ac:name="details" ac:schema-version="1" ac:macro-id="0a-9"><ac:parameter ac:name="id">x</ac:parameter><ac:rich-text-body><table><tbody><tr><th>Owner</th><td><ac:link><ri:user ri:userkey="ff81" /></ac:link></td></tr></tbody></table></ac:rich-text-body></ac:structured-macro>'],
  tickets: [[p('Depends on ', { type: 'inlineExtension', attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'jira', parameters: { macroParams: { key: { value: 'OPS-12' } } }, localId: 'ie' } }, ' and more.')], '<p>Depends on <ac:structured-macro ac:name="jira" ac:schema-version="1" ac:macro-id="0a-10"><ac:parameter ac:name="server">Jira</ac:parameter><ac:parameter ac:name="key">OPS-12</ac:parameter></ac:structured-macro> and more.</p>'],
  strange: [[{ type: 'syncBlock', attrs: { resourceId: 'sb-1', localId: 'sb' } }], '<ac:something-new ac:x="1"><b>kept</b></ac:something-new>'],
} satisfies Record<string, Piece>

/** Where the sentence stands. */
const PLACES = {
  paragraph: [[p(AIM)], `<p class="lead">${AIM}</p>`],
  middle: [[p('Before it. ', t(AIM, { type: 'strong' }), ' After ', t('it', colour('#36b37e')), '.')], `<p>Before it. <strong>${AIM}</strong> After <span style="color: rgb(54,179,126);">it</span>.</p>`],
  heading: [[{ type: 'heading', attrs: { level: 3, localId: 'h3' }, content: [t(AIM)] }], `<h3 id="x">${AIM}</h3>`],
  entry: [[{ type: 'orderedList', attrs: { order: 1, localId: 'ol' }, content: [{ type: 'listItem', content: [p('zero', t(' in grey', colour('#97a0af')))] }, { type: 'listItem', content: [p(AIM)] }, { type: 'listItem', content: [p('two')] }] }], `<ol class="x"><li>zero<span style="color: rgb(151,160,175);"> in grey</span></li><li>${AIM}</li><li><p>two</p></li></ol>`],
  deep: [[{ type: 'bulletList', content: [{ type: 'listItem', content: [p('outer'), { type: 'bulletList', content: [{ type: 'listItem', content: [p(AIM)] }] }] }] }], `<ul><li><p>outer</p><ul class="y"><li><p>${AIM}</p></li></ul></li></ul>`],
  cell: [[{ type: 'table', attrs: { layout: 'wide', localId: 't2' }, content: [{ type: 'tableRow', content: [{ type: 'tableHeader', attrs: {}, content: [p('When')] }, { type: 'tableHeader', attrs: {}, content: [p('Who')] }] }, { type: 'tableRow', content: [cell({ background: '#e3fcef', colwidth: [310] }, p(AIM)), cell({}, p({ type: 'mention', attrs: { id: '5b10-c', text: '@Ida Moor' } }))] }] }], `<table class="wrapped"><colgroup><col style="width: 310.0px;" /><col /></colgroup><tbody><tr><th>When</th><th>Who</th></tr><tr><td class="highlight-green" data-highlight-colour="green">${AIM}</td><td><ac:link><ri:user ri:userkey="ff82" /></ac:link></td></tr></tbody></table>`],
  box: [[{ type: 'panel', attrs: { panelType: 'warning', localId: 'p2' }, content: [p('Take care.'), p(AIM)] }], `<ac:structured-macro ac:name="note" ac:schema-version="1" ac:macro-id="0b-1"><ac:rich-text-body><p>Take care.</p><p>${AIM}</p></ac:rich-text-body></ac:structured-macro>`],
  opens: [[{ type: 'expand', attrs: { title: 'When', localId: 'e2' }, content: [p(AIM)] }], `<ac:structured-macro ac:name="expand" ac:schema-version="1" ac:macro-id="0b-2"><ac:parameter ac:name="title">When</ac:parameter><ac:rich-text-body><p>${AIM}</p></ac:rich-text-body></ac:structured-macro>`],
  column: [[{ type: 'layoutSection', attrs: { localId: 'ls' }, marks: [{ type: 'breakout', attrs: { mode: 'wide' } }], content: [{ type: 'layoutColumn', attrs: { width: 33.33 }, content: [p(AIM), macro('children')] }, { type: 'layoutColumn', attrs: { width: 66.66 }, content: [p('On the right.')] }] }], `<ac:layout><ac:layout-section ac:type="two_left_sidebar" ac:breakout-mode="wide"><ac:layout-cell><p>${AIM}</p><ac:structured-macro ac:name="children" ac:macro-id="0b-3" /></ac:layout-cell><ac:layout-cell><p>On the right.</p></ac:layout-cell></ac:layout-section></ac:layout>`],
  quoted: [[{ type: 'blockquote', content: [p(AIM), p('They wrote it down.')] }], `<blockquote><p>${AIM}</p><p>They wrote it down.</p></blockquote>`],
  task: [[{ type: 'taskList', attrs: { localId: 'tl2' }, content: [{ type: 'taskItem', attrs: { localId: '21', state: 'DONE' }, content: [t('Ask')] }, { type: 'taskItem', attrs: { localId: '22', state: 'TODO' }, content: [t(AIM)] }] }], `<ac:task-list>\n<ac:task>\n<ac:task-id>21</ac:task-id>\n<ac:task-status>complete</ac:task-status>\n<ac:task-body>Ask</ac:task-body>\n</ac:task>\n<ac:task>\n<ac:task-id>22</ac:task-id>\n<ac:task-status>incomplete</ac:task-status>\n<ac:task-body>${AIM}</ac:task-body>\n</ac:task>\n</ac:task-list>`],
} satisfies Record<string, Piece>

type Part = keyof typeof PIECES
const page = (name: string, before: readonly Part[], place: keyof typeof PLACES, after: readonly Part[]) => {
  const pieces: Piece[] = [...before.map((one) => PIECES[one]), PLACES[place], ...after.map((one) => PIECES[one])]
  return { name, place, cloud: { type: 'doc', version: 1, content: pieces.flatMap(([cloud]) => cloud) }, own: pieces.map(([, own]) => own).join('') }
}
export const LAYOUTS = [
  page('notes of a meeting', ['title', 'people', 'parts'], 'entry', ['decided', 'tasks', 'rule']),
  page('a decision', ['facts', 'title'], 'paragraph', ['info', 'table', 'decided']),
  page('a guide step by step', ['toc', 'title', 'links'], 'deep', ['code', 'picture', 'info']),
  page('what a product must do', ['facts', 'title', 'coloured'], 'cell', ['tickets', 'remark', 'files']),
  page('a look back', ['title', 'opens'], 'column', ['tasks', 'empty', 'people']),
  page('the plan of a project', ['title', 'toc', 'table'], 'paragraph', ['parts', 'list', 'tasks']),
  page('a report of the month', ['title', 'coloured', 'lines'], 'middle', ['table', 'full', 'picture']),
  page('what went wrong', ['own', 'title', 'people'], 'box', ['code', 'tickets', 'tasks']),
  page('the first day', ['title', 'info', 'tasks'], 'task', ['links', 'opens']),
  page('questions and answers', ['title', 'toc', 'opens'], 'opens', ['opens', 'empty', 'opens']),
  page('a policy', ['facts', 'title', 'quote'], 'heading', ['list', 'indented', 'table']),
  page('a list of links', ['title', 'links', 'list'], 'entry', ['links', 'links', 'files']),
  page('numbers in a wide table', ['title', 'full', 'nested'], 'cell', ['table', 'nested', 'coloured']),
  page('a page with remarks', ['title', 'remark', 'remark'], 'middle', ['remark', 'lines', 'quote']),
  page('columns only', [], 'column', []),
  page('one sentence', [], 'paragraph', []),
  page('how to reach us', ['people', 'table', 'people'], 'quoted', ['links', 'rule', 'indented']),
  page('a page of pictures', ['picture', 'title', 'picture'], 'paragraph', ['picture', 'picture', 'files']),
  page('code and its words', ['title', 'code', 'lines'], 'deep', ['code', 'code', 'own']),
  page('a release', ['title', 'people', 'toc'], 'box', ['list', 'tickets', 'opens', 'code']),
  page('a contract to read', ['title', 'rule', 'parts', 'indented'], 'paragraph', ['rule', 'parts', 'indented', 'quote']),
  page('goals of the year', ['title', 'table', 'own'], 'task', ['people', 'coloured']),
  page('a page with something new', ['strange', 'title'], 'paragraph', ['strange', 'table', 'strange']),
  page('the same words twice', ['quote', 'info', 'quote', 'info'], 'quoted', ['quote', 'info', 'quote', 'info']),
  page('many empty lines', ['empty', 'empty', 'title', 'empty'], 'middle', ['empty', 'empty', 'list', 'empty']),
  page('a table in the middle of tables', ['table', 'full', 'table'], 'cell', ['full', 'table', 'full']),
  page('what is agreed with a customer', ['own', 'facts', 'people'], 'opens', ['decided', 'tickets', 'files']),
  page('who does what', ['title', 'list', 'table'], 'heading', ['tasks', 'tasks', 'people']),
  page('columns between boxes', ['info', 'own', 'opens'], 'column', ['own', 'info', 'toc']),
  page('everything at once', Object.keys(PIECES) as Part[], 'deep', [...(Object.keys(PIECES) as Part[])].reverse()),
]
