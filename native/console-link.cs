// Shares a console window that is already open (Windows only).
//
// CookSesh starts this with the ID of a process in that console. It joins the
// console the way any program started there would, reads the text on screen many
// times a second and passes on what changed, and enters what guests type. The
// programs in the window are not touched, restarted or slowed down.
//
//   console-link.exe <pipe> <secret> <pid>   talk to CookSesh over that pipe
//   console-link.exe --parents               print "pid parent" for every process
//
// Lines to CookSesh: "h secret", "s cols rows", "o base64 terminal output", "x reason"
// Lines from it:     "i base64 typed text", "q"
// Built by scripts/setup.js with the C# compiler that is part of Windows.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class ConsoleLink {
  [StructLayout(LayoutKind.Sequential)] struct Coord { public short X, Y; public Coord(int x, int y) { X = (short)x; Y = (short)y; } }
  [StructLayout(LayoutKind.Sequential)] struct Rect { public short Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct BufferInfo { public Coord Size, Cursor; public ushort Attributes; public Rect Window; public Coord Max; }
  [StructLayout(LayoutKind.Sequential)] struct CursorInfo { public uint Size; public int Visible; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Cell { public char Char; public ushort Attributes; }
  [StructLayout(LayoutKind.Explicit)] struct InputRecord {
    [FieldOffset(0)] public ushort Type; [FieldOffset(4)] public int Down; [FieldOffset(8)] public ushort Repeat; [FieldOffset(10)] public ushort Key;
    [FieldOffset(12)] public ushort Scan; [FieldOffset(14)] public ushort Char; [FieldOffset(16)] public uint Modifiers;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct ProcessEntry {
    public uint Size, Usage, Id; public IntPtr Heap; public uint Module, Threads, Parent; public int Priority; public uint Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Exe;
  }
  const string K = "kernel32.dll";
  [DllImport(K, SetLastError = true)] static extern bool AttachConsole(uint pid);
  [DllImport(K)] static extern bool FreeConsole();
  [DllImport(K)] static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
  [DllImport(K, SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr security, uint how, uint flags, IntPtr template);
  [DllImport(K)] static extern bool CloseHandle(IntPtr h);
  [DllImport(K, SetLastError = true)] static extern bool GetConsoleScreenBufferInfo(IntPtr h, out BufferInfo info);
  [DllImport(K)] static extern bool GetConsoleCursorInfo(IntPtr h, out CursorInfo info);
  [DllImport(K)] static extern bool GetConsoleMode(IntPtr h, out uint mode);
  [DllImport(K, SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ReadConsoleOutput(IntPtr h, [Out] Cell[] cells, Coord size, Coord at, ref Rect region);
  [DllImport(K, SetLastError = true, CharSet = CharSet.Unicode)] static extern bool WriteConsoleInput(IntPtr h, InputRecord[] records, uint count, out uint written);
  [DllImport(K)] static extern uint GetConsoleProcessList(uint[] ids, uint count);
  [DllImport(K)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport(K, CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr h, ref ProcessEntry e);
  [DllImport(K, CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr h, ref ProcessEntry e);

  static readonly IntPtr Bad = new IntPtr(-1);
  static StreamWriter writer;
  static readonly BlockingCollection<string> typed = new BlockingCollection<string>();
  static volatile bool stop;

  static int Main(string[] args) {
    if (args.Length == 1 && args[0] == "--parents") { Parents(); return 0; }
    if (args.Length != 3) return 2;
    using (var pipe = new NamedPipeClientStream(".", args[0], PipeDirection.InOut, PipeOptions.Asynchronous)) {
      try { pipe.Connect(5000); } catch { return 3; }
      writer = new StreamWriter(pipe, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
      Say("h " + args[1]);
      SetConsoleCtrlHandler(IntPtr.Zero, true); // Ctrl+C in that window is not meant for us
      if (!AttachConsole(uint.Parse(args[2]))) { Say(Marshal.GetLastWin32Error() == 5 ? "x denied" : "x gone"); Drain(pipe); return 4; }
      var reader = new Thread(() => {
        try {
          var lines = new StreamReader(pipe, Encoding.UTF8);
          string line;
          while ((line = lines.ReadLine()) != null && line != "q") if (line.StartsWith("i ")) typed.Add(Encoding.UTF8.GetString(Convert.FromBase64String(line.Substring(2))));
        } catch { }
        stop = true;
        typed.CompleteAdding();
      }) { IsBackground = true };
      reader.Start();
      new Thread(TypeLoop) { IsBackground = true }.Start();
      string why = "closed";
      try { Watch(); } catch (IOException) { } catch (Exception e) { why = "failed " + e.Message.Replace('\n', ' '); }
      FreeConsole();
      try { Say("x " + why); Drain(pipe); } catch { }
    }
    return 0;
  }
  static void Drain(NamedPipeClientStream pipe) { try { pipe.WaitForPipeDrain(); } catch { } }
  static void Say(string line) { lock (writer) writer.WriteLine(line); }
  static void Output(StringBuilder s) { if (s.Length > 0) Say("o " + Convert.ToBase64String(Encoding.UTF8.GetBytes(s.ToString()))); }

  static void Parents() {
    var snap = CreateToolhelp32Snapshot(2, 0);
    var e = new ProcessEntry { Size = (uint)Marshal.SizeOf(typeof(ProcessEntry)) };
    var text = new StringBuilder();
    for (bool ok = Process32FirstW(snap, ref e); ok; ok = Process32NextW(snap, ref e)) text.Append(e.Id).Append(' ').Append(e.Parent).Append('\n');
    CloseHandle(snap);
    using (var o = Console.OpenStandardOutput()) { var b = Encoding.ASCII.GetBytes(text.ToString()); o.Write(b, 0, b.Length); }
  }

  // ---------- reading the screen ----------

  static IntPtr Open(string name) { return CreateFile(name, 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); }

  static Cell[][] Read(IntPtr screen, int left, int top, int cols, int rows) {
    var all = new Cell[rows][];
    for (int y = 0; y < rows; y += 16) { // in slices: older Windows can't pass a whole big screen at once
      int n = Math.Min(16, rows - y);
      var part = new Cell[n * cols];
      var region = new Rect { Left = (short)left, Top = (short)(top + y), Right = (short)(left + cols - 1), Bottom = (short)(top + y + n - 1) };
      if (!ReadConsoleOutput(screen, part, new Coord(cols, n), new Coord(0, 0), ref region)) return null;
      for (int i = 0; i < n; i++) { all[y + i] = new Cell[cols]; Array.Copy(part, i * cols, all[y + i], 0, cols); }
    }
    return all;
  }

  const int Lead = 0x100, Trail = 0x200, Looks = 0xC0FF;
  static bool Same(Cell[] a, Cell[] b) {
    if (a.Length != b.Length) return false;
    for (int i = 0; i < a.Length; i++) if (a[i].Char != b[i].Char || a[i].Attributes != b[i].Attributes) return false;
    return true;
  }
  static bool Blank(Cell[] row) { foreach (var c in row) if (c.Char != ' ' && c.Char != '\0') return false; return true; }

  // One row as terminal output. Consoles keep colours as blue-green-red bits.
  static void Row(StringBuilder s, Cell[] row, ushort plain) {
    int end = row.Length;
    while (end > 0 && (row[end - 1].Char == ' ' || row[end - 1].Char == '\0') && (row[end - 1].Attributes & 0xC0F0) == (plain & 0xF0)) end--;
    int now = -1;
    for (int i = 0; i < end; i++) {
      var c = row[i];
      if ((c.Attributes & Trail) != 0) continue; // the right half of a wide letter
      int looks = c.Attributes & Looks;
      if (looks != now) {
        now = looks;
        s.Append("\x1b[0");
        int fg = looks & 15, bg = (looks >> 4) & 15;
        if (fg != (plain & 15)) s.Append(';').Append(Color(fg, 30, 90));
        if (bg != ((plain >> 4) & 15)) s.Append(';').Append(Color(bg, 40, 100));
        if ((looks & 0x8000) != 0) s.Append(";4");
        if ((looks & 0x4000) != 0) s.Append(";7");
        s.Append('m');
      }
      s.Append(c.Char < ' ' || c.Char == 0x7f ? ' ' : c.Char);
    }
    s.Append("\x1b[0m");
    if (end < row.Length) s.Append("\x1b[K");
  }
  static int Color(int c, int dim, int bright) { return ((c & 8) != 0 ? bright : dim) + ((c & 4) >> 2 | (c & 2) | (c & 1) << 2); }

  static void Watch() {
    IntPtr screen = Open("CONOUT$");
    Cell[][] was = null;
    int cols = 0, rows = 0, top = 0, cx = -1, cy = -1, visible = -1, quiet = 0, round = 0;
    var ids = new uint[64];
    while (!stop) {
      if (++round % 15 == 0) {
        uint n = GetConsoleProcessList(ids, 64);
        if (n <= 1) return; // everyone else is gone: let the window close
        var again = Open("CONOUT$"); // a program may have switched to another screen
        if (again != Bad) { CloseHandle(screen); screen = again; }
      }
      BufferInfo info;
      if (!GetConsoleScreenBufferInfo(screen, out info)) return;
      int w = info.Window.Right - info.Window.Left + 1, h = info.Window.Bottom - info.Window.Top + 1, at = info.Window.Top;
      // Scrolling back in the window moves only the owner's view. Guests stay where the text is being written.
      if (was != null && h == rows && at < top && info.Cursor.Y > info.Window.Bottom && top + h <= info.Size.Y) at = top;
      var now = Read(screen, info.Window.Left, at, w, h);
      if (now == null) { Thread.Sleep(60); continue; }
      CursorInfo cursor;
      if (!GetConsoleCursorInfo(screen, out cursor)) cursor.Visible = 1;
      var s = new StringBuilder();
      if (was == null || w != cols || h != rows) {
        Say("s " + w + " " + h);
        if (was == null && at > 0) { // what has already scrolled out of view
          int back = Math.Min(at, 800);
          for (int y = at - back; y < at; y += 200) {
            int n = Math.Min(200, at - y);
            var old = Read(screen, info.Window.Left, y, w, n);
            if (old != null) foreach (var row in old) { Row(s, row, info.Attributes); s.Append("\r\n"); }
          }
          s.Append('\n', h - 1);
        }
        cols = w; rows = h; was = null; cx = -1;
      } else if (at != top || !Same(now[0], was[0])) {
        int moved = at > top ? Math.Min(at - top, h - 1) : at == top ? Scrolled(was, now) : 0;
        if (moved > 0) {
          s.Append("\x1b[0m\x1b[").Append(h).Append(";1H").Append('\n', moved);
          var shifted = new Cell[h][];
          for (int y = 0; y < h; y++) shifted[y] = y + moved < h ? was[y + moved] : new Cell[0];
          was = shifted;
        }
      }
      top = at;
      for (int y = 0; y < h; y++) {
        if (was != null && Same(was[y], now[y])) continue;
        s.Append("\x1b[").Append(y + 1).Append(";1H");
        Row(s, now[y], info.Attributes);
      }
      int x = Math.Max(0, Math.Min(w - 1, info.Cursor.X - info.Window.Left)), yy = Math.Max(0, Math.Min(h - 1, info.Cursor.Y - at));
      if (s.Length > 0 || x != cx || yy != cy) s.Append("\x1b[").Append(yy + 1).Append(';').Append(x + 1).Append('H');
      if (cursor.Visible != visible) { visible = cursor.Visible; s.Append(visible != 0 ? "\x1b[?25h" : "\x1b[?25l"); }
      cx = x; cy = yy; was = now;
      if (s.Length > 0) { quiet = 0; Output(s); } else quiet++;
      Thread.Sleep(quiet > 40 ? 70 : 33);
    }
  }

  // How far the text moved up since the last look, or 0.
  static int Scrolled(Cell[][] was, Cell[][] now) {
    int h = now.Length;
    for (int k = 1; k < h - 2; k++) {
      int same = 0, y = 0;
      for (; y + k < h && Same(now[y], was[y + k]); y++) if (!Blank(now[y])) same++;
      if (same >= 3 && y >= (h - k) / 3) return k;
    }
    return 0;
  }

  // ---------- typing ----------

  static void TypeLoop() {
    foreach (var text in typed.GetConsumingEnumerable()) {
      IntPtr input = Open("CONIN$");
      if (input == Bad) continue;
      uint mode;
      GetConsoleMode(input, out mode);
      bool vt = (mode & 0x200) != 0; // the program reads key codes as text itself
      var keys = new List<InputRecord>();
      for (int i = 0; i < text.Length; i++) {
        int used;
        ushort key;
        uint mods;
        if (!vt && text[i] == '\x1b' && Special(text, i, out used, out key, out mods)) { Press(keys, key, '\0', mods | 0x100); i += used - 1; continue; }
        char c = text[i];
        if (c == '\r' || c == '\n' && !vt) Press(keys, 13, '\r', 0);
        else if (c == '\t') Press(keys, 9, c, 0);
        else if (c == '\x1b' && text.Length == 1) Press(keys, 27, c, 0);
        else if (c == '\x7f' && !vt) Press(keys, 8, '\b', 0);
        else if (c >= 1 && c <= 26 && text.Length == 1) Press(keys, (ushort)(c + 64), c, 8);
        else Press(keys, 0, c, 0);
      }
      for (int at = 0; at < keys.Count; at += 512) {
        var part = keys.GetRange(at, Math.Min(512, keys.Count - at)).ToArray();
        uint n;
        WriteConsoleInput(input, part, (uint)part.Length, out n);
      }
      CloseHandle(input);
    }
  }
  static void Press(List<InputRecord> keys, ushort key, char c, uint mods) {
    keys.Add(new InputRecord { Type = 1, Down = 1, Repeat = 1, Key = key, Char = c, Modifiers = mods });
    keys.Add(new InputRecord { Type = 1, Down = 0, Repeat = 1, Key = key, Char = c, Modifiers = mods });
  }
  static bool Special(string s, int i, out int used, out ushort key, out uint mods) {
    used = 3; key = 0; mods = 0;
    if (i + 2 >= s.Length || (s[i + 1] != '[' && s[i + 1] != 'O')) return false;
    switch (s[i + 2]) {
      case 'A': key = 38; break;
      case 'B': key = 40; break;
      case 'C': key = 39; break;
      case 'D': key = 37; break;
      case 'H': key = 36; break;
      case 'F': key = 35; break;
      case 'Z': key = 9; mods = 16; break;
      case '3': key = 46; used = 4; break;
      case '5': key = 33; used = 4; break;
      case '6': key = 34; used = 4; break;
      default: return false;
    }
    return used == 3 || (i + 3 < s.Length && s[i + 3] == '~');
  }
}
