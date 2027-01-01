/** JavaScript for Automation that lists the windows of macOS front to back, as JSON: for the desktop app's computer use and for the Screen of a workspace on a company's Mac. */
export const LIST_WINDOWS_JXA = `
ObjC.import('CoreGraphics');
ObjC.import('AppKit');
var front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
var frontPid = front ? front.processIdentifier : -1;
var list = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(1 | 16 /* OnScreenOnly | ExcludeDesktopElements */, 0)) || [];
var out = []; var focusedSet = false;
for (var i = 0; i < list.length; i++) {
  var w = list[i];
  if (w.kCGWindowLayer !== 0) continue;
  var b = w.kCGWindowBounds || {};
  var focused = !focusedSet && w.kCGWindowOwnerPID === frontPid;
  if (focused) focusedSet = true;
  out.push({ id: String(w.kCGWindowNumber), app: w.kCGWindowOwnerName || '', title: w.kCGWindowName || '', pid: w.kCGWindowOwnerPID,
    bounds: { x: b.X || 0, y: b.Y || 0, width: b.Width || 0, height: b.Height || 0 }, focused: focused });
}
JSON.stringify(out);
`
