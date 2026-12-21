/**
 * ViewCountMonitor
 * Memantau jumlah penonton live Kick, YouTube, dan TikTok via proxy lokal.
 */

function getLocalServerBase() {
  if (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null' && !window.location.origin.startsWith('file:')) {
    return window.location.origin;
  }
  return 'http://localhost:8765';
}

class ViewCountMonitor {
  constructor() {
    this.enabled = true;
    this.platforms = { kick: true, youtube: true, tiktok: true };
    this.refreshMs = 30000;
    this.sources = { kickUsername: '', ytVideoInput: '', tiktokUsername: '' };
    this.counts = { kick: 0, youtube: 0, tiktok: 0 };

    this.proxyBase = `${getLocalServerBase()}/proxy`;
    this.labels = { tiktok: 'TikTok', youtube: 'YouTube', kick: 'Kick' };
    // Urutan tampilan bar sesuai desain: TikTok, YouTube, Kick
    this.order = ['tiktok', 'youtube', 'kick'];

    this.timer = null;
    this.lastPoll = 0;
    this.ytTimer = null;
    this.ytFetching = false;
    this.lastYtPoll = 0;
    this.ytNextIntervalMs = 5000;
    this.ytClientVersion = '2.20261130.00.00';
    this.ytConcurrentProven = false;
    this.ytViewersUpdatedAt = null;
    this.liveCount = null;
    this.lastLiveUpdate = 0;
    this.vcBroadcastChannel = null;
    this.vcStorageKey = 'chat_overlay_viewcount_sync';

    this.initSync();
    this.render();
    this.start();
    this.poll();
  }

  initSync() {
    try {
      this.vcBroadcastChannel = new BroadcastChannel('zover_viewcount_channel');
      this.vcBroadcastChannel.onmessage = (event) => {
        if (event.data && typeof event.data.tiktok === 'number') {
          this.liveCount = event.data.tiktok;
          this.lastLiveUpdate = Date.now();
          this.counts.tiktok = event.data.tiktok;
          this.render();
        }
      };
    } catch (e) {}

    window.addEventListener('storage', (e) => {
      if (e.key === this.vcStorageKey && e.newValue) {
        try {
          const payload = JSON.parse(e.newValue);
          if (typeof payload.tiktok === 'number') {
            this.liveCount = payload.tiktok;
            this.lastLiveUpdate = Date.now();
            this.counts.tiktok = payload.tiktok;
            this.render();
          }
        } catch (err) {}
      }
    });
  }

  setTikTokCount(count) {
    if (typeof count !== 'number' || isNaN(count)) return;
    this.liveCount = count;
    this.lastLiveUpdate = Date.now();
    this.counts.tiktok = count;
    this.render();

    const payload = { tiktok: count, timestamp: Date.now() };
    try {
      if (this.vcBroadcastChannel) {
        this.vcBroadcastChannel.postMessage(payload);
      }
    } catch (e) {}
    try {
      localStorage.setItem(this.vcStorageKey, JSON.stringify(payload));
    } catch (e) {}
  }

  // Terima potongan config dari Application (dashboard & overlay).
  updateConfig(cfg = {}) {
    const prevRefresh = this.refreshMs;
    const prevYtEnabled = this.enabled && this.platforms.youtube && !!this.sources.ytVideoInput;
    const prevYtInput = this.sources.ytVideoInput;

    if (cfg.enabled !== undefined) this.enabled = !!cfg.enabled;
    if (cfg.platforms) this.platforms = Object.assign({}, this.platforms, cfg.platforms);
    if (cfg.refreshMs) this.refreshMs = parseInt(cfg.refreshMs, 10) || 30000;
    if (cfg.kickUsername !== undefined) this.sources.kickUsername = cfg.kickUsername || '';
    if (cfg.ytVideoInput !== undefined) this.sources.ytVideoInput = cfg.ytVideoInput || '';
    if (cfg.tiktokUsername !== undefined) this.sources.tiktokUsername = cfg.tiktokUsername || '';

    const nowYtEnabled = this.enabled && this.platforms.youtube && !!this.sources.ytVideoInput;
    if (!nowYtEnabled) {
      if (this.ytTimer) { clearTimeout(this.ytTimer); this.ytTimer = null; }
      this.ytConcurrentProven = false;
    } else if (!prevYtEnabled || prevYtInput !== this.sources.ytVideoInput) {
      this.ytConcurrentProven = false;
      this.ytViewersUpdatedAt = null;
      this.pollYouTube();
    } else if (!this.ytTimer && !this.ytFetching) {
      this.scheduleYouTubePoll(this.ytNextIntervalMs);
    }

    if (prevRefresh !== this.refreshMs) this.start();
    this.render();

    // Poll segera bila sumber berubah, tapi dibatasi agar tidak membanjiri proxy
    if (Date.now() - this.lastPoll > 10000) this.poll();
  }

  start() {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.poll(), this.refreshMs);
  }

  scheduleYouTubePoll(delayMs = this.ytNextIntervalMs) {
    if (this.ytTimer) { clearTimeout(this.ytTimer); this.ytTimer = null; }
    if (!(this.enabled && this.platforms.youtube && this.sources.ytVideoInput)) return;
    const wait = Math.max(5000, Math.min(parseInt(delayMs, 10) || 5000, 60000));
    this.ytTimer = setTimeout(() => this.pollYouTube(), wait);
  }

  async pollYouTube() {
    if (this.ytFetching) return;
    if (!(this.enabled && this.platforms.youtube && this.sources.ytVideoInput)) return;
    if (this.ytTimer) { clearTimeout(this.ytTimer); this.ytTimer = null; }

    this.ytFetching = true;
    this.lastYtPoll = Date.now();
    try {
      const v = await this.fetchYouTube();
      if (v != null) {
        this.counts.youtube = v;
        this.render();
      }
    } finally {
      this.ytFetching = false;
      if (this.enabled && this.platforms.youtube && this.sources.ytVideoInput) {
        this.scheduleYouTubePoll(this.ytNextIntervalMs);
      }
    }
  }

  // Mode standalone (overlay_viewcount.html): sinkron config dari server lokal
  // tanpa memerlukan app.js / connector chat.
  attachConfigPolling(intervalMs = 5000) {
    const load = async () => {
      try {
        const res = await fetch(`${getLocalServerBase()}/api/config`, { cache: 'no-store' });
        if (!res.ok) return;
        const cfg = await res.json();
        this.updateConfig({
          enabled: cfg.viewCountEnabled,
          platforms: cfg.viewCountPlatforms,
          refreshMs: (parseInt(cfg.viewCountRefresh, 10) || 30) * 1000,
          kickUsername: cfg.kickUsername,
          ytVideoInput: cfg.ytVideoInput,
          tiktokUsername: cfg.tiktokUsername
        });
      } catch (e) { /* server belum siap, coba lagi periode berikutnya */ }
    };
    load();
    setInterval(load, intervalMs);

    // Cross-process event bridge listener for OBS CEF
    let lastEventTimestamp = Date.now() - 2000;
    setInterval(async () => {
      try {
        const res = await fetch(`${getLocalServerBase()}/api/events?since=${lastEventTimestamp}`, { cache: 'no-store' });
        if (res.ok) {
          const events = await res.json();
          if (Array.isArray(events) && events.length > 0) {
            for (const evt of events) {
              if (evt.timestamp > lastEventTimestamp) lastEventTimestamp = evt.timestamp;
              if (evt.type === 'VIEWCOUNT_UPDATE' && evt.data && typeof evt.data.tiktok === 'number') {
                this.setTikTokCount(evt.data.tiktok);
              }
            }
          }
        }
      } catch (_) {}
    }, 500);
  }

  async poll() {
    this.lastPoll = Date.now();
    if (!this.enabled) { this.render(); return; }

    const tasks = [];
    if (this.platforms.kick && this.sources.kickUsername) {
      tasks.push(this.fetchKick().then(v => { if (v != null) this.counts.kick = v; }));
    }
    if (this.platforms.youtube && this.sources.ytVideoInput && !this.ytFetching && (Date.now() - this.lastYtPoll >= 4000)) {
      tasks.push(this.pollYouTube());
    }
    if (this.platforms.tiktok && this.sources.tiktokUsername) {
      tasks.push(this.fetchTikTok().then(v => { if (v != null) this.counts.tiktok = v; }));
    }
    if (tasks.length) await Promise.all(tasks);
    this.render();
  }

  // ---------- Pengambilan data (best-effort via proxy lokal) ----------

  async proxyGet(url) {
    try {
      const res = await fetch(`${this.proxyBase}?url=${encodeURIComponent(url)}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined
      });
      if (!res.ok) return '';
      return await res.text();
    } catch (e) {
      return '';
    }
  }

  async proxyPost(url, bodyObj) {
    try {
      const res = await fetch(`${this.proxyBase}?url=${encodeURIComponent(url)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj),
        cache: 'no-store',
        signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined
      });
      if (!res.ok) return '';
      return await res.text();
    } catch (e) {
      return '';
    }
  }

  parseLocalizedNumber(raw) {
    if (raw == null) return null;
    const str = String(raw).trim().toLowerCase();
    if (!str) return null;

    const suffixMatch = str.match(/^([\d.,\s]+)\s*(rb|ribu|k|jt|juta|m)\b/);
    if (suffixMatch) {
      const numStr = suffixMatch[1].replace(/\s+/g, '').replace(',', '.');
      const base = parseFloat(numStr);
      if (isNaN(base)) return null;
      const unit = suffixMatch[2];
      const mult = (unit === 'jt' || unit === 'juta' || unit === 'm') ? 1000000 : 1000;
      return Math.round(base * mult);
    }

    const digits = str.replace(/[^\d]/g, '');
    if (!digits) return null;
    const n = parseInt(digits, 10);
    return isNaN(n) ? null : n;
  }

  extractYouTubeUpdatedMetadata(input) {
    const empty = { found: false, isLive: false, count: null, timeoutMs: null };
    let data = input;
    if (typeof input === 'string') {
      if (!input.trim()) return empty;
      try {
        data = JSON.parse(input);
      } catch (e) {
        return empty;
      }
    }
    if (!data || typeof data !== 'object') return empty;

    const rawTimeout = data?.continuation?.timedContinuationData?.timeoutMs
      ?? data?.continuation?.invalidationContinuationData?.timeoutMs
      ?? null;
    const timeoutMs = (typeof rawTimeout === 'number' && isFinite(rawTimeout)) ? rawTimeout : null;

    const actions = Array.isArray(data.actions) ? data.actions : [];
    const viewAction = actions.find(a => a?.updateViewershipAction?.viewCount?.videoViewCountRenderer);
    const renderer = viewAction?.updateViewershipAction?.viewCount?.videoViewCountRenderer;
    if (!renderer) {
      return { found: false, isLive: false, count: null, timeoutMs };
    }

    let viewText = '';
    if (typeof renderer.viewCount?.simpleText === 'string') {
      viewText = renderer.viewCount.simpleText;
    } else if (Array.isArray(renderer.viewCount?.runs)) {
      viewText = renderer.viewCount.runs.map(r => r?.text || '').join('');
    }

    const isLive = renderer.isLive === true || /(?:watching|penonton|menonton)/i.test(viewText);
    if (!isLive) {
      return { found: true, isLive: false, count: null, timeoutMs };
    }

    let count = null;
    if (typeof renderer.originalViewCount === 'string' && /^\d+$/.test(renderer.originalViewCount.trim())) {
      count = parseInt(renderer.originalViewCount.trim(), 10);
    } else {
      const m = viewText.match(/([\d.,\s]+(?:\s*(?:rb|ribu|k|jt|juta|m))?)\s*(?:watching|penonton|menonton)/i);
      if (m && m[1] != null) {
        count = this.parseLocalizedNumber(m[1]);
      } else {
        count = this.parseLocalizedNumber(renderer.unlabeledViewCountValue?.simpleText || renderer.extraShortViewCount?.simpleText);
      }
    }

    return {
      found: true,
      isLive: true,
      concurrentProven: typeof count === 'number' && !isNaN(count),
      count: (typeof count === 'number' && !isNaN(count)) ? count : null,
      timeoutMs
    };
  }

  extractYouTubeViewersWithProvenance(raw) {
    if (!raw) return { viewers: null, concurrentProven: false };

    if (typeof raw === 'object' || (typeof raw === 'string' && raw.trim().startsWith('{'))) {
      const meta = this.extractYouTubeUpdatedMetadata(raw);
      if (meta.found) {
        const proven = Boolean(meta.isLive && typeof meta.count === 'number' && !isNaN(meta.count));
        return {
          viewers: proven ? meta.count : null,
          concurrentProven: proven
        };
      }
    }

    if (typeof raw === 'string') {
      const v = this.extractYouTubeConcurrentViewers(raw);
      if (typeof v === 'number' && !isNaN(v)) {
        return { viewers: v, concurrentProven: true };
      }
    }

    return { viewers: null, concurrentProven: false };
  }

  getYouTubeStats() {
    return {
      viewers: this.ytConcurrentProven ? (typeof this.counts.youtube === 'number' ? this.counts.youtube : null) : null,
      viewers_updated_at: this.ytViewersUpdatedAt
    };
  }

  extractYouTubeConcurrentViewers(html) {
    if (!html) return null;

    const rendererRe = /"videoViewCountRenderer"\s*:\s*\{/g;
    let rm;
    while ((rm = rendererRe.exec(html)) !== null) {
      let chunk = html.slice(rm.index, rm.index + 450);
      const nextStop = chunk.slice(24).search(/"(?:videoActions|videoViewCountRenderer)"/);
      if (nextStop !== -1) chunk = chunk.slice(0, 24 + nextStop);
      if (/"isLive"\s*:\s*true\b/.test(chunk)) {
        const orig = chunk.match(/"originalViewCount"\s*:\s*"(\d+)"/);
        if (orig && orig[1] != null) return parseInt(orig[1], 10);
      }
    }

    const runsRe = /"viewCount"\s*:\s*\{\s*"runs"\s*:\s*(\[[^\]]+\])/g;
    let runsMatch;
    while ((runsMatch = runsRe.exec(html)) !== null) {
      let joined = '';
      try {
        const arr = JSON.parse(runsMatch[1]);
        if (Array.isArray(arr)) joined = arr.map(r => r?.text || '').join('');
      } catch (e) {
        const texts = [...runsMatch[1].matchAll(/"text"\s*:\s*"([^"]*)"/g)];
        joined = texts.map(t => t[1]).join('');
      }
      const wm = joined.match(/^([\d.,\s]+(?:\s*(?:rb|ribu|k|jt|juta|m))?)\s*(?:watching|penonton|menonton)/i)
        || joined.match(/(.+?)\s+(?:watching|penonton|menonton)/i);
      if (wm && wm[1] != null) {
        const parsed = this.parseLocalizedNumber(wm[1]);
        if (parsed != null) return parsed;
      }
    }

    const patterns = [
      /"viewCount"\s*:\s*\{\s*"videoViewCountRenderer"\s*:\s*\{\s*"viewCount"\s*:\s*\{\s*"simpleText"\s*:\s*"([^"]+?)\s+(?:watching|penonton|menonton)[^"]*"/i,
      /"viewCount"\s*:\s*\{\s*"simpleText"\s*:\s*"([^"]+?)\s+(?:watching|penonton|menonton)[^"]*"/i,
      /"concurrentViewers"\s*:\s*"(\d+)"/
    ];
    for (const p of patterns) {
      const m = html.match(p);
      if (m && m[1] != null) {
        const parsed = this.parseLocalizedNumber(m[1]);
        if (parsed != null) return parsed;
      }
    }
    return null;
  }

  extractNumber(text, patterns) {
    if (!text) return null;
    for (const p of patterns) {
      const m = text.match(p);
      if (!m || m[1] == null) continue;
      const n = parseInt(String(m[1]).replace(/[^\d]/g, ''), 10);
      if (!isNaN(n)) return n;
    }
    return null;
  }

  async fetchKick() {
    const u = String(this.sources.kickUsername || '').trim().replace(/^@/, '').toLowerCase();
    if (!u) return null;
    // Coba endpoint API (JSON) dulu, fallback ke halaman channel
    const api = await this.proxyGet(`https://kick.com/api/v2/channels/${u}`);
    if (api) {
      try {
        const d = JSON.parse(api);
        if (d && d.livestream === null) return 0; // Streamer sedang offline
        const v = (d && d.livestream && (d.livestream.viewer_count ?? d.livestream.viewerCount)) ?? (d && d.viewers);
        if (typeof v === 'number') return v;
      } catch (e) { /* bukan JSON, lanjut fallback */ }
    }
    const html = await this.proxyGet(`https://kick.com/${u}`);
    if (!html) return null; // Network failure, keep last
    const count = this.extractNumber(html, [/"viewer_count"\s*:\s*(\d+)/, /"viewers"\s*:\s*(\d+)/]);
    return count != null ? count : 0;
  }

  async fetchYouTubeOne(id) {
    const raw = await this.proxyPost(
      'https://www.youtube.com/youtubei/v1/updated_metadata?prettyPrint=false',
      {
        context: { client: { clientName: 'WEB', clientVersion: this.ytClientVersion } },
        videoId: id
      }
    );
    if (raw) {
      const meta = this.extractYouTubeUpdatedMetadata(raw);
      if (meta.found) {
        const proven = Boolean(meta.isLive && meta.count != null);
        return {
          ok: true,
          count: proven ? meta.count : 0,
          isLive: meta.isLive,
          concurrentProven: proven,
          timeoutMs: meta.timeoutMs
        };
      }
    }

    const html = await this.proxyGet(`https://www.youtube.com/watch?v=${id}`);
    if (html) {
      const parsed = this.extractYouTubeViewersWithProvenance(html);
      return {
        ok: true,
        count: parsed.concurrentProven ? parsed.viewers : 0,
        isLive: parsed.concurrentProven,
        concurrentProven: parsed.concurrentProven,
        timeoutMs: null
      };
    }

    return { ok: false, count: null, isLive: false, concurrentProven: false, timeoutMs: null };
  }

  async fetchYouTube() {
    const ids = this.parseYtIds(this.sources.ytVideoInput);
    if (!ids.length) {
      this.ytConcurrentProven = false;
      return null;
    }

    const results = await Promise.all(ids.map(id => this.fetchYouTubeOne(id)));
    let total = 0;
    let anySuccess = false;
    let anyLive = false;
    let anyProven = false;
    let minLiveTimeout = null;

    for (const r of results) {
      if (r.ok) {
        anySuccess = true;
        if (r.concurrentProven && typeof r.count === 'number') {
          anyProven = true;
          total += r.count;
        }
      }
      if (r.isLive) {
        anyLive = true;
        if (typeof r.timeoutMs === 'number' && r.timeoutMs > 0) {
          minLiveTimeout = (minLiveTimeout == null) ? r.timeoutMs : Math.min(minLiveTimeout, r.timeoutMs);
        }
      }
    }

    if (anySuccess) {
      this.ytConcurrentProven = anyProven;
      this.ytViewersUpdatedAt = Math.floor(Date.now() / 1000);
    }

    if (!anySuccess) {
      this.ytNextIntervalMs = 10000;
    } else if (anyLive) {
      this.ytNextIntervalMs = Math.max(5000, Math.min(minLiveTimeout || 5000, 15000));
    } else {
      this.ytNextIntervalMs = 15000;
    }

    return anySuccess ? (anyProven ? total : 0) : null;
  }

  async fetchTikTok() {
    // TikTok web /live page blocks raw proxy scraping; preserve WebSocket roomUser count
    if (this.liveCount != null) {
      return this.liveCount;
    }
    return null;
  }

  parseYtIds(input) {
    const out = [];
    String(input || '').split(/[\s,;]+/).filter(Boolean).forEach(tok => {
      let id = null;
      if (/^[a-zA-Z0-9_-]{11}$/.test(tok)) id = tok;
      else {
        const m = tok.match(/(?:v=|v\/|embed\/|live\/|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/);
        if (m) id = m[1];
      }
      if (id && !out.includes(id)) out.push(id);
    });
    return out;
  }

  // ---------- Render bar ----------

  render() {
    const bar = document.getElementById('viewcount-bar');
    if (!bar) return;

    const active = this.enabled ? this.order.filter(p => this.platforms[p]) : [];
    bar.textContent = '';
    if (!active.length) {
      bar.style.display = 'none';
      return;
    }

    // Bangun via DOM + textContent (aman, tanpa innerHTML)
    bar.style.display = 'flex';
    active.forEach(p => {
      const item = document.createElement('span');
      item.className = `viewcount-item ${p}`;

      const label = document.createElement('span');
      label.textContent = `${this.labels[p]} Views: `;
      item.appendChild(label);

      const num = document.createElement('b');
      num.textContent = String(this.counts[p] || 0);
      item.appendChild(num);

      bar.appendChild(item);
    });
  }
}

window.ViewCountMonitor = ViewCountMonitor;
