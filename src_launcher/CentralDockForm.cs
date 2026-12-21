using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace ZoVerDesktop
{
    public sealed class CentralDockForm : Form
    {
        private const int WS_EX_TRANSPARENT = 0x00000020;
        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int WS_EX_TOPMOST = 0x00000008;
        private const int WS_EX_LAYERED = 0x00080000;
        private const int WS_EX_NOACTIVATE = 0x08000000;
        private const int GWL_EXSTYLE = -20;

        private const uint WDA_NONE = 0x00000000;
        private const uint WDA_EXCLUDEFROMCAPTURE = 0x00000011;

        private const int WM_HOTKEY = 0x0312;
        private const int WM_MOUSEACTIVATE = 0x0021;
        private const int MA_NOACTIVATE = 3;

        private const int HotkeyIdToggle = 9001;
        private const int HotkeyIdClickThrough = 9002;
        private const int HotkeyIdSettings = 9003;

        private const int MaxFeedItems = 30;
        private const int MaxAvatarCache = 60;
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOZORDER = 0x0004;
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_FRAMECHANGED = 0x0020;

        [DllImport("user32.dll")]
        private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll")]
        private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint dwAffinity);

        [DllImport("user32.dll")]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll")]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        [DllImport("user32.dll")]
        private static extern uint GetDpiForWindow(IntPtr hWnd);

        [DllImport("gdi32.dll")]
        private static extern IntPtr CreateRoundRectRgn(int nLeftRect, int nTopRect, int nRightRect, int nBottomRect, int nWidthEllipse, int nHeightEllipse);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteObject(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential)]
        private struct AccentPolicy
        {
            public int AccentState;
            public int AccentFlags;
            public uint GradientColor;
            public int AnimationId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct WindowCompositionAttributeData
        {
            public int Attribute;
            public IntPtr Data;
            public int SizeOfData;
        }

        [DllImport("user32.dll")]
        private static extern int SetWindowCompositionAttribute(IntPtr hwnd, ref WindowCompositionAttributeData data);

        private readonly string appDir;
        private readonly string settingsPath;
        private readonly DockSettings settings;
        private readonly AutoHideMachine autoHide;
        private readonly MessageDeduper deduper = new MessageDeduper(1000);
        private readonly DockClient client;
        private readonly List<DockFeedItem> feedItems = new List<DockFeedItem>();

        private readonly Dictionary<string, Bitmap> platformLogos = new Dictionary<string, Bitmap>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, Bitmap> avatarCache = new Dictionary<string, Bitmap>(StringComparer.OrdinalIgnoreCase);
        private readonly Queue<string> avatarCacheOrder = new Queue<string>();
        private readonly HashSet<string> avatarLoading = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> avatarFailed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        private DockStatsData latestStats = new DockStatsData();
        private DockFeedItem lastSeenEvent;
        private int milestoneStep = 100;
        private bool wsConnected;
        private bool excludeCaptureFailed;
        private bool allowRealClose;
        private bool clickThroughBeforeSettings;
        private int heartbeatTickCounter;

        private readonly Dictionary<int, bool> hotkeyFailed = new Dictionary<int, bool>();
        private string activeHotkeyCaptureTarget;

        private bool isDragging;
        private Point dragStartCursor;
        private Point dragStartForm;

        private Rectangle gearButtonRect;
        private Rectangle closeButtonRect;

        private readonly System.Windows.Forms.Timer tickTimer;
        private Panel settingsPanel;
        private TrackBar trkOpacity;
        private Label lblOpacityVal;
        private TrackBar trkIdle;
        private Label lblIdleVal;
        private CheckBox chkAutoHide;
        private CheckBox chkClickThrough;
        private CheckBox chkExcludeObs;
        private Label lblExcludeWarn;
        private CheckBox chkLockPos;
        private Button btnHkToggle;
        private Button btnHkClickThrough;
        private Button btnHkSettings;
        private Label lblHkConflict;

        public event Action<string> HotkeyConflictNotified;
        public event Action StateChanged;

        public bool IsDockVisible { get { return autoHide.IsVisible && Visible; } }
        public bool IsClickThroughEnabled { get { return settings.ClickThrough; } }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_LAYERED;
                return cp;
            }
        }

        public CentralDockForm(string appDirectory)
        {
            appDir = appDirectory ?? AppDomain.CurrentDomain.BaseDirectory;
            settingsPath = DockSettings.DefaultPath(appDir);
            settings = DockSettings.Load(settingsPath);
            autoHide = new AutoHideMachine(startHiddenManual: true);
            autoHide.Enabled = settings.AutoHide;
            autoHide.IdleSeconds = settings.IdleSeconds;

            LoadPlatformLogos();

            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;
            ShowInTaskbar = false;
            DoubleBuffered = true;
            KeyPreview = true;
            BackColor = Color.FromArgb(12, 14, 18);
            Font = new Font("Segoe UI", 9f);
            Text = "ZoVer Central Dock";

            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);

            BuildSettingsPanel();
            ApplyPositionForMonitor();

            client = new DockClient();
            client.ConnectionChanged += OnClientConnectionChanged;
            client.StatsReceived += OnClientStatsReceived;
            client.FeedItemReceived += OnClientFeedItemReceived;
            client.DockControlReceived += OnClientDockControlReceived;
            client.MilestoneStepLoaded += OnMilestoneStepLoaded;

            tickTimer = new System.Windows.Forms.Timer();
            tickTimer.Interval = 1000;
            tickTimer.Tick += OnOneSecondTick;

            MouseDown += OnDockMouseDown;
            MouseMove += OnDockMouseMove;
            MouseUp += OnDockMouseUp;
            KeyDown += OnDockKeyDown;
            Resize += (s, e) => UpdateRoundedRegionAndLayout();
            FormClosing += OnDockFormClosing;
        }

        public void InitializeHidden()
        {
            // Create the native handle once while hidden so RegisterHotKey and BeginInvoke work immediately.
            IntPtr h = Handle;
            ApplyOpacityAndBackdrop();
            ApplyExcludeFromCapture();
            ApplyClickThroughStyle(settings.ClickThrough);
            UpdateRoundedRegionAndLayout();
            RegisterAllHotkeys(notifyOnFailure: true);

            client.Start();
            tickTimer.Start();
            PostDockStateNow();
        }

        public void ShutdownDock()
        {
            allowRealClose = true;
            tickTimer.Stop();
            UnregisterAllHotkeys();
            client.Stop();
            if (!IsDisposed)
            {
                Close();
                Dispose();
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                foreach (var kv in platformLogos)
                {
                    if (kv.Value != null) kv.Value.Dispose();
                }
                platformLogos.Clear();

                foreach (var kv in avatarCache)
                {
                    if (kv.Value != null) kv.Value.Dispose();
                }
                avatarCache.Clear();
                avatarCacheOrder.Clear();
            }
            base.Dispose(disposing);
        }

        private void LoadPlatformLogos()
        {
            TryLoadPlatformLogo("tiktok", "tiktok.jpg");
            TryLoadPlatformLogo("youtube", "youtube.png");
            TryLoadPlatformLogo("kick", "kick.png");
        }

        private void TryLoadPlatformLogo(string key, string fileName)
        {
            string[] candidates = new string[]
            {
                Path.Combine(appDir, "logo_platform", fileName),
                Path.Combine(appDir, "web", "logo_platform", fileName)
            };

            foreach (string path in candidates)
            {
                if (File.Exists(path))
                {
                    var bmp = LoadCircularBitmapFromFile(path, 32);
                    if (bmp != null)
                    {
                        platformLogos[key] = bmp;
                        return;
                    }
                }
            }
        }

        private static Bitmap CreateCircularBitmap(Image source, int size)
        {
            var dest = new Bitmap(size, size, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(dest))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.Clear(Color.Transparent);

                using (var path = new GraphicsPath())
                {
                    path.AddEllipse(0, 0, size - 1, size - 1);
                    g.SetClip(path);

                    // Center-crop to square so non-square logos and avatars never stretch.
                    int srcSide = Math.Min(source.Width, source.Height);
                    int srcX = (source.Width - srcSide) / 2;
                    int srcY = (source.Height - srcSide) / 2;
                    g.DrawImage(source, new Rectangle(0, 0, size, size), new Rectangle(srcX, srcY, srcSide, srcSide), GraphicsUnit.Pixel);
                }
            }
            return dest;
        }

        private static Bitmap LoadCircularBitmapFromFile(string path, int size)
        {
            try
            {
                byte[] bytes = File.ReadAllBytes(path);
                using (var ms = new MemoryStream(bytes))
                using (var img = Image.FromStream(ms))
                {
                    return CreateCircularBitmap(img, size);
                }
            }
            catch
            {
                return null;
            }
        }

        private Bitmap GetOrFetchAvatar(string rawUrl)
        {
            if (string.IsNullOrWhiteSpace(rawUrl)) return null;
            string url = rawUrl.Trim();
            if (url.EndsWith(".ico", StringComparison.OrdinalIgnoreCase) || url.IndexOf("favicon", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return null;
            }

            Bitmap cached;
            if (avatarCache.TryGetValue(url, out cached))
            {
                return cached;
            }

            if (avatarFailed.Contains(url) || avatarLoading.Contains(url))
            {
                return null;
            }

            avatarLoading.Add(url);
            Task.Run(() =>
            {
                Bitmap bmp = null;
                try
                {
                    if (url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                    {
                        var req = (HttpWebRequest)WebRequest.Create(url);
                        req.Method = "GET";
                        req.Timeout = 3500;
                        req.ReadWriteTimeout = 3500;
                        req.UserAgent = "Mozilla/5.0";
                        using (var resp = req.GetResponse())
                        using (var stream = resp.GetResponseStream())
                        using (var ms = new MemoryStream())
                        {
                            byte[] buf = new byte[4096];
                            int total = 0;
                            int read;
                            while ((read = stream.Read(buf, 0, buf.Length)) > 0)
                            {
                                total += read;
                                if (total > 512 * 1024) break;
                                ms.Write(buf, 0, read);
                            }
                            if (total > 0 && total <= 512 * 1024)
                            {
                                ms.Position = 0;
                                using (var img = Image.FromStream(ms))
                                {
                                    bmp = CreateCircularBitmap(img, 48);
                                }
                            }
                        }
                    }
                    else if (!url.Contains(".."))
                    {
                        string rel = url.TrimStart('/', '\\').Replace('/', Path.DirectorySeparatorChar);
                        string fullPath = Path.Combine(appDir, rel);
                        if (!File.Exists(fullPath))
                        {
                            fullPath = Path.Combine(appDir, "web", rel);
                        }
                        if (File.Exists(fullPath))
                        {
                            bmp = LoadCircularBitmapFromFile(fullPath, 48);
                        }
                    }
                }
                catch
                {
                    bmp = null;
                }

                RunOnUi(() =>
                {
                    avatarLoading.Remove(url);
                    if (bmp == null)
                    {
                        avatarFailed.Add(url);
                        return;
                    }

                    if (!avatarCache.ContainsKey(url))
                    {
                        while (avatarCache.Count >= MaxAvatarCache && avatarCacheOrder.Count > 0)
                        {
                            string oldestKey = avatarCacheOrder.Dequeue();
                            Bitmap oldestBmp;
                            if (avatarCache.TryGetValue(oldestKey, out oldestBmp))
                            {
                                avatarCache.Remove(oldestKey);
                                if (oldestBmp != null) oldestBmp.Dispose();
                            }
                        }
                        avatarCache[url] = bmp;
                        avatarCacheOrder.Enqueue(url);
                    }
                    else
                    {
                        bmp.Dispose();
                    }

                    if (Visible) Invalidate();
                });
            });

            return null;
        }

        private static void DrawBitmapWithAlpha(Graphics g, Bitmap bmp, Rectangle dest, float alpha)
        {
            if (bmp == null) return;
            if (alpha >= 0.99f)
            {
                g.DrawImage(bmp, dest);
                return;
            }
            var cm = new ColorMatrix { Matrix33 = Math.Max(0.05f, Math.Min(1f, alpha)) };
            using (var attrs = new ImageAttributes())
            {
                attrs.SetColorMatrix(cm, ColorMatrixFlag.Default, ColorAdjustType.Bitmap);
                g.DrawImage(bmp, dest, 0, 0, bmp.Width, bmp.Height, GraphicsUnit.Pixel, attrs);
            }
        }

        public void ShowDockManual()
        {
            long now = DockClient.NowUnixMs();
            autoHide.ShowManual(now);
            SyncFormVisibility();
            PostDockStateNow();
            NotifyStateChanged();
        }

        public void HideDockManual()
        {
            if (autoHide.SettingsOpen)
            {
                CloseSettingsPanel(restoreClickThrough: true);
            }
            autoHide.HideManual();
            SyncFormVisibility();
            PostDockStateNow();
            NotifyStateChanged();
        }

        public void ToggleDockManual()
        {
            if (autoHide.IsVisible) HideDockManual();
            else ShowDockManual();
        }

        public void ToggleClickThrough()
        {
            settings.ClickThrough = !settings.ClickThrough;
            settings.Save(settingsPath);
            if (!autoHide.SettingsOpen)
            {
                ApplyClickThroughStyle(settings.ClickThrough);
            }
            if (chkClickThrough != null) chkClickThrough.Checked = settings.ClickThrough;
            Invalidate();
            NotifyStateChanged();
        }

        public void OpenSettingsPanel()
        {
            long now = DockClient.NowUnixMs();
            if (!autoHide.SettingsOpen)
            {
                clickThroughBeforeSettings = settings.ClickThrough;
                ApplyClickThroughStyle(false);
            }
            autoHide.SetSettingsOpen(true, now);
            SyncSettingsControlsFromModel();
            settingsPanel.Visible = true;
            SyncFormVisibility();
            UpdateRoundedRegionAndLayout();
            PostDockStateNow();
            NotifyStateChanged();
        }

        public void CloseSettingsPanel(bool restoreClickThrough = true)
        {
            activeHotkeyCaptureTarget = null;
            settingsPanel.Visible = false;
            autoHide.SetSettingsOpen(false, DockClient.NowUnixMs());
            if (restoreClickThrough)
            {
                ApplyClickThroughStyle(clickThroughBeforeSettings);
                settings.ClickThrough = clickThroughBeforeSettings;
                settings.Save(settingsPath);
            }
            Invalidate();
            PostDockStateNow();
            NotifyStateChanged();
        }

        private float GetDpiScale()
        {
            try
            {
                if (IsHandleCreated)
                {
                    uint dpi = GetDpiForWindow(Handle);
                    if (dpi >= 96 && dpi <= 480) return dpi / 96f;
                }
            }
            catch
            {
            }

            try
            {
                using (var g = CreateGraphics())
                {
                    if (g.DpiX >= 96f) return g.DpiX / 96f;
                }
            }
            catch
            {
            }

            return 1.0f;
        }

        private int S(int px)
        {
            return (int)Math.Round(px * GetDpiScale());
        }

        private void ApplyPositionForMonitor()
        {
            Screen target = Screen.PrimaryScreen;
            MonitorBounds saved = null;

            foreach (Screen scr in Screen.AllScreens)
            {
                MonitorBounds candidate;
                if (settings.MonitorPositions.TryGetValue(scr.DeviceName, out candidate) && candidate != null)
                {
                    Rectangle rect = new Rectangle(candidate.X, candidate.Y, Math.Max(260, candidate.Width), Math.Max(320, candidate.Height));
                    if (scr.WorkingArea.IntersectsWith(rect))
                    {
                        target = scr;
                        saved = candidate;
                        break;
                    }
                }
            }

            if (saved != null)
            {
                Width = Math.Max(S(300), saved.Width);
                Height = Math.Max(S(360), saved.Height);
                int clampedX = Math.Max(target.WorkingArea.Left, Math.Min(saved.X, target.WorkingArea.Right - Width));
                int clampedY = Math.Max(target.WorkingArea.Top, Math.Min(saved.Y, target.WorkingArea.Bottom - Height));
                Location = new Point(clampedX, clampedY);
            }
            else
            {
                ResetPositionToDefault();
            }
        }

        private void ResetPositionToDefault()
        {
            Screen scr = Screen.PrimaryScreen;
            int w = S(340);
            int h = Math.Max(S(420), (int)Math.Round(scr.WorkingArea.Height * 0.70));
            int margin = S(16);
            int x = scr.WorkingArea.Right - w - margin;
            int y = scr.WorkingArea.Top + (scr.WorkingArea.Height - h) / 2;

            Width = w;
            Height = h;
            Location = new Point(x, y);
            SaveCurrentMonitorPosition();
        }

        private void SaveCurrentMonitorPosition()
        {
            Screen scr = Screen.FromControl(this);
            settings.MonitorPositions[scr.DeviceName] = new MonitorBounds
            {
                X = Left,
                Y = Top,
                Width = Width,
                Height = Height
            };
            settings.Save(settingsPath);
        }

        private void UpdateRoundedRegionAndLayout()
        {
            if (Width <= 0 || Height <= 0) return;

            int radius = S(10);
            IntPtr hRgn = CreateRoundRectRgn(0, 0, Width + 1, Height + 1, radius * 2, radius * 2);
            if (hRgn != IntPtr.Zero)
            {
                Region = Region.FromHrgn(hRgn);
                DeleteObject(hRgn);
            }

            int headerH = S(44);
            int btnSize = S(26);
            int pad = S(10);
            closeButtonRect = new Rectangle(Width - pad - btnSize, (headerH - btnSize) / 2, btnSize, btnSize);
            gearButtonRect = new Rectangle(closeButtonRect.Left - S(6) - btnSize, (headerH - btnSize) / 2, btnSize, btnSize);

            if (settingsPanel != null)
            {
                int topY = GetCommentsTopY();
                int footerH = S(30);
                settingsPanel.SetBounds(S(8), topY, Math.Max(100, Width - S(16)), Math.Max(100, Height - topY - footerH - S(4)));
            }
        }

        private int GetCommentsTopY()
        {
            // Header (44) + Tap-Tap block (76) + Stats row (30) + dividers
            return S(156);
        }

        private void ApplyOpacityAndBackdrop()
        {
            double alpha = Math.Max(0.25, Math.Min(0.85, settings.OpacityPercent / 100.0));
            Opacity = alpha;
            TryEnableAcrylicBackdrop((byte)Math.Round(alpha * 255));
            Invalidate();
        }

        private void TryEnableAcrylicBackdrop(byte alphaByte)
        {
            if (!IsHandleCreated) return;
            try
            {
                uint abgr = ((uint)alphaByte << 24) | 0x00120E0Cu;
                var accent = new AccentPolicy
                {
                    AccentState = 4, // ACCENT_ENABLE_ACRYLICBLURBEHIND
                    AccentFlags = 2,
                    GradientColor = abgr,
                    AnimationId = 0
                };
                int size = Marshal.SizeOf(accent);
                IntPtr ptr = Marshal.AllocHGlobal(size);
                try
                {
                    Marshal.StructureToPtr(accent, ptr, false);
                    var data = new WindowCompositionAttributeData
                    {
                        Attribute = 19, // WCA_ACCENT_POLICY
                        Data = ptr,
                        SizeOfData = size
                    };
                    SetWindowCompositionAttribute(Handle, ref data);
                }
                finally
                {
                    Marshal.FreeHGlobal(ptr);
                }
            }
            catch
            {
                // Solid translucent scrim fallback remains active via BackColor + Opacity.
            }
        }

        private void ApplyExcludeFromCapture()
        {
            if (!IsHandleCreated) return;
            uint flag = settings.ExcludeFromCapture ? WDA_EXCLUDEFROMCAPTURE : WDA_NONE;
            bool ok = false;
            try
            {
                ok = SetWindowDisplayAffinity(Handle, flag);
            }
            catch
            {
                ok = false;
            }
            excludeCaptureFailed = settings.ExcludeFromCapture && !ok;
            if (lblExcludeWarn != null)
            {
                lblExcludeWarn.Visible = excludeCaptureFailed;
            }
        }

        private void ApplyClickThroughStyle(bool enable)
        {
            if (!IsHandleCreated) return;
            int ex = GetWindowLong(Handle, GWL_EXSTYLE);
            ex |= WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_LAYERED;
            if (enable) ex |= WS_EX_TRANSPARENT;
            else ex &= ~WS_EX_TRANSPARENT;
            SetWindowLong(Handle, GWL_EXSTYLE, ex);
            SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        }

        private void RegisterAllHotkeys(bool notifyOnFailure)
        {
            if (!IsHandleCreated) return;
            UnregisterAllHotkeys();

            hotkeyFailed.Clear();
            var failedNames = new List<string>();

            RegisterSingleHotkey(HotkeyIdToggle, settings.HotkeyToggle, "Tampil/Sembunyi", failedNames);
            RegisterSingleHotkey(HotkeyIdClickThrough, settings.HotkeyClickThrough, "Click-through", failedNames);
            RegisterSingleHotkey(HotkeyIdSettings, settings.HotkeySettings, "Pengaturan", failedNames);

            UpdateHotkeyButtonsText();

            if (notifyOnFailure && failedNames.Count > 0)
            {
                var handler = HotkeyConflictNotified;
                if (handler != null)
                {
                    handler("Hotkey konflik/gagal daftar: " + string.Join(", ", failedNames.ToArray()));
                }
            }
        }

        private void RegisterSingleHotkey(int id, HotkeyBinding binding, string label, List<string> failedNames)
        {
            bool ok = false;
            if (binding != null && binding.VirtualKey > 0)
            {
                try
                {
                    ok = RegisterHotKey(Handle, id, binding.Modifiers, (uint)binding.VirtualKey);
                }
                catch
                {
                    ok = false;
                }
            }
            hotkeyFailed[id] = !ok;
            if (!ok)
            {
                failedNames.Add(label + " (" + (binding != null ? binding.FormatDisplay() : "-") + ")");
            }
        }

        private void UnregisterAllHotkeys()
        {
            if (!IsHandleCreated) return;
            try { UnregisterHotKey(Handle, HotkeyIdToggle); } catch { }
            try { UnregisterHotKey(Handle, HotkeyIdClickThrough); } catch { }
            try { UnregisterHotKey(Handle, HotkeyIdSettings); } catch { }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_MOUSEACTIVATE && !autoHide.SettingsOpen)
            {
                m.Result = (IntPtr)MA_NOACTIVATE;
                return;
            }

            if (m.Msg == WM_HOTKEY)
            {
                int id = m.WParam.ToInt32();
                if (id == HotkeyIdToggle)
                {
                    ToggleDockManual();
                    return;
                }
                if (id == HotkeyIdClickThrough)
                {
                    ToggleClickThrough();
                    return;
                }
                if (id == HotkeyIdSettings)
                {
                    if (autoHide.SettingsOpen) CloseSettingsPanel(restoreClickThrough: true);
                    else OpenSettingsPanel();
                    return;
                }
            }

            base.WndProc(ref m);
        }

        private void SyncFormVisibility()
        {
            if (autoHide.IsVisible)
            {
                if (!Visible)
                {
                    Show();
                    ApplyExcludeFromCapture();
                    ApplyClickThroughStyle(!autoHide.SettingsOpen && settings.ClickThrough);
                }
                Invalidate();
            }
            else
            {
                if (Visible)
                {
                    Hide();
                }
            }
        }

        private void PostDockStateNow()
        {
            client.PostDockStateAsync(autoHide.IsVisible, autoHide.ManualHidden, wsConnected);
        }

        private void NotifyStateChanged()
        {
            var handler = StateChanged;
            if (handler != null) handler();
        }

        private void RunOnUi(Action action)
        {
            if (IsDisposed || !IsHandleCreated) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(action); } catch { }
            }
            else
            {
                action();
            }
        }

        private void OnClientConnectionChanged(bool connected)
        {
            RunOnUi(() =>
            {
                wsConnected = connected;
                PostDockStateNow();
                if (Visible) Invalidate();
            });
        }

        private void OnClientStatsReceived(DockStatsData stats)
        {
            RunOnUi(() =>
            {
                latestStats = stats ?? latestStats;
                if (Visible) Invalidate();
            });
        }

        private void OnMilestoneStepLoaded(int step)
        {
            RunOnUi(() =>
            {
                if (step > 0) milestoneStep = step;
                if (Visible) Invalidate();
            });
        }

        private void OnClientFeedItemReceived(DockFeedItem item)
        {
            if (item == null) return;
            RunOnUi(() =>
            {
                if (!deduper.TryAdd(item.Id)) return;

                feedItems.Add(item);
                while (feedItems.Count > MaxFeedItems)
                {
                    feedItems.RemoveAt(0);
                }
                lastSeenEvent = item;

                bool isGift = item.Kind == DockFeedKind.Gift;
                bool visChanged = autoHide.OnEvent(isGift, item.IsHistory, DockClient.NowUnixMs());
                if (visChanged)
                {
                    SyncFormVisibility();
                    PostDockStateNow();
                    NotifyStateChanged();
                }
                else if (Visible)
                {
                    Invalidate();
                }
            });
        }

        private void OnClientDockControlReceived(string action)
        {
            RunOnUi(() =>
            {
                if (action == "show") ShowDockManual();
                else if (action == "hide") HideDockManual();
                else if (action == "toggle") ToggleDockManual();
            });
        }

        private void OnOneSecondTick(object sender, EventArgs e)
        {
            long now = DockClient.NowUnixMs();
            bool visChanged = autoHide.Tick(now);
            if (visChanged)
            {
                SyncFormVisibility();
                PostDockStateNow();
                NotifyStateChanged();
            }
            else if (Visible && !autoHide.SettingsOpen)
            {
                Invalidate();
            }

            heartbeatTickCounter++;
            if (heartbeatTickCounter >= 10)
            {
                heartbeatTickCounter = 0;
                PostDockStateNow();
            }
        }

        private void OnDockFormClosing(object sender, FormClosingEventArgs e)
        {
            if (!allowRealClose && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                HideDockManual();
            }
        }

        private void OnDockMouseDown(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left) return;

            if (closeButtonRect.Contains(e.Location))
            {
                HideDockManual();
                return;
            }

            if (gearButtonRect.Contains(e.Location))
            {
                if (autoHide.SettingsOpen) CloseSettingsPanel(restoreClickThrough: true);
                else OpenSettingsPanel();
                return;
            }

            int headerH = S(44);
            if (e.Y <= headerH && !settings.LockPosition)
            {
                isDragging = true;
                dragStartCursor = Cursor.Position;
                dragStartForm = Location;
            }
        }

        private void OnDockMouseMove(object sender, MouseEventArgs e)
        {
            if (!isDragging) return;
            Point cur = Cursor.Position;
            Location = new Point(dragStartForm.X + (cur.X - dragStartCursor.X), dragStartForm.Y + (cur.Y - dragStartCursor.Y));
        }

        private void OnDockMouseUp(object sender, MouseEventArgs e)
        {
            if (!isDragging) return;
            isDragging = false;
            SaveCurrentMonitorPosition();
        }

        private void OnDockKeyDown(object sender, KeyEventArgs e)
        {
            if (string.IsNullOrEmpty(activeHotkeyCaptureTarget)) return;

            Keys keyCode = e.KeyCode;
            if (keyCode == Keys.ControlKey || keyCode == Keys.ShiftKey || keyCode == Keys.Menu || keyCode == Keys.LWin || keyCode == Keys.RWin)
            {
                e.Handled = true;
                return;
            }

            if (keyCode == Keys.Escape)
            {
                activeHotkeyCaptureTarget = null;
                UpdateHotkeyButtonsText();
                e.Handled = true;
                return;
            }

            uint mods = 0;
            if (e.Control) mods |= HotkeyBinding.ModControl;
            if (e.Shift) mods |= HotkeyBinding.ModShift;
            if (e.Alt) mods |= HotkeyBinding.ModAlt;

            var binding = new HotkeyBinding(mods, (int)keyCode);
            if (activeHotkeyCaptureTarget == "toggle") settings.HotkeyToggle = binding;
            else if (activeHotkeyCaptureTarget == "clickthrough") settings.HotkeyClickThrough = binding;
            else if (activeHotkeyCaptureTarget == "settings") settings.HotkeySettings = binding;

            activeHotkeyCaptureTarget = null;
            settings.Save(settingsPath);
            RegisterAllHotkeys(notifyOnFailure: true);
            Invalidate();
            e.Handled = true;
            e.SuppressKeyPress = true;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            // Base dark scrim & crisp hairline border
            using (var bgBrush = new SolidBrush(Color.FromArgb(12, 14, 18)))
            {
                g.FillRectangle(bgBrush, ClientRectangle);
            }
            using (var borderPen = new Pen(Color.FromArgb(46, 255, 255, 255), 1f))
            {
                g.DrawRectangle(borderPen, 0, 0, Width - 1, Height - 1);
            }

            int pad = S(12);
            int headerH = S(44);
            int numAlpha = wsConnected ? 255 : 135;

            DrawHeader(g, pad, headerH, numAlpha);
            DrawTapTapAndStats(g, pad, headerH, numAlpha);
            if (!autoHide.SettingsOpen)
            {
                DrawCommentsArea(g, pad, GetCommentsTopY(), Height - S(30));
            }
            DrawFooter(g, pad, Height - S(30), S(30));
        }

        private void DrawHeader(Graphics g, int pad, int headerH, int numAlpha)
        {
            using (var divPen = new Pen(Color.FromArgb(30, 255, 255, 255), 1f))
            {
                g.DrawLine(divPen, pad, headerH, Width - pad, headerH);
            }

            int chipY = S(9);
            int chipH = S(26);
            int x = pad;

            // TikTok chip
            string ttText = DockFormatter.FormatCount(latestStats.TtViewers);
            x = DrawPlatformChip(g, x, chipY, chipH, "tiktok", "TT", ttText, Color.FromArgb(254, 44, 85), latestStats.TtConnected, numAlpha);
            x += S(8);

            // YouTube chip (null -> "—")
            string ytText = latestStats.YtViewers.HasValue ? DockFormatter.FormatCount(latestStats.YtViewers.Value) : "\u2014";
            x = DrawPlatformChip(g, x, chipY, chipH, "youtube", "YT", ytText, Color.FromArgb(255, 0, 51), latestStats.YtConnected, numAlpha);

            if (!wsConnected && x + S(58) < gearButtonRect.Left)
            {
                using (var f = new Font("Segoe UI", 7.5f, FontStyle.Bold))
                using (var b = new SolidBrush(Color.FromArgb(255, 193, 7)))
                {
                    g.DrawString("Core putus", f, b, x + S(6), chipY + S(6));
                }
            }

            DrawHeaderIconButton(g, gearButtonRect, autoHide.SettingsOpen ? Color.FromArgb(59, 130, 246) : Color.FromArgb(36, 255, 255, 255), "\u2699");
            DrawHeaderIconButton(g, closeButtonRect, Color.FromArgb(36, 255, 255, 255), "\u00D7");
        }

        private int DrawPlatformChip(Graphics g, int x, int y, int h, string platformKey, string fallbackTag, string countText, Color accent, bool connected, int numAlpha)
        {
            Bitmap logo;
            platformLogos.TryGetValue(platformKey, out logo);

            using (var tagFont = new Font("Segoe UI", 8f, FontStyle.Bold))
            using (var numFont = new Font("Segoe UI", 9.5f, FontStyle.Bold))
            {
                int dotSize = S(8);
                int iconSize = S(16);
                int visualW = logo != null ? iconSize : (int)Math.Ceiling(g.MeasureString(fallbackTag, tagFont).Width);
                int numW = (int)Math.Ceiling(g.MeasureString(countText, numFont).Width);
                int chipW = S(8) + dotSize + S(6) + visualW + S(5) + numW + S(8);

                var rect = new Rectangle(x, y, chipW, h);
                using (var bg = new SolidBrush(Color.FromArgb(26, 255, 255, 255)))
                using (var path = CreateRoundedPath(rect, S(6)))
                {
                    g.FillPath(bg, path);
                }

                Color dotColor = connected ? Color.FromArgb(61, 220, 132) : Color.FromArgb(255, 82, 82);
                using (var dotBrush = new SolidBrush(dotColor))
                {
                    g.FillEllipse(dotBrush, x + S(7), y + (h - dotSize) / 2, dotSize, dotSize);
                }

                int visualX = x + S(7) + dotSize + S(5);
                if (logo != null)
                {
                    DrawBitmapWithAlpha(g, logo, new Rectangle(visualX, y + (h - iconSize) / 2, iconSize, iconSize), numAlpha / 255f);
                }
                else
                {
                    using (var tagBrush = new SolidBrush(Color.FromArgb(numAlpha, accent)))
                    {
                        g.DrawString(fallbackTag, tagFont, tagBrush, visualX, y + S(5));
                    }
                }

                using (var numBrush = new SolidBrush(Color.FromArgb(numAlpha, 248, 250, 252)))
                {
                    g.DrawString(countText, numFont, numBrush, visualX + visualW + S(4), y + S(4));
                }

                return x + chipW;
            }
        }

        private void DrawHeaderIconButton(Graphics g, Rectangle rect, Color bgColor, string glyph)
        {
            using (var bg = new SolidBrush(bgColor))
            using (var path = CreateRoundedPath(rect, S(6)))
            {
                g.FillPath(bg, path);
            }
            using (var f = new Font("Segoe UI", 10f, FontStyle.Bold))
            using (var br = new SolidBrush(Color.FromArgb(235, 240, 245)))
            using (var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                g.DrawString(glyph, f, br, rect, sf);
            }
        }

        private void DrawTapTapAndStats(Graphics g, int pad, int startY, int numAlpha)
        {
            int y = startY + S(8);
            int contentW = Width - (pad * 2);

            // Row 1: "Tap-Tap sesi ini" + delta
            using (var lblFont = new Font("Segoe UI", 8.5f, FontStyle.Regular))
            using (var deltaFont = new Font("Segoe UI", 8.5f, FontStyle.Bold))
            using (var lblBrush = new SolidBrush(Color.FromArgb(190, 203, 213, 225)))
            {
                Bitmap ttLogo;
                if (platformLogos.TryGetValue("tiktok", out ttLogo) && ttLogo != null)
                {
                    int iconSz = S(14);
                    DrawBitmapWithAlpha(g, ttLogo, new Rectangle(pad, y + S(1), iconSz, iconSz), numAlpha / 255f);
                    g.DrawString("Tap-Tap sesi ini", lblFont, lblBrush, pad + iconSz + S(6), y);
                }
                else
                {
                    using (var accentBrush = new SolidBrush(Color.FromArgb(254, 44, 85)))
                    {
                        g.FillEllipse(accentBrush, pad, y + S(4), S(6), S(6));
                    }
                    g.DrawString("Tap-Tap sesi ini", lblFont, lblBrush, pad + S(10), y);
                }

                string deltaStr = "+" + DockFormatter.FormatCount(latestStats.TtTapTapDelta) + "/mnt";
                Color deltaColor = latestStats.TtTapTapDelta > 0
                    ? Color.FromArgb(numAlpha, 61, 220, 132)
                    : Color.FromArgb(numAlpha, 148, 163, 184);
                using (var dBrush = new SolidBrush(deltaColor))
                using (var sfRight = new StringFormat { Alignment = StringAlignment.Far })
                {
                    g.DrawString(deltaStr, deltaFont, dBrush, new RectangleF(pad, y, contentW, S(18)), sfRight);
                }
            }

            // Row 2: 20px semibold formatted count + "menuju X"
            y += S(17);
            long nextMs = DockFormatter.NextMilestone(latestStats.TtTapTapSession, milestoneStep);
            string likesText = DockFormatter.FormatCount(latestStats.TtTapTapSession);
            string targetText = "menuju " + DockFormatter.FormatCount(nextMs);

            using (var bigFont = new Font("Segoe UI Semibold", 15f, FontStyle.Bold))
            using (var subFont = new Font("Segoe UI", 8f, FontStyle.Regular))
            using (var bigBrush = new SolidBrush(Color.FromArgb(numAlpha, 255, 255, 255)))
            using (var subBrush = new SolidBrush(Color.FromArgb(180, 148, 163, 184)))
            using (var sfRight = new StringFormat { Alignment = StringAlignment.Far })
            {
                g.DrawString(likesText, bigFont, bigBrush, pad, y);
                g.DrawString(targetText, subFont, subBrush, new RectangleF(pad, y + S(10), contentW, S(16)), sfRight);
            }

            // Row 3: 4px progress bar
            y += S(30);
            int barH = S(4);
            var trackRect = new Rectangle(pad, y, contentW, barH);
            using (var trackBrush = new SolidBrush(Color.FromArgb(45, 255, 255, 255)))
            {
                g.FillRectangle(trackBrush, trackRect);
            }
            float progress = DockFormatter.MilestoneProgress(latestStats.TtTapTapSession, milestoneStep);
            int fillW = Math.Max(0, Math.Min(contentW, (int)Math.Round(contentW * progress)));
            if (fillW > 0)
            {
                using (var fillBrush = new SolidBrush(Color.FromArgb(254, 44, 85)))
                {
                    g.FillRectangle(fillBrush, pad, y, fillW, barH);
                }
            }

            // Row 4: Follow | Share | Chat/mnt gabungan
            y += S(12);
            long combinedRate = latestStats.YtChatRate + latestStats.TtChatRate;
            string statsLine = string.Format(
                "Follow {0}   |   Share {1}   |   {2} chat/mnt",
                DockFormatter.FormatCount(latestStats.TtFollowSession),
                DockFormatter.FormatCount(latestStats.TtShareSession),
                DockFormatter.FormatCount(combinedRate)
            );
            using (var statFont = new Font("Segoe UI", 8.5f, FontStyle.Regular))
            using (var statBrush = new SolidBrush(Color.FromArgb(numAlpha, 226, 232, 240)))
            {
                g.DrawString(statsLine, statFont, statBrush, pad, y);
            }

            int bottomDivY = GetCommentsTopY() - S(4);
            using (var divPen = new Pen(Color.FromArgb(30, 255, 255, 255), 1f))
            {
                g.DrawLine(divPen, pad, bottomDivY, Width - pad, bottomDivY);
            }
        }

        private void DrawCommentsArea(Graphics g, int pad, int topY, int bottomY)
        {
            int contentW = Width - (pad * 2);
            int availableH = bottomY - topY;
            if (availableH <= S(20)) return;

            var clipState = g.Save();
            g.SetClip(new Rectangle(0, topY, Width, availableH));

            long nowMs = DockClient.NowUnixMs();
            bool isQuiet = lastSeenEvent == null || (nowMs - lastSeenEvent.TimestampMs) >= (settings.IdleSeconds * 1000L);
            int curBottom = bottomY - S(6);

            if (isQuiet || feedItems.Count == 0)
            {
                int waitH = S(22);
                using (var f = new Font("Segoe UI", 8.5f, FontStyle.Italic))
                using (var br = new SolidBrush(Color.FromArgb(165, 148, 163, 184)))
                {
                    g.DrawString("Menunggu chat\u2026", f, br, pad, curBottom - waitH);
                }
                curBottom -= waitH + S(4);
            }

            // Draw newest items from bottom upward so newest stays anchored at bottom.
            int total = feedItems.Count;
            using (var badgeFont = new Font("Segoe UI", 7.5f, FontStyle.Bold))
            using (var nameFont = new Font("Segoe UI Semibold", 9f, FontStyle.Bold))
            using (var msgFont = new Font("Segoe UI", 9f, FontStyle.Regular))
            using (var timeFont = new Font("Segoe UI", 7.5f, FontStyle.Regular))
            {
                for (int i = total - 1; i >= 0; i--)
                {
                    if (curBottom <= topY) break;
                    var item = feedItems[i];

                    // Fade older messages down to 45% alpha floor.
                    float ratio = total <= 1 ? 1f : (float)i / (float)(total - 1);
                    int alpha = (int)Math.Round((0.45f + 0.55f * ratio) * 255f);

                    int itemH = MeasureFeedItemHeight(g, item, contentW, msgFont);
                    int itemY = curBottom - itemH;

                    DrawFeedItem(g, item, pad, itemY, contentW, itemH, alpha, nowMs, badgeFont, nameFont, msgFont, timeFont);
                    curBottom = itemY - S(6);
                }
            }

            g.Restore(clipState);
        }

        private int MeasureFeedItemHeight(Graphics g, DockFeedItem item, int contentW, Font msgFont)
        {
            if (item.Kind != DockFeedKind.Chat)
            {
                return S(32);
            }

            int avatarColW = S(34);
            int innerW = Math.Max(S(80), contentW - S(16) - avatarColW);
            int lineH = (int)Math.Ceiling(msgFont.GetHeight(g));
            int maxTextH = lineH * 3;
            using (var sf = new StringFormat { Trimming = StringTrimming.EllipsisCharacter })
            {
                SizeF measured = g.MeasureString(item.Message ?? "", msgFont, innerW, sf);
                int textH = Math.Min(maxTextH, Math.Max(lineH, (int)Math.Ceiling(measured.Height)));
                return Math.Max(S(40), S(24) + textH + S(6));
            }
        }

        private void DrawFeedItem(
            Graphics g,
            DockFeedItem item,
            int x,
            int y,
            int w,
            int h,
            int alpha,
            long nowMs,
            Font badgeFont,
            Font nameFont,
            Font msgFont,
            Font timeFont)
        {
            Color tint = Color.FromArgb(18, 255, 255, 255);
            if (item.Kind == DockFeedKind.Gift) tint = Color.FromArgb(31, 245, 158, 11);       // 12% gold
            else if (item.Kind == DockFeedKind.Follow) tint = Color.FromArgb(26, 61, 220, 132); // 10% green
            else if (item.Kind == DockFeedKind.Share) tint = Color.FromArgb(26, 59, 130, 246);  // 10% blue

            var cardRect = new Rectangle(x, y, w, h);
            using (var bg = new SolidBrush(tint))
            using (var path = CreateRoundedPath(cardRect, S(6)))
            {
                g.FillPath(bg, path);
            }

            float alphaF = alpha / 255f;
            int innerX = x + S(8);
            bool isMini = item.Kind != DockFeedKind.Chat;
            int avatarSize = isMini ? S(22) : S(28);
            int avatarY = isMini ? (y + (h - avatarSize) / 2) : (y + S(6));
            var avatarRect = new Rectangle(innerX, avatarY, avatarSize, avatarSize);

            // User profile avatar (async cached) with crisp initial fallback
            Bitmap avatarBmp = GetOrFetchAvatar(item.AvatarUrl);
            if (avatarBmp != null)
            {
                DrawBitmapWithAlpha(g, avatarBmp, avatarRect, alphaF);
            }
            else
            {
                Color fallbackBg = item.Platform == "youtube"
                    ? Color.FromArgb(alpha, 127, 29, 29)
                    : (item.Platform == "kick" ? Color.FromArgb(alpha, 20, 83, 45) : Color.FromArgb(alpha, 51, 65, 85));
                using (var avBg = new SolidBrush(fallbackBg))
                {
                    g.FillEllipse(avBg, avatarRect);
                }
                string initial = !string.IsNullOrEmpty(item.Username)
                    ? item.Username.Trim().Substring(0, 1).ToUpperInvariant()
                    : "?";
                using (var initFont = new Font("Segoe UI Semibold", isMini ? 8f : 9.5f, FontStyle.Bold))
                using (var initBrush = new SolidBrush(Color.FromArgb(alpha, 248, 250, 252)))
                using (var sfCenter = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                {
                    g.DrawString(initial, initFont, initBrush, avatarRect, sfCenter);
                }
            }

            // Platform logo badge anchored on bottom-right corner of avatar (Chalert style)
            int platSize = isMini ? S(11) : S(13);
            var platRect = new Rectangle(avatarRect.Right - platSize + S(2), avatarRect.Bottom - platSize + S(2), platSize, platSize);
            using (var ringBrush = new SolidBrush(Color.FromArgb(240, 12, 14, 18)))
            {
                g.FillEllipse(ringBrush, platRect.X - 1, platRect.Y - 1, platRect.Width + 2, platRect.Height + 2);
            }

            Bitmap platLogo;
            if (platformLogos.TryGetValue(item.Platform ?? "", out platLogo) && platLogo != null)
            {
                DrawBitmapWithAlpha(g, platLogo, platRect, alphaF);
            }
            else
            {
                Color platFallbackColor = item.Platform == "youtube"
                    ? Color.FromArgb(alpha, 255, 0, 51)
                    : (item.Platform == "kick" ? Color.FromArgb(alpha, 83, 252, 24) : Color.FromArgb(alpha, 254, 44, 85));
                using (var pBrush = new SolidBrush(platFallbackColor))
                {
                    g.FillEllipse(pBrush, platRect);
                }
            }

            string relTime = DockFormatter.FormatRelativeTime(item.TimestampMs, nowMs);
            int timeW = S(46);
            int textX = avatarRect.Right + S(8);
            int nameMaxW = Math.Max(S(60), (x + w - S(10) - timeW) - textX);

            if (isMini)
            {
                using (var tBrush = new SolidBrush(Color.FromArgb((int)(alpha * 0.7), 148, 163, 184)))
                using (var sfRight = new StringFormat { Alignment = StringAlignment.Far, LineAlignment = StringAlignment.Center })
                {
                    g.DrawString(relTime, timeFont, tBrush, new RectangleF(x + w - S(8) - timeW, y, timeW, h), sfRight);
                }

                string miniLine = string.Format("{0} {1}", item.Username, item.Message);
                Color miniColor = item.Kind == DockFeedKind.Gift
                    ? Color.FromArgb(alpha, 253, 224, 71)
                    : (item.Kind == DockFeedKind.Follow ? Color.FromArgb(alpha, 134, 239, 172) : Color.FromArgb(alpha, 147, 197, 253));
                using (var br = new SolidBrush(miniColor))
                using (var sfEllip = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap, LineAlignment = StringAlignment.Center })
                {
                    g.DrawString(miniLine, nameFont, br, new RectangleF(textX, y, nameMaxW, h), sfEllip);
                }
                return;
            }

            using (var tBrush = new SolidBrush(Color.FromArgb((int)(alpha * 0.7), 148, 163, 184)))
            using (var sfRight = new StringFormat { Alignment = StringAlignment.Far })
            {
                g.DrawString(relTime, timeFont, tBrush, new RectangleF(x + w - S(8) - timeW, y + S(6), timeW, S(16)), sfRight);
            }

            using (var nBrush = new SolidBrush(Color.FromArgb(alpha, 248, 250, 252)))
            using (var sfName = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
            {
                g.DrawString(item.Username ?? "Penonton", nameFont, nBrush, new RectangleF(textX, y + S(5), nameMaxW, S(18)), sfName);
            }

            int msgY = y + S(23);
            int msgW = Math.Max(S(60), (x + w - S(8)) - textX);
            int msgH = Math.Max(S(16), h - S(27));
            using (var mBrush = new SolidBrush(Color.FromArgb(alpha, 226, 232, 240)))
            using (var sfMsg = new StringFormat { Trimming = StringTrimming.EllipsisCharacter })
            {
                g.DrawString(item.Message ?? "", msgFont, mBrush, new RectangleF(textX, msgY, msgW, msgH), sfMsg);
            }
        }

        private void DrawFooter(Graphics g, int pad, int y, int h)
        {
            using (var divPen = new Pen(Color.FromArgb(30, 255, 255, 255), 1f))
            {
                g.DrawLine(divPen, pad, y, Width - pad, y);
            }

            string dur = DockFormatter.FormatDuration(latestStats.LiveStartedAt, DockClient.NowUnixSec());
            long combined = latestStats.YtChatRate + latestStats.TtChatRate;
            string mid = combined + "/mnt";
            bool ctActive = settings.ClickThrough && !autoHide.SettingsOpen;
            string rightText = ctActive
                ? "Tembus klik \u2022 " + (settings.HotkeyClickThrough != null ? settings.HotkeyClickThrough.FormatDisplay() : "Ctrl+Shift+X")
                : (settings.HotkeyToggle != null ? settings.HotkeyToggle.FormatDisplay() : "Ctrl+Shift+Z");

            using (var f = new Font("Segoe UI", 8f, FontStyle.Regular))
            using (var br = new SolidBrush(Color.FromArgb(190, 148, 163, 184)))
            using (var ctBrush = new SolidBrush(Color.FromArgb(230, 251, 191, 36)))
            using (var sfCenter = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            using (var sfRight = new StringFormat { Alignment = StringAlignment.Far, LineAlignment = StringAlignment.Center })
            using (var sfLeft = new StringFormat { Alignment = StringAlignment.Near, LineAlignment = StringAlignment.Center })
            {
                var rect = new RectangleF(pad, y, Width - (pad * 2), h);
                g.DrawString(dur, f, br, rect, sfLeft);
                if (!ctActive)
                {
                    g.DrawString(mid, f, br, rect, sfCenter);
                }
                g.DrawString(rightText, f, ctActive ? ctBrush : br, rect, sfRight);
            }
        }

        private static GraphicsPath CreateRoundedPath(Rectangle rect, int radius)
        {
            int d = Math.Max(2, radius * 2);
            var path = new GraphicsPath();
            path.AddArc(rect.X, rect.Y, d, d, 180, 90);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        private void BuildSettingsPanel()
        {
            settingsPanel = new Panel
            {
                Visible = false,
                AutoScroll = true,
                BackColor = Color.FromArgb(18, 22, 28),
                ForeColor = Color.FromArgb(241, 245, 249),
                Padding = new Padding(8)
            };

            int y = 6;
            int w = 296;

            var lblTitle = new Label
            {
                Text = "Pengaturan Central Dock",
                Font = new Font("Segoe UI Semibold", 9.5f, FontStyle.Bold),
                ForeColor = Color.White,
                Location = new Point(8, y),
                Size = new Size(w, 20)
            };
            settingsPanel.Controls.Add(lblTitle);
            y += 26;

            // Opacity 25-85%
            lblOpacityVal = new Label
            {
                Text = "Opacity: " + settings.OpacityPercent + "%",
                ForeColor = Color.FromArgb(203, 213, 225),
                Location = new Point(8, y),
                Size = new Size(w, 16)
            };
            settingsPanel.Controls.Add(lblOpacityVal);
            y += 18;

            trkOpacity = new TrackBar
            {
                Minimum = 25,
                Maximum = 85,
                TickFrequency = 10,
                Value = settings.OpacityPercent,
                Location = new Point(4, y),
                Size = new Size(w, 32),
                BackColor = Color.FromArgb(18, 22, 28)
            };
            trkOpacity.Scroll += (s, e) =>
            {
                settings.OpacityPercent = trkOpacity.Value;
                lblOpacityVal.Text = "Opacity: " + settings.OpacityPercent + "%";
                ApplyOpacityAndBackdrop();
                settings.Save(settingsPath);
            };
            settingsPanel.Controls.Add(trkOpacity);
            y += 36;

            // Idle seconds 5-60s
            lblIdleVal = new Label
            {
                Text = "Durasi sepi AUTO HIDE: " + settings.IdleSeconds + " detik",
                ForeColor = Color.FromArgb(203, 213, 225),
                Location = new Point(8, y),
                Size = new Size(w, 16)
            };
            settingsPanel.Controls.Add(lblIdleVal);
            y += 18;

            trkIdle = new TrackBar
            {
                Minimum = 5,
                Maximum = 60,
                TickFrequency = 5,
                Value = settings.IdleSeconds,
                Location = new Point(4, y),
                Size = new Size(w, 32),
                BackColor = Color.FromArgb(18, 22, 28)
            };
            trkIdle.Scroll += (s, e) =>
            {
                settings.IdleSeconds = trkIdle.Value;
                autoHide.IdleSeconds = settings.IdleSeconds;
                lblIdleVal.Text = "Durasi sepi AUTO HIDE: " + settings.IdleSeconds + " detik";
                settings.Save(settingsPath);
            };
            settingsPanel.Controls.Add(trkIdle);
            y += 36;

            chkAutoHide = MakeSettingCheck("AUTO HIDE aktif saat sepi", settings.AutoHide, 8, y, w);
            chkAutoHide.CheckedChanged += (s, e) =>
            {
                settings.AutoHide = chkAutoHide.Checked;
                autoHide.Enabled = settings.AutoHide;
                settings.Save(settingsPath);
            };
            settingsPanel.Controls.Add(chkAutoHide);
            y += 24;

            chkClickThrough = MakeSettingCheck("Click-through (tembus klik ke game)", settings.ClickThrough, 8, y, w);
            chkClickThrough.CheckedChanged += (s, e) =>
            {
                clickThroughBeforeSettings = chkClickThrough.Checked;
                settings.ClickThrough = chkClickThrough.Checked;
                settings.Save(settingsPath);
                NotifyStateChanged();
            };
            settingsPanel.Controls.Add(chkClickThrough);
            y += 24;

            chkExcludeObs = MakeSettingCheck("Sembunyikan dari OBS (Exclude capture)", settings.ExcludeFromCapture, 8, y, w);
            chkExcludeObs.CheckedChanged += (s, e) =>
            {
                settings.ExcludeFromCapture = chkExcludeObs.Checked;
                ApplyExcludeFromCapture();
                settings.Save(settingsPath);
            };
            settingsPanel.Controls.Add(chkExcludeObs);
            y += 22;

            lblExcludeWarn = new Label
            {
                Text = "Peringatan: SetWindowDisplayAffinity gagal di sistem ini.",
                ForeColor = Color.FromArgb(248, 113, 113),
                Font = new Font("Segoe UI", 7.5f),
                Location = new Point(8, y),
                Size = new Size(w, 16),
                Visible = false
            };
            settingsPanel.Controls.Add(lblExcludeWarn);
            y += 18;

            chkLockPos = MakeSettingCheck("Kunci posisi jendela dock", settings.LockPosition, 8, y, w);
            chkLockPos.CheckedChanged += (s, e) =>
            {
                settings.LockPosition = chkLockPos.Checked;
                settings.Save(settingsPath);
            };
            settingsPanel.Controls.Add(chkLockPos);
            y += 28;

            // Hotkey capturers
            btnHkToggle = MakeActionButton("", 8, y, w);
            btnHkToggle.Click += (s, e) => BeginHotkeyCapture("toggle");
            settingsPanel.Controls.Add(btnHkToggle);
            y += 28;

            btnHkClickThrough = MakeActionButton("", 8, y, w);
            btnHkClickThrough.Click += (s, e) => BeginHotkeyCapture("clickthrough");
            settingsPanel.Controls.Add(btnHkClickThrough);
            y += 28;

            btnHkSettings = MakeActionButton("", 8, y, w);
            btnHkSettings.Click += (s, e) => BeginHotkeyCapture("settings");
            settingsPanel.Controls.Add(btnHkSettings);
            y += 28;

            lblHkConflict = new Label
            {
                Text = "",
                ForeColor = Color.FromArgb(248, 113, 113),
                Font = new Font("Segoe UI", 7.5f),
                Location = new Point(8, y),
                Size = new Size(w, 26),
                Visible = false
            };
            settingsPanel.Controls.Add(lblHkConflict);
            y += 28;

            var btnReset = MakeActionButton("Reset posisi", 8, y, 142);
            btnReset.Click += (s, e) => ResetPositionToDefault();
            settingsPanel.Controls.Add(btnReset);

            var btnBack = MakeActionButton("Kembali", 158, y, 142);
            btnBack.BackColor = Color.FromArgb(37, 99, 235);
            btnBack.Click += (s, e) => CloseSettingsPanel(restoreClickThrough: true);
            settingsPanel.Controls.Add(btnBack);
            y += 34;

            var lblBorderlessNote = new Label
            {
                Text = "Dock hanya terlihat di atas game borderless/windowed. Game exclusive fullscreen tidak dapat ditembus jendela topmost.",
                ForeColor = Color.FromArgb(148, 163, 184),
                Font = new Font("Segoe UI", 7.5f),
                Location = new Point(8, y),
                Size = new Size(w, 42)
            };
            settingsPanel.Controls.Add(lblBorderlessNote);

            Controls.Add(settingsPanel);
            UpdateHotkeyButtonsText();
        }

        private void SyncSettingsControlsFromModel()
        {
            trkOpacity.Value = settings.OpacityPercent;
            lblOpacityVal.Text = "Opacity: " + settings.OpacityPercent + "%";
            trkIdle.Value = settings.IdleSeconds;
            lblIdleVal.Text = "Durasi sepi AUTO HIDE: " + settings.IdleSeconds + " detik";
            chkAutoHide.Checked = settings.AutoHide;
            chkClickThrough.Checked = settings.ClickThrough;
            chkExcludeObs.Checked = settings.ExcludeFromCapture;
            lblExcludeWarn.Visible = excludeCaptureFailed;
            chkLockPos.Checked = settings.LockPosition;
            UpdateHotkeyButtonsText();
        }

        private void BeginHotkeyCapture(string target)
        {
            activeHotkeyCaptureTarget = target;
            UpdateHotkeyButtonsText();
            Focus();
        }

        private void UpdateHotkeyButtonsText()
        {
            if (btnHkToggle == null) return;
            bool f1 = hotkeyFailed.ContainsKey(HotkeyIdToggle) && hotkeyFailed[HotkeyIdToggle];
            bool f2 = hotkeyFailed.ContainsKey(HotkeyIdClickThrough) && hotkeyFailed[HotkeyIdClickThrough];
            bool f3 = hotkeyFailed.ContainsKey(HotkeyIdSettings) && hotkeyFailed[HotkeyIdSettings];

            btnHkToggle.Text = activeHotkeyCaptureTarget == "toggle"
                ? "Tampil/Sembunyi: Tekan kombinasi..."
                : "Tampil/Sembunyi: " + settings.HotkeyToggle.FormatDisplay() + (f1 ? " [KONFLIK]" : "");
            btnHkClickThrough.Text = activeHotkeyCaptureTarget == "clickthrough"
                ? "Click-through: Tekan kombinasi..."
                : "Click-through: " + settings.HotkeyClickThrough.FormatDisplay() + (f2 ? " [KONFLIK]" : "");
            btnHkSettings.Text = activeHotkeyCaptureTarget == "settings"
                ? "Pengaturan: Tekan kombinasi..."
                : "Pengaturan: " + settings.HotkeySettings.FormatDisplay() + (f3 ? " [KONFLIK]" : "");

            bool anyFail = f1 || f2 || f3;
            lblHkConflict.Visible = anyFail;
            if (anyFail)
            {
                lblHkConflict.Text = "Sebagian hotkey bentrok dengan aplikasi lain. Klik tombol di atas untuk mengganti.";
            }
        }

        private static CheckBox MakeSettingCheck(string text, bool initial, int x, int y, int w)
        {
            return new CheckBox
            {
                Text = text,
                Checked = initial,
                ForeColor = Color.FromArgb(226, 232, 240),
                BackColor = Color.FromArgb(18, 22, 28),
                Location = new Point(x, y),
                Size = new Size(w, 20)
            };
        }

        private static Button MakeActionButton(string text, int x, int y, int w)
        {
            var btn = new Button
            {
                Text = text,
                Location = new Point(x, y),
                Size = new Size(w, 24),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 8f)
            };
            btn.FlatAppearance.BorderColor = Color.FromArgb(71, 85, 105);
            return btn;
        }
    }
}
