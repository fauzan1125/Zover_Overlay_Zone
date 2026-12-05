/**
 * YouTube Live Chat Connector (Local Proxy + API Mode, MULTI-LIVE Edition)
 * Mendukung BEBERAPA live sekaligus (mis. stream portrait + landscape).
 * Tempel beberapa URL / Video ID dalam satu kolom, pisahkan dengan koma, spasi, atau enter.
 * Uses local PowerShell proxy server (http://localhost:8765/proxy) to bypass CORS,
 * or YouTube Data API v3 if an API key is provided.
 */

class YouTubeConnector {
  constructor(onMessageCallback, onStatusCallback, onAlertCallback) {
    this.onMessage = onMessageCallback;
    this.onStatus = onStatusCallback;
    this.onAlert = onAlertCallback;
    this.videoInput = '';
    this.videoIds = [];   // array of video IDs (multi-live)
    this.states = {};     // per-video state: { continuation, liveChatId, nextPageToken, failCount }
    this.apiKey = '';
    this.pollTimer = null;
    this.isPolling = false;
    this.seenMessageIds = new Set();
    this.localProxyBase = 'http://localhost:8765/proxy';
    this.subPollTimer = null;
    this.isSubPolling = false;
    this.channelSubHighWater = {};
    this.videoChannelMap = {};
    this.seenAlertIds = new Set();
    this.clientVersion = '2.20261130.00.00';
  }

  getTimeoutSignal(ms) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      try { return AbortSignal.timeout(ms); } catch (e) {}
    }
    return undefined;
  }

  extractVideoId(input) {
    if (!input) return null;
    const str = input.trim();

    if (/^[a-zA-Z0-9_-]{11}$/.test(str)) return str;

    const match = str.match(/(?:v=|v\/|embed\/|live\/|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    if (match && match[1]) return match[1];

    return null;
  }

  // Parse satu kolom input menjadi daftar video ID unik (dukung multi-live)
  extractVideoIds(input) {
    if (!input) return [];
    const tokens = String(input).split(/[\s,;]+/).filter(Boolean);
    const ids = [];
    tokens.forEach(tok => {
      const id = this.extractVideoId(tok);
      if (id && !ids.includes(id)) ids.push(id);
    });
    return ids;
  }

  async connect(videoInput, apiKey = '') {
    this.disconnect();

    this.videoInput = videoInput ? videoInput.trim() : '';
    this.apiKey = apiKey.trim();
    this.videoIds = this.extractVideoIds(this.videoInput);

    if (this.videoIds.length === 0) {
      this.updateStatus('disconnected', 'Video ID tidak valid. Masukkan satu atau beberapa URL/Video ID YouTube Live (pisahkan dengan koma/enter).');
      return;
    }

    // Init state per-video
    this.states = {};
    this.videoIds.forEach(id => {
      this.states[id] = { continuation: null, liveChatId: null, nextPageToken: null, failCount: 0 };
    });

    const label = this.videoIds.length > 1 ? `${this.videoIds.length} live` : this.videoIds[0];
    this.updateStatus('connecting', `Menghubungkan ke YouTube Live (${label})...`);

    if (this.apiKey) {
      await this.initApiMode();
    } else {
      await this.initProxyScraperMode();
    }
  }

  // API Mode with YouTube Data API Key
  async initApiMode() {
    try {
      const idsParam = this.videoIds.join(',');
      const url = `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=${idsParam}&key=${this.apiKey}`;
      const res = await fetch(url);
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error?.message || `YouTube API HTTP ${res.status}`);
      }

      let found = 0;
      if (data.items) {
        data.items.forEach(item => {
          const st = this.states[item.id];
          const chatId = item.liveStreamingDetails?.activeLiveChatId;
          if (st && chatId) {
            st.liveChatId = chatId;
            found++;
          }
        });
      }

      if (found > 0) {
        this.isPolling = true;
        this.updateStatus('connected', `Terhubung ke YouTube Live Chat (API Mode, ${found} live)`);
        this.pollApiMessages();
        this.startSubscriberPolling();
        return;
      }
      throw new Error('Live Chat ID tidak ditemukan.');
    } catch (err) {
      console.warn('[YouTube API Error] Falling back to Proxy Scraper:', err);
      await this.initProxyScraperMode();
    }
  }

  async pollApiMessages() {
    if (!this.isPolling) return;

    const active = this.videoIds.filter(id => this.states[id] && this.states[id].liveChatId);
    if (active.length === 0) {
      this.pollTimer = setTimeout(() => this.pollApiMessages(), 4000);
      return;
    }

    let minInterval = 4000;
    await Promise.all(active.map(async (id) => {
      const st = this.states[id];
      let url = `https://www.googleapis.com/youtube/v3/liveChat/messages?liveChatId=${st.liveChatId}&part=snippet,authorDetails&key=${this.apiKey}`;
      if (st.nextPageToken) url += `&pageToken=${st.nextPageToken}`;

      try {
        const res = await fetch(url);
        const data = await res.json();
        if (!res.ok || data.error) {
          console.warn('[YouTube API Poll Error]', data.error?.message || `HTTP ${res.status}`);
          st.failCount = (st.failCount || 0) + 1;
          return;
        }

        if (data.items) {
          // fetch pertama (tanpa token) mengembalikan batch riwayat, bukan pesan baru
          const isFirstPoll = !st.nextPageToken;
          data.items.forEach(item => {
            if (this.seenMessageIds.has(item.id)) return;
            this.seenMessageIds.add(item.id);

            const chatData = {
              id: item.id,
              platform: 'youtube',
              username: item.authorDetails?.displayName || 'YTUser',
              userColor: item.authorDetails?.isChatOwner ? '#FFD700' : '#FF3333',
              message: item.snippet?.displayMessage || item.snippet?.textMessageDetails?.messageText || '',
              avatar: item.authorDetails?.profileImageUrl || 'https://www.youtube.com/favicon.ico',
              badges: [],
              isHistory: isFirstPoll,
              timestamp: new Date(item.snippet?.publishedAt)
            };

            if (this.onMessage && chatData.message) this.onMessage(chatData);
          });

          st.nextPageToken = data.nextPageToken;
          const interval = Math.max(data.pollingIntervalMillis || 3000, 2000);
          if (interval < minInterval) minInterval = interval;
        }
      } catch (err) {
        // abaikan error per-video, poll berikutnya akan mencoba lagi
      }
    }));

    this.trimSeenIds();
    if (this.isPolling) {
      this.pollTimer = setTimeout(() => this.pollApiMessages(), minInterval);
    }
  }

  // Proxy Scraper Mode via local server
  async initProxyScraperMode() {
    const proxyAvailable = await this.testLocalProxy();

    if (!proxyAvailable) {
      this.updateStatus('disconnected',
        'Proxy lokal tidak merespons. Pastikan ZoVer.exe berjalan dan koneksi internet aktif.');
      return;
    }

    this.isPolling = true;

    // Fetch initial live_chat pages (paralel) untuk mendapat continuation token tiap live
    await Promise.all(this.videoIds.map(id => this.fetchInitialChatPage(id)));

    const label = this.videoIds.length > 1 ? `${this.videoIds.length} live` : this.videoIds[0];
    this.updateStatus('connected', `Terhubung ke YouTube Live (${label})`);
    this.pollProxyMessages();
    this.startSubscriberPolling();
  }

  async testLocalProxy() {
    const testUrl = `${this.localProxyBase}?url=${encodeURIComponent('https://www.youtube.com/robots.txt')}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(testUrl, { signal: this.getTimeoutSignal(8000) });
        if (res.ok) return true;
      } catch (e) {}
      if (attempt === 0) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    return false;
  }

  async fetchInitialChatPage(videoId) {
    try {
      const chatUrl = `https://www.youtube.com/live_chat?v=${videoId}`;
      const proxyUrl = `${this.localProxyBase}?url=${encodeURIComponent(chatUrl)}`;
      const res = await fetch(proxyUrl, { signal: this.getTimeoutSignal(10000) });
      const html = await res.text();

      if (html && html.length > 1000) {
        const st = this.states[videoId];
        const cont = this.extractContinuationFromHtml(html);
        if (st && cont) {
          st.continuation = cont;
        }
        // load pertama per video = backlog; tandai isHistory agar TTS tidak membaca komentar lama
        if (st) {
          this.parseLiveChatHtml(html, !st.backlogLoaded);
          st.backlogLoaded = true;
        } else {
          this.parseLiveChatHtml(html, true);
        }
        return true;
      }
    } catch (e) {
      console.warn('[YouTube] Initial chat page fetch failed:', e);
    }
    return false;
  }

  async pollProxyMessages() {
    if (!this.isPolling || this.videoIds.length === 0) return;

    await Promise.all(this.videoIds.map(id => this.pollOneVideo(id)));

    // seenMessageIds juga tumbuh di mode proxy, bukan hanya mode API
    this.trimSeenIds();

    if (this.isPolling) {
      // Adaptive polling: slow down on errors, speed up on success
      const maxFail = Math.max(...this.videoIds.map(id => this.states[id] ? this.states[id].failCount : 0));
      const interval = maxFail > 3 ? 6000 : 2500;
      this.pollTimer = setTimeout(() => this.pollProxyMessages(), interval);
    }
  }

  async pollOneVideo(videoId) {
    const st = this.states[videoId];
    if (!st) return false;

    try {
      if (st.continuation) {
        // Use InnerTube continuation endpoint for real-time updates
        const jsonStr = await this.fetchWithContinuation(st.continuation);
        if (jsonStr && jsonStr.length > 50) {
          try {
            const ytData = JSON.parse(jsonStr);
            this.parseLiveChatJson(ytData);

            const nextCont = this.extractNextContinuation(ytData);
            if (nextCont) st.continuation = nextCont;
            st.failCount = 0;
            return true;
          } catch (e) {
            console.warn('[YouTube] Failed to parse InnerTube JSON', e);
          }
        }
      }

      // Fallback: re-fetch the full live_chat page
      const chatUrl = `https://www.youtube.com/live_chat?v=${videoId}&_t=${Date.now()}`;
      const proxyUrl = `${this.localProxyBase}?url=${encodeURIComponent(chatUrl)}`;
      const res = await fetch(proxyUrl, { signal: this.getTimeoutSignal(10000) });
      const html = await res.text();

      if (html && html.length > 500) {
        // Treat continuation recovery fetches as real-time; seenMessageIds suppresses replayed messages.
        this.parseLiveChatHtml(html, !st.backlogLoaded);
        st.backlogLoaded = true;
        st.failCount = 0;

        const cont = this.extractContinuationFromHtml(html);
        if (cont) st.continuation = cont;
        return true;
      } else {
        st.failCount++;
        return false;
      }
    } catch (e) {
      st.failCount++;
      console.warn('[YouTube Proxy Poll Error]', e);
      return false;
    }
  }

  async fetchWithContinuation(continuation) {
    try {
      const innerTubeUrl = 'https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?prettyPrint=false';
      const bodyPayload = JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: this.clientVersion
          }
        },
        continuation: continuation
      });

      const proxyUrl = `${this.localProxyBase}?url=${encodeURIComponent(innerTubeUrl)}`;

      const res = await fetch(proxyUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: bodyPayload,
        signal: this.getTimeoutSignal(10000)
      });

      const htmlOrJson = await res.text();
      return htmlOrJson;
    } catch (e) {
      console.warn('[YouTube] InnerTube fetch failed:', e);
      return '';
    }
  }

  emitAlertOnce(alertObj) {
    if (!alertObj || !alertObj.id) return false;
    if (this.seenAlertIds.has(alertObj.id)) return false;
    this.seenAlertIds.add(alertObj.id);
    if (this.seenAlertIds.size > 500) {
      this.seenAlertIds = new Set(Array.from(this.seenAlertIds).slice(-200));
    }
    if (this.onAlert) this.onAlert(alertObj);
    return true;
  }

  parseSubscriberCount(rawText) {
    if (!rawText) return null;
    const str = String(rawText).trim().toLowerCase();
    if (!str || /no\s+subscrib|belum\s+ada/i.test(str)) return null;

    const suffixMatch = str.match(/([\d.,\s]+)\s*(rb|ribu|k|jt|juta|m)\b/);
    if (suffixMatch) {
      const numStr = suffixMatch[1].replace(/\s+/g, '').replace(',', '.');
      const base = parseFloat(numStr);
      if (isNaN(base)) return null;
      const unit = suffixMatch[2];
      const mult = (unit === 'jt' || unit === 'juta' || unit === 'm') ? 1000000 : 1000;
      return Math.round(base * mult);
    }

    const numMatch = str.match(/(\d[\d.,]*)/);
    if (!numMatch) return null;
    const digits = numMatch[1].replace(/[^\d]/g, '');
    if (!digits) return null;
    const n = parseInt(digits, 10);
    return (isFinite(n) && n >= 0) ? n : null;
  }

  extractChannelSubscriberInfo(input) {
    let data = input;
    if (typeof input === 'string') {
      if (!input.trim()) return null;
      try {
        data = JSON.parse(input);
      } catch (e) {
        return null;
      }
    }
    if (!data || typeof data !== 'object') return null;

    const contents = data?.contents?.twoColumnWatchNextResults?.results?.results?.contents;
    if (!Array.isArray(contents)) return null;

    const sec = contents.find(c => c?.videoSecondaryInfoRenderer)?.videoSecondaryInfoRenderer;
    const owner = sec?.owner?.videoOwnerRenderer;
    if (!owner) return null;

    const rawSubText = owner.subscriberCountText?.simpleText
      || owner.subscriberCountText?.accessibility?.accessibilityData?.label
      || '';
    const count = this.parseSubscriberCount(rawSubText);
    if (count == null) return null;

    const channelId = owner.navigationEndpoint?.browseEndpoint?.browseId || '';
    const avatar = owner.thumbnail?.thumbnails?.[0]?.url || 'logo_platform/youtube.png';
    return { channelId, count, avatar, rawSubText };
  }

  processSubscriberSnapshot(videoId, info) {
    if (!info || typeof info.count !== 'number' || isNaN(info.count)) return false;
    if (info.channelId) {
      this.videoChannelMap[videoId] = info.channelId;
    }

    const subKey = info.channelId || videoId;
    const prev = this.channelSubHighWater[subKey];
    if (prev === undefined) {
      this.channelSubHighWater[subKey] = info.count;
      return false;
    }

    if (info.count > prev) {
      const delta = info.count - prev;
      this.channelSubHighWater[subKey] = info.count;
      const alertId = `yt_sub_count_${subKey}_${info.count}`;
      return this.emitAlertOnce({
        id: alertId,
        type: 'yt_sub',
        platform: 'youtube',
        user: delta === 1 ? `Subscriber Baru (#${info.count})` : `${delta} Subscriber Baru (#${info.count})`,
        avatar: info.avatar || 'logo_platform/youtube.png',
        count: delta
      });
    }

    return false;
  }

  async fetchChannelSubscriberInfo(videoId) {
    try {
      const nextUrl = 'https://www.youtube.com/youtubei/v1/next?prettyPrint=false';
      const proxyUrl = `${this.localProxyBase}?url=${encodeURIComponent(nextUrl)}`;
      const res = await fetch(proxyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: this.clientVersion } },
          videoId
        }),
        cache: 'no-store',
        signal: this.getTimeoutSignal(10000)
      });
      if (!res.ok) return null;
      const text = await res.text();
      return this.extractChannelSubscriberInfo(text);
    } catch (e) {
      return null;
    }
  }

  startSubscriberPolling() {
    if (this.subPollTimer) {
      clearTimeout(this.subPollTimer);
      this.subPollTimer = null;
    }
    this.pollSubscriberCounts();
  }

  async pollSubscriberCounts() {
    if (!this.isPolling || this.videoIds.length === 0 || this.isSubPolling) return;

    this.isSubPolling = true;
    try {
      const seenChannels = new Set();
      const uniqueVideoIds = [];
      for (const id of this.videoIds) {
        const ch = this.videoChannelMap[id];
        if (ch) {
          if (seenChannels.has(ch)) continue;
          seenChannels.add(ch);
        }
        uniqueVideoIds.push(id);
      }

      await Promise.all(uniqueVideoIds.map(async (id) => {
        const info = await this.fetchChannelSubscriberInfo(id);
        if (info && this.isPolling) {
          this.processSubscriberSnapshot(id, info);
        }
      }));
    } finally {
      this.isSubPolling = false;
      if (this.isPolling) {
        this.subPollTimer = setTimeout(() => this.pollSubscriberCounts(), 15000);
      }
    }
  }

  parseLiveChatJson(ytData, isHistory = false) {
    let foundAny = false;
    try {
      const actions = ytData.contents?.liveChatRenderer?.actions ||
                      ytData.continuationContents?.liveChatContinuation?.actions;

      if (actions && Array.isArray(actions)) {
        actions.forEach(act => {
          const renderer = act.addChatItemAction?.item;
          if (!renderer) return;

          const memberItem = renderer.liveChatMembershipItemRenderer || renderer.liveChatSponsorMessageRenderer || renderer.liveChatSubAnnouncementRenderer;
          if (memberItem) {
            const subName = memberItem.authorName?.simpleText || 'YouTube Viewer';
            const avatar = memberItem.authorPhoto?.thumbnails?.[0]?.url || 'logo_platform/youtube.png';
            // Skip membership items from initial history load to avoid replaying old alerts.
            if (!isHistory) {
              this.emitAlertOnce({
                id: memberItem.id || `yt_sub_${String(subName).toLowerCase()}_${Math.floor(Date.now() / 10000)}`,
                type: 'yt_sub',
                platform: 'youtube',
                user: subName,
                avatar
              });
            }
          }

          const giftSub = renderer.liveChatSponsorshipsGiftPurchaseAnnouncementRenderer;
          if (giftSub) {
            const hdr = giftSub.header?.liveChatSponsorshipsHeaderRenderer;
            const user = hdr?.authorName?.simpleText || 'YouTube Member';
            const avatar = hdr?.authorPhoto?.thumbnails?.[0]?.url || 'logo_platform/youtube.png';
            const comment = hdr?.primaryText?.runs?.map(r => r.text || '').join('') || 'Gifted channel membership';
            if (!isHistory) {
              this.emitAlertOnce({
                id: giftSub.id || `yt_giftsub_${String(user).toLowerCase()}_${Math.floor(Date.now() / 10000)}`,
                type: 'yt_sub',
                platform: 'youtube',
                user,
                avatar,
                comment
              });
            }
          }

          const redeemSub = renderer.liveChatSponsorshipsGiftRedemptionAnnouncementRenderer;
          if (redeemSub) {
            const user = redeemSub.authorName?.simpleText || 'YouTube Member';
            const avatar = redeemSub.authorPhoto?.thumbnails?.[0]?.url || 'logo_platform/youtube.png';
            const comment = redeemSub.message?.runs?.map(r => r.text || '').join('') || 'Received a gifted membership';
            if (!isHistory) {
              this.emitAlertOnce({
                id: redeemSub.id || `yt_redeemsub_${String(user).toLowerCase()}_${Math.floor(Date.now() / 10000)}`,
                type: 'yt_sub',
                platform: 'youtube',
                user,
                avatar,
                comment
              });
            }
          }

          const paidItem = renderer.liveChatPaidMessageRenderer;
          if (paidItem && !isHistory) {
            const user = paidItem.authorName?.simpleText || 'YouTube Viewer';
            const amount = paidItem.purchaseAmountText?.simpleText || 'Super Chat';
            const avatar = paidItem.authorPhoto?.thumbnails?.[0]?.url || 'logo_platform/youtube.png';
            const comment = paidItem.message?.runs?.map(r => r.text || r.emoji?.shortcuts?.[0] || '').join('') || '';
            this.emitAlertOnce({
              id: paidItem.id ? `yt_sc_${paidItem.id}` : `yt_sc_${String(user).toLowerCase()}_${amount}_${Math.floor(Date.now() / 10000)}`,
              type: 'yt_superchat',
              platform: 'youtube',
              user,
              avatar,
              gift: amount,
              count: 1,
              comment
            });
          }

          const stickerItem = renderer.liveChatPaidStickerRenderer;
          if (stickerItem && !isHistory) {
            const user = stickerItem.authorName?.simpleText || 'YouTube Viewer';
            const amount = stickerItem.purchaseAmountText?.simpleText || 'Super Sticker';
            const avatar = stickerItem.authorPhoto?.thumbnails?.[0]?.url || 'logo_platform/youtube.png';
            this.emitAlertOnce({
              id: stickerItem.id ? `yt_ss_${stickerItem.id}` : `yt_ss_${String(user).toLowerCase()}_${amount}_${Math.floor(Date.now() / 10000)}`,
              type: 'yt_superchat',
              platform: 'youtube',
              user,
              avatar,
              gift: amount,
              count: 1,
              comment: 'Super Sticker'
            });
          }

          const item = renderer.liveChatTextMessageRenderer || renderer.liveChatPaidMessageRenderer;
          if (item && this.processChatItem(item, isHistory)) foundAny = true;
        });
      }
    } catch (err) {
      console.warn('[YouTube JSON Parse Error]', err);
    }
    return foundAny;
  }

  extractYtInitialData(html) {
    if (!html) return null;
    const marker = /(?:window\["ytInitialData"\]|var\s+ytInitialData|ytInitialData)\s*=\s*/g;
    let m;
    while ((m = marker.exec(html)) !== null) {
      const start = html.indexOf('{', m.index + m[0].length);
      if (start === -1) continue;

      let depth = 0;
      let inString = false;
      let escape = false;
      for (let i = start; i < html.length; i++) {
        const ch = html[i];
        if (inString) {
          if (escape) {
            escape = false;
          } else if (ch === '\\') {
            escape = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }
        if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(html.slice(start, i + 1));
            } catch (e) {
              break;
            }
          }
        }
      }
    }
    return null;
  }

  pickContinuationToken(continuations) {
    if (!Array.isArray(continuations)) return null;
    for (const c of continuations) {
      if (!c) continue;
      const token = c.invalidationContinuationData?.continuation ||
                    c.timedContinuationData?.continuation ||
                    c.reloadContinuationData?.continuation;
      if (token) return token;
    }
    return null;
  }

  extractNextContinuation(ytData) {
    const continuations = ytData?.continuationContents?.liveChatContinuation?.continuations ||
                          ytData?.contents?.liveChatRenderer?.continuations;
    return this.pickContinuationToken(continuations);
  }

  extractContinuationFromHtml(html) {
    if (!html) return null;
    const ytData = this.extractYtInitialData(html);
    const fromData = this.extractNextContinuation(ytData);
    if (fromData) return fromData;

    const typedMatch = html.match(/"(?:invalidationContinuationData|timedContinuationData|reloadContinuationData)"\s*:\s*\{[^}]*"continuation"\s*:\s*"([^"]+)"/);
    if (typedMatch && typedMatch[1]) return typedMatch[1];

    const fallbackMatch = html.match(/"continuation"\s*:\s*"([^"]+)"/);
    return fallbackMatch ? fallbackMatch[1] : null;
  }

  parseLiveChatHtml(html, isHistory = false) {
    if (!html) return false;
    let foundAny = false;

    // Try structured JSON Parse via balanced-brace ytInitialData
    try {
      const ytData = this.extractYtInitialData(html);
      if (ytData && this.parseLiveChatJson(ytData, isHistory)) foundAny = true;
    } catch (err) {
      console.warn('[YouTube Parse Error]', err);
    }

    // Try raw regex fallback if JSON parse failed
    if (!foundAny) {
      try {
        const regex = /"(?:liveChatTextMessageRenderer|liveChatPaidMessageRenderer)"\s*:\s*(\{.*?"id"\s*:\s*"[^"]+".*?\})/g;
        let m;
        while ((m = regex.exec(html)) !== null) {
          try {
            const item = JSON.parse(m[1]);
            if (this.processChatItem(item, isHistory)) foundAny = true;
          } catch (e) {}
        }
      } catch (e) {}
    }

    return foundAny;
  }

  processChatItem(item, isHistory = false) {
    if (!item || !item.id) return false;

    const id = item.id;
    if (this.seenMessageIds.has(id)) return false;
    this.seenMessageIds.add(id);

    const username = item.authorName?.simpleText || 'YouTube Viewer';
    const donationAmount = item.purchaseAmountText?.simpleText || '';
    const userText = item.message?.runs?.map(r => {
      if (r.text) return r.text;
      if (r.emoji) {
        return r.emoji.shortcuts?.[0] || r.emoji.searchTerms?.[0] || r.emoji.image?.accessibility?.accessibilityData?.label || '';
      }
      return '';
    }).join('') || '';

    let message = '';
    if (donationAmount && userText) {
      message = `[${donationAmount}] ${userText}`;
    } else {
      message = donationAmount || userText;
    }
    const avatar = item.authorPhoto?.thumbnails?.[0]?.url || 'https://www.youtube.com/favicon.ico';

    if (message) {
      const chatData = {
        id,
        platform: 'youtube',
        username,
        userColor: '#ff3333',
        message,
        avatar,
        badges: [],
        // riwayat saat refresh/initial-load: tampil di chat tapi tidak dibacakan TTS
        isHistory: Boolean(isHistory),
        timestamp: new Date()
      };

      if (this.onMessage) this.onMessage(chatData);
      return true;
    }
    return false;
  }

  trimSeenIds() {
    if (this.seenMessageIds.size > 500) {
      this.seenMessageIds = new Set(Array.from(this.seenMessageIds).slice(-200));
    }
  }

  disconnect() {
    this.isPolling = false;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.subPollTimer) {
      clearTimeout(this.subPollTimer);
      this.subPollTimer = null;
    }
    this.isSubPolling = false;
    this.videoIds = [];
    this.states = {};
    this.channelSubHighWater = {};
    this.videoChannelMap = {};
    this.seenMessageIds = new Set();
    this.seenAlertIds = new Set();
    this.updateStatus('disconnected', 'Terputus dari YouTube');
  }

  updateStatus(state, message) {
    if (this.onStatus) {
      this.onStatus({ platform: 'youtube', state, message });
    }
  }
}

window.YouTubeConnector = YouTubeConnector;
