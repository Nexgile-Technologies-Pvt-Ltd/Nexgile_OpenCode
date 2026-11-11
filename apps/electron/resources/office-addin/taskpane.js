/*
 * Nexgile Code add-in for Excel and PowerPoint (task pane).
 *
 * Served by the desktop app's local Office bridge (https://localhost:PORT). It:
 *  - pairs with the app using the code from Settings → Office add-ins,
 *  - shares what is selected in this document (the app, the agent and the add-in in other
 *    documents can see it),
 *  - shows the selection shared by the other connected documents, with "Insert here",
 *  - lets the user chat with the agent about this document,
 *  - runs the actions the agent sends (office_excel / office_powerpoint) with Office.js.
 */
(function () {
  'use strict'

  var TOKEN_KEY = 'nexgile.office.token'
  var DOC_SETTING = 'nexgileDocumentId'
  var MAX_CELLS = 5000

  var state = {
    host: new URLSearchParams(location.search).get('host') === 'powerpoint' ? 'powerpoint' : 'excel',
    token: null,
    documentId: null,
    name: '',
    running: false,
    processing: false,
    lastMessages: '',
  }

  var $ = function (id) { return document.getElementById(id) }

  function readToken() { try { return localStorage.getItem(TOKEN_KEY) } catch (e) { return null } }
  function writeToken(value) {
    try { value ? localStorage.setItem(TOKEN_KEY, value) : localStorage.removeItem(TOKEN_KEY) } catch (e) { /* storage blocked */ }
    state.token = value
  }

  function show(screen) {
    ;['loading', 'outside', 'pair', 'main'].forEach(function (name) { $('screen-' + name).hidden = name !== screen })
  }

  function setStatus(kind, text) {
    var el = $('status')
    el.dataset.state = kind
    el.textContent = text
  }

  // ── Bridge API ────────────────────────────────────────────────────────────

  function ApiError(status, message) { this.status = status; this.message = message }

  function api(method, path, body) {
    var headers = { 'Content-Type': 'application/json' }
    if (state.token) headers.Authorization = 'Bearer ' + state.token
    return fetch(path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' })
      .then(function (res) {
        return res.json().catch(function () { return {} }).then(function (data) {
          if (res.status === 401 && path !== '/api/pair') { onUnpaired(); throw new ApiError(401, data.error || 'Not paired') }
          if (!res.ok) throw new ApiError(res.status, data.error || ('Request failed (' + res.status + ')'))
          return data
        })
      })
  }

  function onUnpaired() {
    if (!state.token && !$('screen-pair').hidden) return
    writeToken(null)
    state.running = false
    setStatus('error', 'Not connected')
    show('pair')
  }

  // ── Document identity ─────────────────────────────────────────────────────

  function randomId() {
    var bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    return Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2) }).join('')
  }

  function ensureDocumentId() {
    var settings = Office.context.document && Office.context.document.settings
    var id = settings && settings.get(DOC_SETTING)
    if (typeof id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(id)) return Promise.resolve(id)
    id = randomId()
    if (!settings) return Promise.resolve(id)
    settings.set(DOC_SETTING, id)
    return new Promise(function (resolve) { settings.saveAsync(function () { resolve(id) }) })
  }

  function documentName() {
    var url = (Office.context.document && Office.context.document.url) || ''
    var base = decodeURIComponent(url.split(/[\\/]/).pop() || '').split('?')[0]
    return base || (state.host === 'excel' ? 'Workbook' : 'Presentation')
  }

  // ── Context of this document ──────────────────────────────────────────────

  function limitValues(values) {
    var out = []
    var cells = 0
    for (var r = 0; r < values.length && cells < MAX_CELLS; r++) {
      out.push(values[r].slice(0, 50))
      cells += out[r].length
    }
    return out
  }

  function excelContext() {
    return Excel.run(function (ctx) {
      var range = ctx.workbook.getSelectedRange()
      range.load('address,rowCount,columnCount')
      var sheets = ctx.workbook.worksheets
      sheets.load('items/name')
      var active = ctx.workbook.worksheets.getActiveWorksheet()
      active.load('name')
      return ctx.sync().then(function () {
        var big = range.rowCount * range.columnCount > MAX_CELLS
        var sample = big ? range.getCell(0, 0).getResizedRange(Math.min(range.rowCount, 100) - 1, Math.min(range.columnCount, 50) - 1) : range
        sample.load('values,formulas,numberFormat')
        return ctx.sync().then(function () {
          return {
            selection: range.address,
            context: {
              app: 'excel',
              workbook: state.name,
              activeSheet: active.name,
              sheets: sheets.items.map(function (s) { return s.name }),
              selection: {
                address: range.address,
                rows: range.rowCount,
                columns: range.columnCount,
                truncated: big,
                values: limitValues(sample.values),
                formulas: limitValues(sample.formulas),
              },
            },
          }
        })
      })
    })
  }

  function shapeTexts(ctx, shapes) {
    // Not every shape has text (pictures, charts): read each one on its own.
    var out = []
    var chain = Promise.resolve()
    shapes.forEach(function (shape) {
      chain = chain.then(function () {
        var tr = shape.textFrame.textRange
        tr.load('text')
        return ctx.sync().then(function () { out.push({ id: shape.id, name: shape.name, type: shape.type, text: tr.text }) }, function () { out.push({ id: shape.id, name: shape.name, type: shape.type }) })
      })
    })
    return chain.then(function () { return out })
  }

  function powerpointContext() {
    return PowerPoint.run(function (ctx) {
      var slides = ctx.presentation.slides
      slides.load('items/id')
      var selected = ctx.presentation.getSelectedSlides()
      selected.load('items/id')
      return ctx.sync().then(function () {
        var ids = slides.items.map(function (s) { return s.id })
        var current = selected.items[0]
        var index = current ? ids.indexOf(current.id) + 1 : 0
        if (!current) return { selection: ids.length + ' slides', context: { app: 'powerpoint', presentation: state.name, slideCount: ids.length } }
        var shapes = current.shapes
        shapes.load('items/id,items/name,items/type')
        return ctx.sync().then(function () { return shapeTexts(ctx, shapes.items) }).then(function (texts) {
          return selectedText().then(function (text) {
            return {
              selection: 'Slide ' + index + ' of ' + ids.length,
              context: {
                app: 'powerpoint',
                presentation: state.name,
                slideCount: ids.length,
                selectedSlide: { index: index, id: current.id, shapes: texts },
                selectedText: text || undefined,
              },
            }
          })
        })
      })
    })
  }

  function selectedText() {
    return new Promise(function (resolve) {
      try {
        Office.context.document.getSelectedDataAsync(Office.CoercionType.Text, function (result) {
          resolve(result.status === 'succeeded' && typeof result.value === 'string' ? result.value : '')
        })
      } catch (e) { resolve('') }
    })
  }

  var shareTimer = null
  function scheduleShare() {
    clearTimeout(shareTimer)
    shareTimer = setTimeout(shareContext, 350)
  }

  function shareContext() {
    if (!state.documentId) return Promise.resolve()
    var read = state.host === 'excel' ? excelContext() : powerpointContext()
    return read.then(function (ctx) {
      $('doc-selection').textContent = ctx.selection ? 'Selected: ' + ctx.selection : ''
      return api('POST', '/api/context', { documentId: state.documentId, selection: ctx.selection, context: ctx.context })
    }).catch(function (error) { console.warn('[nexgile] could not share context', error) })
  }

  // ── Context from the other documents ──────────────────────────────────────

  function previewOf(doc) {
    var c = doc.context || {}
    if (c.app === 'excel' && c.selection && c.selection.values) {
      return c.selection.values.slice(0, 6).map(function (row) { return row.join('\t') }).join('\n')
    }
    if (c.app === 'powerpoint') {
      if (c.selectedText) return c.selectedText
      if (c.selectedSlide) return c.selectedSlide.shapes.map(function (s) { return s.text || '' }).filter(Boolean).join('\n')
    }
    return ''
  }

  function refreshShared() {
    if (!state.documentId) return
    api('GET', '/api/shared?documentId=' + encodeURIComponent(state.documentId)).then(function (data) {
      var list = $('shared-list')
      list.textContent = ''
      ;(data.documents || []).forEach(function (doc) {
        var li = document.createElement('li')
        var title = document.createElement('div')
        title.className = 'title'
        title.textContent = (doc.host === 'excel' ? 'Excel' : 'PowerPoint') + ' · ' + doc.name
        var sel = document.createElement('div')
        sel.className = 'muted small'
        sel.textContent = doc.selection ? 'Selected: ' + doc.selection : ''
        var preview = document.createElement('div')
        preview.className = 'preview'
        preview.textContent = previewOf(doc)
        var button = document.createElement('button')
        button.type = 'button'
        button.textContent = 'Insert here'
        button.setAttribute('aria-label', 'Insert ' + doc.name + ' selection here')
        button.addEventListener('click', function () {
          button.disabled = true
          insertShared(doc).then(function (what) { logActivity('Inserted ' + what + ' from ' + doc.name, true) }, function (error) { logActivity('Could not insert from ' + doc.name + ': ' + errorText(error), false) })
            .then(function () { button.disabled = false; scheduleShare() })
        })
        li.appendChild(title)
        li.appendChild(sel)
        li.appendChild(preview)
        li.appendChild(button)
        list.appendChild(li)
      })
      $('shared-empty').hidden = (data.documents || []).length > 0
    }).catch(function () { /* shown by the status */ })
  }

  function insertShared(doc) {
    var c = doc.context || {}
    if (state.host === 'powerpoint') {
      if (c.app === 'excel' && c.selection && c.selection.values) {
        return runPowerPoint('insert_table', { values: c.selection.values }).then(function () { return 'a table' })
      }
      return runPowerPoint('insert_text', { text: previewOf(doc) }).then(function () { return 'text' })
    }
    // Excel: paste the lines of the shared slide or text, one per row, at the selected cell.
    var rows = c.app === 'excel' && c.selection && c.selection.values ? c.selection.values : previewOf(doc).split('\n').filter(Boolean).map(function (line) { return [line] })
    if (rows.length === 0) return Promise.reject(new Error('Nothing is selected there'))
    return Excel.run(function (ctx) {
      var start = ctx.workbook.getSelectedRange().getCell(0, 0)
      var width = rows.reduce(function (m, r) { return Math.max(m, r.length) }, 1)
      var values = rows.map(function (r) { var copy = r.slice(); while (copy.length < width) copy.push(''); return copy })
      start.getResizedRange(values.length - 1, width - 1).values = values
      return ctx.sync()
    }).then(function () { return rows.length + ' rows' })
  }

  // ── Agent actions ─────────────────────────────────────────────────────────

  function sheetOf(ctx, name) {
    return name ? ctx.workbook.worksheets.getItem(name) : ctx.workbook.worksheets.getActiveWorksheet()
  }

  function rangeFor(ctx, p) {
    var address = String(p.address)
    var bang = address.lastIndexOf('!')
    if (bang > 0) return sheetOf(ctx, address.slice(0, bang).replace(/^'|'$/g, '')).getRange(address.slice(bang + 1))
    return sheetOf(ctx, p.sheet).getRange(address)
  }

  var CHART_TYPES = { column: 'ColumnClustered', bar: 'BarClustered', line: 'Line', pie: 'Pie', area: 'Area', scatter: 'XYScatter' }

  function runExcel(action, p) {
    return Excel.run(function (ctx) {
      switch (action) {
        case 'list_sheets': {
          var sheets = ctx.workbook.worksheets
          sheets.load('items/name,items/visibility')
          var active = ctx.workbook.worksheets.getActiveWorksheet()
          active.load('name')
          return ctx.sync().then(function () {
            var used = sheets.items.map(function (s) { var u = s.getUsedRangeOrNullObject(true); u.load('address'); return u })
            return ctx.sync().then(function () {
              return { activeSheet: active.name, sheets: sheets.items.map(function (s, i) { return { name: s.name, visibility: s.visibility, usedRange: used[i].isNullObject ? null : used[i].address } }) }
            })
          })
        }
        case 'read_range': {
          var r = rangeFor(ctx, p)
          r.load('address,rowCount,columnCount')
          return ctx.sync().then(function () {
            if (r.rowCount * r.columnCount > 20000) throw new Error('The range has ' + r.rowCount * r.columnCount + ' cells; read at most 20000 at a time')
            r.load('values,formulas,numberFormat')
            return ctx.sync().then(function () { return { address: r.address, values: r.values, formulas: r.formulas, numberFormat: r.numberFormat } })
          })
        }
        case 'write_range': {
          var data = p.formulas || p.values
          if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('values/formulas must be a 2-D array')
          var width = data.reduce(function (m, row) { return Math.max(m, row.length) }, 0)
          var rows = data.map(function (row) { var copy = row.slice(); while (copy.length < width) copy.push(''); return copy })
          var target = rangeFor(ctx, p).getCell(0, 0).getResizedRange(rows.length - 1, width - 1)
          if (p.formulas) target.formulas = rows
          else target.values = rows
          target.load('address')
          return ctx.sync().then(function () { return { address: target.address, rows: rows.length, columns: width } })
        }
        case 'format_range': {
          var fr = rangeFor(ctx, p)
          fr.load('address,rowCount,columnCount')
          return ctx.sync().then(function () {
            if (p.bold !== undefined) fr.format.font.bold = !!p.bold
            if (p.fill) fr.format.fill.color = p.fill
            if (p.fontColor) fr.format.font.color = p.fontColor
            if (p.numberFormat) {
              var grid = []
              for (var i = 0; i < fr.rowCount; i++) { var row = []; for (var j = 0; j < fr.columnCount; j++) row.push(p.numberFormat); grid.push(row) }
              fr.numberFormat = grid
            }
            if (p.autofit) fr.format.autofitColumns()
            return ctx.sync().then(function () { return { address: fr.address } })
          })
        }
        case 'add_sheet': {
          var sheet = ctx.workbook.worksheets.add(String(p.name))
          sheet.activate()
          sheet.load('name')
          return ctx.sync().then(function () { return { name: sheet.name } })
        }
        case 'create_chart': {
          var source = rangeFor(ctx, p)
          var ws = p.address && String(p.address).indexOf('!') > 0 ? source.worksheet : sheetOf(ctx, p.sheet)
          var chart = ws.charts.add(CHART_TYPES[p.chartType] || 'ColumnClustered', source, 'Auto')
          if (p.title) chart.title.text = String(p.title)
          chart.load('name')
          return ctx.sync().then(function () { return { chart: chart.name } })
        }
        case 'select_range': {
          var sr = rangeFor(ctx, p)
          sr.select()
          sr.load('address')
          return ctx.sync().then(function () { return { selected: sr.address } })
        }
      }
      throw new Error('Unknown Excel action ' + action)
    })
  }

  function slideAt(ctx, index) {
    var n = Number(index)
    if (!(n >= 1)) throw new Error('slideIndex starts at 1')
    return ctx.presentation.slides.getItemAt(n - 1)
  }

  function runPowerPoint(action, p) {
    if (action === 'insert_text') {
      return new Promise(function (resolve, reject) {
        Office.context.document.setSelectedDataAsync(String(p.text), { coercionType: Office.CoercionType.Text }, function (result) {
          result.status === 'succeeded' ? resolve({ inserted: true }) : reject(new Error((result.error && result.error.message) || 'Could not insert the text'))
        })
      })
    }
    return PowerPoint.run(function (ctx) {
      var slides = ctx.presentation.slides
      switch (action) {
        case 'read_slides': {
          slides.load('items/id')
          return ctx.sync().then(function () {
            var out = []
            var chain = Promise.resolve()
            slides.items.forEach(function (slide, i) {
              chain = chain.then(function () {
                var shapes = slide.shapes
                shapes.load('items/id,items/name,items/type')
                return ctx.sync().then(function () { return shapeTexts(ctx, shapes.items) }).then(function (texts) { out.push({ index: i + 1, id: slide.id, shapes: texts }) })
              })
            })
            return chain.then(function () { return { slideCount: out.length, slides: out } })
          })
        }
        case 'add_slide': {
          slides.add()
          slides.load('items/id')
          return ctx.sync().then(function () {
            var slide = slides.items[slides.items.length - 1]
            var body = Array.isArray(p.body) ? p.body.map(function (line) { return '• ' + line }).join('\n') : p.body
            if (p.title) slide.shapes.addTextBox(String(p.title), { left: 40, top: 30, width: 880, height: 70 })
            if (body) slide.shapes.addTextBox(String(body), { left: 40, top: 120, width: 880, height: 380 })
            if (p.afterSlide !== undefined && typeof slide.moveTo === 'function') slide.moveTo(Number(p.afterSlide))
            return ctx.sync().then(function () { return { slideId: slide.id, slideCount: slides.items.length } })
          })
        }
        case 'set_shape_text': {
          var shape = slideAt(ctx, p.slideIndex).shapes.getItem(String(p.shapeId))
          shape.textFrame.textRange.text = String(p.text)
          return ctx.sync().then(function () { return { updated: true } })
        }
        case 'delete_slide': {
          slideAt(ctx, p.slideIndex).delete()
          return ctx.sync().then(function () { return { deleted: Number(p.slideIndex) } })
        }
        case 'select_slide': {
          var target = slideAt(ctx, p.slideIndex)
          target.load('id')
          return ctx.sync().then(function () {
            ctx.presentation.setSelectedSlides([target.id])
            return ctx.sync()
          }).then(function () { return { selected: Number(p.slideIndex) } })
        }
        case 'insert_pptx': {
          var options = { formatting: 'KeepSourceFormatting' }
          slides.load('items/id')
          return ctx.sync().then(function () {
            if (p.afterSlide !== undefined && slides.items[Number(p.afterSlide) - 1]) options.targetSlideId = slides.items[Number(p.afterSlide) - 1].id
            ctx.presentation.insertSlidesFromBase64(String(p.base64), options)
            return ctx.sync()
          }).then(function () { return { inserted: p.fileName || true } })
        }
        case 'insert_table': {
          var selected = ctx.presentation.getSelectedSlides()
          selected.load('items/id')
          return ctx.sync().then(function () {
            var slide = selected.items[0] || null
            if (!slide) { slides.load('items/id'); return ctx.sync().then(function () { return slides.items[0] }) }
            return slide
          }).then(function (slide) {
            if (!slide) throw new Error('The presentation has no slides')
            var values = p.values.map(function (row) { return row.map(function (v) { return v == null ? '' : String(v) }) })
            var rows = values.length
            var columns = values.reduce(function (m, r) { return Math.max(m, r.length) }, 1)
            values = values.map(function (r) { while (r.length < columns) r.push(''); return r })
            if (typeof slide.shapes.addTable === 'function') {
              slide.shapes.addTable(rows, columns, { values: values, left: 40, top: 120, width: 880 })
            } else {
              slide.shapes.addTextBox(values.map(function (r) { return r.join('\t') }).join('\n'), { left: 40, top: 120, width: 880, height: 360 })
            }
            return ctx.sync().then(function () { return { rows: rows, columns: columns } })
          })
        }
      }
      throw new Error('Unknown PowerPoint action ' + action)
    })
  }

  function describe(action, params, result) {
    var where = params.address || (params.slideIndex ? 'slide ' + params.slideIndex : '') || (result && (result.address || result.name)) || ''
    return action.replace(/_/g, ' ') + (where ? ' · ' + where : '')
  }

  function runAction(item) {
    var run = state.host === 'excel' ? runExcel : runPowerPoint
    var params = item.params || {}
    return Promise.resolve().then(function () { return run(item.action, params) }).then(function (result) {
      if (!/^(read_|list_)/.test(item.action)) logActivity(describe(item.action, params, result), true)
      return api('POST', '/api/actions/result', { documentId: state.documentId, id: item.id, ok: true, result: result === undefined ? null : result })
    }, function (error) {
      logActivity(describe(item.action, params) + ' failed: ' + errorText(error), false)
      return api('POST', '/api/actions/result', { documentId: state.documentId, id: item.id, ok: false, error: errorText(error) })
    }).then(function () {
      if (!/^(read_|list_)/.test(item.action)) scheduleShare()
    })
  }

  function errorText(error) {
    if (!error) return 'Unknown error'
    return (error.debugInfo && error.debugInfo.message) || error.message || String(error)
  }

  function logActivity(text, ok) {
    var li = document.createElement('li')
    li.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '  ' + text
    if (!ok) li.className = 'failed'
    var list = $('activity')
    list.insertBefore(li, list.firstChild)
    while (list.children.length > 30) list.removeChild(list.lastChild)
  }

  function pollActions() {
    if (!state.running) return
    api('GET', '/api/actions?documentId=' + encodeURIComponent(state.documentId) + '&wait=25000').then(function (data) {
      setStatus('connected', 'Connected')
      var chain = Promise.resolve()
      ;(data.actions || []).forEach(function (item) { chain = chain.then(function () { return runAction(item) }) })
      return chain.then(pollActions)
    }, function (error) {
      if (error && error.status === 401) return
      if (error && error.status === 409) return hello().then(pollActions, retryLater)
      retryLater()
    })
  }

  function retryLater() {
    setStatus('error', 'Nexgile Code is not reachable')
    setTimeout(pollActions, 3000)
  }

  // ── Chat ──────────────────────────────────────────────────────────────────

  function renderMessages(data) {
    var key = JSON.stringify([data.messages, data.processing, data.error])
    if (key === state.lastMessages) return
    state.lastMessages = key
    var box = $('messages')
    box.textContent = ''
    ;(data.messages || []).forEach(function (m) {
      var div = document.createElement('div')
      div.className = 'msg ' + m.role
      div.textContent = m.text
      box.appendChild(div)
    })
    box.scrollTop = box.scrollHeight
    $('ask-state').textContent = data.error ? data.error : data.processing ? 'Nexgile is working…' : ''
    $('ask-state').className = data.error ? 'error small' : 'muted small'
  }

  var chatTimer = null
  function refreshChat() {
    clearTimeout(chatTimer)
    if (!state.running) return
    api('GET', '/api/conversation?documentId=' + encodeURIComponent(state.documentId)).then(function (data) {
      state.processing = !!data.processing
      renderMessages(data)
    }).catch(function () { /* retried below */ }).then(function () {
      chatTimer = setTimeout(refreshChat, state.processing ? 1200 : 4000)
    })
  }

  function onAsk(event) {
    event.preventDefault()
    var text = $('ask-text').value.trim()
    if (!text) return
    $('ask-send').disabled = true
    shareContext().then(function () {
      return api('POST', '/api/ask', { documentId: state.documentId, text: text })
    }).then(function () {
      $('ask-text').value = ''
      state.processing = true
      $('ask-state').textContent = 'Nexgile is working…'
      setTimeout(refreshChat, 400)
    }, function (error) {
      $('ask-state').textContent = errorText(error)
      $('ask-state').className = 'error small'
    }).then(function () { $('ask-send').disabled = false })
  }

  // ── Startup ───────────────────────────────────────────────────────────────

  function hello() {
    return api('POST', '/api/hello', { documentId: state.documentId, host: state.host, name: state.name })
  }

  function start() {
    show('loading')
    return hello().then(function () {
      state.running = true
      setStatus('connected', 'Connected')
      $('doc-name').textContent = (state.host === 'excel' ? 'Excel · ' : 'PowerPoint · ') + state.name
      show('main')
      shareContext()
      pollActions()
      refreshShared()
      refreshChat()
    }, function (error) {
      if (error && error.status === 401) return
      setStatus('error', 'Nexgile Code is not reachable')
      show('pair')
      $('pair-error').hidden = false
      $('pair-error').textContent = 'Could not reach Nexgile Code: ' + errorText(error)
    })
  }

  function onPair(event) {
    event.preventDefault()
    var code = $('pair-code').value.replace(/\s+/g, '')
    $('pair-error').hidden = true
    api('POST', '/api/pair', { code: code, host: state.host }).then(function (data) {
      writeToken(data.token)
      $('pair-code').value = ''
      return start()
    }).catch(function (error) {
      $('pair-error').hidden = false
      $('pair-error').textContent = errorText(error)
    })
  }

  function onDisconnect() {
    var id = state.documentId
    api('POST', '/api/disconnect', { documentId: id }).catch(function () {}).then(function () {
      state.running = false
      writeToken(null)
      setStatus('error', 'Not connected')
      show('pair')
    })
  }

  function init(info) {
    if (info && info.host === Office.HostType.PowerPoint) state.host = 'powerpoint'
    if (info && info.host === Office.HostType.Excel) state.host = 'excel'
    state.token = readToken()
    state.name = documentName()
    $('pair-form').addEventListener('submit', onPair)
    $('ask-form').addEventListener('submit', onAsk)
    $('disconnect').addEventListener('click', onDisconnect)
    $('ask-text').addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onAsk(e) })
    try {
      Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged, scheduleShare)
    } catch (e) { /* not supported in this host */ }
    setInterval(function () { if (state.running) refreshShared() }, 4000)
    setInterval(function () { if (state.running) shareContext() }, 30000)
    return ensureDocumentId().then(function (id) {
      state.documentId = id
      if (!state.token) { setStatus('error', 'Not connected'); show('pair'); return }
      return start()
    })
  }

  function boot() {
    if (typeof Office === 'undefined' || !Office.onReady) {
      setStatus('error', 'Not in Office')
      show('outside')
      return
    }
    Office.onReady(function (info) {
      if (!info || !info.host) { setStatus('error', 'Not in Office'); show('outside'); return }
      init(info)
    })
  }

  // Exposed for tests and troubleshooting.
  window.NexgileTaskpane = { state: state, shareContext: shareContext, refreshShared: refreshShared }

  boot()
})()
