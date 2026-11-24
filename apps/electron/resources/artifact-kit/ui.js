/*
 * Nexgile UI kit behaviour (kit:ui.js, version 1.0.0, Apache-2.0; ART-77).
 *
 * The keyboard and ARIA behaviour of the interactive parts of kit:ui.css, so a page does not write it
 * again. Load it after the markup, or anywhere: it waits for the document.
 *
 *   <script src="kit:ui.js"></script>
 *
 * - .ui-tabs: role="tab" buttons select their role="tabpanel" (aria-controls); arrow keys, Home and End
 *   move between tabs; only the selected tab is in the Tab order.
 * - .ui-segmented: buttons with aria-pressed; one pressed at a time (data-multiple for several); arrow
 *   keys move between them. The group fires "ui-change" with detail { value, values }.
 * - .ui-table--sortable: a <button class="ui-sort"> in a th sorts the rows by that column (a cell's
 *   data-value, else its text; numbers as numbers) and sets aria-sort. The table fires "ui-sort".
 * - Modals: a button with data-ui-open="<dialog id>" opens it with showModal(); data-ui-close or a
 *   click on the backdrop closes it; Escape closes it (the browser's own).
 * - .ui-tooltip: Escape hides an open tooltip until the pointer or focus leaves it.
 * - .ui-notice-close removes its notice or toast.
 * - uiKit.toast(message, { tone: "good" | "warn" | "bad", timeout: ms (0 keeps it) }) adds a toast to a
 *   polite live region (.ui-toasts, made when missing).
 * - uiKit.init(root) wires what a script added later; everything is wired once.
 *
 * It opens no browser dialog, loads nothing and stores nothing.
 */
(function () {
	'use strict'

	var WIRED = 'data-ui-wired'

	function each(root, selector, fn) {
		var nodes = root.querySelectorAll(selector)
		for (var i = 0; i < nodes.length; i++) fn(nodes[i])
	}

	function once(node, key) {
		var marks = (node.getAttribute(WIRED) || '').split(' ')
		if (marks.indexOf(key) !== -1) return false
		marks.push(key)
		node.setAttribute(WIRED, marks.join(' ').trim())
		return true
	}

	/** The index to move to for an arrow, Home or End key; -1 for any other key. */
	function moveIndex(event, index, count, vertical) {
		var next = vertical ? 'ArrowDown' : 'ArrowRight'
		var previous = vertical ? 'ArrowUp' : 'ArrowLeft'
		if (event.key === next) return (index + 1) % count
		if (event.key === previous) return (index - 1 + count) % count
		if (event.key === 'Home') return 0
		if (event.key === 'End') return count - 1
		return -1
	}

	// ── Tabs ───────────────────────────────────────────────────────────

	function wireTabs(container) {
		var list = container.querySelector('[role="tablist"]')
		if (!list || !once(list, 'tabs')) return
		var tabs = Array.prototype.slice.call(list.querySelectorAll('[role="tab"]'))
		if (tabs.length === 0) return
		var vertical = list.getAttribute('aria-orientation') === 'vertical'

		function select(tab, focus) {
			tabs.forEach(function (each) {
				var on = each === tab
				each.setAttribute('aria-selected', on ? 'true' : 'false')
				each.tabIndex = on ? 0 : -1
				var panel = document.getElementById(each.getAttribute('aria-controls') || '')
				if (panel) panel.hidden = !on
			})
			if (focus) tab.focus()
		}

		var current = tabs.filter(function (tab) { return tab.getAttribute('aria-selected') === 'true' })[0] || tabs[0]
		select(current, false)
		tabs.forEach(function (tab, index) {
			if (tab.tagName === 'BUTTON' && !tab.hasAttribute('type')) tab.type = 'button'
			tab.addEventListener('click', function () { select(tab, false) })
			tab.addEventListener('keydown', function (event) {
				var to = moveIndex(event, index, tabs.length, vertical)
				if (to === -1) return
				event.preventDefault()
				select(tabs[to], true)
			})
		})
	}

	// ── Toggle groups ──────────────────────────────────────────────────

	function wireSegmented(group) {
		if (!once(group, 'segmented')) return
		var buttons = Array.prototype.slice.call(group.querySelectorAll(':scope > button'))
		if (buttons.length === 0) return
		var multiple = group.hasAttribute('data-multiple')
		if (!group.hasAttribute('role')) group.setAttribute('role', 'group')

		function valueOf(button) {
			return button.getAttribute('data-value') || button.textContent.trim()
		}

		function roving(active) {
			buttons.forEach(function (button) { button.tabIndex = button === active ? 0 : -1 })
		}

		function announce() {
			var values = buttons.filter(function (b) { return b.getAttribute('aria-pressed') === 'true' }).map(valueOf)
			group.dispatchEvent(new CustomEvent('ui-change', { bubbles: true, detail: { value: values[0], values: values } }))
		}

		buttons.forEach(function (button, index) {
			if (!button.hasAttribute('type')) button.type = 'button'
			if (!button.hasAttribute('aria-pressed')) button.setAttribute('aria-pressed', 'false')
			button.addEventListener('click', function () {
				if (multiple) {
					button.setAttribute('aria-pressed', button.getAttribute('aria-pressed') === 'true' ? 'false' : 'true')
				} else {
					buttons.forEach(function (each) { each.setAttribute('aria-pressed', each === button ? 'true' : 'false') })
				}
				roving(button)
				announce()
			})
			button.addEventListener('keydown', function (event) {
				var to = moveIndex(event, index, buttons.length, false)
				if (to === -1) return
				event.preventDefault()
				roving(buttons[to])
				buttons[to].focus()
			})
		})
		var pressed = buttons.filter(function (b) { return b.getAttribute('aria-pressed') === 'true' })[0]
		roving(pressed || buttons[0])
	}

	// ── Sortable tables ────────────────────────────────────────────────

	var collator = typeof Intl !== 'undefined' ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) : null

	function cellValue(row, column) {
		var cell = row.cells[column]
		if (!cell) return ''
		var value = cell.getAttribute('data-value')
		return value !== null ? value : cell.textContent.trim()
	}

	function asNumber(text) {
		var cleaned = String(text).replace(/[\s, $€£¥%]/g, '').replace(/^\((.*)\)$/, '-$1').replace(/−/g, '-')
		return cleaned !== '' && isFinite(Number(cleaned)) ? Number(cleaned) : null
	}

	function compare(a, b) {
		var x = asNumber(a)
		var y = asNumber(b)
		if (x !== null && y !== null) return x - y
		return collator ? collator.compare(a, b) : a < b ? -1 : a > b ? 1 : 0
	}

	function wireSortable(table) {
		if (!once(table, 'sortable')) return
		each(table, 'thead th', function (th) {
			var button = th.querySelector('.ui-sort')
			if (!button) return
			if (!button.hasAttribute('type')) button.type = 'button'
			button.addEventListener('click', function () {
				var direction = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending'
				each(table, 'thead th[aria-sort]', function (other) { if (other !== th) other.removeAttribute('aria-sort') })
				th.setAttribute('aria-sort', direction)
				var column = th.cellIndex
				var body = table.tBodies[0]
				if (!body) return
				var rows = Array.prototype.slice.call(body.rows)
				rows
					.map(function (row, index) { return { row: row, index: index, value: cellValue(row, column) } })
					.sort(function (a, b) { return (direction === 'ascending' ? 1 : -1) * compare(a.value, b.value) || a.index - b.index })
					.forEach(function (item) { body.appendChild(item.row) })
				table.dispatchEvent(new CustomEvent('ui-sort', { bubbles: true, detail: { column: column, direction: direction } }))
			})
		})
	}

	// ── Modals, tooltips, notices ──────────────────────────────────────

	function onClick(event) {
		var target = event.target instanceof Element ? event.target : null
		if (!target) return
		var opener = target.closest('[data-ui-open]')
		if (opener) {
			var dialog = document.getElementById(opener.getAttribute('data-ui-open'))
			if (dialog && typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal()
			return
		}
		var closer = target.closest('[data-ui-close]')
		if (closer) {
			var owner = closer.closest('dialog')
			if (owner) owner.close(closer.getAttribute('data-ui-close') || '')
			return
		}
		if (target.tagName === 'DIALOG' && target.classList.contains('ui-modal') && target.open) {
			// A click on the backdrop lands on the dialog itself, outside its box
			var box = target.getBoundingClientRect()
			var inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
			if (!inside) target.close('')
			return
		}
		var dismiss = target.closest('.ui-notice-close')
		if (dismiss) {
			var notice = dismiss.closest('.ui-notice, .ui-toast')
			if (notice) notice.remove()
		}
	}

	function onKeydown(event) {
		if (event.key !== 'Escape') return
		var active = document.activeElement
		var tip = active && active.closest ? active.closest('.ui-tooltip') : null
		var hovered = document.querySelectorAll('.ui-tooltip:hover')
		var tips = Array.prototype.slice.call(hovered)
		if (tip) tips.push(tip)
		tips.forEach(function (each) { each.setAttribute('data-dismissed', '') })
	}

	function clearDismissed(event) {
		var tip = event.target instanceof Element ? event.target.closest('.ui-tooltip') : null
		if (tip && !tip.contains(event.relatedTarget)) tip.removeAttribute('data-dismissed')
	}

	// ── Toasts ─────────────────────────────────────────────────────────

	function region() {
		var found = document.querySelector('.ui-toasts:not(.ui-toasts--inline)')
		if (found) return found
		var made = document.createElement('div')
		made.className = 'ui-toasts'
		made.setAttribute('role', 'status')
		made.setAttribute('aria-live', 'polite')
		;(document.body || document.documentElement).appendChild(made)
		return made
	}

	function toast(message, options) {
		var settings = options || {}
		var item = document.createElement('div')
		item.className = 'ui-toast'
		if (settings.tone) item.setAttribute('data-tone', settings.tone)
		var text = document.createElement('div')
		text.className = 'ui-notice-body'
		text.textContent = String(message)
		var close = document.createElement('button')
		close.type = 'button'
		close.className = 'ui-notice-close'
		close.setAttribute('aria-label', 'Dismiss')
		close.textContent = '×'
		item.appendChild(text)
		item.appendChild(close)
		region().appendChild(item)
		var timeout = settings.timeout === undefined ? 5000 : settings.timeout
		if (timeout > 0) setTimeout(function () { item.remove() }, timeout)
		return item
	}

	// ── Start ──────────────────────────────────────────────────────────

	function init(root) {
		var scope = root || document
		each(scope, '.ui-tabs', wireTabs)
		each(scope, '.ui-segmented', wireSegmented)
		each(scope, '.ui-table--sortable', wireSortable)
	}

	var started = false
	function start() {
		init(document)
		if (started) return
		started = true
		document.addEventListener('click', onClick)
		document.addEventListener('keydown', onKeydown)
		document.addEventListener('mouseout', clearDismissed)
		document.addEventListener('focusout', clearDismissed)
	}

	window.uiKit = Object.freeze({ init: init, toast: toast, version: '1.0.0' })
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
	else start()
})()
