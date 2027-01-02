// MCH-11 (#2336): what Windows lets only a program in C# or C++ do, for nexgile-machine: be a service, and start a program as another account. nexgile-machine carries this
// text and has it compiled on the machine itself, by the compiler that every Windows brings (src/native/windows-host.ts), so that no second program has to be signed
// and brought there. C# 5, because that compiler knows no later one.
//
//   host service <program> [argument ...]        runs as a service: starts the program and ends it by closing its input
//   host account <name>                          makes the account when it is not there and gives it the password from the input
//   host start <name> <folder> <program> [...]   starts a program as the account; the first line of the input is its password, the rest is the program's own
//   host start-service <folder> <program> [...]  starts a program as the system's account LocalService, which has hardly any rights
//   host signed-in <name>                        yes, when somebody is signed in with the account
//   host give <name> <folder>                    the folder belongs to the account, the system and the administrators, and to nobody else
//   host lock <folder>                           the folder is for the system and the administrators
//   host share <folder>                          as lock, and every user may read it
//   host network <name> on <addresses> | off     on: the account reaches nothing outside of this machine, and Windows itself opens nothing for it at those addresses
//   host remove-account <name>                   answers with the folder of it that only goes with the next start of Windows, when something holds it
//
// It answers on its output, and a mistake is one line on the error output with exit code 1.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.DirectoryServices;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using Microsoft.Win32;

static class Host
{
    const string RulePrefix = "Nexgile workspaces: ";

    static int Main(string[] args)
    {
        try
        {
            string what = args.Length > 0 ? args[0] : "";
            switch (what)
            {
                case "service": ServiceBase.Run(new MachineService(Rest(args, 1))); return 0;
                case "account": Account(args[1], ReadLine()); return 0;
                case "account-there": Console.Out.WriteLine(IsThere(args[1]) ? "yes" : "no"); return 0;
                case "start": return Starter.Start(args[1], ReadLine(), args[2], Rest(args, 3));
                case "start-service": return Starter.Start(null, null, args[1], Rest(args, 2));
                case "signed-in": Console.Out.WriteLine(Starter.SessionOf(args[1]) >= 0 ? "yes" : "no"); return 0;
                case "give": Give(args[2], SidOf(args[1]), FileSystemRights.FullControl); return 0;
                case "lock": MustKeepRights(args[1]); Give(args[1], null, FileSystemRights.Read); return 0;
                case "lock-file": LockFile(args[1]); return 0;
                case "share": Give(args[1], new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null), FileSystemRights.ReadAndExecute); return 0;
                case "network": Network(args[1], args[2] == "on" ? args[3] : null); return 0;
                case "remove-account": RemoveAccount(args[1]); return 0;
                default: Console.Error.WriteLine("unknown work"); return 2;
            }
        }
        catch (Exception err)
        {
            Exception inner = err.InnerException ?? err;
            Console.Error.WriteLine(inner.Message.Replace("\r", " ").Replace("\n", " ").Trim());
            return 1;
        }
    }

    static string[] Rest(string[] args, int from)
    {
        string[] rest = new string[args.Length - from];
        Array.Copy(args, from, rest, 0, rest.Length);
        return rest;
    }

    // One byte after the other: what follows the line is the program's that is started, which reads the same input.
    static string ReadLine()
    {
        Stream input = Console.OpenStandardInput(1);
        List<byte> line = new List<byte>();
        byte[] one = new byte[1];
        while (input.Read(one, 0, 1) == 1 && one[0] != (byte)'\n') if (one[0] != (byte)'\r') line.Add(one[0]);
        return Encoding.UTF8.GetString(line.ToArray());
    }

    internal static SecurityIdentifier SidOf(string name)
    {
        return (SecurityIdentifier)new NTAccount(Environment.MachineName, name).Translate(typeof(SecurityIdentifier));
    }

    static DirectoryEntry Computer() { return new DirectoryEntry("WinNT://" + Environment.MachineName + ",computer"); }

    static DirectoryEntry Find(DirectoryEntry computer, string name)
    {
        try { return computer.Children.Find(name, "user"); }
        catch (COMException err)
        {
            // NERR_UserNotFound
            if (err.ErrorCode == unchecked((int)0x800708AD)) return null;
            throw;
        }
    }

    static string GroupName(WellKnownSidType type)
    {
        string full = new SecurityIdentifier(type, null).Translate(typeof(NTAccount)).Value;
        return full.Substring(full.IndexOf('\\') + 1);
    }

    static void Account(string name, string password)
    {
        if (password.Length < 20) throw new Exception("no password was given");
        using (DirectoryEntry computer = Computer())
        {
            DirectoryEntry user = Find(computer, name);
            bool isNew = user == null;
            if (isNew) user = computer.Children.Add(name, "user");
            user.Invoke("SetPassword", new object[] { password });
            if (isNew)
            {
                user.Invoke("Put", new object[] { "FullName", "Nexgile workspaces" });
                user.Invoke("Put", new object[] { "Description", "Workspaces of Nexgile run with this account on this machine." });
            }
            user.CommitChanges();
            // the password neither ends nor is changed by the account; no script, not locked, not switched off
            user.Properties["UserFlags"].Value = 0x200 | 0x10000 | 0x40;
            user.CommitChanges();
            if (isNew)
            {
                using (DirectoryEntry users = computer.Children.Find(GroupName(WellKnownSidType.BuiltinUsersSid), "group")) users.Invoke("Add", new object[] { user.Path });
            }
            user.Dispose();
            MustBeNoAdministrator(computer, name);
        }
    }

    // Another program of ours may work with the account at this moment: its password stays.
    static bool IsThere(string name)
    {
        using (DirectoryEntry computer = Computer())
        {
            DirectoryEntry user = Find(computer, name);
            if (user == null) return false;
            user.Dispose();
            MustBeNoAdministrator(computer, name);
            return true;
        }
    }

    static void MustBeNoAdministrator(DirectoryEntry computer, string name)
    {
        SecurityIdentifier sid = SidOf(name);
        using (DirectoryEntry admins = computer.Children.Find(GroupName(WellKnownSidType.BuiltinAdministratorsSid), "group"))
        {
            foreach (object member in (System.Collections.IEnumerable)admins.Invoke("Members"))
            {
                using (DirectoryEntry entry = new DirectoryEntry(member))
                {
                    if (new SecurityIdentifier((byte[])entry.Properties["objectSid"].Value, 0) == sid) throw new Exception("The account \"" + name + "\" is one of the administrators of this machine. Workspaces do not run as such an account: take it out of that group.");
                }
            }
        }
    }

    static void RemoveAccount(string name)
    {
        Network(name, null);
        using (DirectoryEntry computer = Computer())
        {
            DirectoryEntry user = Find(computer, name);
            if (user == null) return;
            string sid = SidOf(name).Value;
            string home = HomeOf(sid);
            computer.Children.Remove(user);
            // Its profile. A file of it may be held open for a moment; and where a program of ours was killed, nobody gave back the part of the registry that
            // Windows loaded from it.
            string said = "";
            int error = 0;
            for (int tries = 0; tries < 20; tries++)
            {
                said = LetGoOfRegistry(sid);
                if (Native.DeleteProfile(sid, null, null)) break;
                error = Marshal.GetLastWin32Error();
                if (error == 2) break;
                Thread.Sleep(500);
            }
            if (home == null || !Directory.Exists(home)) return;
            // What is still held goes when Windows starts again, as with every program that is taken off
            string by = HoldersOf(home);
            GoesAtNextStart(home);
            Registry.LocalMachine.DeleteSubKeyTree(Profiles + sid, false);
            if (Directory.Exists(home)) Console.Out.WriteLine(home + " (" + error + (by.Length > 0 ? ", " + by : "") + (said.Length > 0 ? ", " + said : "") + ")");
        }
    }

    // Everything that can go goes at once, and the rest with the next start of Windows. A link goes, and not what it leads to.
    static void GoesAtNextStart(string path)
    {
        FileAttributes about;
        try { about = File.GetAttributes(path); } catch (Exception) { return; }
        bool isFolder = (about & FileAttributes.Directory) != 0;
        if (isFolder && (about & FileAttributes.ReparsePoint) == 0)
        {
            string[] inside = new string[0];
            try { inside = Directory.GetFileSystemEntries(path); } catch (UnauthorizedAccessException) { }
            foreach (string one in inside) GoesAtNextStart(one);
        }
        try
        {
            if ((about & FileAttributes.ReadOnly) != 0) File.SetAttributes(path, about & ~FileAttributes.ReadOnly);
            if (isFolder) Directory.Delete(path, false); else File.Delete(path);
            return;
        }
        catch (Exception) { }
        if (!Native.MoveFileEx(path, null, 4)) throw new Win32Exception(Marshal.GetLastWin32Error(), "The account is gone, and its folder " + path + " is still there. Delete it after the next start of this Windows.");
    }

    // The programs that have a file below this folder open, as Windows names them to an installer. Empty: it does not know.
    static string HoldersOf(string folder)
    {
        List<string> files = new List<string>();
        Collect(folder, files);
        int session;
        if (files.Count == 0 || Native.RmStartSession(out session, 0, new StringBuilder(64)) != 0) return "";
        try
        {
            if (Native.RmRegisterResources(session, files.Count, files.ToArray(), 0, IntPtr.Zero, 0, IntPtr.Zero) != 0) return "";
            Native.Holder[] holders = new Native.Holder[20];
            int count = holders.Length;
            int needed, reasons;
            if (Native.RmGetList(session, out needed, ref count, holders, out reasons) != 0) return "";
            List<string> names = new List<string>();
            for (int i = 0; i < count; i++) names.Add(holders[i].Name + (string.IsNullOrEmpty(holders[i].Service) ? "" : " " + holders[i].Service) + " " + holders[i].Id);
            return string.Join(", ", names.ToArray());
        }
        finally { Native.RmEndSession(session); }
    }

    static void Collect(string folder, List<string> files)
    {
        try
        {
            files.AddRange(Directory.GetFiles(folder));
            foreach (string below in Directory.GetDirectories(folder))
                if (files.Count < 1000 && (File.GetAttributes(below) & FileAttributes.ReparsePoint) == 0) Collect(below, files);
        }
        catch (Exception) { }
    }

    const string Profiles = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList\\";

    // Null: the account never ran a program here, so it has none.
    static string HomeOf(string sid)
    {
        using (RegistryKey key = Registry.LocalMachine.OpenSubKey(Profiles + sid))
            return key == null ? null : key.GetValue("ProfileImagePath") as string;
    }

    // What Windows says when it does not let go.
    static string LetGoOfRegistry(string sid)
    {
        string said = "";
        foreach (string name in new string[] { sid + "_Classes", sid })
        {
            using (RegistryKey key = Registry.Users.OpenSubKey(name)) if (key == null) continue;
            ProcessStartInfo how = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "reg.exe"), "unload HKU\\" + name);
            how.UseShellExecute = false;
            how.CreateNoWindow = true;
            how.RedirectStandardOutput = how.RedirectStandardError = true;
            using (Process reg = Process.Start(how))
            {
                // two short lines at most, which its pipes hold
                if (!reg.WaitForExit(10000)) { reg.Kill(); said = "reg.exe did not end"; }
                else if (reg.ExitCode != 0) said = (reg.StandardError.ReadToEnd() + " " + reg.StandardOutput.ReadToEnd()).Replace("\r", " ").Replace("\n", " ").Trim();
            }
        }
        return said;
    }

    // On a disk without rights of files every user of this computer reads and changes everything.
    static void MustKeepRights(string folder)
    {
        string format = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(folder))).DriveFormat;
        if (format != "NTFS" && format != "ReFS") throw new Exception("The disk of " + folder + " has " + format + ", which keeps no rights of files. The folder has to be on one with NTFS or ReFS.");
    }

    static readonly WellKnownSidType[] Administrators = { WellKnownSidType.LocalSystemSid, WellKnownSidType.BuiltinAdministratorsSid };

    static void LockFile(string file)
    {
        FileSecurity security = new FileSecurity();
        security.SetAccessRuleProtection(true, false);
        foreach (WellKnownSidType type in Administrators)
            security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(type, null), FileSystemRights.FullControl, AccessControlType.Allow));
        File.SetAccessControl(file, security);
    }

    static void Give(string folder, SecurityIdentifier who, FileSystemRights rights)
    {
        InheritanceFlags below = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
        DirectorySecurity security = new DirectorySecurity();
        security.SetAccessRuleProtection(true, false);
        foreach (WellKnownSidType type in Administrators)
            security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(type, null), FileSystemRights.FullControl, below, PropagationFlags.None, AccessControlType.Allow));
        // whoever looks for where a path leads asks each folder above it, and may not list what is in it
        if (who == null) security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null), FileSystemRights.ReadAttributes | FileSystemRights.Traverse, InheritanceFlags.None, PropagationFlags.None, AccessControlType.Allow));
        if (who != null) security.AddAccessRule(new FileSystemAccessRule(who, rights, below, PropagationFlags.None, AccessControlType.Allow));
        Directory.SetAccessControl(folder, security);
    }

    // The firewall of Windows does not look at what stays on the machine, so the account still reaches the gateway of its workspace. It knows a connection by the
    // process that made it, and some are made by Windows itself for whoever asks: the kernel opens the folders that other computers share, on any port that somebody
    // names, it sends the question of `ping`, with room for words in it, and services print, open folders of the web and read how to find a proxy. So these get rules of their own, for everybody on this machine; `others` are the addresses that they
    // are kept from. Null: all rules go.
    static void Network(string name, string others)
    {
        dynamic policy = Activator.CreateInstance(Type.GetTypeFromProgID("HNetCfg.FwPolicy2"));
        string first = RulePrefix + name;
        string system = Environment.SystemDirectory;
        Dictionary<string, Action<dynamic>> wanted = new Dictionary<string, Action<dynamic>>();
        string mark = "";
        if (others != null)
        {
            string sid = SidOf(name).Value;
            // one of an account that was made anew has another number in it
            mark = " (" + sid + ", " + Short(others) + ")";
            wanted.Add(first, delegate(dynamic rule) { rule.LocalUserAuthorizedList = "O:LSD:(A;;CC;;;" + sid + ")"; });
            wanted.Add(first + ", shared folders", delegate(dynamic rule) { rule.ApplicationName = "System"; rule.Protocol = 6; rule.RemoteAddresses = others; });
            wanted.Add(first + ", shared folders (QUIC)", delegate(dynamic rule) { rule.ApplicationName = "System"; rule.Protocol = 17; rule.RemoteAddresses = others; });
            // a rule for one of the two kinds of ping takes addresses of that kind alone
            string[] every = others.Split(',');
            string four = string.Join(",", Array.FindAll(every, delegate(string range) { return range.IndexOf(':') < 0; }));
            string six = string.Join(",", Array.FindAll(every, delegate(string range) { return range == "*" || range.IndexOf(':') >= 0; }));
            wanted.Add(first + ", ping", delegate(dynamic rule) { rule.Protocol = 1; rule.IcmpTypesAndCodes = "8:*"; rule.RemoteAddresses = four; });
            wanted.Add(first + ", ping (IPv6)", delegate(dynamic rule) { rule.Protocol = 58; rule.IcmpTypesAndCodes = "128:*"; rule.RemoteAddresses = six; });
            wanted.Add(first + ", printers", delegate(dynamic rule) { rule.ApplicationName = Path.Combine(system, "spoolsv.exe"); rule.RemoteAddresses = others; });
            // a service asks for the file that says which proxy to take, wherever a program says that it is; Windows Server comes without the one for folders of the web
            foreach (string[] one in new string[][] { new string[] { "WebClient", "web folders" }, new string[] { "WinHttpAutoProxySvc", "proxy files" } })
            {
                string service = one[0];
                using (RegistryKey key = Registry.LocalMachine.OpenSubKey("SYSTEM\\CurrentControlSet\\Services\\" + service))
                    if (key != null) wanted.Add(first + ", " + one[1], delegate(dynamic rule) { rule.ApplicationName = Path.Combine(system, "svchost.exe"); rule.ServiceName = service; rule.RemoteAddresses = others; });
            }
        }
        List<string> there = new List<string>();
        bool asWanted = true;
        foreach (dynamic rule in policy.Rules)
        {
            string called = rule.Name as string;
            if (called == null || (called != first && !called.StartsWith(first + ", ", StringComparison.Ordinal))) continue;
            there.Add(called);
            string description = rule.Description as string;
            if (!wanted.ContainsKey(called) || description == null || !description.EndsWith(mark, StringComparison.Ordinal) || !(bool)rule.Enabled) asWanted = false;
        }
        if (!asWanted || there.Count != wanted.Count)
        {
            foreach (string one in there) policy.Rules.Remove(one);
            foreach (KeyValuePair<string, Action<dynamic>> one in wanted)
            {
                dynamic made = Activator.CreateInstance(Type.GetTypeFromProgID("HNetCfg.FwRule"));
                made.Name = one.Key;
                made.Description = (one.Key == first
                    ? "Workspaces reach the network only through the gateway of nexgile-machine, which lets through what the organisation allows."
                    : "Windows opens this for every program that asks, also for those of workspaces. network.windows in the settings of nexgile-machine names the addresses that it still reaches.") + mark;
                made.Direction = 2; // out
                made.Action = 0; // block
                made.Profiles = 0x7FFFFFFF;
                one.Value(made);
                made.Enabled = true;
                policy.Rules.Add(made);
            }
        }
        if (others == null) return;
        foreach (int profile in new int[] { 1, 2, 4 }) if (((int)policy.CurrentProfileTypes & profile) != 0 && !(bool)policy.FirewallEnabled[profile]) { Console.Out.WriteLine("off"); return; }
        Console.Out.WriteLine("on");
    }

    static string Short(string text)
    {
        using (System.Security.Cryptography.SHA256 hash = System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(text)), 0, 6).Replace("-", "").ToLowerInvariant();
    }
}

class MachineService : ServiceBase
{
    readonly string[] command;
    Process child;
    volatile bool stopping;

    public MachineService(string[] command)
    {
        this.command = command;
        ServiceName = "NexgileMachine";
        CanShutdown = true;
    }

    protected override void OnStart(string[] args)
    {
        ProcessStartInfo info = new ProcessStartInfo(command[0], Words.Join(command, 1));
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardInput = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        info.EnvironmentVariables["NEXGILE_MACHINE_ENDS_WITH_INPUT"] = "1";
        child = Process.Start(info);
        Log log = new Log(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "machine.log"));
        child.OutputDataReceived += delegate (object sender, DataReceivedEventArgs e) { if (e.Data != null) log.Write(e.Data); };
        child.ErrorDataReceived += delegate (object sender, DataReceivedEventArgs e) { if (e.Data != null) log.Write(e.Data); };
        child.BeginOutputReadLine();
        child.BeginErrorReadLine();
        child.EnableRaisingEvents = true;
        // Windows starts a service again that ended by itself (`sc failure`), and not one that said that it stopped
        child.Exited += delegate { if (!stopping) Environment.Exit(1); };
        if (child.HasExited && !stopping) Environment.Exit(1);
    }

    protected override void OnStop() { End(); }
    protected override void OnShutdown() { End(); }

    void End()
    {
        stopping = true;
        RequestAdditionalTime(60000);
        try { child.StandardInput.Close(); } catch (IOException) { }
        if (!child.WaitForExit(55000)) child.Kill();
    }

    // What the program says, for `nexgile-machine status` to name and an administrator to read: two files of 10 MB at most.
    class Log
    {
        readonly string path;
        readonly object one = new object();
        public Log(string path) { this.path = path; }
        public void Write(string line)
        {
            lock (one)
            {
                try
                {
                    FileInfo file = new FileInfo(path);
                    if (file.Exists && file.Length > 10000000)
                    {
                        File.Delete(path + ".1");
                        File.Move(path, path + ".1");
                    }
                    File.AppendAllText(path, line + "\n", new UTF8Encoding(false));
                }
                catch (IOException) { }
            }
        }
    }
}

static class Words
{
    // As CommandLineToArgvW takes them apart again.
    public static string Join(string[] words, int from)
    {
        StringBuilder line = new StringBuilder();
        for (int i = from; i < words.Length; i++)
        {
            if (line.Length > 0) line.Append(' ');
            string word = words[i];
            if (word.Length > 0 && word.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) { line.Append(word); continue; }
            line.Append('"');
            int slashes = 0;
            foreach (char c in word)
            {
                if (c == '\\') { slashes++; continue; }
                if (c == '"') line.Append('\\', slashes * 2 + 1); else line.Append('\\', slashes);
                slashes = 0;
                line.Append(c);
            }
            line.Append('\\', slashes * 2).Append('"');
        }
        return line.ToString();
    }
}

static class Starter
{
    // The session in which somebody is signed in with the account, or -1. Also one whose screen is locked or that was left open.
    public static int SessionOf(string name)
    {
        IntPtr list;
        int count;
        if (!Native.WTSEnumerateSessions(IntPtr.Zero, 0, 1, out list, out count)) return -1;
        try
        {
            int size = Marshal.SizeOf(typeof(Native.SessionInfo));
            for (int i = 0; i < count; i++)
            {
                Native.SessionInfo info = (Native.SessionInfo)Marshal.PtrToStructure(new IntPtr(list.ToInt64() + i * size), typeof(Native.SessionInfo));
                IntPtr text;
                int bytes;
                if (!Native.WTSQuerySessionInformation(IntPtr.Zero, info.Id, 5, out text, out bytes)) continue;
                string user = Marshal.PtrToStringUni(text);
                Native.WTSFreeMemory(text);
                if (string.Equals(user, name, StringComparison.OrdinalIgnoreCase)) return info.Id;
            }
        }
        finally { Native.WTSFreeMemory(list); }
        return -1;
    }

    public static int Start(string name, string password, string folder, string[] command)
    {
        IntPtr token = IntPtr.Zero;
        IntPtr registry = IntPtr.Zero;
        string desktop = "";
        int session = name == null ? -1 : SessionOf(name);
        if (name == null)
        {
            // 5: as a service; its profile is there at all times
            if (!Native.LogonUser("LocalService", "NT AUTHORITY", null, 5, 0, out token)) throw new Win32Exception();
        }
        else if (session >= 0 && Native.WTSQueryUserToken(session, out token)) desktop = "winsta0\\default";
        else
        {
            // 2: as somebody who sits there; 0: by the way of this system
            if (!Native.LogonUser(name, ".", password, 2, 0, out token)) throw new Win32Exception(Marshal.GetLastWin32Error(), "the account \"" + name + "\" could not sign in: " + new Win32Exception(Marshal.GetLastWin32Error()).Message);
            Native.ProfileInfo profile = new Native.ProfileInfo();
            profile.Size = Marshal.SizeOf(typeof(Native.ProfileInfo));
            profile.Flags = 1; // no window when something is wrong
            profile.UserName = name;
            if (!Native.LoadUserProfile(token, ref profile)) throw new Win32Exception(Marshal.GetLastWin32Error(), "the profile of \"" + name + "\" could not be loaded: " + new Win32Exception(Marshal.GetLastWin32Error()).Message);
            registry = profile.Profile;
        }

        IntPtr job = Native.CreateJobObject(IntPtr.Zero, null);
        Native.JobLimits limits = new Native.JobLimits();
        limits.Basic.LimitFlags = 0x2000; // everything in it ends with this program
        if (!Native.SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(Native.JobLimits)))) throw new Win32Exception();

        Native.StartupInfo startup = new Native.StartupInfo();
        startup.Size = Marshal.SizeOf(typeof(Native.StartupInfo));
        startup.Desktop = desktop;
        startup.Flags = 0x100; // its input and outputs are ours
        startup.Input = Native.GetStdHandle(-10);
        startup.Output = Native.GetStdHandle(-11);
        startup.Error = Native.GetStdHandle(-12);
        foreach (IntPtr handle in new IntPtr[] { startup.Input, startup.Output, startup.Error }) Native.SetHandleInformation(handle, 1, 1);

        IntPtr environment = EnvironmentFor(token);
        Native.ProcessInfo process;
        StringBuilder line = new StringBuilder(Words.Join(command, 0));
        // stopped at first, so that it is in the job before it starts anything; no window; the environment is in Unicode
        bool started = Native.CreateProcessAsUser(token, null, line, IntPtr.Zero, IntPtr.Zero, true, 0x4 | 0x08000000 | 0x400, environment, folder, ref startup, out process);
        int error = Marshal.GetLastWin32Error();
        Marshal.FreeHGlobal(environment);
        if (!started) throw new Win32Exception(error, "the program could not be started as \"" + name + "\": " + new Win32Exception(error).Message);
        if (!Native.AssignProcessToJobObject(job, process.Process))
        {
            error = Marshal.GetLastWin32Error();
            Native.TerminateProcess(process.Process, 1);
            throw new Win32Exception(error);
        }
        // whoever reads the input has to see its end, so this program does not hold it
        Native.CloseHandle(startup.Input);
        Native.ResumeThread(process.Thread);
        Native.CloseHandle(process.Thread);
        Native.WaitForSingleObject(process.Process, -1);
        int code;
        Native.GetExitCodeProcess(process.Process, out code);
        // with the job ends what the program left behind
        Native.CloseHandle(job);
        // else Windows holds the files of the account's registry until it starts again
        if (registry != IntPtr.Zero) Native.UnloadUserProfile(token, registry);
        return code;
    }

    // What Windows gives the account itself (its folders), and over it what nexgile-machine gave this program.
    static IntPtr EnvironmentFor(IntPtr token)
    {
        SortedDictionary<string, string> all = new SortedDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        IntPtr own;
        if (Native.CreateEnvironmentBlock(out own, token, false))
        {
            for (long at = own.ToInt64(); ;)
            {
                string entry = Marshal.PtrToStringUni(new IntPtr(at));
                if (entry.Length == 0) break;
                int split = entry.IndexOf('=', 1);
                if (split > 0) all[entry.Substring(0, split)] = entry.Substring(split + 1);
                at += (entry.Length + 1) * 2;
            }
            Native.DestroyEnvironmentBlock(own);
        }
        foreach (System.Collections.DictionaryEntry one in Environment.GetEnvironmentVariables()) all[(string)one.Key] = (string)one.Value;
        StringBuilder text = new StringBuilder();
        foreach (KeyValuePair<string, string> one in all) text.Append(one.Key).Append('=').Append(one.Value).Append('\0');
        text.Append('\0');
        return Marshal.StringToHGlobalUni(text.ToString());
    }
}

static class Native
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct StartupInfo
    {
        public int Size; public string Reserved; public string Desktop; public string Title;
        public int X, Y, Width, Height, CharsX, CharsY, Fill, Flags;
        public short Show, Reserved2; public IntPtr Reserved3, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct ProcessInfo { public IntPtr Process, Thread; public int ProcessId, ThreadId; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct ProfileInfo { public int Size, Flags; public string UserName, ProfilePath, DefaultPath, ServerName, PolicyPath; public IntPtr Profile; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct SessionInfo { public int Id; public string Station; public int State; }
    [StructLayout(LayoutKind.Sequential)]
    public struct BasicLimits { public long ProcessTime, JobTime; public int LimitFlags; public UIntPtr Least, Most; public int Processes; public UIntPtr Affinity; public int Priority, Scheduling; }
    [StructLayout(LayoutKind.Sequential)]
    public struct JobLimits { public BasicLimits Basic; public ulong Io1, Io2, Io3, Io4, Io5, Io6; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob; }

    // With the id of the process comes when it started
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct Holder
    {
        public int Id; public int StartedLow, StartedHigh;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
        public int Kind, Status, Session, Restartable;
    }

    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    public static extern int RmStartSession(out int session, int flags, StringBuilder key);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    public static extern int RmRegisterResources(int session, int files, string[] names, int programs, IntPtr list, int services, IntPtr others);
    [DllImport("rstrtmgr.dll")]
    public static extern int RmGetList(int session, out int needed, ref int count, [In, Out] Holder[] holders, out int reasons);
    [DllImport("rstrtmgr.dll")]
    public static extern int RmEndSession(int session);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode, EntryPoint = "MoveFileExW")]
    public static extern bool MoveFileEx(string from, string to, int flags);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool LogonUser(string user, string domain, string password, int type, int provider, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool CreateProcessAsUser(IntPtr token, string program, StringBuilder line, IntPtr processSecurity, IntPtr threadSecurity, bool inherit, int flags, IntPtr environment, string folder, ref StartupInfo startup, out ProcessInfo process);
    [DllImport("userenv.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool LoadUserProfile(IntPtr token, ref ProfileInfo profile);
    [DllImport("userenv.dll", SetLastError = true)]
    public static extern bool UnloadUserProfile(IntPtr token, IntPtr profile);
    [DllImport("userenv.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool DeleteProfile(string sid, string path, string computer);
    [DllImport("userenv.dll", SetLastError = true)]
    public static extern bool CreateEnvironmentBlock(out IntPtr environment, IntPtr token, bool inherit);
    [DllImport("userenv.dll")]
    public static extern bool DestroyEnvironmentBlock(IntPtr environment);
    [DllImport("wtsapi32.dll", SetLastError = true, CharSet = CharSet.Unicode, EntryPoint = "WTSEnumerateSessionsW")]
    public static extern bool WTSEnumerateSessions(IntPtr server, int reserved, int version, out IntPtr list, out int count);
    [DllImport("wtsapi32.dll", SetLastError = true, CharSet = CharSet.Unicode, EntryPoint = "WTSQuerySessionInformationW")]
    public static extern bool WTSQuerySessionInformation(IntPtr server, int session, int what, out IntPtr text, out int bytes);
    [DllImport("wtsapi32.dll", SetLastError = true)]
    public static extern bool WTSQueryUserToken(int session, out IntPtr token);
    [DllImport("wtsapi32.dll")]
    public static extern void WTSFreeMemory(IntPtr memory);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool SetInformationJobObject(IntPtr job, int what, ref JobLimits limits, int size);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool SetHandleInformation(IntPtr handle, int mask, int flags);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern int ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern int WaitForSingleObject(IntPtr handle, int ms);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool GetExitCodeProcess(IntPtr process, out int code);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool TerminateProcess(IntPtr process, int code);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr handle);
}
