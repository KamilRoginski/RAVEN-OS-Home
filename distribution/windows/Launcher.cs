using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("RAVEN OS Home")]
[assembly: AssemblyProduct("RAVEN OS Home")]
[assembly: AssemblyVersion("0.7.0.0")]
[assembly: AssemblyFileVersion("0.7.0.0")]

namespace RavenHome {
    public static class LocalServer {
        public const string Address = "http://127.0.0.1:8793/home/";

        // The child's stdin is a pipe owned by this application. If the launcher
        // closes unexpectedly the pipe closes too, and Node exits automatically.
        private const string Bootstrap =
            "const v=process.versions.node.split('.').map(Number);" +
            "if(v[0]<22||(v[0]===22&&v[1]<2))process.exit(22);" +
            "process.stdin.on('end',()=>process.exit(0)).resume();" +
            "const srv=require('node:http').createServer(require('./server.cjs'));" +
            "srv.on('error',e=>process.exit(e.code==='EADDRINUSE'?23:1));" +
            "srv.listen(8793,'127.0.0.1',()=>console.log('READY'));";

        static string FindNode() {
            string paths = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs")
                + ";" + Environment.GetEnvironmentVariable("PATH");
            foreach (string part in paths.Split(';')) {
                string dir = part.Trim().Trim('"');
                if (dir.Length < 3 || dir[1] != ':' || dir[2] != '\\') continue;
                string node = Path.Combine(dir, "node.exe");
                if (File.Exists(node)) return node;
            }
            throw new InvalidOperationException("Install Node.js 22.2 or newer from nodejs.org, then try again.");
        }

        public static Process Start(string directory) {
            foreach (string name in new[] {"server.cjs", "homey.cjs", "release.cjs", "home/index.html"}) {
                if (!File.Exists(Path.Combine(directory, name)))
                    throw new InvalidOperationException("Extract the entire Home ZIP before opening the launcher. Keep the application beside server.cjs.");
            }
            if (Directory.Exists(Path.Combine(directory,"office")) || File.Exists(Path.Combine(directory,"home/personal.js")))
                throw new InvalidOperationException("Use this launcher with the public RAVEN OS Home folder.");
            var start = new ProcessStartInfo(FindNode(), "-e \"" + Bootstrap + "\"") {
                WorkingDirectory = directory, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            var process = Process.Start(start);
            process.BeginErrorReadLine();
            return process;
        }

        public static void Stop(Process child) {
            if (child == null) return;
            try {
                child.StandardInput.Close();
                if (!child.WaitForExit(1500)) child.Kill();
            } catch (InvalidOperationException) {
                // The process has already ended.
            } finally { child.Dispose(); }
        }
    }

    sealed class HomeWindow : Form {
        readonly Label status = new Label(), note = new Label();
        readonly Button open = new Button(), power = new Button();
        readonly Timer monitor = new Timer { Interval = 1000 };
        readonly Color accent = Color.FromArgb(85, 223, 246);
        Process server;

        [STAThread]
        static void Main() {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new HomeWindow());
        }

        HomeWindow() {
            Text = "RAVEN OS Home";
            Font = new Font("Segoe UI", 10F);
            AutoScaleMode = AutoScaleMode.Dpi;
            AutoScaleDimensions = new SizeF(96,96);
            ClientSize = new Size(506,282);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            StartPosition = FormStartPosition.CenterScreen;
            MaximizeBox = false;
            BackColor = Color.FromArgb(10,17,26);
            ForeColor = Color.White;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            var logo = new PictureBox {Bounds = new Rectangle(25,22,56,56),SizeMode = PictureBoxSizeMode.Zoom};
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("raven.png"))
            using (var image = Image.FromStream(stream)) logo.Image = new Bitmap(image);
            Controls.Add(logo);
            Controls.Add(new Label {Text = Text, Font = new Font("Segoe UI",17,FontStyle.Bold), Bounds = new Rectangle(96,19,370,36)});
            Controls.Add(new Label {Text = "Local dashboard   /   Portable preview", ForeColor = Color.LightSteelBlue, Bounds = new Rectangle(98,56,370,24)});
            status.Bounds = new Rectangle(25,101,455,30);
            status.Font = new Font("Segoe UI",12,FontStyle.Bold);
            note.Bounds = new Rectangle(25,136,455,68);
            note.ForeColor = Color.FromArgb(185,202,219);
            open.Text = "Open dashboard";
            open.Bounds = new Rectangle(26,214,220,43);
            open.BackColor = accent;
            open.ForeColor = BackColor;
            power.Bounds = new Rectangle(259,214,220,43);
            power.BackColor = Color.FromArgb(36,51,70);
            foreach (Button b in new[] {open,power}) {
                b.FlatStyle = FlatStyle.Flat;
                b.FlatAppearance.BorderSize = 0;
                b.Cursor = Cursors.Hand;
            }
            Controls.AddRange(new Control[] {status,note,open,power});
            open.Click += delegate { OpenHome(); };
            power.Click += delegate {
                if (server == null) StartHome();
                else StopHome("Start the server again to reopen the dashboard.");
            };
            monitor.Tick += delegate {
                if (server != null && server.HasExited) StopHome("The local server closed. Choose Start server to retry.");
            };
            Shown += delegate { StartHome(); };
            FormClosing += delegate { StopHome(""); };
        }

        async void StartHome() {
            status.ForeColor = accent;
            status.Text = "Starting local server...";
            note.Text = "Opening the dashboard in your default browser.";
            open.Enabled = power.Enabled = false;
            power.Text = "Starting...";
            try {
                server = LocalServer.Start(AppDomain.CurrentDomain.BaseDirectory);
                var ready = server.StandardOutput.ReadLineAsync();
                if (await Task.WhenAny(ready,Task.Delay(10000)) != ready || await ready != "READY") {
                    if (server == null) return;
                    int code = server.WaitForExit(250) ? server.ExitCode : 1;
                    StopHome(code == 23 ? "Port 8793 is in use. Close the other Home server, then try again."
                        : code == 22 ? "Update Node.js to version 22.2 or newer, then try again."
                        : "Could not start the local server. Check that the entire Home ZIP was extracted.");
                    return;
                }
                if (server == null || IsDisposed) return;
                status.Text = "Running on this computer";
                note.Text = LocalServer.Address + "\r\nKeep this window open. Closing it stops the server.";
                open.Enabled = power.Enabled = true;
                power.Text = "Stop server";
                monitor.Start();
                OpenHome();
            } catch (Exception ex) {
                if (!IsDisposed) StopHome(ex is InvalidOperationException ? ex.Message : "Could not launch Node.js. Check your installation and try again.");
            }
        }

        void OpenHome() {
            if (server == null || server.HasExited) return;
            try { Process.Start(new ProcessStartInfo(LocalServer.Address) {UseShellExecute=true}); }
            catch { note.Text = "Open this address in your browser:\r\n" + LocalServer.Address; }
        }

        void StopHome(string message) {
            monitor.Stop();
            LocalServer.Stop(server);
            server = null;
            status.Text = "Server stopped";
            status.ForeColor = Color.FromArgb(255,201,125);
            note.Text = message;
            power.Text = "Start server";
            power.Enabled = true;
            open.Enabled = false;
        }
    }
}
