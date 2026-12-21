using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace ZoVerDesktop
{
    public sealed class HotkeyBinding
    {
        public const uint ModAlt = 0x0001;
        public const uint ModControl = 0x0002;
        public const uint ModShift = 0x0004;
        public const uint ModWin = 0x0008;

        public uint Modifiers { get; set; }
        public int VirtualKey { get; set; }

        public HotkeyBinding()
        {
        }

        public HotkeyBinding(uint modifiers, int virtualKey)
        {
            Modifiers = modifiers;
            VirtualKey = virtualKey;
        }

        public bool SameAs(HotkeyBinding other)
        {
            return other != null && Modifiers == other.Modifiers && VirtualKey == other.VirtualKey;
        }

        public string FormatDisplay()
        {
            if (VirtualKey <= 0) return "Belum diatur";
            var parts = new List<string>();
            if ((Modifiers & ModControl) != 0) parts.Add("Ctrl");
            if ((Modifiers & ModShift) != 0) parts.Add("Shift");
            if ((Modifiers & ModAlt) != 0) parts.Add("Alt");
            if ((Modifiers & ModWin) != 0) parts.Add("Win");
            parts.Add(FormatKeyName((Keys)VirtualKey));
            return string.Join("+", parts.ToArray());
        }

        private static string FormatKeyName(Keys key)
        {
            if (key == Keys.Oemcomma) return ",";
            if (key == Keys.OemPeriod) return ".";
            if (key == Keys.OemQuestion) return "/";
            if (key == Keys.OemSemicolon) return ";";
            if (key == Keys.OemMinus) return "-";
            if (key == Keys.Oemplus) return "=";
            if (key >= Keys.D0 && key <= Keys.D9) return ((char)('0' + (key - Keys.D0))).ToString();
            return key.ToString();
        }
    }

    public sealed class MonitorBounds
    {
        public int X { get; set; }
        public int Y { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
    }

    public sealed class DockSettings
    {
        public int OpacityPercent { get; set; }
        public int IdleSeconds { get; set; }
        public bool AutoHide { get; set; }
        public bool ClickThrough { get; set; }
        public bool ExcludeFromCapture { get; set; }
        public bool LockPosition { get; set; }
        public HotkeyBinding HotkeyToggle { get; set; }
        public HotkeyBinding HotkeyClickThrough { get; set; }
        public HotkeyBinding HotkeySettings { get; set; }
        public Dictionary<string, MonitorBounds> MonitorPositions { get; set; }

        public DockSettings()
        {
            OpacityPercent = 55;
            IdleSeconds = 15;
            AutoHide = true;
            ClickThrough = false;
            ExcludeFromCapture = true;
            LockPosition = false;
            HotkeyToggle = new HotkeyBinding(HotkeyBinding.ModControl | HotkeyBinding.ModShift, (int)Keys.Z);
            HotkeyClickThrough = new HotkeyBinding(HotkeyBinding.ModControl | HotkeyBinding.ModShift, (int)Keys.X);
            HotkeySettings = new HotkeyBinding(HotkeyBinding.ModControl | HotkeyBinding.ModShift, (int)Keys.Oemcomma);
            MonitorPositions = new Dictionary<string, MonitorBounds>(StringComparer.OrdinalIgnoreCase);
        }

        public void Normalize()
        {
            if (OpacityPercent < 25) OpacityPercent = 25;
            if (OpacityPercent > 85) OpacityPercent = 85;
            if (IdleSeconds < 5) IdleSeconds = 5;
            if (IdleSeconds > 60) IdleSeconds = 60;
            if (HotkeyToggle == null || HotkeyToggle.VirtualKey <= 0)
            {
                HotkeyToggle = new HotkeyBinding(HotkeyBinding.ModControl | HotkeyBinding.ModShift, (int)Keys.Z);
            }
            if (HotkeyClickThrough == null || HotkeyClickThrough.VirtualKey <= 0)
            {
                HotkeyClickThrough = new HotkeyBinding(HotkeyBinding.ModControl | HotkeyBinding.ModShift, (int)Keys.X);
            }
            if (HotkeySettings == null || HotkeySettings.VirtualKey <= 0)
            {
                HotkeySettings = new HotkeyBinding(HotkeyBinding.ModControl | HotkeyBinding.ModShift, (int)Keys.Oemcomma);
            }
            if (MonitorPositions == null)
            {
                MonitorPositions = new Dictionary<string, MonitorBounds>(StringComparer.OrdinalIgnoreCase);
            }
        }

        public static string DefaultPath(string appDir)
        {
            return Path.Combine(appDir, "dock_settings.json");
        }

        public static DockSettings Load(string filePath)
        {
            try
            {
                if (File.Exists(filePath))
                {
                    string json = File.ReadAllText(filePath, Encoding.UTF8);
                    var serializer = new JavaScriptSerializer();
                    var loaded = serializer.Deserialize<DockSettings>(json);
                    if (loaded != null)
                    {
                        loaded.Normalize();
                        return loaded;
                    }
                }
            }
            catch
            {
            }

            var defaults = new DockSettings();
            defaults.Normalize();
            return defaults;
        }

        public void Save(string filePath)
        {
            try
            {
                Normalize();
                var serializer = new JavaScriptSerializer();
                string json = serializer.Serialize(this);
                string dir = Path.GetDirectoryName(filePath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }
                string tmpPath = filePath + ".tmp";
                File.WriteAllText(tmpPath, json, Encoding.UTF8);
                if (File.Exists(filePath))
                {
                    File.Delete(filePath);
                }
                File.Move(tmpPath, filePath);
            }
            catch
            {
            }
        }
    }
}
