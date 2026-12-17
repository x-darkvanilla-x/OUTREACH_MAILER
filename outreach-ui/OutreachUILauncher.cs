using System;
using System.Diagnostics;
using System.IO;

class Program {
    static int Main(string[] args) {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string serverJs = Path.Combine(baseDir, "outreach-ui", "server.js");

        Console.Title = "Outreach Mailer UI - Console";

        if (!File.Exists(serverJs)) {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.WriteLine("Could not find outreach-ui\\server.js next to OutreachUI.exe.");
            Console.ResetColor();
            Console.WriteLine("Press any key to exit...");
            Console.ReadKey(true);
            return 1;
        }

        Console.WriteLine("Starting Outreach Swipe UI...");
        Console.WriteLine("Server script: " + serverJs);
        Console.WriteLine("--------------------------------------------------");

        var psi = new ProcessStartInfo {
            FileName = "node",
            Arguments = "\"" + serverJs + "\"",
            WorkingDirectory = Path.Combine(baseDir, "outreach-ui"),
            UseShellExecute = false
        };

        try {
            using (var proc = Process.Start(psi)) {
                proc.WaitForExit();
                if (proc.ExitCode != 0) {
                    Console.ForegroundColor = ConsoleColor.Red;
                    Console.WriteLine("\nServer exited with code " + proc.ExitCode + ".");
                    Console.ResetColor();
                    Console.WriteLine("Press any key to exit...");
                    Console.ReadKey(true);
                }
                return proc.ExitCode;
            }
        } catch (Exception ex) {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.WriteLine("Failed to start Node.js: " + ex.Message);
            Console.ResetColor();
            Console.WriteLine("Press any key to exit...");
            Console.ReadKey(true);
            return 1;
        }
    }
}
