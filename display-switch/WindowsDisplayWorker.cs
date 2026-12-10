using System.Threading;
using System;
using System.Runtime.InteropServices;
public static class DisplayRead {
  public delegate bool MonitorCallback(IntPtr monitor, IntPtr dc, ref Rect rect, IntPtr data);
  [StructLayout(LayoutKind.Sequential)]
  public struct Rect { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct PhysicalMonitor {
    public IntPtr handle;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string name;
  }
  [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr rect, MonitorCallback callback, IntPtr data);
  [DllImport("dxva2.dll")] public static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr monitor, out uint count);
  [DllImport("dxva2.dll")] public static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr monitor, uint count, [Out] PhysicalMonitor[] monitors);
  [DllImport("dxva2.dll", SetLastError=true)] public static extern bool GetVCPFeatureAndVCPFeatureReply(IntPtr monitor, byte code, IntPtr type, out uint current, out uint max);
  [DllImport("dxva2.dll")] public static extern bool DestroyPhysicalMonitors(uint count, PhysicalMonitor[] monitors);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static bool RedmiIsReceiving() {
    bool found = false;
    SetProcessDPIAware();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr monitor, IntPtr dc, ref Rect rect, IntPtr data) => {
      uint count;
      if (!GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, out count) || count == 0) return true;
      var monitors = new PhysicalMonitor[count];
      if (!GetPhysicalMonitorsFromHMONITOR(monitor, count, monitors)) return true;
      try {
        foreach (var item in monitors) {
          uint current, max;
          bool ok = GetVCPFeatureAndVCPFeatureReply(item.handle, 0x60, IntPtr.Zero, out current, out max);
          if (ok && current == 15 && rect.right-rect.left == 3440) found = true;
        }
      } finally { DestroyPhysicalMonitors(count, monitors); }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}


public static class DisplayTopologyProbe
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Adapter
    {
        public uint Low;
        public int High;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rate
    {
        public uint Numerator, Denominator;
        public override string ToString() {
            return Denominator == 0 ? "unknown" : ((double)Numerator / Denominator).ToString("0.##") + " Hz";
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Source
    {
        public Adapter AdapterId;
        public uint Id, ModeIndex, Status;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Target
    {
        public Adapter AdapterId;
        public uint Id, ModeIndex;
        public int Technology, Rotation, Scaling;
        public Rate Refresh;
        public int Scanline, Available;
        public uint Status;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DisplayPath
    {
        public Source Source;
        public Target Target;
        public uint Flags;
    }

    [StructLayout(LayoutKind.Explicit, Size=64)]
    private struct Mode
    {
        [FieldOffset(0)] public uint Type;
        [FieldOffset(4)] public uint Id;
        [FieldOffset(8)] public Adapter AdapterId;
        [FieldOffset(16)] public uint SourceWidth;
        [FieldOffset(20)] public uint SourceHeight;
        [FieldOffset(28)] public int SourceX;
        [FieldOffset(32)] public int SourceY;
        [FieldOffset(32)] public Rate TargetRefresh;
        [FieldOffset(40)] public uint SignalWidth;
        [FieldOffset(44)] public uint SignalHeight;
    }

    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct TargetName
    {
        public int Type;
        public uint Size;
        public Adapter AdapterId;
        public uint Id;
        public uint Flags;
        public int Technology;
        public ushort Vendor, Product;
        public uint Instance;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DevicePath;
    }

    [DllImport("user32.dll")] private static extern int GetDisplayConfigBufferSizes(uint flags, out uint pathCount, out uint modeCount);
    [DllImport("user32.dll")] private static extern int QueryDisplayConfig(uint flags, ref uint pathCount, [Out] DisplayPath[] paths, ref uint modeCount, [Out] Mode[] modes, IntPtr topology);
    [DllImport("user32.dll")] private static extern int DisplayConfigGetDeviceInfo(ref TargetName target);
    [DllImport("user32.dll")] private static extern int SetDisplayConfig(uint pathCount, [In] DisplayPath[] paths, uint modeCount, [In] Mode[] modes, uint flags);

    private const uint ActivePaths = 2, Supplied = 0x20, Validate = 0x40, Apply = 0x80, Extend = 4;

    private static void Read(out DisplayPath[] paths, out Mode[] modes)
    {
        for (int retry = 0; retry < 4; retry++)
        {
            uint pathCount, modeCount;
            int status = GetDisplayConfigBufferSizes(ActivePaths, out pathCount, out modeCount);
            if (status != 0) throw new System.ComponentModel.Win32Exception(status);
            paths = new DisplayPath[pathCount];
            modes = new Mode[modeCount];
            status = QueryDisplayConfig(ActivePaths, ref pathCount, paths, ref modeCount, modes, IntPtr.Zero);
            if (status == 122) continue;
            if (status != 0) throw new System.ComponentModel.Win32Exception(status);
            Array.Resize(ref paths, (int)pathCount);
            Array.Resize(ref modes, (int)modeCount);
            return;
        }
        throw new InvalidOperationException("Display configuration changed during queries.");
    }

    private static string Name(Target target)
    {
        var info = new TargetName { Type=2, Size=(uint)Marshal.SizeOf(typeof(TargetName)), AdapterId=target.AdapterId, Id=target.Id };
        int status = DisplayConfigGetDeviceInfo(ref info);
        if (status != 0) throw new System.ComponentModel.Win32Exception(status);
        return info.Name;
    }

    private static DisplayPath[] initial, clonePaths;
    private static Mode[] initialModes;

    public static void Initialize()
    {
        Read(out initial, out initialModes);
        int redIndex = Array.FindIndex(initial, path => Name(path.Target) == "Mi monitor");
        int letvIndex = Array.FindIndex(initial, path => Name(path.Target) == "LS2718UN");
        if (initial.Length != 2 || redIndex < 0 || letvIndex < 0)
            throw new InvalidOperationException("Expected the Letv and Redmi displays.");
        if (initial[redIndex].Source.Id == initial[letvIndex].Source.Id) {
            int status = SetDisplayConfig(0, null, 0, null, Extend | Validate);
            if (status == 0) status = SetDisplayConfig(0, null, 0, null, Extend | Apply);
            if (status != 0) throw new System.ComponentModel.Win32Exception(status);
            Read(out initial, out initialModes);
            redIndex = Array.FindIndex(initial, path => Name(path.Target) == "Mi monitor");
            letvIndex = Array.FindIndex(initial, path => Name(path.Target) == "LS2718UN");
            if (initial.Length != 2 || redIndex < 0 || letvIndex < 0 ||
                initial[redIndex].Source.Id == initial[letvIndex].Source.Id)
                throw new InvalidOperationException("Could not recover the saved extended layout.");
        }
        clonePaths = (DisplayPath[]) initial.Clone();
        clonePaths[letvIndex].Source = initial[redIndex].Source;
        clonePaths[letvIndex].Target.Scaling = 4;
        Configure(initial, Validate);
        Configure(clonePaths, Validate);
    }

    private static void Configure(DisplayPath[] paths, uint operation)
    {
        int status = SetDisplayConfig((uint) paths.Length, paths, (uint) initialModes.Length, initialModes, Supplied | operation);
        if (status != 0) throw new System.ComponentModel.Win32Exception(status);
    }

    public static void ApplyLayout(bool clone)
    {
        Configure(clone ? clonePaths : initial, Apply);
        Thread.Sleep(500);
        DisplayPath[] active;
        Mode[] modes;
        Read(out active, out modes);
        int red = Array.FindIndex(active, path => Name(path.Target) == "Mi monitor");
        int letv = Array.FindIndex(active, path => Name(path.Target) == "LS2718UN");
        if (active.Length != 2 || red < 0 || letv < 0 ||
            (active[red].Source.Id == active[letv].Source.Id) != clone)
            throw new InvalidOperationException("The requested Windows layout could not be verified.");
    }

    public static void Restore()
    {
        try { ApplyLayout(false); }
        catch {
            int status = SetDisplayConfig(0, null, 0, null, Extend | Apply);
            if (status != 0) throw;

        }
    }
}


internal static class DisplaySwitchWorker
{
    public static void Main()
    {
        bool enabled = false;
        bool mirrored = false;
        try {
            string request;
            while ((request = Console.ReadLine()) != null) {
                try {
                    if (request == "sample") {
                        Console.WriteLine(DisplayRead.RedmiIsReceiving() ? "windows" : "unknown");
                    } else if (request == "mirror" || request == "extend") {
                        if (!enabled) {
                            DisplayTopologyProbe.Initialize();
                            enabled = true;
                        }
                        bool next = request == "mirror";
                        if (next != mirrored) {
                            try { DisplayTopologyProbe.ApplyLayout(next); }
                            catch { DisplayTopologyProbe.Restore(); mirrored = false; throw; }
                            mirrored = next;
                        }
                        Console.WriteLine("ok");
                    } else {
                        Console.WriteLine("error");
                    }
                } catch (Exception error) {
                    Console.Error.WriteLine(error.Message);
                    Console.WriteLine("error");
                }
            }
        } finally {
            if (mirrored) DisplayTopologyProbe.Restore();
        }
    }
}