using System;
using System.Collections.Generic;
using System.Globalization;

namespace ZoVerDesktop
{
    public sealed class AutoHideMachine
    {
        public const long MinDisplayMs = 5000;
        public const long GiftHoldMs = 10000;

        private int idleSeconds = 15;

        public bool Enabled { get; set; }
        public int IdleSeconds
        {
            get { return idleSeconds; }
            set { idleSeconds = Clamp(value, 5, 60); }
        }

        public long LastEventAtMs { get; private set; }
        public long GiftHoldUntilMs { get; private set; }
        public long ShownSinceMs { get; private set; }
        public bool ManualHidden { get; private set; }
        public bool SettingsOpen { get; private set; }
        public bool IsVisible { get; private set; }

        public AutoHideMachine(bool startHiddenManual = true)
        {
            Enabled = true;
            ManualHidden = startHiddenManual;
            IsVisible = !startHiddenManual;
        }

        public bool ShowManual(long nowMs)
        {
            bool changed = !IsVisible || ManualHidden;
            ManualHidden = false;
            IsVisible = true;
            ShownSinceMs = nowMs;
            LastEventAtMs = nowMs;
            return changed;
        }

        public bool HideManual()
        {
            bool changed = IsVisible || !ManualHidden || SettingsOpen;
            ManualHidden = true;
            IsVisible = false;
            SettingsOpen = false;
            return changed;
        }

        public bool ToggleManual(long nowMs)
        {
            return IsVisible ? HideManual() : ShowManual(nowMs);
        }

        public bool SetSettingsOpen(bool open, long nowMs)
        {
            bool prevVisible = IsVisible;
            if (open)
            {
                SettingsOpen = true;
                ManualHidden = false;
                if (!IsVisible)
                {
                    IsVisible = true;
                    ShownSinceMs = nowMs;
                }
                LastEventAtMs = nowMs;
            }
            else
            {
                SettingsOpen = false;
                LastEventAtMs = nowMs;
            }
            return prevVisible != IsVisible;
        }

        public bool OnEvent(bool isGift, bool isHistory, long nowMs)
        {
            if (isHistory || ManualHidden)
            {
                return false;
            }

            LastEventAtMs = nowMs;
            if (isGift)
            {
                long holdUntil = nowMs + GiftHoldMs;
                if (holdUntil > GiftHoldUntilMs)
                {
                    GiftHoldUntilMs = holdUntil;
                }
            }

            if (!IsVisible)
            {
                IsVisible = true;
                ShownSinceMs = nowMs;
                return true;
            }

            return false;
        }

        public bool Tick(long nowMs)
        {
            if (!IsVisible || !Enabled || SettingsOpen || ManualHidden)
            {
                return false;
            }

            long idleMs = IdleSeconds * 1000L;
            bool idleElapsed = (nowMs - LastEventAtMs) >= idleMs;
            bool minShownElapsed = (nowMs - ShownSinceMs) >= MinDisplayMs;
            bool giftExpired = nowMs >= GiftHoldUntilMs;

            if (idleElapsed && minShownElapsed && giftExpired)
            {
                IsVisible = false;
                return true;
            }

            return false;
        }

        private static int Clamp(int val, int min, int max)
        {
            if (val < min) return min;
            if (val > max) return max;
            return val;
        }
    }

    public sealed class MessageDeduper
    {
        private readonly int capacity;
        private readonly HashSet<string> seen = new HashSet<string>(StringComparer.Ordinal);
        private readonly Queue<string> order = new Queue<string>();

        public int Count { get { return seen.Count; } }

        public MessageDeduper(int capacity = 1000)
        {
            this.capacity = capacity > 0 ? capacity : 1000;
        }

        public bool TryAdd(string id)
        {
            if (string.IsNullOrEmpty(id))
            {
                return true;
            }

            if (seen.Contains(id))
            {
                return false;
            }

            if (seen.Count >= capacity && order.Count > 0)
            {
                string oldest = order.Dequeue();
                seen.Remove(oldest);
            }

            seen.Add(id);
            order.Enqueue(id);
            return true;
        }

        public void Clear()
        {
            seen.Clear();
            order.Clear();
        }
    }

    public static class DockFormatter
    {
        private static readonly NumberFormatInfo DotThousandsFormat = CreateDotFormat();

        private static NumberFormatInfo CreateDotFormat()
        {
            var nfi = (NumberFormatInfo)CultureInfo.InvariantCulture.NumberFormat.Clone();
            nfi.NumberGroupSeparator = ".";
            nfi.NumberDecimalDigits = 0;
            return nfi;
        }

        public static string FormatCount(long value)
        {
            return value.ToString("N0", DotThousandsFormat);
        }

        public static long NextMilestone(long currentLikes, int step)
        {
            int safeStep = step > 0 ? step : 100;
            if (currentLikes <= 0)
            {
                return safeStep;
            }
            return ((currentLikes / safeStep) + 1) * safeStep;
        }

        public static float MilestoneProgress(long currentLikes, int step)
        {
            int safeStep = step > 0 ? step : 100;
            if (currentLikes <= 0) return 0f;
            long remainder = currentLikes % safeStep;
            return (float)remainder / (float)safeStep;
        }

        public static string FormatDuration(long? liveStartedAtUnixSec, long nowUnixSec)
        {
            if (!liveStartedAtUnixSec.HasValue || liveStartedAtUnixSec.Value <= 0 || nowUnixSec < liveStartedAtUnixSec.Value)
            {
                return "00:00:00";
            }
            long elapsed = nowUnixSec - liveStartedAtUnixSec.Value;
            long hours = elapsed / 3600;
            long minutes = (elapsed % 3600) / 60;
            long seconds = elapsed % 60;
            return string.Format("{0:00}:{1:00}:{2:00}", hours, minutes, seconds);
        }

        public static string FormatRelativeTime(long eventMs, long nowMs)
        {
            long diffSec = (nowMs - eventMs) / 1000;
            if (diffSec < 10) return "baru saja";
            if (diffSec < 60) return diffSec + "d";
            long diffMin = diffSec / 60;
            if (diffMin < 60) return diffMin + "m";
            long diffHr = diffMin / 60;
            return diffHr + "j";
        }
    }
}
