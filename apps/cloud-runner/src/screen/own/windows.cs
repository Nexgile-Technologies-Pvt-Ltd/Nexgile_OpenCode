// MCH-11: the screen of a company's Windows for ./hands.ts, which compiles this file with packages/shared/src/computer-use/win32-helper.ts (the other half of
// the class, with the windows, the mouse and the keys) by the compiler of the .NET Framework. So it has to stay C# 5.
//
// One line comes in for each request: its number, its name and its words, with tabs between them. One line of JSON goes out, {"id", …}, and then as many bytes as
// its "bytes" says. It ends with its input.

public static partial class NexgileComputerUse {
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr what, int index, StringBuilder into, int bytes, out int needed);
  [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CURSORINFO info);
  [DllImport("user32.dll")] static extern bool GetIconInfo(IntPtr icon, out ICONINFO info);
  [DllImport("user32.dll")] static extern bool DrawIcon(IntPtr dc, int x, int y, IntPtr icon);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr what);
  [DllImport("msvcrt.dll", CallingConvention = CallingConvention.Cdecl)] static extern int memcmp(byte[] a, byte[] b, UIntPtr count);
  [StructLayout(LayoutKind.Sequential)] struct CURSORINFO { public int cbSize, flags; public IntPtr hCursor; public POINT at; }
  [StructLayout(LayoutKind.Sequential)] struct ICONINFO { public bool isIcon; public int x, y; public IntPtr mask, colour; }

  static byte[] now, before;
  static int width, height;

  /** Why nobody can use the screen here; "": somebody can. */
  static string Why() {
    // services have no screen
    if (Process.GetCurrentProcess().SessionId == 0) return "nobody";
    var desktop = OpenInputDesktop(0, false, 1);
    if (desktop == IntPtr.Zero) return "locked";
    try {
      var name = new StringBuilder(64); int needed;
      return GetUserObjectInformation(desktop, 2, name, 128, out needed) && name.ToString() == "Default" ? "" : "locked";
    } finally { CloseDesktop(desktop); }
  }

  static bool Picture(bool onlyChanged) {
    int w = GetSystemMetrics(0), h = GetSystemMetrics(1);
    using (var picture = new Bitmap(w, h, PixelFormat.Format32bppRgb)) {
      using (var g = Graphics.FromImage(picture)) {
        g.CopyFromScreen(0, 0, 0, 0, new Size(w, h));
        var cursor = new CURSORINFO(); cursor.cbSize = Marshal.SizeOf(typeof(CURSORINFO));
        ICONINFO icon;
        if (GetCursorInfo(ref cursor) && cursor.flags == 1 && GetIconInfo(cursor.hCursor, out icon)) {
          var dc = g.GetHdc();
          DrawIcon(dc, cursor.at.X - icon.x, cursor.at.Y - icon.y, cursor.hCursor);
          g.ReleaseHdc(dc);
          DeleteObject(icon.mask); DeleteObject(icon.colour);
        }
      }
      if (now == null || now.Length != w * h * 4) { now = new byte[w * h * 4]; before = new byte[w * h * 4]; onlyChanged = false; }
      var data = picture.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
      Marshal.Copy(data.Scan0, now, 0, now.Length);
      picture.UnlockBits(data);
    }
    bool isSame = onlyChanged && w == width && h == height && memcmp(now, before, new UIntPtr((uint)now.Length)) == 0;
    width = w; height = h;
    var last = before; before = now; now = last;
    return !isSame;
  }

  static string Do(string[] ask, out byte[] bytes) {
    bytes = null;
    switch (ask[1]) {
      case "why": return "\"why\":\"" + Why() + "\",\"width\":" + GetSystemMetrics(0) + ",\"height\":" + GetSystemMetrics(1);
      case "picture":
        if (Picture(ask[2] == "changed")) bytes = before;
        return "\"width\":" + width + ",\"height\":" + height + ",\"bytes\":" + (bytes == null ? 0 : bytes.Length);
      case "windows": return "\"windows\":" + Windows(true);
      case "activate": Focus(long.Parse(ask[2])); return "";
      case "pointer": return "\"pointer\":" + Pointer();
      case "move": Move(int.Parse(ask[2]), int.Parse(ask[3])); return "";
      case "button": {
        string button = ask[2]; bool down = ask[3] == "down";
        Mouse(button == "right" ? (down ? 0x8u : 0x10u) : button == "middle" ? (down ? 0x20u : 0x40u) : (down ? 0x2u : 0x4u), 0);
        return "";
      }
      case "wheel":
        if (ask[2] != "0") Mouse(0x1000u, int.Parse(ask[2]));
        if (ask[3] != "0") Mouse(0x800u, -int.Parse(ask[3]));
        return "";
      case "key": Key(ushort.Parse(ask[2]), ask[3] != "down"); return "";
      case "text": TypeText(ask[2], 0); return "";
      case "copied": {
        string text = System.Windows.Forms.Clipboard.ContainsText() ? System.Windows.Forms.Clipboard.GetText() : "";
        return "\"text\":\"" + Convert.ToBase64String(Encoding.UTF8.GetBytes(text)) + "\"";
      }
      default: throw new ArgumentException("unknown");
    }
  }

  [STAThread]
  public static int Main() {
    SetProcessDPIAware();
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    var output = Console.OpenStandardOutput();
    for (string line = input.ReadLine(); line != null; line = input.ReadLine()) {
      var ask = line.Split('\t');
      byte[] bytes = null; string said;
      try { said = Do(ask, out bytes); }
      catch (Exception e) { said = "\"error\":\"" + Esc(e.Message) + "\""; }
      var head = Encoding.UTF8.GetBytes("{\"id\":" + ask[0] + (said.Length > 0 ? "," + said : "") + "}\n");
      output.Write(head, 0, head.Length);
      if (bytes != null) output.Write(bytes, 0, bytes.Length);
      output.Flush();
    }
    return 0;
  }
}
