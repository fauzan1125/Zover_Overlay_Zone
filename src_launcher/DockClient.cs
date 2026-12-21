using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace ZoVerDesktop
{
    public sealed class DockStatsData
    {
        public bool YtConnected;
        public long? YtViewers;
        public long? YtViewersUpdatedAt;
        public long YtChatRate;

        public bool TtConnected;
        public long TtViewers;
        public long TtTapTapSession;
        public long TtTapTapDelta;
        public long TtFollowSession;
        public long TtShareSession;
        public long TtChatRate;

        public long? LiveStartedAt;
        public long UpdatedAt;
    }

    public enum DockFeedKind
    {
        Chat,
        Gift,
        Follow,
        Share
    }

    public sealed class DockFeedItem
    {
        public DockFeedKind Kind;
        public string Platform;
        public string Id;
        public string Username;
        public string AvatarUrl;
        public string Message;
        public long TimestampMs;
        public bool IsHistory;
        public bool IsTest;
    }

    public sealed class DockClient : IDisposable
    {
        private const string BaseHttpUrl = "http://127.0.0.1:8765";
        private const string WsUrl = "ws://127.0.0.1:8765/ws";

        private CancellationTokenSource cts;
        private volatile bool wsConnected;
        private volatile bool configLoaded;

        public bool IsConnected { get { return wsConnected; } }

        public event Action<bool> ConnectionChanged;
        public event Action<DockStatsData> StatsReceived;
        public event Action<DockFeedItem> FeedItemReceived;
        public event Action<string> DockControlReceived;
        public event Action<int> MilestoneStepLoaded;

        public void Start()
        {
            if (cts != null) return;
            cts = new CancellationTokenSource();
            Task.Run(() => RunLoopAsync(cts.Token));
        }

        public void Stop()
        {
            if (cts != null)
            {
                try { cts.Cancel(); } catch { }
                cts.Dispose();
                cts = null;
            }
            wsConnected = false;
        }

        public void Dispose()
        {
            Stop();
        }

        public void PostDockStateAsync(bool visible, bool manualHidden, bool isWsConnected)
        {
            Task.Run(() =>
            {
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create(BaseHttpUrl + "/api/dock/state");
                    req.Method = "POST";
                    req.ContentType = "application/json";
                    req.Timeout = 2000;
                    req.ReadWriteTimeout = 2000;

                    string body = string.Format(
                        "{{\"visible\":{0},\"manual_hidden\":{1},\"ws_connected\":{2}}}",
                        visible ? "true" : "false",
                        manualHidden ? "true" : "false",
                        isWsConnected ? "true" : "false"
                    );
                    byte[] bytes = Encoding.UTF8.GetBytes(body);
                    req.ContentLength = bytes.Length;
                    using (var stream = req.GetRequestStream())
                    {
                        stream.Write(bytes, 0, bytes.Length);
                    }
                    using (var resp = req.GetResponse())
                    {
                    }
                }
                catch
                {
                }
            });
        }

        private async Task RunLoopAsync(CancellationToken token)
        {
            int backoffMs = 1000;

            while (!token.IsCancellationRequested)
            {
                using (var ws = new ClientWebSocket())
                {
                    try
                    {
                        await ws.ConnectAsync(new Uri(WsUrl), token).ConfigureAwait(false);
                        backoffMs = 1000;
                        SetConnected(true);

                        FetchInitialStatsAsync();
                        if (!configLoaded)
                        {
                            FetchMilestoneStepOnceAsync();
                        }

                        await ReceiveLoopAsync(ws, token).ConfigureAwait(false);
                    }
                    catch
                    {
                    }
                    finally
                    {
                        SetConnected(false);
                    }
                }

                if (token.IsCancellationRequested) break;

                try
                {
                    await Task.Delay(backoffMs, token).ConfigureAwait(false);
                }
                catch
                {
                    break;
                }

                backoffMs = Math.Min(5000, backoffMs + 1000);
            }
        }

        private async Task ReceiveLoopAsync(ClientWebSocket ws, CancellationToken token)
        {
            var buffer = new byte[8192];

            while (ws.State == WebSocketState.Open && !token.IsCancellationRequested)
            {
                using (var ms = new MemoryStream())
                {
                    WebSocketReceiveResult result;
                    do
                    {
                        result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), token).ConfigureAwait(false);
                        if (result.MessageType == WebSocketMessageType.Close)
                        {
                            return;
                        }
                        if (result.Count > 0)
                        {
                            ms.Write(buffer, 0, result.Count);
                        }
                    }
                    while (!result.EndOfMessage);

                    if (result.MessageType == WebSocketMessageType.Text && ms.Length > 0)
                    {
                        string text = Encoding.UTF8.GetString(ms.ToArray());
                        HandleWsFrame(text);
                    }
                }
            }
        }

        private void SetConnected(bool connected)
        {
            if (wsConnected == connected) return;
            wsConnected = connected;
            var handler = ConnectionChanged;
            if (handler != null) handler(connected);
        }

        private void FetchInitialStatsAsync()
        {
            Task.Run(() =>
            {
                string raw = HttpGetString(BaseHttpUrl + "/api/stats");
                if (string.IsNullOrWhiteSpace(raw) || raw.Trim() == "null") return;
                try
                {
                    var serializer = new JavaScriptSerializer();
                    var dict = serializer.DeserializeObject(raw) as Dictionary<string, object>;
                    if (dict != null)
                    {
                        var stats = ParseStats(dict);
                        if (stats != null)
                        {
                            var handler = StatsReceived;
                            if (handler != null) handler(stats);
                        }
                    }
                }
                catch
                {
                }
            });
        }

        private void FetchMilestoneStepOnceAsync()
        {
            Task.Run(() =>
            {
                string raw = HttpGetString(BaseHttpUrl + "/api/config");
                if (string.IsNullOrWhiteSpace(raw)) return;
                try
                {
                    var serializer = new JavaScriptSerializer();
                    var root = serializer.DeserializeObject(raw) as Dictionary<string, object>;
                    var alerts = GetDict(root, "alerts");
                    var ttLike = GetDict(alerts, "tiktok_like");
                    long? step = GetNullableLong(ttLike, "milestoneStep");
                    configLoaded = true;
                    if (step.HasValue && step.Value > 0)
                    {
                        var handler = MilestoneStepLoaded;
                        if (handler != null) handler((int)Math.Min(int.MaxValue, step.Value));
                    }
                }
                catch
                {
                }
            });
        }

        private static string HttpGetString(string url)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = 2500;
                req.ReadWriteTimeout = 2500;
                using (var resp = req.GetResponse())
                using (var stream = resp.GetResponseStream())
                using (var reader = new StreamReader(stream, Encoding.UTF8))
                {
                    return reader.ReadToEnd();
                }
            }
            catch
            {
                return null;
            }
        }

        private void HandleWsFrame(string rawJson)
        {
            try
            {
                var serializer = new JavaScriptSerializer();
                var envelope = serializer.DeserializeObject(rawJson) as Dictionary<string, object>;
                if (envelope == null) return;

                string msgType = GetString(envelope, "type");
                if (string.IsNullOrEmpty(msgType)) return;

                if (msgType == "stats")
                {
                    var data = GetDict(envelope, "data");
                    var stats = ParseStats(data);
                    if (stats != null)
                    {
                        var handler = StatsReceived;
                        if (handler != null) handler(stats);
                    }
                }
                else if (msgType == "LIVE_CHAT")
                {
                    var data = GetDict(envelope, "data");
                    if (data == null) return;
                    string msg = GetString(data, "message");
                    if (string.IsNullOrEmpty(msg)) msg = GetString(data, "text");
                    if (string.IsNullOrEmpty(msg)) return;

                    string user = GetString(data, "username");
                    if (string.IsNullOrEmpty(user)) user = GetString(data, "user");
                    if (string.IsNullOrEmpty(user)) user = "Penonton";

                    var item = new DockFeedItem
                    {
                        Kind = DockFeedKind.Chat,
                        Platform = NormalizePlatform(GetString(data, "platform")),
                        Id = GetString(data, "id"),
                        Username = user,
                        AvatarUrl = GetString(data, "avatar") ?? GetString(data, "profilePictureUrl") ?? "",
                        Message = msg,
                        TimestampMs = NowUnixMs(),
                        IsHistory = GetBool(data, "isHistory"),
                        IsTest = GetBool(data, "isTest")
                    };
                    var handler = FeedItemReceived;
                    if (handler != null) handler(item);
                }
                else if (msgType == "ALERT_TRIGGER")
                {
                    var data = GetDict(envelope, "data");
                    if (data == null) return;
                    string aType = (GetString(data, "type") ?? "").ToLowerInvariant();
                    string plat = NormalizePlatform(GetString(data, "platform"));
                    string user = GetString(data, "user");
                    if (string.IsNullOrEmpty(user)) user = "Penonton";
                    string id = GetString(data, "id");
                    if (string.IsNullOrEmpty(id)) id = GetString(envelope, "id");
                    string avatar = GetString(data, "avatar") ?? GetString(data, "profilePictureUrl") ?? "";

                    if (aType.Contains("gift") || aType.Contains("superchat"))
                    {
                        string giftName = GetString(data, "gift");
                        if (string.IsNullOrEmpty(giftName)) giftName = "Gift";
                        long count = GetLong(data, "count", 1);
                        string label = count > 1
                            ? string.Format("kirim {0} x{1}", giftName, count)
                            : string.Format("kirim {0}", giftName);
                        EmitFeed(new DockFeedItem
                        {
                            Kind = DockFeedKind.Gift,
                            Platform = plat,
                            Id = id,
                            Username = user,
                            AvatarUrl = avatar,
                            Message = label,
                            TimestampMs = NowUnixMs()
                        });
                    }
                    else if (aType.Contains("follow") || aType.Contains("sub"))
                    {
                        string label = aType.Contains("sub") ? "baru berlangganan" : "mulai mengikuti";
                        EmitFeed(new DockFeedItem
                        {
                            Kind = DockFeedKind.Follow,
                            Platform = plat,
                            Id = id,
                            Username = user,
                            AvatarUrl = avatar,
                            Message = label,
                            TimestampMs = NowUnixMs()
                        });
                    }
                }
                else if (msgType == "SHARE_EVENT")
                {
                    var data = GetDict(envelope, "data");
                    string plat = NormalizePlatform(GetString(envelope, "platform") ?? GetString(data, "platform") ?? "tiktok");
                    string user = GetString(data, "user") ?? GetString(data, "uniqueId") ?? "Penonton";
                    string id = GetString(envelope, "id") ?? GetString(data, "id");
                    string avatar = GetString(data, "avatar") ?? GetString(data, "profilePictureUrl") ?? "";
                    EmitFeed(new DockFeedItem
                    {
                        Kind = DockFeedKind.Share,
                        Platform = plat,
                        Id = id,
                        Username = user,
                        AvatarUrl = avatar,
                        Message = "membagikan live",
                        TimestampMs = NowUnixMs()
                    });
                }
                else if (msgType == "dock_control")
                {
                    var data = GetDict(envelope, "data");
                    string action = (GetString(data, "action") ?? "").ToLowerInvariant();
                    if (action == "show" || action == "hide" || action == "toggle")
                    {
                        var handler = DockControlReceived;
                        if (handler != null) handler(action);
                    }
                }
            }
            catch
            {
            }
        }

        private void EmitFeed(DockFeedItem item)
        {
            var handler = FeedItemReceived;
            if (handler != null) handler(item);
        }

        private static DockStatsData ParseStats(Dictionary<string, object> data)
        {
            if (data == null) return null;
            var yt = GetDict(data, "yt");
            var tt = GetDict(data, "tt");
            if (yt == null || tt == null) return null;

            return new DockStatsData
            {
                YtConnected = GetBool(yt, "connected"),
                YtViewers = GetNullableLong(yt, "viewers"),
                YtViewersUpdatedAt = GetNullableLong(yt, "viewers_updated_at"),
                YtChatRate = GetLong(yt, "chat_rate_per_min", 0),

                TtConnected = GetBool(tt, "connected"),
                TtViewers = GetLong(tt, "viewers", 0),
                TtTapTapSession = GetLong(tt, "taptap_session", 0),
                TtTapTapDelta = GetLong(tt, "taptap_delta_per_min", 0),
                TtFollowSession = GetLong(tt, "follow_session", 0),
                TtShareSession = GetLong(tt, "share_session", 0),
                TtChatRate = GetLong(tt, "chat_rate_per_min", 0),

                LiveStartedAt = GetNullableLong(data, "live_started_at"),
                UpdatedAt = GetLong(data, "updated_at", 0)
            };
        }

        private static string NormalizePlatform(string raw)
        {
            string s = (raw ?? "").Trim().ToLowerInvariant();
            if (s.Contains("youtube") || s == "yt") return "youtube";
            if (s.Contains("tiktok") || s == "tt") return "tiktok";
            if (s.Contains("kick")) return "kick";
            return s;
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> src, string key)
        {
            if (src == null || !src.ContainsKey(key)) return null;
            return src[key] as Dictionary<string, object>;
        }

        private static string GetString(Dictionary<string, object> src, string key)
        {
            if (src == null || !src.ContainsKey(key) || src[key] == null) return null;
            return Convert.ToString(src[key]);
        }

        private static bool GetBool(Dictionary<string, object> src, string key)
        {
            if (src == null || !src.ContainsKey(key) || src[key] == null) return false;
            try { return Convert.ToBoolean(src[key]); }
            catch { return false; }
        }

        private static long? GetNullableLong(Dictionary<string, object> src, string key)
        {
            if (src == null || !src.ContainsKey(key) || src[key] == null) return null;
            try { return Convert.ToInt64(src[key]); }
            catch { return null; }
        }

        private static long GetLong(Dictionary<string, object> src, string key, long fallback)
        {
            long? val = GetNullableLong(src, key);
            return val.HasValue ? val.Value : fallback;
        }

        public static long NowUnixMs()
        {
            return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        }

        public static long NowUnixSec()
        {
            return NowUnixMs() / 1000L;
        }
    }
}
