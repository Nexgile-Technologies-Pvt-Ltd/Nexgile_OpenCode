// SRC-10 (#913): the Windows service that keeps nexgile-relay.exe running. install-service.ps1 compiles it on the server, with
// the compiler that Windows has.
//
// - It starts the program, and starts it again when it ended by itself.
// - To stop it, it closes the program's input: the program then ends what it is busy with. After 15 seconds it is ended.
//   The input is also closed when this service dies, so there are never two relays.
// - What the program says goes to relay.log, which is put aside at 10 MB; the last five are kept.
using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Text;
using System.Threading;

public sealed class NexgileRelayService : ServiceBase
{
    private const int AgainMs = 10000;
    private const int EndMs = 15000;
    private const long LogBytes = 10L * 1024 * 1024;
    private const int LogFiles = 5;

    private readonly string program;
    private readonly string data;
    private readonly ManualResetEvent stopping = new ManualResetEvent(false);
    private readonly object writing = new object();
    private Thread keeper;

    private NexgileRelayService(string program, string data)
    {
        ServiceName = "NexgileRelay";
        CanShutdown = true;
        this.program = program;
        this.data = data;
    }

    public static int Main(string[] args)
    {
        if (args.Length != 2)
        {
            Console.Error.WriteLine("This is started by Windows: NexgileRelayService.exe <nexgile-relay.exe> <data folder>");
            return 2;
        }
        Run(new NexgileRelayService(args[0], args[1]));
        return 0;
    }

    protected override void OnStart(string[] args)
    {
        keeper = new Thread(Keep);
        keeper.IsBackground = true;
        keeper.Start();
    }

    protected override void OnStop()
    {
        RequestAdditionalTime(EndMs + 5000);
        End();
    }

    // Windows gives no more time when it shuts down, and refuses to be asked for it
    protected override void OnShutdown()
    {
        End();
    }

    private void End()
    {
        stopping.Set();
        keeper.Join(EndMs + 4000);
    }

    private void Keep()
    {
        while (!stopping.WaitOne(0))
        {
            try
            {
                RunOnce();
            }
            catch (Exception problem)
            {
                Write("The program could not be started: " + problem.Message);
            }
            if (stopping.WaitOne(AgainMs)) return;
        }
    }

    private void RunOnce()
    {
        ProcessStartInfo start = new ProcessStartInfo(program, "run --config \"" + Path.Combine(data, "relay.json") + "\"");
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.WorkingDirectory = data;
        start.RedirectStandardInput = true;
        start.RedirectStandardOutput = true;
        start.RedirectStandardError = true;
        start.StandardOutputEncoding = Encoding.UTF8;
        start.StandardErrorEncoding = Encoding.UTF8;
        start.EnvironmentVariables["NEXGILE_RELAY_STOPS_WITH_INPUT"] = "1";
        using (Process relay = new Process())
        {
            relay.StartInfo = start;
            relay.OutputDataReceived += delegate(object sender, DataReceivedEventArgs line) { if (line.Data != null) Write(line.Data); };
            relay.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs line) { if (line.Data != null) Write(line.Data); };
            relay.Start();
            relay.BeginOutputReadLine();
            relay.BeginErrorReadLine();
            while (!relay.WaitForExit(500))
            {
                if (!stopping.WaitOne(0)) continue;
                relay.StandardInput.Close();
                if (!relay.WaitForExit(EndMs)) relay.Kill();
                break;
            }
            relay.WaitForExit();
            if (!stopping.WaitOne(0)) Write("The program ended with " + relay.ExitCode + ". It is started again.");
        }
    }

    private void Write(string line)
    {
        lock (writing)
        {
            try
            {
                string folder = Path.Combine(data, "logs");
                string file = Path.Combine(folder, "relay.log");
                Directory.CreateDirectory(folder);
                FileInfo now = new FileInfo(file);
                if (now.Exists && now.Length > LogBytes)
                {
                    File.Delete(file + "." + (LogFiles - 1));
                    for (int i = LogFiles - 2; i >= 1; i--) if (File.Exists(file + "." + i)) File.Move(file + "." + i, file + "." + (i + 1));
                    File.Move(file, file + ".1");
                }
                File.AppendAllText(file, line + Environment.NewLine, new UTF8Encoding(false));
            }
            catch (IOException)
            {
                // a disk that is full does not stop the relay
            }
            catch (UnauthorizedAccessException)
            {
            }
        }
    }
}
