using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace WizMoodLight
{
    public partial class MainForm : Form
    {
        private const int WizBulbPort = 38899;
        private const int ConnectionTimeoutMs = 2000;

        private readonly System.Windows.Forms.Timer screenCaptureTimer;
        private UdpClient? udpClient;
        private IPEndPoint? bulbEndPoint;
        private CancellationTokenSource? runCts;
        private bool isRunning;
        private bool isProcessingTick;
        private int updateInterval = 1500;
        private int tickCount;
        private Color? lastSentColor;

        private TextBox ipTextBox = null!;
        private NumericUpDown intervalNumeric = null!;
        private NumericUpDown dimUpDown = null!;
        private NumericUpDown sampleSizeUpDown = null!;
        private Button startButton = null!;
        private Button stopButton = null!;
        private Panel colorPreview = null!;
        private Label statusLabel = null!;
        private CheckBox smoothTransitionCheckBox = null!;

        public MainForm()
        {
            InitializeComponent();
            screenCaptureTimer = new System.Windows.Forms.Timer();
            screenCaptureTimer.Tick += ScreenCaptureTimer_Tick;
        }

        private void InitializeComponent()
        {
            this.Text = "Wiz Mood Light Controller (UDP)";
            this.Size = new Size(400, 500);
            this.StartPosition = FormStartPosition.CenterScreen;
            this.FormBorderStyle = FormBorderStyle.FixedSingle;
            this.MaximizeBox = false;

            var ipLabel = new Label
            {
                Text = "Wiz Bulb IP Address:",
                Location = new Point(20, 20),
                Size = new Size(150, 20)
            };
            this.Controls.Add(ipLabel);

            ipTextBox = new TextBox
            {
                Location = new Point(20, 45),
                Size = new Size(150, 25),
                Text = "192.168.0.107"
            };
            this.Controls.Add(ipTextBox);

            var intervalLabel = new Label
            {
                Text = "Update Interval (ms):",
                Location = new Point(20, 80),
                Size = new Size(120, 20)
            };
            this.Controls.Add(intervalLabel);

            intervalNumeric = new NumericUpDown
            {
                Location = new Point(20, 105),
                Size = new Size(100, 25),
                Minimum = 100,
                Maximum = 5000,
                Value = 1500,
                Increment = 100
            };
            this.Controls.Add(intervalNumeric);

            smoothTransitionCheckBox = new CheckBox
            {
                Text = "Smooth transitions",
                Location = new Point(20, 140),
                Size = new Size(150, 25),
                Checked = true
            };
            this.Controls.Add(smoothTransitionCheckBox);

            startButton = new Button
            {
                Text = "Start Mood Lighting",
                Location = new Point(200, 45),
                Size = new Size(150, 35),
                BackColor = Color.LightGreen
            };
            startButton.Click += StartButton_Click;
            this.Controls.Add(startButton);

            stopButton = new Button
            {
                Text = "Stop Mood Lighting",
                Location = new Point(200, 90),
                Size = new Size(150, 35),
                BackColor = Color.LightCoral,
                Enabled = false
            };
            stopButton.Click += StopButton_Click;
            this.Controls.Add(stopButton);

            var previewLabel = new Label
            {
                Text = "Current Color:",
                Location = new Point(200, 140),
                Size = new Size(80, 20)
            };
            this.Controls.Add(previewLabel);

            colorPreview = new Panel
            {
                Location = new Point(290, 135),
                Size = new Size(60, 30),
                BorderStyle = BorderStyle.FixedSingle,
                BackColor = Color.Black
            };
            this.Controls.Add(colorPreview);

            statusLabel = new Label
            {
                Text = "Ready",
                Location = new Point(20, 185),
                Size = new Size(350, 45),
                ForeColor = Color.Blue,
                AutoEllipsis = true
            };
            this.Controls.Add(statusLabel);

            var dimLabel = new Label
            {
                Text = "Brightness / Dim (%):",
                Location = new Point(20, 240),
                Size = new Size(150, 20)
            };
            this.Controls.Add(dimLabel);

            dimUpDown = new NumericUpDown
            {
                Location = new Point(20, 260),
                Size = new Size(100, 25),
                Minimum = 10,
                Maximum = 100,
                Value = 100,
                Increment = 1
            };
            this.Controls.Add(dimUpDown);

            var sampleLabel = new Label
            {
                Text = "Sample step (px):",
                Location = new Point(20, 300),
                Size = new Size(150, 20)
            };
            this.Controls.Add(sampleLabel);

            sampleSizeUpDown = new NumericUpDown
            {
                Location = new Point(20, 320),
                Size = new Size(100, 25),
                Minimum = 5,
                Maximum = 50,
                Value = 5,
                Increment = 1
            };
            this.Controls.Add(sampleSizeUpDown);
        }

        private async void StartButton_Click(object? sender, EventArgs e)
        {
            string ipInput = ipTextBox.Text.Trim();
            if (!IPAddress.TryParse(ipInput, out IPAddress? parsedIp))
            {
                MessageBox.Show("Please enter a valid Wiz bulb IP address (e.g. 192.168.1.50).", "Error", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            updateInterval = (int)intervalNumeric.Value;
            bulbEndPoint = new IPEndPoint(parsedIp, WizBulbPort);

            startButton.Enabled = false;
            ipTextBox.Enabled = false;
            intervalNumeric.Enabled = false;
            statusLabel.Text = $"Testing connection to Wiz bulb at {ipInput}...";

            DisposeUdpClient();
            udpClient = new UdpClient(parsedIp.AddressFamily);

            bool connected = await TestBulbConnectionAsync(udpClient, bulbEndPoint);
            if (IsDisposed || Disposing)
            {
                DisposeUdpClient();
                return;
            }

            if (connected)
            {
                isRunning = true;
                tickCount = 0;
                lastSentColor = null;
                runCts?.Dispose();
                runCts = new CancellationTokenSource();

                screenCaptureTimer.Interval = updateInterval;
                screenCaptureTimer.Start();

                stopButton.Enabled = true;
                statusLabel.Text = "Mood lighting active - analyzing screen colors...";

                await ProcessTickAsync();
            }
            else
            {
                DisposeUdpClient();
                bulbEndPoint = null;
                startButton.Enabled = true;
                ipTextBox.Enabled = true;
                intervalNumeric.Enabled = true;

                MessageBox.Show($"Could not connect to Wiz bulb at {ipInput}. Please check the IP address and ensure the bulb is on the same network.",
                    "Connection Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
                statusLabel.Text = "Connection failed";
            }
        }

        private void StopButton_Click(object? sender, EventArgs e)
        {
            StopMoodLighting("Mood lighting stopped");
        }

        private void StopMoodLighting(string statusMessage)
        {
            isRunning = false;
            screenCaptureTimer.Stop();

            if (runCts != null)
            {
                try
                {
                    runCts.Cancel();
                }
                catch (ObjectDisposedException)
                {
                }
                runCts.Dispose();
                runCts = null;
            }

            DisposeUdpClient();
            bulbEndPoint = null;
            lastSentColor = null;

            if (!IsDisposed && !Disposing)
            {
                startButton.Enabled = true;
                stopButton.Enabled = false;
                ipTextBox.Enabled = true;
                intervalNumeric.Enabled = true;
                statusLabel.Text = statusMessage;
                colorPreview.BackColor = Color.Black;
            }
        }

        private async void ScreenCaptureTimer_Tick(object? sender, EventArgs e)
        {
            await ProcessTickAsync();
        }

        private async Task ProcessTickAsync()
        {
            if (!isRunning || isProcessingTick)
            {
                return;
            }

            CancellationToken token = runCts?.Token ?? CancellationToken.None;
            int sampleStep = (int)sampleSizeUpDown.Value;
            int dimming = Math.Clamp((int)dimUpDown.Value, 10, 100);
            bool useSmoothTransition = smoothTransitionCheckBox.Checked;
            Rectangle? screenBounds = Screen.PrimaryScreen?.Bounds;

            isProcessingTick = true;
            try
            {
                Color targetColor = screenBounds.HasValue
                    ? await Task.Run(() => GetDominantScreenColor(screenBounds.Value, sampleStep), token)
                    : Color.White;
                if (!isRunning || token.IsCancellationRequested || IsDisposed || Disposing)
                {
                    return;
                }

                if (useSmoothTransition && lastSentColor.HasValue && lastSentColor.Value != targetColor)
                {
                    await TransitionBulbColorAsync(lastSentColor.Value, targetColor, dimming, token);
                }
                else
                {
                    colorPreview.BackColor = targetColor;
                    await SetBulbColorAsync(targetColor, dimming, token);
                }

                if (!isRunning || token.IsCancellationRequested || IsDisposed || Disposing)
                {
                    return;
                }

                lastSentColor = targetColor;
                statusLabel.Text = $"{++tickCount} Color updated: R={targetColor.R}, G={targetColor.G}, B={targetColor.B}";
            }
            catch (OperationCanceledException)
            {
            }
            catch (Exception ex)
            {
                if (isRunning && !IsDisposed && !Disposing)
                {
                    statusLabel.Text = $"Error: {ex.Message}";
                }
            }
            finally
            {
                isProcessingTick = false;
            }
        }

        private async Task TransitionBulbColorAsync(Color startColor, Color endColor, int dimming, CancellationToken token)
        {
            const int steps = 8;
            int totalDurationMs = Math.Clamp(updateInterval - 50, 120, 400);
            int stepDelayMs = Math.Max(20, totalDurationMs / steps);

            for (int step = 1; step <= steps; step++)
            {
                token.ThrowIfCancellationRequested();
                double progress = (double)step / steps;
                Color blended = Color.FromArgb(
                    (int)Math.Round(startColor.R + (endColor.R - startColor.R) * progress),
                    (int)Math.Round(startColor.G + (endColor.G - startColor.G) * progress),
                    (int)Math.Round(startColor.B + (endColor.B - startColor.B) * progress)
                );

                if (!IsDisposed && !Disposing)
                {
                    colorPreview.BackColor = blended;
                }

                await SetBulbColorAsync(blended, dimming, token);
                if (step < steps)
                {
                    await Task.Delay(stepDelayMs, token);
                }
            }
        }

        private static Color GetDominantScreenColor(Rectangle bounds, int sampleStep)
        {
            if (bounds.Width <= 0 || bounds.Height <= 0)
            {
                return Color.White;
            }

            int step = Math.Max(1, sampleStep);
            using var bitmap = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppArgb);
            using (var graphics = Graphics.FromImage(bitmap))
            {
                graphics.CopyFromScreen(bounds.X, bounds.Y, 0, 0, bounds.Size);
            }

            var rect = new Rectangle(0, 0, bitmap.Width, bitmap.Height);
            BitmapData bitmapData = bitmap.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            byte[] pixels;
            int stride = bitmapData.Stride;
            try
            {
                pixels = new byte[Math.Abs(stride) * bitmap.Height];
                Marshal.Copy(bitmapData.Scan0, pixels, 0, pixels.Length);
            }
            finally
            {
                bitmap.UnlockBits(bitmapData);
            }

            var buckets = new Dictionary<int, (long SumR, long SumG, long SumB, int Count)>();

            for (int y = 0; y < bitmap.Height; y += step)
            {
                int rowOffset = y * stride;
                for (int x = 0; x < bitmap.Width; x += step)
                {
                    int pixelOffset = rowOffset + (x * 4);
                    byte blue = pixels[pixelOffset];
                    byte green = pixels[pixelOffset + 1];
                    byte red = pixels[pixelOffset + 2];

                    int maxChannel = Math.Max(red, Math.Max(green, blue));
                    int minChannel = Math.Min(red, Math.Min(green, blue));
                    double brightness = (maxChannel + minChannel) / 510.0;
                    if (brightness <= 0.1)
                    {
                        continue;
                    }

                    int key = ((red >> 5) << 10) | ((green >> 5) << 5) | (blue >> 5);
                    if (buckets.TryGetValue(key, out var existing))
                    {
                        buckets[key] = (existing.SumR + red, existing.SumG + green, existing.SumB + blue, existing.Count + 1);
                    }
                    else
                    {
                        buckets[key] = (red, green, blue, 1);
                    }
                }
            }

            if (buckets.Count == 0)
            {
                return Color.White;
            }

            (long SumR, long SumG, long SumB, int Count) bestBucket = default;
            foreach (var bucket in buckets.Values)
            {
                if (bucket.Count > bestBucket.Count)
                {
                    bestBucket = bucket;
                }
            }

            int avgR = (int)(bestBucket.SumR / bestBucket.Count);
            int avgG = (int)(bestBucket.SumG / bestBucket.Count);
            int avgB = (int)(bestBucket.SumB / bestBucket.Count);
            if (avgR == 0 && avgG == 0 && avgB == 0)
            {
                return Color.White;
            }

            return Color.FromArgb(avgR, avgG, avgB);
        }

        private static async Task<bool> TestBulbConnectionAsync(UdpClient client, IPEndPoint endPoint)
        {
            try
            {
                var testCommand = new
                {
                    id = 1,
                    method = "getPilot",
                    @params = new { }
                };

                string json = JsonSerializer.Serialize(testCommand);
                Debug.WriteLine(json);
                byte[] data = Encoding.UTF8.GetBytes(json);

                using var timeoutCts = new CancellationTokenSource(ConnectionTimeoutMs);
                await client.SendAsync(data, endPoint, timeoutCts.Token);
                UdpReceiveResult result = await client.ReceiveAsync(timeoutCts.Token);
                string response = Encoding.UTF8.GetString(result.Buffer);

                using JsonDocument document = JsonDocument.Parse(response);
                return document.RootElement.TryGetProperty("result", out _);
            }
            catch
            {
                return false;
            }
        }

        private async Task SetBulbColorAsync(Color color, int dimming, CancellationToken token)
        {
            UdpClient? client = udpClient;
            IPEndPoint? endPoint = bulbEndPoint;
            if (client == null || endPoint == null)
            {
                return;
            }

            try
            {
                DrainPendingResponses(client);

                var command = new
                {
                    id = 1,
                    method = "setPilot",
                    @params = new
                    {
                        state = true,
                        r = (int)color.R,
                        g = (int)color.G,
                        b = (int)color.B,
                        dimming
                    }
                };

                string json = JsonSerializer.Serialize(command);
                Debug.WriteLine(json);
                byte[] data = Encoding.UTF8.GetBytes(json);

                await client.SendAsync(data, endPoint, token);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                throw new InvalidOperationException($"Failed to set bulb color: {ex.Message}", ex);
            }
        }

        private static void DrainPendingResponses(UdpClient client)
        {
            try
            {
                if (!client.Client.IsBound)
                {
                    return;
                }

                IPAddress anyAddress = client.Client.AddressFamily == AddressFamily.InterNetworkV6
                    ? IPAddress.IPv6Any
                    : IPAddress.Any;
                int drained = 0;
                while (client.Available > 0 && drained < 16)
                {
                    IPEndPoint remote = new IPEndPoint(anyAddress, 0);
                    client.Receive(ref remote);
                    drained++;
                }
            }
            catch (SocketException)
            {
            }
            catch (ObjectDisposedException)
            {
            }
        }

        private void DisposeUdpClient()
        {
            if (udpClient != null)
            {
                try
                {
                    udpClient.Close();
                }
                catch (ObjectDisposedException)
                {
                }
                udpClient.Dispose();
                udpClient = null;
            }
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            StopMoodLighting("Closed");
            screenCaptureTimer.Dispose();
            base.OnFormClosed(e);
        }
    }

    internal static class Program
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }
}
