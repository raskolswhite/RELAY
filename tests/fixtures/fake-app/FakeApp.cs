using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

public static class FakeRelayApp
{
    public static int Main(string[] args)
    {
        if (args.Length < 3) return 2;
        File.WriteAllText(args[0], Process.GetCurrentProcess().ProcessName);
        Thread.Sleep(Int32.Parse(args[2]));
        File.WriteAllText(args[1], "finished");
        return 0;
    }
}
