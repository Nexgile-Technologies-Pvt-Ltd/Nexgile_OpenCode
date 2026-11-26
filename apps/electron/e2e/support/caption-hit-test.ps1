param([long]$WindowHandle, [string[]]$Points)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;

public static class CaptionHitTest {
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
    [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);
}
'@

$hwnd = [IntPtr]::new($WindowHandle)
$null = [CaptionHitTest]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
foreach ($pair in ($Points -split ';')) {
    $x, $y = $pair -split ','
    $point = [Drawing.Point]::new([int]$x, [int]$y)
    if (![CaptionHitTest]::ClientToScreen($hwnd, [ref]$point)) { throw 'Missing test window' }
    $coords = [IntPtr]::new(($point.Y -shl 16) -bor ($point.X -band 0xffff))
    $hit = [IntPtr]::Zero
    # WM_NCHITTEST distinguishes a normal mouse target (HTCLIENT = 1) from a title-bar drag.
    if (![CaptionHitTest]::SendMessageTimeout($hwnd, 0x84, [IntPtr]::Zero, $coords, 2, 2000, [ref]$hit).ToInt64()) {
        throw 'The test window did not respond to hit testing'
    }
    $hit.ToInt32()
}
