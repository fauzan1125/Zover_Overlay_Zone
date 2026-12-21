class TikTokConnector {
  constructor(onMessageCallback, onStatusCallback, onAlertCallback, onViewCountCallback, onShareCallback) {
    this.onMessage = onMessageCallback;
    this.onStatus = onStatusCallback;
    this.onAlert = onAlertCallback;
    this.onViewCount = onViewCountCallback || ((count) => {
      if (window.app && window.app.viewcount) {
        window.app.viewcount.setTikTokCount(count);
      }
    });
    this.onShare = onShareCallback || null;

    this.username = '';
    this.apiToken = '';
    this.isConnected = false;
    this.websocket = null;
    this.reconnectTimer = null;
    this.isDirectNative = true;

    this.seenMessageIds = new Set();
    this.accumulatedLikes = 0;
    this.lastLikeMilestone = 0;
    this.lastLikeAlertTime = 0;
    this.milestoneStep = 100;
    this.recentGifts = new Map();
    this.recentFollowers = new Map();
    this.seenFollowers = new Set();
    this.shareSessionCount = 0;
    this.liveStartedAt = null;
  }

  get followSessionCount() {
    return this.seenFollowers.size;
  }

  resetSessionCounters() {
    this.accumulatedLikes = 0;
    this.lastLikeMilestone = 0;
    this.lastLikeAlertTime = 0;
    this.seenFollowers.clear();
    this.shareSessionCount = 0;
    this.liveStartedAt = null;
  }

  setMilestoneStep(step) {
    const val = parseInt(step, 10);
    if (!isNaN(val) && val > 0) {
      this.milestoneStep = val;
    }
  }

  async connect(username, customToken = '', options = {}) {
    const nextUser = (username || '').trim().replace(/^@/, '').toLowerCase();
    const isReconnect = Boolean(options && options.isReconnect);
    const usernameChanged = Boolean(nextUser && this.username && nextUser !== this.username);
    const isExplicitNewSession = !isReconnect || usernameChanged;

    this.disconnect(true);
    if (isExplicitNewSession) {
      this.resetSessionCounters();
    }

    this.username = nextUser;
    if (customToken && customToken.trim()) {
      this.apiToken = customToken.trim();
    } else {
      this.apiToken = '';
    }

    if (!this.username) {
      this.updateStatus('disconnected', 'Username TikTok belum diisi');
      return;
    }

    window.tiktokNativeActive = true;
    this.updateStatus('connecting', `Menghubungkan ke TikTok Live (@${this.username})...`);

    this.lastDirectError = '';
    const directSuccess = await this.connectNativeWebSocket();
    if (directSuccess) return;

    this.updateStatus('connecting', 'Mencoba menyambung via IndoFinity...');
    const indoSuccess = await this.connectIndoFinityFallback();
    if (indoSuccess) return;

    if (this.lastDirectError) {
      const errMsg = this.lastDirectError.toLowerCase();
      if (errMsg.includes('room id') || errMsg.includes('offline') || errMsg.includes('not found') || errMsg.includes('not live')) {
        this.updateStatus('disconnected', `TikTok: Akun @${this.username} sedang Offline (Belum Live)`);
      } else {
        this.updateStatus('disconnected', `TikTok: ${this.lastDirectError}`);
      }
    } else if (this.apiToken) {
      this.updateStatus('disconnected', 'Gagal terhubung ke TikTok atau IndoFinity');
    } else {
      this.updateStatus('disconnected', `TikTok: Akun @${this.username} offline atau butuh token`);
    }

    if (this.shouldReconnect && this.username) {
      this.scheduleReconnect();
    }
  }

  connectNativeWebSocket() {
    return new Promise((resolve) => {
      try {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const host = window.location.host || 'localhost:8765';
        const tokenQuery = this.apiToken ? `&sessionId=${encodeURIComponent(this.apiToken)}` : '';
        const wsUrl = `${protocol}//${host}/ws/tiktok?username=${encodeURIComponent(this.username)}${tokenQuery}`;

        const ws = new WebSocket(wsUrl);
        let settled = false;

        const timeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            try { ws.close(); } catch (_) {}
            resolve(false);
          }
        }, 12000);

        ws.onopen = () => {
          this.websocket = ws;
        };

        ws.onmessage = (event) => {
          if (!event || !event.data) return;
          try {
            const payload = JSON.parse(event.data);

            if (!settled) {
              if (payload.type === 'status' && payload.status === 'connected') {
                settled = true;
                clearTimeout(timeout);
                this.isConnected = true;
                this.isDirectNative = true;
                if (!this.liveStartedAt) {
                  this.liveStartedAt = Math.floor(Date.now() / 1000);
                }
                this.updateStatus('connected', `Terhubung (@${this.username})`);
                this.setupNativeListeners(ws);
                resolve(true);
                return;
              } else if (payload.type === 'error') {
                settled = true;
                clearTimeout(timeout);
                this.lastDirectError = payload.message || '';
                try { ws.close(); } catch (_) {}
                resolve(false);
                return;
              }
            }

            this.handleNativePayload(payload);
          } catch (err) {
            console.warn('[TikTok Native WS] Invalid frame:', err);
          }
        };

        ws.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            resolve(false);
          }
        };

        ws.onclose = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            resolve(false);
          } else if (this.isConnected) {
            this.isConnected = false;
            this.updateStatus('disconnected', 'Koneksi TikTok terputus. Mencoba reconnect...');
            if (typeof this.onViewCount === 'function') {
              this.onViewCount(0);
            }
            this.scheduleReconnect();
          }
        };
      } catch (err) {
        resolve(false);
      }
    });
  }

  setupNativeListeners(ws) {
    ws.onmessage = (event) => {
      if (!event || !event.data) return;
      try {
        const payload = JSON.parse(event.data);
        this.handleNativePayload(payload);
      } catch (err) {
        console.warn('[TikTok Native WS] Invalid frame:', err);
      }
    };
  }

  handleNativePayload(payload) {
    if (!payload || !payload.type) return;

    switch (payload.type) {
      case 'status':
        if (payload.status === 'connected') {
          if (!this.liveStartedAt) {
            this.liveStartedAt = Math.floor(Date.now() / 1000);
          }
          if (!this.isConnected) {
            this.isConnected = true;
            this.updateStatus('connected', `Terhubung (@${this.username})`);
          }
        } else if (payload.status === 'disconnected') {
          this.isConnected = false;
          if (payload.reason === 'streamEnd') {
            this.resetSessionCounters();
          }
          this.updateStatus('disconnected', 'TikTok Live stream berakhir atau terputus');
          if (typeof this.onViewCount === 'function') {
            this.onViewCount(0);
          }
        }
        break;

      case 'streamEnd':
        this.isConnected = false;
        this.resetSessionCounters();
        this.updateStatus('disconnected', 'TikTok Live stream berakhir');
        if (typeof this.onViewCount === 'function') {
          this.onViewCount(0);
        }
        break;

      case 'error':
        this.updateStatus('error', payload.message || 'TikTok Live Error');
        break;

      case 'chat':
        this.processChatEvent(payload.data);
        break;

      case 'gift':
        this.processGiftEvent(payload.data);
        break;

      case 'like':
        this.processLikeEvent(payload.data);
        break;

      case 'follow':
        this.processFollowEvent(payload.data);
        break;

      case 'share':
        this.processShareEvent(payload.data);
        break;

      case 'viewers':
        this.processViewerCountEvent(payload.data);
        break;
    }
  }

  buildDeterministicMsgId(ts, uniqueId, comment) {
    const input = `${ts || 0}|${String(uniqueId || '').toLowerCase()}|${String(comment || '')}`;
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `tt_${ts || 0}_${(hash >>> 0).toString(16)}`;
  }

  processChatEvent(data) {
    if (!data || !data.comment) return;

    const rawTs = data.createTime || data.timestamp || 0;
    const msgId = data.msgId || data.common?.msgId || this.buildDeterministicMsgId(rawTs, data.uniqueId, data.comment);
    if (this.seenMessageIds.has(msgId)) return;
    this.seenMessageIds.add(msgId);
    if (this.seenMessageIds.size > 2000) {
      const first = this.seenMessageIds.values().next().value;
      this.seenMessageIds.delete(first);
    }

    const uniqueId = String(data.uniqueId || '').toLowerCase();
    const isCreator = this.username && uniqueId === this.username.toLowerCase();
    const displayName = data.nickname || data.uniqueId || 'Penonton';

    const chatPayload = {
      id: msgId,
      platform: 'tiktok',
      username: isCreator ? `${displayName} (Creator 👑)` : displayName,
      userColor: isCreator ? '#ff0050' : '#00f2fe',
      message: String(data.comment).trim(),
      avatar: data.profilePictureUrl || 'https://www.tiktok.com/favicon.ico',
      badges: isCreator ? ['HOST'] : [],
      timestamp: new Date(data.createTime ? Number(data.createTime) : Date.now())
    };

    if (this.onMessage && chatPayload.message) {
      this.onMessage(chatPayload);
    }
  }

  processGiftEvent(data) {
    if (!data) return;

    // Combo gifts emit on every tap until the streak ends.
    const isCombo = data.giftType === 1;
    if (isCombo && data.repeatEnd === false) {
      return;
    }

    const user = data.nickname || data.uniqueId || 'Penonton';
    const userKey = String(data.uniqueId || user).trim().toLowerCase();
    const giftName = data.giftName || 'Gift';
    const count = Number(data.repeatCount) || 1;
    const coins = (Number(data.diamondCount) || 0) * count;
    const avatar = data.profilePictureUrl || 'https://www.tiktok.com/favicon.ico';
    const giftIcon = data.giftPictureUrl || '';

    const giftKey = `${userKey}_${giftName}_${count}_${data.giftId || ''}`;
    const now = Date.now();
    for (const [k, ts] of this.recentGifts.entries()) {
      if (now - ts > 10000) this.recentGifts.delete(k);
    }
    const lastTime = this.recentGifts.get(giftKey) || 0;
    if (now - lastTime < 3000) return;
    this.recentGifts.set(giftKey, now);

    const alertId = data.msgId || data.id || `tt_gift_${giftKey}_${Math.floor(now / 10000)}`;

    if (this.onAlert) {
      this.onAlert({
        id: alertId,
        type: 'tiktok_gift',
        platform: 'tiktok',
        user,
        gift: giftName,
        count,
        coins,
        avatar,
        giftIcon
      });
    }
  }

  processLikeEvent(data) {
    if (!data) return;

    const addedLikes = Number(data.likeCount || data.count) || 1;
    const username = data.nickname || data.uniqueId || 'Penonton TikTok';
    const avatar = data.profilePictureUrl || 'https://www.tiktok.com/favicon.ico';
    const now = Date.now();

    this.accumulatedLikes += addedLikes;

    const step = Math.max(1, this.milestoneStep || 100);
    const currentMilestone = Math.floor(this.accumulatedLikes / step) * step;

    // Emit only on configured milestone multiples (e.g. 100, 200) to prevent per-tap alert floods.
    if (currentMilestone > this.lastLikeMilestone && currentMilestone >= step) {
      this.lastLikeMilestone = currentMilestone;
      this.lastLikeAlertTime = now;
      if (this.onAlert) {
        this.onAlert({
          id: `tt_like_ms_${currentMilestone}`,
          type: 'tiktok_like',
          platform: 'tiktok',
          user: username,
          count: currentMilestone,
          avatar
        });
      }
    }
  }

  processFollowEvent(data) {
    if (!data) return;

    const uniqueId = String(data.uniqueId || '').trim();
    const user = data.nickname || data.uniqueId || 'Follower Baru';
    const followKey = (uniqueId || user).toLowerCase();

    if (this.seenFollowers.has(followKey)) return;
    if (this.seenFollowers.size >= 1000) {
      const oldest = this.seenFollowers.values().next().value;
      this.seenFollowers.delete(oldest);
    }
    this.seenFollowers.add(followKey);

    const avatar = data.profilePictureUrl || 'https://www.tiktok.com/favicon.ico';

    if (this.onAlert) {
      this.onAlert({
        id: data.msgId || data.id || `tt_follow_${followKey}`,
        type: 'tiktok_follow',
        platform: 'tiktok',
        user,
        avatar
      });
    }
  }

  processShareEvent(data) {
    if (!data) return;
    this.shareSessionCount += 1;

    const uniqueId = String(data.uniqueId || data.username || data.user?.uniqueId || '').trim();
    const user = data.nickname || data.displayName || data.user?.nickname || uniqueId || 'Penonton TikTok';
    const timestamp = Number(data.timestamp || data.createTime) || Date.now();

    if (typeof this.onShare === 'function') {
      this.onShare({
        platform: 'tiktok',
        user,
        uniqueId,
        timestamp
      });
    }
  }

  processViewerCountEvent(data) {
    if (!data || data.viewerCount === undefined) return;
    const count = parseInt(data.viewerCount, 10);
    if (!isNaN(count) && count >= 0 && typeof this.onViewCount === 'function') {
      this.onViewCount(count);
    }
  }

  async connectIndoFinityFallback() {
    const token = encodeURIComponent(this.apiToken || '');
    const endpoints = [
      `ws://127.0.0.1:62024?token=${token}`,
      `ws://127.0.0.1:62824?token=${token}`,
      'ws://127.0.0.1:62024',
      'ws://localhost:62024',
      'ws://127.0.0.1:62824',
      'ws://localhost:62824',
      'ws://127.0.0.1:62030'
    ];

    for (const wsUrl of endpoints) {
      const success = await new Promise(resolve => {
        try {
          const ws = new WebSocket(wsUrl);
          const timeout = setTimeout(() => {
            try { ws.close(); } catch (_) {}
            resolve(false);
          }, 1500);

          ws.onopen = () => {
            clearTimeout(timeout);
            this.websocket = ws;
            this.isConnected = true;
            this.isDirectNative = false;
            if (!this.liveStartedAt) {
              this.liveStartedAt = Math.floor(Date.now() / 1000);
            }
            this.updateStatus('connected', 'Terhubung ke IndoFinity WebSocket');
            ws.onmessage = e => this.parseIndoFinityPayload(e.data);
            ws.onclose = () => {
              if (this.isConnected) {
                this.isConnected = false;
                this.updateStatus('disconnected', 'Koneksi IndoFinity terputus');
              }
            };
            resolve(true);
          };

          ws.onerror = () => {
            clearTimeout(timeout);
            try { ws.close(); } catch (_) {}
            resolve(false);
          };
        } catch (_) {
          resolve(false);
        }
      });

      if (success) return true;
    }

    return false;
  }

  parseIndoFinityPayload(rawData) {
    if (!rawData) return;
    try {
      let str = String(rawData).trim();
      if (/^\d+/.test(str)) {
        str = str.replace(/^\d+/, '').trim();
      }
      if (!str || (!str.startsWith('{') && !str.startsWith('['))) return;

      const dataObj = JSON.parse(str);
      if (Array.isArray(dataObj)) {
        if (typeof dataObj[0] === 'string' && dataObj[1] && typeof dataObj[1] === 'object') {
          this.handleIndoFinityItem(dataObj[0], dataObj[1]);
          return;
        }
        dataObj.forEach(item => this.handleIndoFinityItem(item.event || item.type, item.data || item));
        return;
      }

      this.handleIndoFinityItem(dataObj.event || dataObj.type, dataObj.data || dataObj);
    } catch (_) {}
  }

  handleIndoFinityItem(eventName, data) {
    if (!data) return;
    const name = String(eventName || '').toLowerCase();

    if (name.includes('chat') || data.comment || data.message) {
      this.processChatEvent({
        msgId: data.msgId || data.id,
        uniqueId: data.uniqueId || data.username,
        nickname: data.nickname || data.displayName,
        comment: data.comment || data.message || data.text,
        profilePictureUrl: data.profilePictureUrl || data.avatar,
        createTime: data.createTime
      });
    } else if (name.includes('gift') || data.giftName) {
      this.processGiftEvent({
        giftId: data.giftId,
        giftName: data.giftName || data.name,
        repeatCount: data.repeatCount || data.count || 1,
        repeatEnd: data.repeatEnd !== false,
        giftType: data.giftType || 0,
        diamondCount: data.diamondCount || 0,
        uniqueId: data.uniqueId || data.username,
        nickname: data.nickname || data.displayName,
        profilePictureUrl: data.profilePictureUrl || data.avatar,
        giftPictureUrl: data.giftPictureUrl || data.giftIcon
      });
    } else if (name.includes('follow')) {
      this.processFollowEvent(data);
    } else if (name.includes('share')) {
      this.processShareEvent(data);
    } else if (name.includes('roomuser') || name.includes('viewers') || name.includes('viewcount')) {
      const v = data.viewerCount ?? data.count ?? data.userCount;
      if (v !== undefined) {
        this.processViewerCountEvent({ viewerCount: v });
      }
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.username) {
        this.connect(this.username, this.apiToken, { isReconnect: true });
      }
    }, 4000);
  }

  disconnect(silent = false) {
    this.isConnected = false;
    window.tiktokNativeActive = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.websocket) {
      this.websocket.onclose = null;
      this.websocket.onerror = null;
      this.websocket.onmessage = null;
      try {
        this.websocket.close();
      } catch (_) {}
      this.websocket = null;
    }
    if (typeof this.onViewCount === 'function') {
      this.onViewCount(0);
    }
    if (!silent) {
      this.updateStatus('disconnected', 'Terputus');
    }
  }

  updateStatus(state, message) {
    if (this.onStatus) {
      this.onStatus({ platform: 'tiktok', state, message });
    }
  }
}

window.TikTokConnector = TikTokConnector;
