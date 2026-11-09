/**
 * A stand-in for Microsoft's office.js, served in place of
 * https://appsforoffice.microsoft.com/lib/1/hosted/office.js so the Nexgile task pane can run in
 * a plain browser. It implements the part of the Office, Excel and PowerPoint JavaScript APIs
 * the task pane uses, over an in-memory workbook or presentation exposed as `window.__office`.
 *
 * Objects are plain (no proxies): `load()` does nothing and `context.sync()` resolves, which is
 * enough for code written against the real batched API.
 */

export interface OfficeMockOptions {
  host: 'excel' | 'powerpoint'
  /** Document URL Office reports (the task pane shows its file name) */
  url: string
}

export function officeMockScript(options: OfficeMockOptions): string {
  return `(${mock.toString()})(${JSON.stringify(options)});`
}

// Runs in the browser.
function mock(options: OfficeMockOptions): void {
  const w = window as any
  const handlers: Array<() => void> = []
  const settings: Record<string, unknown> = {}
  const fire = () => handlers.forEach(h => { try { h() } catch { /* ignore */ } })

  // ── Excel ────────────────────────────────────────────────────────────────
  const colToNum = (c: string) => c.toUpperCase().split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
  const numToCol = (n: number) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) } return s }
  const parseCell = (a: string) => { const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(a.trim()); if (!m) throw new Error('Bad address ' + a); return { row: Number(m[2]) - 1, col: colToNum(m[1]!) - 1 } }

  const workbook: any = { sheets: [] as any[], active: null as any, selection: null as any, charts: [] as any[] }

  function makeSheet(name: string) {
    const sheet: any = {
      name, visibility: 'Visible', cells: {} as Record<string, { value: unknown; formula?: string; numberFormat?: string; bold?: boolean; fill?: string }>,
      load() { return sheet },
      activate() { workbook.active = sheet },
      getRange(address: string) {
        const [a, b] = address.split(':')
        const s = parseCell(a!)
        const e = b ? parseCell(b) : s
        return makeRange(sheet, Math.min(s.row, e.row), Math.min(s.col, e.col), Math.abs(e.row - s.row) + 1, Math.abs(e.col - s.col) + 1)
      },
      getUsedRangeOrNullObject() {
        const keys = Object.keys(sheet.cells)
        if (keys.length === 0) return { isNullObject: true, load() {} }
        const pos = keys.map(k => k.split(',').map(Number))
        const r0 = Math.min(...pos.map(p => p[0]!)), r1 = Math.max(...pos.map(p => p[0]!))
        const c0 = Math.min(...pos.map(p => p[1]!)), c1 = Math.max(...pos.map(p => p[1]!))
        return Object.assign(makeRange(sheet, r0, c0, r1 - r0 + 1, c1 - c0 + 1), { isNullObject: false })
      },
      charts: {
        add(type: string, range: any) {
          const chart = { name: 'Chart ' + (workbook.charts.length + 1), type, source: range.address, title: { text: '' }, load() {} }
          workbook.charts.push(chart)
          return chart
        },
      },
    }
    return sheet
  }

  function makeRange(sheet: any, row: number, col: number, rows: number, cols: number): any {
    const key = (r: number, c: number) => (row + r) + ',' + (col + c)
    const grid = (pick: (cell: any) => unknown) => Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => pick(sheet.cells[key(r, c)])))
    const write = (data: unknown[][], field: 'value' | 'formula') => {
      if (data.length !== rows || data.some(r => r.length !== cols)) throw new Error('The number of rows or columns in the input array does not match the size or dimensions of the range.')
      data.forEach((r, i) => r.forEach((v, j) => {
        const cell = sheet.cells[key(i, j)] ?? (sheet.cells[key(i, j)] = { value: '' })
        if (field === 'formula') { cell.formula = String(v); cell.value = String(v).startsWith('=') ? cell.value : v } else { cell.value = v; delete cell.formula }
      }))
    }
    const range: any = {
      worksheet: sheet,
      rowCount: rows,
      columnCount: cols,
      isNullObject: false,
      get address() { const a = numToCol(col + 1) + (row + 1); const b = numToCol(col + cols) + (row + rows); return sheet.name + '!' + (rows === 1 && cols === 1 ? a : a + ':' + b) },
      get values() { return grid(c => (c ? c.value : '')) },
      set values(v: unknown[][]) { write(v, 'value') },
      get formulas() { return grid(c => (c ? c.formula ?? c.value : '')) },
      set formulas(v: unknown[][]) { write(v, 'formula') },
      get numberFormat(): any { return grid(c => (c?.numberFormat ?? "General")) },
      set numberFormat(v: string[][]) { v.forEach((r, i) => r.forEach((f, j) => { (sheet.cells[key(i, j)] ??= { value: '' }).numberFormat = f })) },
      format: {
        font: { set bold(b: boolean) { forEach(c => { c.bold = b }) }, set color(_c: string) {} },
        fill: { set color(f: string) { forEach(c => { c.fill = f }) } },
        autofitColumns() {},
      },
      load() { return range },
      getCell(r: number, c: number) { return makeRange(sheet, row + r, col + c, 1, 1) },
      getResizedRange(dr: number, dc: number) { return makeRange(sheet, row, col, rows + dr, cols + dc) },
      select() { workbook.selection = range; workbook.active = sheet; setTimeout(fire, 0) },
    }
    function forEach(fn: (cell: any) => void) {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) fn(sheet.cells[key(r, c)] ??= { value: '' })
    }
    return range
  }

  const sheet1 = makeSheet('Sheet1')
  workbook.sheets.push(sheet1)
  workbook.active = sheet1
  sheet1.getRange('A1:B3').values = [['Region', 'Revenue'], ['North', 120], ['South', 80]]
  workbook.selection = sheet1.getRange('A1:B3')

  const excelContext = () => ({
    workbook: {
      worksheets: {
        get items() { return workbook.sheets },
        load() {},
        getActiveWorksheet: () => workbook.active,
        getItem: (name: string) => { const s = workbook.sheets.find((x: any) => x.name === name); if (!s) throw new Error('The requested resource does not exist.'); return s },
        add: (name: string) => { if (workbook.sheets.some((x: any) => x.name === name)) throw new Error('A sheet named ' + name + ' already exists'); const s = makeSheet(name); workbook.sheets.push(s); return s },
      },
      getSelectedRange: () => workbook.selection,
    },
    sync: () => Promise.resolve(),
  })

  // ── PowerPoint ───────────────────────────────────────────────────────────
  let shapeCounter = 0
  const presentation: any = { slides: [] as any[], selected: [] as string[], inserted: [] as any[] }
  function makeSlide(id: string, texts: string[]) {
    const slide: any = {
      id,
      shapeList: [] as any[],
      shapes: {
        get items() { return slide.shapeList },
        load() {},
        getItem: (shapeId: string) => { const s = slide.shapeList.find((x: any) => x.id === shapeId); if (!s) throw new Error('ItemNotFound'); return s },
        addTextBox: (text: string, box: object) => addShape('TextBox', text, box),
        addTable: (rows: number, columns: number, opts: { values: string[][] }) => addShape('Table', '', { rows, columns, values: opts.values }),
      },
      load() {},
      delete() { presentation.slides = presentation.slides.filter((s: any) => s !== slide) },
    }
    function addShape(type: string, text: string, extra: object) {
      const shape = { id: 'shape-' + (++shapeCounter), name: type + ' ' + shapeCounter, type, ...extra, textFrame: { textRange: { text, load() {} } } }
      slide.shapeList.push(shape)
      return shape
    }
    texts.forEach(t => addShape('Placeholder', t, {}))
    return slide
  }
  presentation.slides.push(makeSlide('256#', ['Quarterly review', 'Highlights of the quarter']))
  presentation.slides.push(makeSlide('257#', ['Revenue by region']))
  presentation.selected = ['257#']

  const pptContext = () => ({
    presentation: {
      slides: {
        get items() { return presentation.slides },
        load() {},
        add() { presentation.slides.push(makeSlide((256 + presentation.slides.length + 10) + '#', [])) },
        getItemAt: (i: number) => { const s = presentation.slides[i]; if (!s) throw new Error('ItemNotFound'); return s },
      },
      getSelectedSlides: () => ({ get items() { return presentation.slides.filter((s: any) => presentation.selected.includes(s.id)) }, load() {} }),
      setSelectedSlides: (ids: string[]) => { presentation.selected = ids },
      insertSlidesFromBase64: (base64: string, opts: object) => { presentation.inserted.push({ base64, opts }) },
    },
    sync: () => Promise.resolve(),
  })

  // ── Office ───────────────────────────────────────────────────────────────
  const hostName = options.host === 'excel' ? 'Excel' : 'PowerPoint'
  w.Office = {
    HostType: { Excel: 'Excel', PowerPoint: 'PowerPoint', Word: 'Word' },
    EventType: { DocumentSelectionChanged: 'documentSelectionChanged' },
    CoercionType: { Text: 'text' },
    onReady(cb?: (info: unknown) => void) {
      const info = { host: hostName, platform: 'PC' }
      return new Promise(resolve => setTimeout(() => { cb?.(info); resolve(info) }, 0))
    },
    context: {
      document: {
        url: options.url,
        settings: { get: (k: string) => settings[k] ?? null, set: (k: string, v: unknown) => { settings[k] = v }, saveAsync: (cb?: () => void) => setTimeout(() => cb?.(), 0) },
        addHandlerAsync: (_type: string, handler: () => void) => { handlers.push(handler) },
        getSelectedDataAsync: (_type: string, cb: (r: unknown) => void) => cb({ status: 'succeeded', value: '' }),
        setSelectedDataAsync: (text: string, _opts: unknown, cb: (r: unknown) => void) => {
          const slide = presentation.slides.find((s: any) => presentation.selected.includes(s.id))
          slide?.shapes.addTextBox(text, {})
          cb({ status: 'succeeded' })
        },
      },
    },
  }
  w.Excel = { run: (fn: (ctx: unknown) => Promise<unknown>) => Promise.resolve().then(() => fn(excelContext())) }
  w.PowerPoint = { run: (fn: (ctx: unknown) => Promise<unknown>) => Promise.resolve().then(() => fn(pptContext())) }
  w.__office = { workbook, presentation, select: (address: string) => { workbook.selection = workbook.active.getRange(address); fire() }, fire }
}
