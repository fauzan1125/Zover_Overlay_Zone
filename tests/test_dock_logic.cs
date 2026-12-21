using System;
using System.IO;
using System.Windows.Forms;
using ZoVerDesktop;

static class DockLogicTestMain
{
    private static int passed = 0;
    private static int failed = 0;

    private static void Assert(string name, bool condition)
    {
        if (condition)
        {
            passed++;
            Console.WriteLine("[PASS] " + name);
        }
        else
        {
            failed++;
            Console.Error.WriteLine("[FAIL] " + name);
        }
    }

    private static void AssertEqual<T>(string name, T actual, T expected)
    {
        bool ok = object.Equals(actual, expected);
        if (!ok)
        {
            Console.Error.WriteLine(string.Format("[FAIL] {0} | Expected: {1} | Actual: {2}", name, expected, actual));
            failed++;
        }
        else
        {
            passed++;
            Console.WriteLine("[PASS] " + name);
        }
    }

    static int Main()
    {
        // 1. FormatCount & NextMilestone
        AssertEqual("FormatCount 12480 -> 12.480", DockFormatter.FormatCount(12480), "12.480");
        AssertEqual("FormatCount 0 -> 0", DockFormatter.FormatCount(0), "0");
        AssertEqual("FormatCount 1000000 -> 1.000.000", DockFormatter.FormatCount(1000000), "1.000.000");
        AssertEqual("NextMilestone(12480, 100) -> 12500", DockFormatter.NextMilestone(12480, 100), 12500L);
        AssertEqual("NextMilestone(12500, 100) -> 12600", DockFormatter.NextMilestone(12500, 100), 12600L);
        AssertEqual("NextMilestone(0, 100) -> 100", DockFormatter.NextMilestone(0, 100), 100L);
        AssertEqual("FormatDuration 3665s -> 01:01:05", DockFormatter.FormatDuration(1000, 4665), "01:01:05");
        AssertEqual("FormatDuration null -> 00:00:00", DockFormatter.FormatDuration(null, 4665), "00:00:00");

        // 2. MessageDeduper cap 1000
        var deduper = new MessageDeduper(1000);
        Assert("Deduper first add true", deduper.TryAdd("m1"));
        Assert("Deduper duplicate false", !deduper.TryAdd("m1"));
        for (int i = 0; i < 1100; i++) deduper.TryAdd("cap_" + i);
        AssertEqual("Deduper capped at 1000", deduper.Count, 1000);
        Assert("Deduper evicted oldest m1", deduper.TryAdd("m1"));

        // 3. AutoHideMachine: sticky manual hide, idle 15s, anti-flap 5s, gift hold 10s, settings hold
        var ah = new AutoHideMachine(startHiddenManual: true);
        Assert("Starts hidden and manualHidden", !ah.IsVisible && ah.ManualHidden);
        Assert("Event does NOT wake sticky manualHidden", !ah.OnEvent(false, false, 1000) && !ah.IsVisible);

        ah.ShowManual(2000);
        Assert("ShowManual shows dock and clears manualHidden", ah.IsVisible && !ah.ManualHidden);

        // Idle 14.9s -> stays visible
        Assert("Tick at 16999 stays visible", !ah.Tick(16999) && ah.IsVisible);
        // Idle 15s -> hides automatically
        Assert("Tick at 17000 auto-hides", ah.Tick(17000) && !ah.IsVisible && !ah.ManualHidden);

        // isHistory event does NOT wake dock
        Assert("isHistory event does not wake dock", !ah.OnEvent(false, true, 18000) && !ah.IsVisible);

        // Real chat wakes dock
        Assert("Live chat wakes auto-hidden dock", ah.OnEvent(false, false, 20000) && ah.IsVisible);

        // Gift hold >= 10s even when idleSeconds=5
        ah.IdleSeconds = 5;
        ah.OnEvent(true, false, 21000);
        Assert("Gift holds visible at +6s despite 5s idle", !ah.Tick(27000) && ah.IsVisible);
        Assert("Gift expires and hides at +10s", ah.Tick(31000) && !ah.IsVisible);

        // Settings open holds dock visible and resets timer on close
        ah.SetSettingsOpen(true, 40000);
        Assert("Settings open shows dock", ah.IsVisible && ah.SettingsOpen);
        Assert("Settings open prevents auto-hide even after 60s", !ah.Tick(100000) && ah.IsVisible);
        ah.SetSettingsOpen(false, 100000);
        Assert("Closing settings resets idle timer (+4s still visible)", !ah.Tick(104000) && ah.IsVisible);
        Assert("Closing settings hides after full idle (+5s)", ah.Tick(105000) && !ah.IsVisible);

        // 4. DockSettings save/load roundtrip & clamping
        string tmp = Path.Combine(Path.GetTempPath(), "zover_dock_settings_test_" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            var s = new DockSettings();
            s.OpacityPercent = 70;
            s.IdleSeconds = 25;
            s.ExcludeFromCapture = true;
            s.LockPosition = true;
            s.MonitorPositions[@"\\.\DISPLAY1"] = new MonitorBounds { X = 1560, Y = 160, Width = 340, Height = 756 };
            s.Save(tmp);

            var loaded = DockSettings.Load(tmp);
            AssertEqual("Settings OpacityPercent roundtrip", loaded.OpacityPercent, 70);
            AssertEqual("Settings IdleSeconds roundtrip", loaded.IdleSeconds, 25);
            AssertEqual("Settings ExcludeFromCapture roundtrip", loaded.ExcludeFromCapture, true);
            AssertEqual("Settings LockPosition roundtrip", loaded.LockPosition, true);
            Assert("Settings MonitorPositions roundtrip", loaded.MonitorPositions.ContainsKey(@"\\.\DISPLAY1") && loaded.MonitorPositions[@"\\.\DISPLAY1"].X == 1560);
            AssertEqual("HotkeyToggle display Ctrl+Shift+Z", loaded.HotkeyToggle.FormatDisplay(), "Ctrl+Shift+Z");
            AssertEqual("HotkeyClickThrough display Ctrl+Shift+X", loaded.HotkeyClickThrough.FormatDisplay(), "Ctrl+Shift+X");
            AssertEqual("HotkeySettings display Ctrl+Shift+,", loaded.HotkeySettings.FormatDisplay(), "Ctrl+Shift+,");
        }
        finally
        {
            if (File.Exists(tmp)) File.Delete(tmp);
        }

        Console.WriteLine(string.Format("DockLogic C# Tests: {0} Passed, {1} Failed", passed, failed));
        return failed > 0 ? 1 : 0;
    }
}
