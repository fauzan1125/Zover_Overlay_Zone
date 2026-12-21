/**
 * Main Application Controller (LocalStorage & BroadcastChannel Dual Sync Edition)
 * Handles application state, UI bindings, and 100% reliable cross-window OBS Studio synchronization.
 */



function shouldShowUpdateBanner(info, skippedVersion) {
  if (!info || info.offline === true || info.update_available !== true) {
    return false;
  }
  const latest = String(info.latest_version || '').trim();
  if (!latest) return false;
  if (skippedVersion && String(skippedVersion).trim() === latest) {
    return false;
  }
  return true;
}

class Application {
  constructor(isOverlayMode, isChalertMode = false) {
    this.isOverlayMode = isOverlayMode;
    this.isChalertMode = isChalertMode;
    this.storageKey = 'chat_overlay_mbak_google_config';
    this.triggerKey = 'chat_overlay_mbak_google_trigger';
    this.liveChatKey = 'chat_overlay_mbak_google_live_chat';
    this.seenMessageIds = new Set();
    this.seenAlertIds = new Set();
    this.connectionStates = {
      kick: 'disconnected',
      youtube: 'disconnected',
      tiktok: 'disconnected',
      tikfinity: 'disconnected'
    };
    this.chatTimestamps = {
      youtube: [],
      tiktok: [],
      kick: []
    };
    this.taptapHistory = [];
    this.liveStartedAt = null;
    this.statsTimer = null;
    this.dockStateTimer = null;
    this.dockVisibilityHandler = null;

    // Default Configuration State
    this.config = {
      kickUsername: '',
      ytVideoInput: '',
      ytApiKey: '',
      tiktokUsername: '',
      tiktokApiToken: '',

      // TTS Settings
      ttsEnabled: true,
      ttsOverlayOnly: true,
      ttsVolume: 1.0,
      ttsRate: 1.0,
      ttsPitch: 1.0,
      ttsGender: 'female',
      ttsTemplate: '{user} berkata {message}',
      ttsIgnoredPrefixes: '!, /, ., $',
      ttsBlacklist: 'kasar, toxic, badword',
      ttsPlatforms: {
        kick: true,
        youtube: true,
        tiktok: true
      },

      // Overlay Theme & Style
      overlayTheme: 'theme-gamer-neon',
      overlayFontSize: 16,
      overlayAnimation: 'anim-slide-left',
      overlayMaxMessages: 15,
      overlayHideDuration: 15,
      overlayShowBadges: true,
      overlayShowAvatars: true,
      viewCountEnabled: true,
      viewCountPlatforms: { kick: true, youtube: true, tiktok: true },
      viewCountRefresh: 30,

      // Alert & Soundboard Overlay Settings
      alertDuration: 6,
      alertSoundVolume: 0.8,
      alerts: {
        yt_sub: {
          enabled: true,
          title: 'TERIMA KASIH {user} SUDAH SUBS',
          subtext: 'YouTube Subscription',
          videoUrl: '',
          soundUrl: 'media/alerts/default_alert.mp3'
        },
        kick_sub: {
          enabled: true,
          title: 'TERIMA KASIH {user} SUDAH SUBS',
          subtext: 'Kick Subscription',
          videoUrl: '',
          soundUrl: 'media/alerts/default_alert.mp3'
        },
        tiktok_follow: {
          enabled: true,
          title: 'TERIMA KASIH {user} SUDAH FOLLOW',
          subtext: 'TikTok New Follower',
          videoUrl: '',
          soundUrl: 'media/alerts/default_alert.mp3'
        },
        tiktok_gift: {
          enabled: true,
          title: 'TERIMA KASIH {user} SUDAH GIFT {gift} x{count}',
          subtext: 'TikTok Live Gift',
          videoUrl: '',
          soundUrl: 'media/alerts/default_alert.mp3'
        },
        tiktok_like: {
          enabled: true,
          title: 'TERIMA KASIH SEMUANYA! {count} TAP TAP LIKE TERCAPAI',
          subtext: 'TikTok Tap-Tap Like Milestone',
          videoUrl: '',
          soundUrl: 'media/alerts/default_alert.mp3',
          milestoneStep: 100
        }
      },
      runningText: {
        settings: {
          is_enabled: true,
          font_family: 'Poppins',
          font_size_px: 32,
          text_color: '#FFFFFF',
          transition_ms: 350
        },
        slides: [
          {
            id: 'slide_1',
            sort_order: 1,
            show_logo: true,
            logo_url: 'media/alerts/default_logo.png',
            text_line_1: 'Cari web top up game , suntik medsos',
            text_line_2: 'paket data, software premium ?',
            duration_ms: 3000,
            is_active: true
          },
          {
            id: 'slide_2',
            sort_order: 2,
            show_logo: true,
            logo_url: 'media/alerts/default_logo.png',
            text_line_1: 'Ke wiboostore aja link:',
            text_line_2: 'https://www.wiboostore.com/',
            duration_ms: 3000,
            is_active: true
          },
          {
            id: 'slide_3',
            sort_order: 3,
            show_logo: false,
            logo_url: '',
            text_line_1: 'Subathon',
            text_line_2: '1k=1menit',
            duration_ms: 3500,
            is_active: true
          },
          {
            id: 'slide_4',
            sort_order: 4,
            show_logo: false,
            logo_url: '',
            text_line_1: 'Lets go',
            text_line_2: '',
            duration_ms: 3000,
            is_active: true
          }
        ]
      },
      chalert: {
        enabled: true,
        position: 'top-center',
        theme: 'iphone17-dark',
        showIdlePill: true,
        idleText: '@lazuri1125',
        enableChat: true,
        chatDisplayMs: 4500,
        maxQueueSize: 50,
        soundVolume: 0.8,
        rules: {
          gift: { enabled: true, priority: 1, durationMs: 5000, accentColor: '#FF9500', soundUrl: 'media/alerts/kaching-sound-fx.mp3' },
          donation: { enabled: true, priority: 1, durationMs: 5000, accentColor: '#10B981', soundUrl: 'media/alerts/kaching-sound-fx.mp3' },
          follow: { enabled: true, priority: 3, durationMs: 4000, accentColor: '#3B82F6', soundUrl: 'media/alerts/default_alert.mp3' },
          like: { enabled: true, priority: 4, durationMs: 3500, accentColor: '#EC4899', soundUrl: 'media/alerts/anime-wow-sound-effect.mp3' },
          share: { enabled: true, priority: 3, durationMs: 3500, accentColor: '#8B5CF6', soundUrl: 'media/alerts/default_alert.mp3' }
        }
      }
    };

    // Chalert Broadcast Channel & Storage Key
    try {
      this.chalertBroadcastChannel = new BroadcastChannel('zover_chalert_channel');
    } catch (e) {}
    this.chalertTriggerKey = 'zover_chalert_event';

    // Alert Broadcast Channel & Storage Key
    try {
      this.alertBroadcastChannel = new BroadcastChannel('zover_alert_channel');
    } catch (e) {}
    this.alertTriggerKey = 'chat_overlay_alert_trigger';

    // Running Text Broadcast Channel & Storage Key
    try {
      this.runningTextBroadcastChannel = new BroadcastChannel('zover_running_text_channel');
    } catch (e) {}
    this.runningTextTriggerKey = 'chat_overlay_running_text_trigger';

    // Initialize Services
    this.tts = new MbakGoogleTTS();

    // Initialize Connectors
    const onChatMessage = (chatData) => this.handleIncomingChat(chatData, false);
    const onStatusUpdate = (status) => this.handleStatusUpdate(status);
    const onAlert = (alertData) => this.handleIncomingAlert(alertData, false);
    const onViewCount = (count) => {
      if (this.viewcount) {
        this.viewcount.setTikTokCount(count);
      }
      this.broadcastEventToServer({
        type: 'VIEWCOUNT_UPDATE',
        data: { tiktok: count },
        timestamp: Date.now()
      });
    };

    const onShare = (shareData) => this.handleIncomingShare(shareData);
    const onTikFinityShare = (shareData) => {
      if (this.tiktok && typeof this.tiktok.processShareEvent === 'function') {
        this.tiktok.processShareEvent(shareData);
      } else {
        this.handleIncomingShare(shareData);
      }
    };

    this.kick = new KickConnector(onChatMessage, onStatusUpdate, onAlert);
    this.youtube = new YouTubeConnector(onChatMessage, onStatusUpdate, onAlert);
    this.tiktok = new TikTokConnector(onChatMessage, onStatusUpdate, onAlert, onViewCount, onShare);
    // TikFinity opsional: follow, viewers, like, gift sudah tersedia lewat bridge TikTok native.
    // Connector hanya dibuat bila config.tikfinityEnabled = true (lihat syncTikfinity)
    this.tikfinity = null;
    this.tikfinityHandlers = (typeof TikFinityConnector !== 'undefined')
      ? { onAlert, onViewCount, onStatusUpdate, onShare: onTikFinityShare }
      : null;

    if (this.isOverlayMode) {
      document.getElementById('dashboard-app')?.remove();
    } else {
      document.getElementById('obs-overlay-view')?.remove();
    }

    // Initialize Overlay Renderer (for regular chatbox overlay_chat.html and dashboard chat list)
    const containerId = this.isOverlayMode ? 'chat-stream-list-obs' : 'chat-stream-list';
    const container = document.getElementById(containerId);
    if (container && typeof OverlayRenderer !== 'undefined') {
      this.renderer = new OverlayRenderer(container);
    } else {
      this.renderer = null;
    }

    // ViewCount hanya hidup bila halaman punya bar (preview dashboard);
    // overlay_chat.html tidak memuat viewcount.js sehingga dilewati.
    if (document.getElementById('viewcount-bar') && typeof ViewCountMonitor !== 'undefined') {
      this.viewcount = new ViewCountMonitor();
    }

    // Initialize Dashboard Running Text Preview Engine
    if (!this.isOverlayMode && document.getElementById('rt-dashboard-preview') && typeof RunningTextEngine !== 'undefined') {
      this.dashboardRunningTextEngine = new RunningTextEngine(document.getElementById('rt-dashboard-preview'), { disableSync: true });
    }

    if (this.isChalertMode && typeof ChalertWidget !== 'undefined') {
      const stage = document.getElementById('chalertStage');
      const island = document.getElementById('chalertIsland');
      if (island) {
        this.chalertWidget = new ChalertWidget(Object.assign({}, this.config.chalert || {}, {
          disableSync: true,
          enableServerEvents: true,
          ttsInstance: this.tts
        }));
        this.chalertWidget.init({
          stage: stage,
          island: island,
          idleView: document.getElementById('islandIdleView'),
          idleText: document.getElementById('islandIdleText'),
          cardView: document.getElementById('islandCardView'),
          avatar: document.getElementById('islandAvatar'),
          platformBadge: document.getElementById('islandPlatformBadge'),
          platformImg: document.getElementById('islandPlatformImg'),
          username: document.getElementById('islandUsername'),
          tag: document.getElementById('islandTag'),
          text: document.getElementById('islandText'),
          highlight: document.getElementById('islandHighlight'),
          sideIcon: document.getElementById('islandSideIcon'),
          sideGraphic: document.getElementById('islandSideGraphic'),
          audioPlayer: document.getElementById('chalert-audio-player') || document.getElementById('chalertAudioPlayer') || document.getElementById('alert-audio-player')
        });
        window.chalertWidget = this.chalertWidget;
      }
    } else if (!this.isOverlayMode && document.getElementById('chalertIslandPreview') && typeof ChalertWidget !== 'undefined') {
      this.dashboardChalertWidget = new ChalertWidget(Object.assign({}, this.config.chalert || {}, {
        disableSync: true,
        isDashboardPreview: true,
        ttsInstance: this.tts
      }));
      this.dashboardChalertWidget.init({
        stage: document.getElementById('chalertStagePreview'),
        island: document.getElementById('chalertIslandPreview'),
        idleView: document.getElementById('islandIdleViewPreview'),
        idleText: document.getElementById('islandIdleTextPreview'),
        cardView: document.getElementById('islandCardViewPreview'),
        avatar: document.getElementById('islandAvatarPreview'),
        platformBadge: document.getElementById('islandPlatformBadgePreview'),
        platformImg: document.getElementById('islandPlatformImgPreview'),
        username: document.getElementById('islandUsernamePreview'),
        tag: document.getElementById('islandTagPreview'),
        text: document.getElementById('islandTextPreview'),
        highlight: document.getElementById('islandHighlightPreview'),
        sideIcon: document.getElementById('islandSideIconPreview'),
        sideGraphic: document.getElementById('islandSideGraphicPreview')
      });
    }

    this.bindDashboardEvents(); // Bind events after services are ready
    this.applyRendererConfig();

    // Setup Cross-Window LocalStorage & BroadcastChannel Sync
    this.setupCrossWindowSync();

    this.loadState().then(() => {
      this.applyTTSSettings();
      this.applyRendererConfig();
      const likeStep = this.config.alerts?.tiktok_like?.milestoneStep;
      if (likeStep && this.tiktok && typeof this.tiktok.setMilestoneStep === 'function') {
        this.tiktok.setMilestoneStep(likeStep);
      }

      if (this.dashboardRunningTextEngine && this.config.runningText) {
        this.dashboardRunningTextEngine.updateConfig(this.config.runningText);
      }

      if (this.dashboardChalertWidget) {
        this.dashboardChalertWidget.applyFullConfig(this.config);
      }

      if (this.chalertWidget) {
        this.chalertWidget.applyFullConfig(this.config);
      }

      if (!this.isOverlayMode) {
        this.updateUIFromConfig();
        this.renderRunningTextSlideCards();
        this.syncTikfinity();
        this.initAutoUpdater();
        this.startStatsReporting();
        this.startDockStatePolling();
      } else {
        // If in OBS Overlay mode, poll the backend config every 5 seconds to sync settings live
        setInterval(() => this.pollOverlayConfig(), 5000);
        if (!this.isChalertMode) {
          this.startServerEventsPolling();
        }
      }

      this.autoConnectOverlay();
    });
  }

  startServerEventsPolling() {
    if (this.isEventsPollingActive || typeof window === 'undefined') return;
    this.isEventsPollingActive = true;
    this.lastEventTimestamp = Date.now() - 2000;
    const eventsUrl = this.getConfigApiUrl().replace('/api/config', '/api/events');

    setInterval(async () => {
      try {
        const res = await fetch(`${eventsUrl}?since=${this.lastEventTimestamp}`, { cache: 'no-store' });
        if (res.ok) {
          const events = await res.json();
          if (Array.isArray(events) && events.length > 0) {
            for (const evt of events) {
              if (evt.timestamp > this.lastEventTimestamp) {
                this.lastEventTimestamp = evt.timestamp;
              }
              if (evt.type === 'LIVE_CHAT' && evt.data) {
                this.handleIncomingChat(evt.data, true);
              } else if (evt.type === 'ALERT_TRIGGER' && evt.data) {
                this.handleIncomingAlert(evt.data, true);
              } else if (evt.type === 'TEST_TTS' && this.tts) {
                this.tts.testVoice();
              }
            }
          }
        }
      } catch (_) {}
    }, 400);
  }

  getConfigApiUrl() {
    if (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null' && !window.location.origin.startsWith('file:')) {
      return `${window.location.origin}/api/config`;
    }
    return 'http://localhost:8765/api/config';
  }

  async pollOverlayConfig() {
    try {
      const res = await fetch(this.getConfigApiUrl(), { cache: 'no-store' });
      if (res.ok) {
        const newConfig = await res.json();
        
        // Server mengirim {} bila config.json belum ada; tanpa normalisasi,
        // undefined !== '' selalu true sehingga connector terputus tiap poll
        const norm = (v) => (v === undefined || v === null) ? '' : String(v);
        const normUser = (v) => norm(v).trim().replace(/^@/, '').toLowerCase();
        const kickChanged = normUser(newConfig.kickUsername) !== normUser(this.config.kickUsername);
        const ytChanged = norm(newConfig.ytVideoInput).trim() !== norm(this.config.ytVideoInput).trim() || norm(newConfig.ytApiKey).trim() !== norm(this.config.ytApiKey).trim();
        const tiktokChanged = normUser(newConfig.tiktokUsername) !== normUser(this.config.tiktokUsername) || norm(newConfig.tiktokApiToken).trim() !== norm(this.config.tiktokApiToken).trim();
        const tfChanged = norm(newConfig.tikfinityEnabled) !== norm(this.config.tikfinityEnabled);

        this.config = { ...this.config, ...newConfig };
        
        // Apply aesthetic & TTS changes immediately
        this.applyTTSSettings();
        this.applyRendererConfig();
        if (this.chalertWidget) {
          this.chalertWidget.applyFullConfig(this.config);
        }
        const likeStep = this.config.alerts?.tiktok_like?.milestoneStep;
        if (likeStep && this.tiktok && typeof this.tiktok.setMilestoneStep === 'function') {
          this.tiktok.setMilestoneStep(likeStep);
        }

        // Reconnect or disconnect if credentials changed
        if (kickChanged) {
          if (this.config.kickUsername) this.kick.connect(this.config.kickUsername);
          else this.kick.disconnect();
        }
        if (ytChanged) {
          if (this.config.ytVideoInput) this.youtube.connect(this.config.ytVideoInput, this.config.ytApiKey);
          else this.youtube.disconnect();
        }
        if (tiktokChanged) {
          if (this.config.tiktokUsername) {
            this.tiktok.connect(this.config.tiktokUsername, this.config.tiktokApiToken);
          } else {
            this.tiktok.disconnect();
          }
        }
        if (tiktokChanged || tfChanged) {
          this.syncTikfinity();
        }
      }
    } catch (e) {}
  }

  autoConnectOverlay() {
    if (!this.isOverlayMode) return;
    console.log('[OBS Overlay] Menghubungkan konektor live stream secara otomatis...');
    if (this.config.kickUsername && this.kick) {
      this.kick.connect(this.config.kickUsername);
    }
    if (this.config.ytVideoInput && this.youtube) {
      this.youtube.connect(this.config.ytVideoInput, this.config.ytApiKey);
    }
    if (this.config.tiktokUsername) {
      if (this.tiktok) this.tiktok.connect(this.config.tiktokUsername, this.config.tiktokApiToken);
      this.syncTikfinity();
    }
  }

  // Follow & viewer count sudah dikirim bridge TikTok native, jadi TikFinity
  // hanya dijalankan bila user mengaktifkan tikfinityEnabled di config
  syncTikfinity() {
    const want = this.config.tikfinityEnabled === true
      && Boolean(this.tikfinityHandlers)
      && Boolean(this.config.tiktokUsername);
    if (want && !this.tikfinity) {
      const { onAlert, onViewCount, onStatusUpdate, onShare } = this.tikfinityHandlers;
      this.tikfinity = new TikFinityConnector(onAlert, onViewCount, onStatusUpdate, onShare);
      const step = this.config.alerts?.tiktok_like?.milestoneStep;
      if (step && typeof this.tikfinity.setMilestoneStep === 'function') {
        this.tikfinity.setMilestoneStep(step);
      }
      this.tikfinity.connect();
    } else if (!want && this.tikfinity) {
      this.tikfinity.disconnect();
      this.tikfinity = null;
    }
  }

  applyTTSSettings() {
    if (!this.tts || typeof this.tts.updateConfig !== 'function') return;
    this.tts.updateConfig({
      enabled: this.config.ttsEnabled,
      volume: this.config.ttsVolume,
      rate: this.config.ttsRate,
      pitch: this.config.ttsPitch,
      gender: 'female', // kontrol jenis suara dihapus; suara dikunci ke perempuan
      template: this.config.ttsTemplate,
      ignoredPrefixes: this.config.ttsIgnoredPrefixes,
      blacklistedWords: this.config.ttsBlacklist,
      platforms: this.config.ttsPlatforms
    });
  }

  applyRendererConfig() {
    if (this.renderer && typeof this.renderer.updateConfig === 'function') {
      this.renderer.updateConfig({
        theme: this.config.overlayTheme,
        fontSize: this.config.overlayFontSize,
        animation: this.config.overlayAnimation,
        maxMessages: this.config.overlayMaxMessages,
        hideDuration: this.config.overlayHideDuration,
        showBadges: this.config.overlayShowBadges,
        showAvatars: this.config.overlayShowAvatars
      });
    }
    this.applyViewCountConfig();
  }

  // Teruskan pengaturan viewcount + sumber data ke ViewCountMonitor
  applyViewCountConfig() {
    if (!this.viewcount) return;
    this.viewcount.updateConfig({
      enabled: this.config.viewCountEnabled,
      platforms: this.config.viewCountPlatforms,
      refreshMs: (parseInt(this.config.viewCountRefresh, 10) || 30) * 1000,
      kickUsername: this.config.kickUsername,
      ytVideoInput: this.config.ytVideoInput,
      tiktokUsername: this.config.tiktokUsername
    });
  }

  handleIncomingChat(chatData, isFromSync = false) {
    if (!chatData || !chatData.message) return;

    const rawUser = chatData.username || chatData.user || 'Viewer';
    const rawMsg = chatData.message || chatData.text || '';
    // tulis balik supaya renderer/overlay tidak menampilkan teks "undefined"
    chatData.username = rawUser;
    const timeWindow = Math.floor(Date.now() / 3000);
    const msgId = chatData.id || `${chatData.platform || 'chat'}_${rawUser}_${rawMsg}_${timeWindow}`;
    chatData.id = msgId;

    if (this.seenMessageIds.has(msgId)) return;
    this.seenMessageIds.add(msgId);

    if (!chatData.isHistory) {
      this.recordChatTimestamp(chatData.platform, Date.now());
    }

    this.logActivity(`${chatData.platform} • ${rawUser}: ${rawMsg}`, 'chat');

    if (this.seenMessageIds.size > 1000) {
      this.seenMessageIds = new Set(Array.from(this.seenMessageIds).slice(-400));
    }

    // Always pass skipTTS = true so deferred Chalert cards never replay TTS after the cross-window lock expires.
    if (this.chalertWidget) {
      this.chalertWidget.handleIncomingChat(chatData, true);
    } else if (this.dashboardChalertWidget) {
      this.dashboardChalertWidget.handleIncomingChat(chatData, true);
    }

    if (this.renderer) {
      this.renderer.addMessage(chatData);
    }

    if (this.tts && this.config.ttsEnabled !== false && !chatData.isHistory) {
      const shouldSpeak = this.isOverlayMode || !this.config.ttsOverlayOnly || Boolean(chatData.isTest);
      if (shouldSpeak) {
        this.tts.speakMessage(chatData);
      }
    }

    if (!isFromSync && !this.isOverlayMode) {
      this.broadcastLiveChat(chatData);
    }
  }

  handleIncomingAlert(alertData, isFromSync = false) {
    if (!alertData) return;
    const pName = (alertData.platform || 'ALERT').toUpperCase();
    const uName = alertData.user || 'Viewer';
    const aType = alertData.type || 'alert';
    const timeWindow = Math.floor(Date.now() / 3000);
    const alertId = alertData.id || `${pName.toLowerCase()}_${aType}_${uName}_${alertData.gift || ''}_${alertData.count || ''}_${timeWindow}`;
    alertData.id = alertId;

    if (this.seenAlertIds.has(alertId)) return;
    this.seenAlertIds.add(alertId);
    if (this.seenAlertIds.size > 500) {
      const oldest = this.seenAlertIds.values().next().value;
      this.seenAlertIds.delete(oldest);
    }

    let logDesc = `${pName} ALERT • ${uName}`;
    if (aType === 'tiktok_gift') logDesc += ` kirim Gift ${alertData.gift || ''} x${alertData.count || 1}`;
    else if (aType === 'tiktok_like') logDesc += ` Milestone ${alertData.count || 100} Likes tercapai!`;
    else if (aType === 'tiktok_follow') logDesc += ` Mulai Mengikuti (Follow)`;
    else if (aType.includes('sub')) logDesc += ` Telah Berlangganan (Subs)!`;
    else if (aType.includes('superchat')) logDesc += ` kirim Super Chat ${alertData.gift || ''}!`;

    this.logActivity(logDesc, 'ok');

    if (this.chalertWidget) {
      this.chalertWidget.handleIncomingAlert(alertData);
    } else if (this.dashboardChalertWidget) {
      this.dashboardChalertWidget.handleIncomingAlert(alertData);
    }

    if (!isFromSync && !this.isOverlayMode) {
      this.broadcastAlert(alertData);
    }
  }

  broadcastAlert(alertData) {
    const alertId = alertData.id || `alt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    alertData.id = alertId;
    const normalizedData = { ...alertData };
    const payload = {
      type: 'ALERT_TRIGGER',
      id: alertId,
      data: normalizedData,
      timestamp: Date.now()
    };

    try {
      if (this.alertBroadcastChannel) {
        this.alertBroadcastChannel.postMessage(payload);
      }
    } catch (e) {}

    try {
      localStorage.setItem(this.alertTriggerKey, JSON.stringify(payload));
    } catch (e) {}

    this.broadcastEventToServer(payload);
  }

  broadcastChalertEvent(payload) {
    if (!payload) return;
    const eventObj = {
      type: 'CHALERT_EVENT',
      payload: payload,
      timestamp: Date.now()
    };

    try {
      if (this.chalertBroadcastChannel) {
        this.chalertBroadcastChannel.postMessage(eventObj);
      }
    } catch (_) {}

    try {
      localStorage.setItem(this.chalertTriggerKey, JSON.stringify(eventObj));
    } catch (_) {}

    if (this.dashboardChalertWidget) {
      this.dashboardChalertWidget.enqueue(payload);
    }

    // Send to Server Event Bridge for OBS CEF overlays
    this.broadcastEventToServer(eventObj);
  }

  broadcastEventToServer(evt) {
    if (this.isOverlayMode || !evt) return;
    try {
      const url = this.getConfigApiUrl().replace('/api/config', '/api/events');
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(evt)
      }).catch(() => {});
    } catch (_) {}
  }

  triggerTestAlert(alertType) {
    const samples = {
      yt_sub: {
        type: 'yt_sub',
        platform: 'youtube',
        user: 'Budi_GamingYT'
      },
      kick_sub: {
        type: 'kick_sub',
        platform: 'kick',
        user: 'SultanKick99'
      },
      tiktok_follow: {
        type: 'tiktok_follow',
        platform: 'tiktok',
        user: 'Siti_TikToker'
      },
      tiktok_gift: {
        type: 'tiktok_gift',
        platform: 'tiktok',
        user: 'Rian_Ganteng',
        gift: 'Mawar Cantik',
        count: 5
      },
      tiktok_like: {
        type: 'tiktok_like',
        platform: 'tiktok',
        user: 'PenontonSetia',
        count: 100
      }
    };

    const data = Object.assign({}, samples[alertType] || samples.yt_sub, { isTest: true });
    this.handleIncomingAlert(data, false);
  }

  async uploadMediaFile(file, alertKey, mediaType, statusElementId) {
    const statusEl = document.getElementById(statusElementId);
    if (!file) return;

    if (!this._uploadingFlags) this._uploadingFlags = {};
    if (this._uploadingFlags[statusElementId]) return;
    this._uploadingFlags[statusElementId] = true;

    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    if (statusEl) {
      statusEl.innerHTML = `<span style="color:#00f2fe"><i class="bi bi-hourglass-split"></i> Mengunggah ${file.name} (${sizeMb} MB)...</span>`;
    }

    try {
      const uploadUrl = `${this.getConfigApiUrl().replace('/api/config', '/api/upload')}?filename=${encodeURIComponent(file.name)}`;
      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream'
        },
        body: file
      });

      if (!res.ok) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }

      const resJson = await res.json();
      const uploadedUrl = resJson.url;

      if (!this.config.alerts[alertKey]) this.config.alerts[alertKey] = {};
      if (mediaType === 'video') {
        this.config.alerts[alertKey].videoUrl = uploadedUrl;
        const urlInput = document.getElementById(`url-video-${alertKey}`);
        if (urlInput) urlInput.value = uploadedUrl;
      } else {
        this.config.alerts[alertKey].soundUrl = uploadedUrl;
        const urlInput = document.getElementById(`url-sound-${alertKey}`);
        if (urlInput) urlInput.value = uploadedUrl;
      }

      this.notifyConfigChange();

      if (statusEl) {
        statusEl.innerHTML = `<span style="color:#10b981; font-weight:700;"><i class="bi bi-check-circle-fill"></i> Berhasil disimpan: ${uploadedUrl}</span>`;
      }
    } catch (err) {
      console.warn('[Upload Error]', err);
      if (statusEl) {
        statusEl.innerHTML = `<span style="color:#ff3333"><i class="bi bi-exclamation-triangle-fill"></i> Gagal mengunggah: ${err.message}. Pastikan ZoVer.exe sedang berjalan.</span>`;
      }
    } finally {
      this._uploadingFlags[statusElementId] = false;
    }
  }

  broadcastLiveChat(chatData) {
    const payload = {
      type: 'LIVE_CHAT',
      data: chatData,
      timestamp: Date.now()
    };

    try {
      localStorage.setItem(this.liveChatKey, JSON.stringify(payload));
    } catch (e) {}

    try {
      if (this.broadcastChannel) {
        this.broadcastChannel.postMessage(payload);
      }
    } catch (e) {}

    this.broadcastEventToServer(payload);
  }

  handleIncomingShare(shareData) {
    if (!shareData) return;
    const uName = shareData.user || shareData.uniqueId || 'Penonton TikTok';
    this.logActivity(`TIKTOK SHARE • ${uName} membagikan live!`, 'ok');

    if (!this.isOverlayMode) {
      this.broadcastEventToServer({
        type: 'SHARE_EVENT',
        id: shareData.id || `tt_share_${shareData.uniqueId || uName}_${shareData.timestamp || Date.now()}`,
        platform: shareData.platform || 'tiktok',
        data: shareData,
        timestamp: Number(shareData.timestamp) || Date.now()
      });
    }
  }

  recordChatTimestamp(platform, nowMs = Date.now()) {
    const key = String(platform || '').toLowerCase();
    if (!this.chatTimestamps[key]) {
      this.chatTimestamps[key] = [];
    }
    const list = this.chatTimestamps[key];
    list.push(nowMs);
    const cutoff = nowMs - 60000;
    while (list.length > 0 && list[0] <= cutoff) {
      list.shift();
    }
    if (list.length > 5000) {
      list.splice(0, list.length - 5000);
    }
  }

  getChatRatePerMin(platform, nowMs = Date.now()) {
    const key = String(platform || '').toLowerCase();
    const list = this.chatTimestamps[key];
    if (!Array.isArray(list) || list.length === 0) return 0;
    const cutoff = nowMs - 60000;
    while (list.length > 0 && list[0] <= cutoff) {
      list.shift();
    }
    return list.length;
  }

  computeTapTapDeltaPerMin(currentLikes, nowMs = Date.now()) {
    const likes = Math.max(0, Number(currentLikes) || 0);
    const last = this.taptapHistory.length > 0 ? this.taptapHistory[this.taptapHistory.length - 1] : null;
    if (last && likes < last.likes) {
      this.taptapHistory = [];
    }
    const tail = this.taptapHistory.length > 0 ? this.taptapHistory[this.taptapHistory.length - 1] : null;
    if (tail && nowMs <= tail.ts) {
      tail.likes = likes;
    } else {
      this.taptapHistory.push({ ts: nowMs, likes });
    }

    const targetTs = nowMs - 60000;
    let ref = this.taptapHistory[0];
    let dropBeforeIdx = 0;
    for (let i = 0; i < this.taptapHistory.length; i++) {
      if (this.taptapHistory[i].ts <= targetTs) {
        ref = this.taptapHistory[i];
        dropBeforeIdx = i;
      } else {
        break;
      }
    }
    if (dropBeforeIdx > 0) {
      this.taptapHistory.splice(0, dropBeforeIdx);
    }
    if (this.taptapHistory.length > 600) {
      this.taptapHistory.splice(0, this.taptapHistory.length - 600);
    }

    return Math.max(0, likes - (ref ? ref.likes : likes));
  }

  buildStatsSnapshot(nowMs = Date.now()) {
    const ytConnected = this.connectionStates.youtube === 'connected';
    const ttConnected = this.connectionStates.tiktok === 'connected' || Boolean(this.tiktok && this.tiktok.isConnected);

    const ytStats = (this.viewcount && typeof this.viewcount.getYouTubeStats === 'function')
      ? this.viewcount.getYouTubeStats()
      : { viewers: null, viewers_updated_at: null };

    const ttViewers = (this.viewcount && this.viewcount.counts && typeof this.viewcount.counts.tiktok === 'number')
      ? Math.max(0, Math.floor(this.viewcount.counts.tiktok))
      : 0;

    const taptapSession = (this.tiktok && typeof this.tiktok.accumulatedLikes === 'number')
      ? Math.max(0, Math.floor(this.tiktok.accumulatedLikes))
      : 0;
    const taptapDelta = this.computeTapTapDeltaPerMin(taptapSession, nowMs);
    const followSession = (this.tiktok && typeof this.tiktok.followSessionCount === 'number')
      ? Math.max(0, Math.floor(this.tiktok.followSessionCount))
      : 0;
    const shareSession = (this.tiktok && typeof this.tiktok.shareSessionCount === 'number')
      ? Math.max(0, Math.floor(this.tiktok.shareSessionCount))
      : 0;

    const startCandidates = [this.liveStartedAt, this.tiktok ? this.tiktok.liveStartedAt : null]
      .filter((v) => typeof v === 'number' && isFinite(v) && v > 0);
    const liveStartedAt = startCandidates.length > 0 ? Math.min(...startCandidates) : null;

    return {
      yt: {
        connected: ytConnected,
        viewers: ytStats.viewers,
        viewers_updated_at: ytStats.viewers_updated_at,
        chat_rate_per_min: this.getChatRatePerMin('youtube', nowMs)
      },
      tt: {
        connected: ttConnected,
        viewers: ttViewers,
        taptap_session: taptapSession,
        taptap_delta_per_min: taptapDelta,
        follow_session: followSession,
        share_session: shareSession,
        chat_rate_per_min: this.getChatRatePerMin('tiktok', nowMs)
      },
      live_started_at: liveStartedAt,
      updated_at: Math.floor(nowMs / 1000)
    };
  }

  postStatsSnapshot(nowMs = Date.now()) {
    if (this.isOverlayMode || typeof fetch !== 'function') return;
    try {
      const snapshot = this.buildStatsSnapshot(nowMs);
      const url = this.getConfigApiUrl().replace('/api/config', '/api/stats');
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot)
      }).catch(() => {});
    } catch (_) {}
  }

  startStatsReporting() {
    if (this.isOverlayMode || this.statsTimer) return;
    this.statsTimer = setInterval(() => this.postStatsSnapshot(), 5000);
  }

  stopStatsReporting() {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  applyDockShortcutState(state) {
    const btn = document.getElementById('btn-central-dock-shortcut');
    if (!btn) return;
    const isActive = Boolean(state && state.running && state.visible);
    if (isActive) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  }

  toggleCentralDock() {
    if (this.isOverlayMode || typeof fetch !== 'function') return;
    try {
      const url = this.getConfigApiUrl().replace('/api/config', '/api/dock/control');
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle' })
      })
        .then(() => {
          setTimeout(() => this.pollDockState(), 250);
        })
        .catch(() => {});
    } catch (_) {}
  }

  pollDockState() {
    if (this.isOverlayMode || typeof fetch !== 'function') return;
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      const url = this.getConfigApiUrl().replace('/api/config', '/api/dock/state');
      fetch(url, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data) this.applyDockShortcutState(data);
        })
        .catch(() => {});
    } catch (_) {}
  }

  startDockStatePolling() {
    if (this.isOverlayMode || this.dockStateTimer) return;
    this.pollDockState();
    this.dockStateTimer = setInterval(() => this.pollDockState(), 2000);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && !this.dockVisibilityHandler) {
      this.dockVisibilityHandler = () => {
        if (!document.hidden) {
          this.pollDockState();
        }
      };
      document.addEventListener('visibilitychange', this.dockVisibilityHandler);
    }
  }

  stopDockStatePolling() {
    if (this.dockStateTimer) {
      clearInterval(this.dockStateTimer);
      this.dockStateTimer = null;
    }
    if (this.dockVisibilityHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.dockVisibilityHandler);
      this.dockVisibilityHandler = null;
    }
  }

  closeStatsSessionOnExit() {
    if (this.isOverlayMode) return;
    try {
      const url = this.getConfigApiUrl().replace('/api/config', '/api/sessions/close');
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(url, '{}');
      } else if (typeof fetch === 'function') {
        fetch(url, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
      }
    } catch (_) {}
  }

  handleStatusUpdate(status) {
    const { platform, state, message } = status;
    const prevState = this.connectionStates[platform];
    this.connectionStates[platform] = state;

    if ((platform === 'youtube' || platform === 'tiktok') && state === 'connected' && !this.liveStartedAt) {
      this.liveStartedAt = Math.floor(Date.now() / 1000);
    }

    this.logActivity(`[${platform}] ${message || state}`, state === 'connected' ? 'ok' : (state === 'disconnected' ? 'err' : 'warn'));

    if (this.isOverlayMode) return;

    const dot = document.getElementById(`dot-${platform}`);
    const text = document.getElementById(`status-text-${platform}`);

    if (dot) {
      dot.className = `status-dot ${state === 'connected' ? 'active' : ''}`;
    }
    if (text) {
      text.innerText = message || state;
    }

    if (prevState !== state && (platform === 'youtube' || platform === 'tiktok')) {
      this.postStatsSnapshot();
    }
  }

  // Tulis baris ke Card Log/Konsol (index.html). Aman di overlay: elemen tidak ada -> skip.
  logActivity(message, type = 'info') {
    const el = document.getElementById('activity-log');
    if (!el) return;
    const line = document.createElement('div');
    line.className = `log-line log-${type}`;
    const t = new Date().toLocaleTimeString('id-ID');
    line.textContent = `[${t}] ${message}`;
    el.appendChild(line);
    while (el.children.length > 120) el.removeChild(el.firstChild);
    el.scrollTop = el.scrollHeight;
  }


  setupCrossWindowSync() {
    try {
      if ('BroadcastChannel' in window) {
        this.broadcastChannel = new BroadcastChannel('chat_overlay_channel');
        this.broadcastChannel.onmessage = (event) => {
          if (event.data && event.data.type === 'LIVE_CHAT') {
            this.handleIncomingChat(event.data.data, true);
          } else if (event.data && event.data.type === 'TEST_TTS') {
            this.tts.testVoice();
          }
        };
      }
      if ('BroadcastChannel' in window) {
        if (!this.alertBroadcastChannel) this.alertBroadcastChannel = new BroadcastChannel('zover_alert_channel');
        this.alertBroadcastChannel.onmessage = (event) => {
          if (event.data && event.data.type === 'ALERT_TRIGGER') {
            this.handleIncomingAlert(event.data.data, true);
          }
        };
      }
      if ('BroadcastChannel' in window) {
        if (!this.runningTextBroadcastChannel) this.runningTextBroadcastChannel = new BroadcastChannel('zover_running_text_channel');
        this.runningTextBroadcastChannel.onmessage = (event) => {
          if (event.data && event.data.type === 'RUNNING_TEXT_CONFIG') {
            this.config.runningText = event.data.data;
            if (this.dashboardRunningTextEngine) {
              this.dashboardRunningTextEngine.updateConfig(this.config.runningText);
            }
          }
        };
      }
      if ('BroadcastChannel' in window) {
        if (!this.chalertBroadcastChannel) this.chalertBroadcastChannel = new BroadcastChannel('zover_chalert_channel');
        this.chalertBroadcastChannel.onmessage = (event) => {
          if (event.data && event.data.type === 'CHALERT_CONFIG_UPDATE') {
            this.config.chalert = event.data.config;
            if (this.dashboardChalertWidget) {
              this.dashboardChalertWidget.applyConfig(this.config.chalert);
            }
            if (this.chalertWidget) {
              this.chalertWidget.applyConfig(this.config.chalert);
            }
          } else if (event.data && event.data.type === 'CHALERT_EVENT' && event.data.payload) {
            if (this.chalertWidget) {
              this.chalertWidget.handleDirectChalertPayload(event.data.payload);
            }
          }
        };
      }
    } catch (e) {}

    window.addEventListener('storage', (e) => {
      // Sync Chalert Direct Triggers
      if (e.key === this.chalertTriggerKey && e.newValue) {
        try {
          const payload = JSON.parse(e.newValue);
          if (payload.type === 'CHALERT_EVENT' && payload.payload) {
            if (this.chalertWidget) {
              this.chalertWidget.handleDirectChalertPayload(payload.payload);
            }
          }
        } catch (_) {}
      }

      // Sync Running Text Triggers
      if (e.key === this.runningTextTriggerKey && e.newValue) {
        try {
          const payload = JSON.parse(e.newValue);
          if (payload.type === 'RUNNING_TEXT_CONFIG' && payload.data) {
            this.config.runningText = payload.data;
            if (this.dashboardRunningTextEngine) {
              this.dashboardRunningTextEngine.updateConfig(this.config.runningText);
            }
          }
        } catch (err) {}
      }

      // Sync Alert Triggers
      if (e.key === this.alertTriggerKey && e.newValue) {
        try {
          const payload = JSON.parse(e.newValue);
          if (payload.type === 'ALERT_TRIGGER') {
            this.handleIncomingAlert(payload.data, true);
          }
        } catch (err) {}
      }

      // Sync Configuration Changes (Themes, Usernames, Volume, etc.)
      if (e.key === this.storageKey && e.newValue) {
        try {
          const newConfig = JSON.parse(e.newValue);
          const norm = (v) => (v === undefined || v === null) ? '' : String(v);
          const normUser = (v) => norm(v).trim().replace(/^@/, '').toLowerCase();
          const kickChanged = normUser(newConfig.kickUsername) !== normUser(this.config.kickUsername);
          const ytChanged = norm(newConfig.ytVideoInput).trim() !== norm(this.config.ytVideoInput).trim() || norm(newConfig.ytApiKey).trim() !== norm(this.config.ytApiKey).trim();
          const tiktokChanged = normUser(newConfig.tiktokUsername) !== normUser(this.config.tiktokUsername) || norm(newConfig.tiktokApiToken).trim() !== norm(this.config.tiktokApiToken).trim();
          const tfChanged = norm(newConfig.tikfinityEnabled) !== norm(this.config.tikfinityEnabled);

          this.config = { ...this.config, ...newConfig };
          this.applyTTSSettings();
          this.applyRendererConfig();

          if (kickChanged) {
            if (this.config.kickUsername) this.kick.connect(this.config.kickUsername);
            else this.kick.disconnect();
          }
          if (ytChanged) {
            if (this.config.ytVideoInput) this.youtube.connect(this.config.ytVideoInput, this.config.ytApiKey);
            else this.youtube.disconnect();
          }
          if (tiktokChanged) {
            if (this.config.tiktokUsername) {
              this.tiktok.connect(this.config.tiktokUsername, this.config.tiktokApiToken);
            } else {
              this.tiktok.disconnect();
            }
          }
          if (tiktokChanged || tfChanged) {
            this.syncTikfinity();
          }
        } catch (err) {}
      }

      // Sync Real Live Chat Messages
      if (e.key === this.liveChatKey && e.newValue) {
        try {
          const payload = JSON.parse(e.newValue);
          if (payload.type === 'LIVE_CHAT') {
            this.handleIncomingChat(payload.data, true);
          }
        } catch (err) {}
      }

      // Sync Real-Time Triggers (Test Chat, Voice Tests)
      if (e.key === this.triggerKey && e.newValue) {
        try {
          const payload = JSON.parse(e.newValue);
          if (payload.type === 'TEST_CHAT') {
            this.handleIncomingChat(payload.data, true);
          } else if (payload.type === 'TEST_TTS') {
            this.tts.testVoice();
          }
        } catch (err) {}
      }
    });
  }

  triggerTestChat(chatData) {
    const data = Object.assign({}, chatData, { isTest: true });
    this.handleIncomingChat(data, false);
  }

  triggerTestTTS() {
    this.tts.testVoice();

    try {
      localStorage.setItem(this.triggerKey, JSON.stringify({
        type: 'TEST_TTS',
        timestamp: Date.now()
      }));
    } catch (e) {}

    try {
      if (this.broadcastChannel) {
        this.broadcastChannel.postMessage({ type: 'TEST_TTS', timestamp: Date.now() });
      }
    } catch (e) {}

    this.broadcastEventToServer({
      type: 'TEST_TTS',
      timestamp: Date.now()
    });
  }

  bindDashboardEvents() {
    // Tab Switching & Breadcrumb Updates
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const targetTab = e.currentTarget.dataset.tab;
        if (!targetTab) return;
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));

        e.currentTarget.classList.add('active');
        const tabEl = document.getElementById(`tab-${targetTab}`);
        if (tabEl) tabEl.classList.add('active');

        // Update Topbar Breadcrumb
        const isStart = ['connections', 'test'].includes(targetTab);
        const sectionName = isStart ? 'START' : 'SET UP';
        const tabTitleMap = {
          connections: 'Connection',
          test: 'Simulasi',
          overlay: 'Chatbox',
          tts: 'Baca Komentar',
          viewcount: 'Viewcount',
          alerts: 'Alert',
          runningtext: 'Running Text',
          chalert: 'Chalert'
        };
        const pageTitle = tabTitleMap[targetTab] || targetTab;
        const bcSection = document.getElementById('bc-section-name');
        const bcPage = document.getElementById('bc-page-name');
        if (bcSection) bcSection.textContent = sectionName;
        if (bcPage) bcPage.textContent = pageTitle;

        // Close mobile drawer on selection
        document.getElementById('main-sidebar')?.classList.remove('open');
        document.getElementById('sidebar-backdrop')?.classList.remove('active');
      });
    });

    // Mobile Sidebar Drawer Toggle
    const sidebar = document.getElementById('main-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    document.getElementById('btn-toggle-sidebar')?.addEventListener('click', () => {
      sidebar?.classList.toggle('open');
      backdrop?.classList.toggle('active');
    });
    backdrop?.addEventListener('click', () => {
      sidebar?.classList.remove('open');
      backdrop?.classList.remove('active');
    });

    document.getElementById('btn-central-dock-shortcut')?.addEventListener('click', () => {
      this.toggleCentralDock();
    });

    // Kick Connect Button
    document.getElementById('btn-connect-kick')?.addEventListener('click', () => {
      const username = document.getElementById('input-kick-username').value;
      this.config.kickUsername = username;
      this.notifyConfigChange();
      this.kick.connect(username);
    });

    // Kick Disconnect
    document.getElementById('btn-disconnect-kick')?.addEventListener('click', () => {
      this.config.kickUsername = '';
      this.notifyConfigChange();
      this.kick.disconnect();
    });

    // YouTube Connect Button
    document.getElementById('btn-connect-youtube')?.addEventListener('click', () => {
      const input = document.getElementById('input-yt-url').value;
      const key = document.getElementById('input-yt-key').value;
      this.config.ytVideoInput = input;
      this.config.ytApiKey = key;
      this.notifyConfigChange();
      this.youtube.connect(input, key);
    });

    // YouTube Disconnect
    document.getElementById('btn-disconnect-youtube')?.addEventListener('click', () => {
      this.config.ytVideoInput = '';
      this.notifyConfigChange();
      this.youtube.disconnect();
    });

    // TikTok Connect Button
    document.getElementById('btn-connect-tiktok')?.addEventListener('click', () => {
      const username = document.getElementById('input-tiktok-username').value;
      const token = document.getElementById('input-tiktok-token')?.value || '';
      this.config.tiktokUsername = username;
      this.config.tiktokApiToken = token;
      this.notifyConfigChange();
      this.tiktok.connect(username, token);
      this.syncTikfinity();
    });

    // TikTok Token change (persist tanpa harus reconnect)
    document.getElementById('input-tiktok-token')?.addEventListener('change', (e) => {
      this.config.tiktokApiToken = e.target.value;
      this.notifyConfigChange();
    });

    // TikTok Disconnect
    document.getElementById('btn-disconnect-tiktok')?.addEventListener('click', () => {
      this.config.tiktokUsername = '';
      this.notifyConfigChange();
      this.tiktok.disconnect();
      this.syncTikfinity();
    });

    // TTS Settings Controls
    document.getElementById('switch-tts-enable')?.addEventListener('change', (e) => {
      this.config.ttsEnabled = e.target.checked;
      this.notifyConfigChange();
    });

    document.getElementById('switch-tts-overlay-only')?.addEventListener('change', (e) => {
      this.config.ttsOverlayOnly = e.target.checked;
      this.notifyConfigChange();
    });

    document.getElementById('range-tts-vol')?.addEventListener('input', (e) => {
      const val = e.target.value;
      document.getElementById('val-tts-vol').innerText = `${Math.round(val * 100)}%`;
      this.config.ttsVolume = parseFloat(val);
      this.notifyConfigChange();
    });

    document.getElementById('range-tts-rate')?.addEventListener('input', (e) => {
      const val = e.target.value;
      document.getElementById('val-tts-rate').innerText = `${val}x`;
      this.config.ttsRate = parseFloat(val);
      this.notifyConfigChange();
    });

    document.getElementById('range-tts-pitch')?.addEventListener('input', (e) => {
      const val = e.target.value;
      document.getElementById('val-tts-pitch').innerText = `${val}`;
      this.config.ttsPitch = parseFloat(val);
      this.notifyConfigChange();
    });

    document.getElementById('input-tts-template')?.addEventListener('change', (e) => {
      this.config.ttsTemplate = e.target.value;
      this.notifyConfigChange();
    });

    document.getElementById('input-tts-blacklist')?.addEventListener('change', (e) => {
      this.config.ttsBlacklist = e.target.value;
      this.notifyConfigChange();
    });

    // Test Mbak Google TTS Button
    document.getElementById('btn-test-tts')?.addEventListener('click', () => {
      this.triggerTestTTS();
    });

    // Overlay Theme & Style Bindings
    document.getElementById('select-overlay-theme')?.addEventListener('change', (e) => {
      this.config.overlayTheme = e.target.value;
      this.notifyConfigChange();
    });

    document.getElementById('range-font-size')?.addEventListener('input', (e) => {
      const val = e.target.value;
      document.getElementById('val-font-size').innerText = `${val}px`;
      this.config.overlayFontSize = parseInt(val);
      this.notifyConfigChange();
    });

    document.getElementById('select-overlay-anim')?.addEventListener('change', (e) => {
      this.config.overlayAnimation = e.target.value;
      this.notifyConfigChange();
    });

    document.getElementById('range-hide-duration')?.addEventListener('input', (e) => {
      const val = e.target.value;
      document.getElementById('val-hide-duration').innerText = val == 0 ? 'Selamanya' : `${val}s`;
      this.config.overlayHideDuration = parseInt(val);
      this.notifyConfigChange();
    });

    // ViewCount: master switch + pilihan platform
    document.getElementById('switch-viewcount-enable')?.addEventListener('change', (e) => {
      this.config.viewCountEnabled = e.target.checked;
      this.notifyConfigChange();
    });
    ['kick', 'youtube', 'tiktok'].forEach((p) => {
      document.getElementById(`chk-vc-${p}`)?.addEventListener('change', (e) => {
        this.config.viewCountPlatforms[p] = e.target.checked;
        this.notifyConfigChange();
      });
    });

    // Test Chat Simulator Triggers
    document.getElementById('btn-test-kick-msg')?.addEventListener('click', () => {
      this.triggerTestChat({
        id: 'test-kick-' + Date.now(),
        platform: 'kick',
        username: 'KickGamer',
        userColor: '#53FC18',
        message: 'GGWP Bang! Mantap banget overlay Kick nya 🔥',
        avatar: 'https://kick.com/favicon.ico',
        timestamp: new Date()
      });
    });

    document.getElementById('btn-test-yt-msg')?.addEventListener('click', () => {
      this.triggerTestChat({
        id: 'test-yt-' + Date.now(),
        platform: 'youtube',
        username: 'YT_Subscriber',
        userColor: '#ff3333',
        message: 'Mbak Google tolong bacain ini, halo dari YouTube Live!',
        avatar: 'https://www.youtube.com/favicon.ico',
        timestamp: new Date()
      });
    });

    document.getElementById('btn-test-tiktok-msg')?.addEventListener('click', () => {
      this.triggerTestChat({
        id: 'test-tiktok-' + Date.now(),
        platform: 'tiktok',
        username: 'TikToker_Indo',
        userColor: '#00f2fe',
        message: 'Kirim Mawar banyak-banyak buat streamer 🌹✨',
        avatar: 'https://www.tiktok.com/favicon.ico',
        timestamp: new Date()
      });
    });

    // Alert Overlay Controls
    document.getElementById('range-alert-duration')?.addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      document.getElementById('val-alert-duration').innerText = `${val} detik`;
      this.config.alertDuration = val;
      this.notifyConfigChange();
    });

    document.getElementById('range-alert-volume')?.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      document.getElementById('val-alert-volume').innerText = `${Math.round(val * 100)}%`;
      this.config.alertSoundVolume = val;
      this.notifyConfigChange();
    });

    const alertKeys = ['yt_sub', 'kick_sub', 'tiktok_follow', 'tiktok_gift', 'tiktok_like'];
    alertKeys.forEach((key) => {
      // Switch Enable
      document.getElementById(`switch-alert-${key}`)?.addEventListener('change', (e) => {
        if (!this.config.alerts[key]) this.config.alerts[key] = {};
        this.config.alerts[key].enabled = e.target.checked;
        this.notifyConfigChange();
      });

      // Title Text
      document.getElementById(`input-title-${key}`)?.addEventListener('change', (e) => {
        if (!this.config.alerts[key]) this.config.alerts[key] = {};
        this.config.alerts[key].title = e.target.value;
        this.notifyConfigChange();
      });

      // Video URL Direct
      document.getElementById(`url-video-${key}`)?.addEventListener('change', (e) => {
        if (!this.config.alerts[key]) this.config.alerts[key] = {};
        this.config.alerts[key].videoUrl = e.target.value.trim();
        this.notifyConfigChange();
      });

      // Sound URL Direct
      document.getElementById(`url-sound-${key}`)?.addEventListener('change', (e) => {
        if (!this.config.alerts[key]) this.config.alerts[key] = {};
        this.config.alerts[key].soundUrl = e.target.value.trim();
        this.notifyConfigChange();
      });

      // Video File Upload
      const videoFileInput = document.getElementById(`file-video-${key}`);
      const videoUploadBtn = document.getElementById(`btn-upload-video-${key}`);
      const doUploadVideo = () => {
        if (videoFileInput && videoFileInput.files && videoFileInput.files[0]) {
          this.uploadMediaFile(videoFileInput.files[0], key, 'video', `status-video-${key}`);
        }
      };
      videoUploadBtn?.addEventListener('click', doUploadVideo);
      videoFileInput?.addEventListener('change', doUploadVideo);

      // Sound File Upload
      const soundFileInput = document.getElementById(`file-sound-${key}`);
      const soundUploadBtn = document.getElementById(`btn-upload-sound-${key}`);
      const doUploadSound = () => {
        if (soundFileInput && soundFileInput.files && soundFileInput.files[0]) {
          this.uploadMediaFile(soundFileInput.files[0], key, 'sound', `status-sound-${key}`);
        }
      };
      soundUploadBtn?.addEventListener('click', doUploadSound);
      soundFileInput?.addEventListener('change', doUploadSound);

      // Test Alert Button
      document.getElementById(`btn-test-alert-${key}`)?.addEventListener('click', () => {
        this.triggerTestAlert(key);
      });
    });

    // Copy OBS Overlay File Path Button (overlay chat, viewcount & alert terpisah)
    const copyObsPath = (btnId, file) => {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      const baseUrl = window.location.href.replace('index.html', '').split('?')[0];
      const overlayPath = `${baseUrl}${file}`;
      navigator.clipboard.writeText(overlayPath).then(() => {
        const oldHtml = btn.innerHTML;
        btn.innerHTML = '<i class="bi bi-check-circle-fill"></i> Link OBS Tersalin!';
        btn.style.background = '#10b981';
        setTimeout(() => {
          btn.innerHTML = oldHtml;
          btn.style.background = '';
        }, 2000);
      });
    };
    document.getElementById('btn-copy-obs-url')?.addEventListener('click', () => copyObsPath('btn-copy-obs-url', 'overlay_chat.html'));
    document.getElementById('btn-copy-obs-vc-url')?.addEventListener('click', () => copyObsPath('btn-copy-obs-vc-url', 'overlay_viewcount.html'));
    document.getElementById('btn-copy-obs-alert-url')?.addEventListener('click', () => copyObsPath('btn-copy-obs-alert-url', 'overlay_alert.html'));
    document.getElementById('btn-copy-obs-rt-url')?.addEventListener('click', () => copyObsPath('btn-copy-obs-rt-url', 'overlay_running_text.html'));
    document.getElementById('btn-copy-rt-url')?.addEventListener('click', () => copyObsPath('btn-copy-rt-url', 'overlay_running_text.html'));

    // Open OBS Overlay Window Button
    const openObsWindow = (file, w, h) => {
      const baseUrl = window.location.href.replace('index.html', '').split('?')[0];
      window.open(`${baseUrl}${file}`, '_blank', `width=${w},height=${h}`);
    };
    document.getElementById('btn-open-obs-window')?.addEventListener('click', () => openObsWindow('overlay_chat.html', 550, 750));
    document.getElementById('btn-open-obs-vc-window')?.addEventListener('click', () => openObsWindow('overlay_viewcount.html', 700, 120));
    document.getElementById('btn-open-obs-alert-window')?.addEventListener('click', () => openObsWindow('overlay_alert.html', 1280, 720));
    document.getElementById('btn-open-obs-rt-window')?.addEventListener('click', () => openObsWindow('overlay_running_text.html', 1280, 720));
    document.getElementById('btn-open-rt-window')?.addEventListener('click', () => openObsWindow('overlay_running_text.html', 1280, 720));

    // Running Text Global Settings Listeners
    document.getElementById('switch-rt-enable')?.addEventListener('change', (e) => {
      if (!this.config.runningText) this.config.runningText = { settings: {}, slides: [] };
      if (!this.config.runningText.settings) this.config.runningText.settings = {};
      this.config.runningText.settings.is_enabled = e.target.checked;
      this.notifyConfigChange();
    });

    document.getElementById('range-rt-transition')?.addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      const valEl = document.getElementById('val-rt-transition');
      if (valEl) valEl.innerText = `${val}ms`;
      if (!this.config.runningText) this.config.runningText = { settings: {}, slides: [] };
      if (!this.config.runningText.settings) this.config.runningText.settings = {};
      this.config.runningText.settings.transition_ms = val;
      this.notifyConfigChange();
    });

    document.getElementById('range-rt-fontsize')?.addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      const valEl = document.getElementById('val-rt-fontsize');
      if (valEl) valEl.innerText = `${val}px`;
      if (!this.config.runningText) this.config.runningText = { settings: {}, slides: [] };
      if (!this.config.runningText.settings) this.config.runningText.settings = {};
      this.config.runningText.settings.font_size_px = val;
      this.notifyConfigChange();
    });

    const colorPicker = document.getElementById('color-rt-text');
    const colorHexInput = document.getElementById('input-rt-textcolor');
    colorPicker?.addEventListener('input', (e) => {
      if (colorHexInput) colorHexInput.value = e.target.value.toUpperCase();
      if (!this.config.runningText) this.config.runningText = { settings: {}, slides: [] };
      if (!this.config.runningText.settings) this.config.runningText.settings = {};
      this.config.runningText.settings.text_color = e.target.value.toUpperCase();
      this.notifyConfigChange();
    });
    colorHexInput?.addEventListener('change', (e) => {
      const val = e.target.value.trim();
      if (colorPicker && /^#[0-9A-Fa-f]{6}$/.test(val)) colorPicker.value = val;
      if (!this.config.runningText) this.config.runningText = { settings: {}, slides: [] };
      if (!this.config.runningText.settings) this.config.runningText.settings = {};
      this.config.runningText.settings.text_color = val;
      this.notifyConfigChange();
    });

    document.getElementById('btn-add-rt-slide')?.addEventListener('click', () => {
      this.addRunningTextSlide();
    });

    document.getElementById('btn-save-rt-config')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      this.notifyConfigChange();
      const oldHtml = btn.innerHTML;
      btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px">check_circle</span> <span>Tersimpan & Aktif!</span>';
      setTimeout(() => {
        btn.innerHTML = oldHtml;
      }, 2000);
    });

    // Chalert Dashboard Settings Listeners
    document.getElementById('switch-chalert-enable')?.addEventListener('change', (e) => {
      if (!this.config.chalert) this.config.chalert = {};
      this.config.chalert.enabled = e.target.checked;
      this.notifyConfigChange();
    });

    document.getElementById('select-chalert-position')?.addEventListener('change', (e) => {
      if (!this.config.chalert) this.config.chalert = {};
      this.config.chalert.position = e.target.value;
      this.notifyConfigChange();
    });

    document.getElementById('select-chalert-theme')?.addEventListener('change', (e) => {
      if (!this.config.chalert) this.config.chalert = {};
      this.config.chalert.theme = e.target.value;
      this.notifyConfigChange();
    });

    document.getElementById('switch-chalert-show-idle')?.addEventListener('change', (e) => {
      if (!this.config.chalert) this.config.chalert = {};
      this.config.chalert.showIdlePill = e.target.checked;
      this.notifyConfigChange();
    });

    document.getElementById('input-chalert-idle-text')?.addEventListener('input', (e) => {
      if (!this.config.chalert) this.config.chalert = {};
      this.config.chalert.idleText = e.target.value;
      this.notifyConfigChange();
    });

    document.getElementById('switch-chalert-enable-chat')?.addEventListener('change', (e) => {
      if (!this.config.chalert) this.config.chalert = {};
      this.config.chalert.enableChat = e.target.checked;
      this.notifyConfigChange();
    });

    document.getElementById('range-chalert-chat-duration')?.addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      const valEl = document.getElementById('val-chalert-chat-duration');
      if (valEl) valEl.innerText = `${(val / 1000).toFixed(1)}s`;
      if (!this.config.chalert) this.config.chalert = {};
      this.config.chalert.chatDisplayMs = val;
      this.notifyConfigChange();
    });

    document.getElementById('range-chalert-volume')?.addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      const valEl = document.getElementById('val-chalert-volume');
      if (valEl) valEl.innerText = `${val}%`;
      if (!this.config.chalert) this.config.chalert = {};
      this.config.chalert.soundVolume = val / 100;
      this.notifyConfigChange();
    });

    document.getElementById('btn-save-chalert-config')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      this.notifyConfigChange();
      const oldHtml = btn.innerHTML;
      btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px">check_circle</span> <span>Tersimpan & Aktif!</span>';
      setTimeout(() => {
        btn.innerHTML = oldHtml;
      }, 2000);
    });

    document.getElementById('btn-copy-chalert-url')?.addEventListener('click', () => {
      const url = `${window.location.origin}/overlay_chalert.html`;
      navigator.clipboard?.writeText(url).then(() => {
        this.logActivity('Link OBS Chalert disalin: ' + url, 'ok');
      });
    });

    document.getElementById('btn-open-chalert-window')?.addEventListener('click', () => {
      window.open('/overlay_chalert.html', '_blank', 'width=800,height=400');
    });

    // Chalert Test Simulation Buttons
    document.getElementById('btn-test-chalert-chat')?.addEventListener('click', () => {
      this.triggerChalertSimulation('chat');
    });
    document.getElementById('btn-test-chalert-follow')?.addEventListener('click', () => {
      this.triggerChalertSimulation('follow');
    });
    document.getElementById('btn-test-chalert-like')?.addEventListener('click', () => {
      this.triggerChalertSimulation('like');
    });
    document.getElementById('btn-test-chalert-gift')?.addEventListener('click', () => {
      this.triggerChalertSimulation('gift');
    });
    document.getElementById('btn-test-chalert-big-gift')?.addEventListener('click', () => {
      this.triggerChalertSimulation('donation');
    });
  }

  updateUIFromConfig() {
    if (document.getElementById('input-kick-username')) document.getElementById('input-kick-username').value = this.config.kickUsername;
    if (document.getElementById('input-yt-url')) document.getElementById('input-yt-url').value = this.config.ytVideoInput;
    if (document.getElementById('input-yt-key')) document.getElementById('input-yt-key').value = this.config.ytApiKey;
    if (document.getElementById('input-tiktok-username')) document.getElementById('input-tiktok-username').value = this.config.tiktokUsername;
    if (document.getElementById('input-tiktok-token')) document.getElementById('input-tiktok-token').value = this.config.tiktokApiToken || '';

    if (document.getElementById('switch-tts-enable')) document.getElementById('switch-tts-enable').checked = this.config.ttsEnabled;
    if (document.getElementById('switch-tts-overlay-only')) document.getElementById('switch-tts-overlay-only').checked = this.config.ttsOverlayOnly !== false;
    if (document.getElementById('range-tts-vol')) document.getElementById('range-tts-vol').value = this.config.ttsVolume;
    if (document.getElementById('val-tts-vol')) document.getElementById('val-tts-vol').innerText = `${Math.round(this.config.ttsVolume * 100)}%`;

    if (document.getElementById('range-tts-rate')) document.getElementById('range-tts-rate').value = this.config.ttsRate;
    if (document.getElementById('val-tts-rate')) document.getElementById('val-tts-rate').innerText = `${this.config.ttsRate}x`;

    if (document.getElementById('range-tts-pitch')) document.getElementById('range-tts-pitch').value = this.config.ttsPitch;
    if (document.getElementById('val-tts-pitch')) document.getElementById('val-tts-pitch').innerText = `${this.config.ttsPitch}`;

    if (document.getElementById('input-tts-template')) document.getElementById('input-tts-template').value = this.config.ttsTemplate;
    if (document.getElementById('input-tts-blacklist')) document.getElementById('input-tts-blacklist').value = this.config.ttsBlacklist;

    if (document.getElementById('select-overlay-theme')) document.getElementById('select-overlay-theme').value = this.config.overlayTheme;
    if (document.getElementById('range-font-size')) document.getElementById('range-font-size').value = this.config.overlayFontSize;
    if (document.getElementById('val-font-size')) document.getElementById('val-font-size').innerText = `${this.config.overlayFontSize}px`;

    if (document.getElementById('select-overlay-anim')) document.getElementById('select-overlay-anim').value = this.config.overlayAnimation;
    if (document.getElementById('range-hide-duration')) document.getElementById('range-hide-duration').value = this.config.overlayHideDuration;
    if (document.getElementById('val-hide-duration')) document.getElementById('val-hide-duration').innerText = this.config.overlayHideDuration == 0 ? 'Selamanya' : `${this.config.overlayHideDuration}s`;

    if (document.getElementById('switch-viewcount-enable')) document.getElementById('switch-viewcount-enable').checked = this.config.viewCountEnabled;
    ['kick', 'youtube', 'tiktok'].forEach((p) => {
      const el = document.getElementById(`chk-vc-${p}`);
      if (el) el.checked = this.config.viewCountPlatforms?.[p] !== false;
    });

    // Alert Overlay UI Sync
    if (document.getElementById('range-alert-duration')) {
      document.getElementById('range-alert-duration').value = this.config.alertDuration || 6;
      document.getElementById('val-alert-duration').innerText = `${this.config.alertDuration || 6} detik`;
    }
    if (document.getElementById('range-alert-volume')) {
      const vol = typeof this.config.alertSoundVolume === 'number' ? this.config.alertSoundVolume : 0.8;
      document.getElementById('range-alert-volume').value = vol;
      document.getElementById('val-alert-volume').innerText = `${Math.round(vol * 100)}%`;
    }

    if (this.config.alerts) {
      ['yt_sub', 'kick_sub', 'tiktok_follow', 'tiktok_gift', 'tiktok_like'].forEach((key) => {
        const item = this.config.alerts[key];
        if (!item) return;

        const sw = document.getElementById(`switch-alert-${key}`);
        if (sw) sw.checked = item.enabled !== false;

        const titleInput = document.getElementById(`input-title-${key}`);
        if (titleInput && item.title) titleInput.value = item.title;

        const videoInput = document.getElementById(`url-video-${key}`);
        if (videoInput && item.videoUrl) videoInput.value = item.videoUrl;

        const soundInput = document.getElementById(`url-sound-${key}`);
        if (soundInput && item.soundUrl) soundInput.value = item.soundUrl;

        const statVideo = document.getElementById(`status-video-${key}`);
        if (statVideo && item.videoUrl) {
          statVideo.innerHTML = `<span style="color:#10b981"><i class="bi bi-file-earmark-check-fill"></i> Media: ${item.videoUrl}</span>`;
        }

        const statSound = document.getElementById(`status-sound-${key}`);
        if (statSound && item.soundUrl) {
          statSound.innerHTML = `<span style="color:#10b981"><i class="bi bi-music-note-beamed"></i> Audio: ${item.soundUrl}</span>`;
        }
      });
    }

    // Running Text Global Settings UI Sync
    if (this.config.runningText) {
      const rtSettings = this.config.runningText.settings || {};
      const swRt = document.getElementById('switch-rt-enable');
      if (swRt) swRt.checked = rtSettings.is_enabled !== false;

      const rangeTrans = document.getElementById('range-rt-transition');
      const valTrans = document.getElementById('val-rt-transition');
      if (rangeTrans) rangeTrans.value = rtSettings.transition_ms || 350;
      if (valTrans) valTrans.innerText = `${rtSettings.transition_ms || 350}ms`;

      const rangeFont = document.getElementById('range-rt-fontsize');
      const valFont = document.getElementById('val-rt-fontsize');
      if (rangeFont) rangeFont.value = rtSettings.font_size_px || 32;
      if (valFont) valFont.innerText = `${rtSettings.font_size_px || 32}px`;

      const colorInput = document.getElementById('color-rt-text');
      const hexInput = document.getElementById('input-rt-textcolor');
      if (colorInput) colorInput.value = rtSettings.text_color || '#FFFFFF';
      if (hexInput) hexInput.value = rtSettings.text_color || '#FFFFFF';
    }

    this.renderRunningTextSlideCards();
    this.updateChalertUI();
  }

  renderRunningTextSlideCards() {
    const listEl = document.getElementById('rt-slides-list');
    if (!listEl) return;

    listEl.innerHTML = '';
    const slides = this.config.runningText?.slides || [];

    if (slides.length === 0) {
      const emptyDiv = document.createElement('div');
      emptyDiv.className = 'text-center py-4 text-muted';
      emptyDiv.textContent = 'Belum ada slide. Klik "+ Tambah Slide" untuk membuat slide baru.';
      listEl.appendChild(emptyDiv);
      return;
    }

    slides.forEach((slide, idx) => {
      const card = document.createElement('div');
      card.className = 'rt-slide-card';
      card.dataset.slideId = slide.id;

      const header = document.createElement('div');
      header.className = 'rt-slide-header';

      const leftHead = document.createElement('div');
      leftHead.className = 'd-flex align-items-center gap-2';

      const badge = document.createElement('span');
      badge.className = 'rt-slide-order-badge';
      badge.textContent = `Slide #${idx + 1}`;
      leftHead.appendChild(badge);

      const btnUp = document.createElement('button');
      btnUp.type = 'button';
      btnUp.className = 'btn btn-icon-only py-1 px-2';
      btnUp.title = 'Geser ke atas';
      btnUp.disabled = idx === 0;
      btnUp.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px">arrow_upward</span>';
      btnUp.addEventListener('click', () => this.moveRunningTextSlide(slide.id, -1));
      leftHead.appendChild(btnUp);

      const btnDown = document.createElement('button');
      btnDown.type = 'button';
      btnDown.className = 'btn btn-icon-only py-1 px-2';
      btnDown.title = 'Geser ke bawah';
      btnDown.disabled = idx === slides.length - 1;
      btnDown.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px">arrow_downward</span>';
      btnDown.addEventListener('click', () => this.moveRunningTextSlide(slide.id, 1));
      leftHead.appendChild(btnDown);

      header.appendChild(leftHead);

      const rightHead = document.createElement('div');
      rightHead.className = 'd-flex align-items-center gap-3';

      const switchWrap = document.createElement('div');
      switchWrap.className = 'form-check form-switch mb-0';
      const switchInput = document.createElement('input');
      switchInput.type = 'checkbox';
      switchInput.className = 'form-check-input';
      switchInput.checked = slide.is_active !== false;
      switchInput.title = 'Status Aktif Slide';
      switchInput.addEventListener('change', (e) => {
        slide.is_active = e.target.checked;
        this.notifyConfigChange();
      });
      switchWrap.appendChild(switchInput);
      rightHead.appendChild(switchWrap);

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn-sm btn-outline-danger py-1 px-2';
      btnDel.title = 'Hapus Slide';
      btnDel.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px">delete</span>';
      btnDel.addEventListener('click', () => this.removeRunningTextSlide(slide.id));
      rightHead.appendChild(btnDel);

      header.appendChild(rightHead);
      card.appendChild(header);

      const row = document.createElement('div');
      row.className = 'row g-2';

      const colLine1 = document.createElement('div');
      colLine1.className = 'col-12 col-md-6';
      const lblLine1 = document.createElement('label');
      lblLine1.className = 'form-label mb-1 text-secondary';
      lblLine1.style.fontSize = '12px';
      lblLine1.textContent = 'Teks Baris 1 (Wajib)';
      const inpLine1 = document.createElement('input');
      inpLine1.type = 'text';
      inpLine1.className = 'form-control form-control-sm';
      inpLine1.value = slide.text_line_1 || '';
      inpLine1.placeholder = 'Contoh: Cari web top up game...';
      inpLine1.addEventListener('input', (e) => {
        slide.text_line_1 = e.target.value;
      });
      inpLine1.addEventListener('change', () => this.notifyConfigChange());
      colLine1.appendChild(lblLine1);
      colLine1.appendChild(inpLine1);
      row.appendChild(colLine1);

      const colLine2 = document.createElement('div');
      colLine2.className = 'col-12 col-md-6';
      const lblLine2 = document.createElement('label');
      lblLine2.className = 'form-label mb-1 text-secondary';
      lblLine2.style.fontSize = '12px';
      lblLine2.textContent = 'Teks Baris 2 (Opsional)';
      const inpLine2 = document.createElement('input');
      inpLine2.type = 'text';
      inpLine2.className = 'form-control form-control-sm';
      inpLine2.value = slide.text_line_2 || '';
      inpLine2.placeholder = 'Contoh: paket data, software premium ?';
      inpLine2.addEventListener('input', (e) => {
        slide.text_line_2 = e.target.value;
      });
      inpLine2.addEventListener('change', () => this.notifyConfigChange());
      colLine2.appendChild(lblLine2);
      colLine2.appendChild(inpLine2);
      row.appendChild(colLine2);

      const colDur = document.createElement('div');
      colDur.className = 'col-12 col-md-4';
      const lblDur = document.createElement('label');
      lblDur.className = 'form-label mb-1 text-secondary';
      lblDur.style.fontSize = '12px';
      lblDur.textContent = 'Durasi Tampil (ms)';
      const inpDur = document.createElement('input');
      inpDur.type = 'number';
      inpDur.className = 'form-control form-control-sm';
      inpDur.value = slide.duration_ms || 3000;
      inpDur.min = 500;
      inpDur.step = 500;
      inpDur.addEventListener('change', (e) => {
        slide.duration_ms = parseInt(e.target.value, 10) || 3000;
        this.notifyConfigChange();
      });
      colDur.appendChild(lblDur);
      colDur.appendChild(inpDur);
      row.appendChild(colDur);

      const colLogo = document.createElement('div');
      colLogo.className = 'col-12 col-md-8';
      const logoTop = document.createElement('div');
      logoTop.className = 'd-flex align-items-center justify-content-between mb-1';

      const chkLogoLabel = document.createElement('label');
      chkLogoLabel.className = 'form-check-label text-secondary';
      chkLogoLabel.style.fontSize = '12px';
      chkLogoLabel.textContent = 'Tampilkan Logo di Atas Teks';

      const chkLogo = document.createElement('input');
      chkLogo.type = 'checkbox';
      chkLogo.className = 'form-check-input me-1';
      chkLogo.checked = Boolean(slide.show_logo);

      const logoCheckWrap = document.createElement('div');
      logoCheckWrap.className = 'form-check form-switch mb-0';
      logoCheckWrap.appendChild(chkLogo);
      logoCheckWrap.appendChild(chkLogoLabel);
      logoTop.appendChild(logoCheckWrap);
      colLogo.appendChild(logoTop);

      const logoControls = document.createElement('div');
      logoControls.className = 'd-flex gap-2 align-items-center';
      logoControls.style.display = slide.show_logo ? 'flex' : 'none';

      const thumbImg = document.createElement('img');
      thumbImg.className = 'rt-logo-thumb';
      thumbImg.src = slide.logo_url || 'media/alerts/default_logo.png';
      thumbImg.alt = 'Logo Thumb';
      thumbImg.onerror = () => { thumbImg.style.display = 'none'; };
      thumbImg.onload = () => { thumbImg.style.display = 'block'; };
      if (!slide.logo_url) thumbImg.style.display = 'none';
      logoControls.appendChild(thumbImg);

      const inpLogoUrl = document.createElement('input');
      inpLogoUrl.type = 'text';
      inpLogoUrl.className = 'form-control form-control-sm flex-fill';
      inpLogoUrl.placeholder = 'media/alerts/... atau link URL';
      inpLogoUrl.value = slide.logo_url || '';
      inpLogoUrl.addEventListener('change', (e) => {
        slide.logo_url = e.target.value.trim();
        thumbImg.src = slide.logo_url;
        thumbImg.style.display = slide.logo_url ? 'block' : 'none';
        this.notifyConfigChange();
      });
      logoControls.appendChild(inpLogoUrl);

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/png,image/jpeg,image/gif,image/webp';
      fileInput.style.display = 'none';
      fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files[0]) {
          this.uploadRunningTextLogo(fileInput.files[0], slide.id, inpLogoUrl, thumbImg);
        }
      });

      const btnUpload = document.createElement('button');
      btnUpload.type = 'button';
      btnUpload.className = 'btn btn-sm btn-outline-info text-nowrap';
      btnUpload.innerHTML = '<span class="material-symbols-outlined" style="font-size:14px">upload</span> Upload';
      btnUpload.addEventListener('click', () => fileInput.click());
      logoControls.appendChild(fileInput);
      logoControls.appendChild(btnUpload);

      chkLogo.addEventListener('change', (e) => {
        slide.show_logo = e.target.checked;
        logoControls.style.display = slide.show_logo ? 'flex' : 'none';
        this.notifyConfigChange();
      });

      colLogo.appendChild(logoControls);
      row.appendChild(colLogo);

      card.appendChild(row);
      listEl.appendChild(card);
    });
  }

  addRunningTextSlide() {
    if (!this.config.runningText) {
      this.config.runningText = { settings: {}, slides: [] };
    }
    if (!Array.isArray(this.config.runningText.slides)) {
      this.config.runningText.slides = [];
    }

    const newOrder = this.config.runningText.slides.length + 1;
    const newSlide = {
      id: `slide_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sort_order: newOrder,
      show_logo: false,
      logo_url: '',
      text_line_1: 'Teks Promosi Baru',
      text_line_2: '',
      duration_ms: 3000,
      is_active: true
    };

    this.config.runningText.slides.push(newSlide);
    this.renderRunningTextSlideCards();
    this.notifyConfigChange();
  }

  removeRunningTextSlide(slideId) {
    if (!this.config.runningText?.slides) return;
    this.config.runningText.slides = this.config.runningText.slides.filter((s) => s.id !== slideId);
    this.config.runningText.slides.forEach((s, idx) => {
      s.sort_order = idx + 1;
    });
    this.renderRunningTextSlideCards();
    this.notifyConfigChange();
  }

  moveRunningTextSlide(slideId, direction) {
    if (!this.config.runningText?.slides) return;
    const slides = this.config.runningText.slides;
    const index = slides.findIndex((s) => s.id === slideId);
    if (index === -1) return;

    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= slides.length) return;

    const temp = slides[index];
    slides[index] = slides[targetIndex];
    slides[targetIndex] = temp;

    slides.forEach((s, idx) => {
      s.sort_order = idx + 1;
    });

    this.renderRunningTextSlideCards();
    this.notifyConfigChange();
  }

  async uploadRunningTextLogo(file, slideId, urlInputEl, thumbImgEl) {
    if (!file) return;
    const slide = this.config.runningText?.slides?.find((s) => s.id === slideId);
    if (!slide) return;

    try {
      const uploadUrl = `${this.getConfigApiUrl().replace('/api/config', '/api/upload')}?filename=${encodeURIComponent(file.name)}`;
      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream'
        },
        body: file
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const resJson = await res.json();
      const relativeUrl = resJson.url;

      slide.logo_url = relativeUrl;
      slide.show_logo = true;

      if (urlInputEl) urlInputEl.value = relativeUrl;
      if (thumbImgEl) {
        thumbImgEl.src = relativeUrl;
        thumbImgEl.style.display = 'block';
      }

      this.notifyConfigChange();
    } catch (err) {
      console.warn('[RunningText Logo Upload Error]', err);
    }
  }

  broadcastRunningTextConfig() {
    if (!this.config.runningText) return;
    const payload = {
      type: 'RUNNING_TEXT_CONFIG',
      data: this.config.runningText,
      timestamp: Date.now()
    };

    try {
      if (this.runningTextBroadcastChannel) {
        this.runningTextBroadcastChannel.postMessage(payload);
      }
    } catch (e) {}

    try {
      localStorage.setItem(this.runningTextTriggerKey, JSON.stringify(payload));
    } catch (e) {}
  }

  notifyConfigChange() {
    this.applyTTSSettings();
    this.applyRendererConfig();

    if (this.dashboardRunningTextEngine && this.config.runningText) {
      this.dashboardRunningTextEngine.updateConfig(this.config.runningText);
    }
    this.broadcastRunningTextConfig();

    if (this.dashboardChalertWidget && this.config.chalert) {
      this.dashboardChalertWidget.applyConfig(this.config.chalert);
    }
    this.broadcastChalertConfig();

    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.config));
    } catch (e) {}
    
    // Sync to backend API for OBS Overlay access
    try {
      fetch(this.getConfigApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.config)
      }).catch(err => console.warn('Config save error:', err));
    } catch (e) {}
  }

  async loadState() {
    let loadedConfig = {};
    
    // Load from the local backend API first because OBS browser sources use isolated localStorage.
    try {
      const res = await fetch(this.getConfigApiUrl(), { cache: 'no-store' });
      if (res.ok) {
        const backendConfig = await res.json();
        if (Object.keys(backendConfig).length > 0) {
          loadedConfig = backendConfig;
        }
      }
    } catch (e) {
      console.warn('Failed to load from API', e);
    }

    let fellBackToLocal = false;
    if (Object.keys(loadedConfig).length === 0) {
      try {
        const saved = localStorage.getItem(this.storageKey);
        if (saved) {
          loadedConfig = JSON.parse(saved);
          fellBackToLocal = true;
        }
      } catch (e) {}
    }

    if (Object.keys(loadedConfig).length > 0) {
      this.config = { ...this.config, ...loadedConfig };
    }
    
    // If we loaded from legacy localStorage, sync it up to the API immediately
    if (fellBackToLocal) {
      this.notifyConfigChange();
    }
  }

  updateChalertUI() {
    if (!this.config.chalert) return;
    const c = this.config.chalert;

    const swEn = document.getElementById('switch-chalert-enable');
    if (swEn) swEn.checked = c.enabled !== false;

    const selPos = document.getElementById('select-chalert-position');
    if (selPos && c.position) selPos.value = c.position;

    const selTheme = document.getElementById('select-chalert-theme');
    if (selTheme && c.theme) selTheme.value = c.theme;

    const swIdle = document.getElementById('switch-chalert-show-idle');
    if (swIdle) swIdle.checked = c.showIdlePill !== false;

    const inpIdle = document.getElementById('input-chalert-idle-text');
    if (inpIdle && c.idleText) inpIdle.value = c.idleText;

    const swChat = document.getElementById('switch-chalert-enable-chat');
    if (swChat) swChat.checked = c.enableChat !== false;

    const rngChatDur = document.getElementById('range-chalert-chat-duration');
    const valChatDur = document.getElementById('val-chalert-chat-duration');
    if (rngChatDur) rngChatDur.value = c.chatDisplayMs || 4500;
    if (valChatDur) valChatDur.innerText = `${((c.chatDisplayMs || 4500) / 1000).toFixed(1)}s`;

    const rngVol = document.getElementById('range-chalert-volume');
    const valVol = document.getElementById('val-chalert-volume');
    const volPercent = Math.round((typeof c.soundVolume === 'number' ? c.soundVolume : 0.8) * 100);
    if (rngVol) rngVol.value = volPercent;
    if (valVol) valVol.innerText = `${volPercent}%`;

    if (this.dashboardChalertWidget) {
      this.dashboardChalertWidget.applyConfig(c);
    }
  }

  broadcastChalertConfig() {
    if (!this.config.chalert) return;
    const payload = {
      type: 'CHALERT_CONFIG_UPDATE',
      config: this.config.chalert,
      timestamp: Date.now()
    };

    if (this.chalertBroadcastChannel) {
      try {
        this.chalertBroadcastChannel.postMessage(payload);
      } catch (e) {}
    }

    try {
      localStorage.setItem('zover_chalert_config', JSON.stringify(payload));
    } catch (e) {}

    if (this.dashboardChalertWidget) {
      this.dashboardChalertWidget.applyConfig(this.config.chalert);
    }
  }

  triggerChalertSimulation(type) {
    if (type === 'chat') {
      const chatData = {
        id: `sim_chat_${Date.now()}`,
        platform: 'tiktok',
        username: 'PenontonSetia',
        message: 'Stream hari ini keren banget, semangat terus ya!',
        avatar: 'logo_platform/tiktok.jpg',
        isTest: true
      };
      this.handleIncomingChat(chatData, false);
    } else if (type === 'gift') {
      const alertData = {
        id: `sim_gift_${Date.now()}`,
        type: 'tiktok_gift',
        platform: 'tiktok',
        user: 'SultanGanteng',
        gift: 'Kopi Hangat',
        count: 5,
        avatar: 'logo_platform/tiktok.jpg',
        comment: 'Semangat live-nya, nih buat ngopi santai!'
      };
      this.handleIncomingAlert(alertData, false);
    } else if (type === 'donation') {
      const alertData = {
        id: `sim_sub_${Date.now()}`,
        type: 'kick_sub',
        platform: 'kick',
        user: 'Budi_Saweria',
        gift: 'Saweria Rp 50.000',
        count: 1,
        avatar: 'logo_platform/kick.png',
        comment: 'Request main ranked dong!'
      };
      this.handleIncomingAlert(alertData, false);
    } else if (type === 'follow') {
      const alertData = {
        id: `sim_fol_${Date.now()}`,
        type: 'tiktok_follow',
        platform: 'tiktok',
        user: 'Kickers_Pro',
        avatar: 'logo_platform/tiktok.jpg'
      };
      this.handleIncomingAlert(alertData, false);
    } else if (type === 'like') {
      const alertData = {
        id: `sim_like_${Date.now()}`,
        type: 'tiktok_like',
        platform: 'tiktok',
        user: 'TapTapSquad',
        count: 100,
        avatar: 'logo_platform/tiktok.jpg'
      };
      this.handleIncomingAlert(alertData, false);
    }

    this.logActivity(`[Chalert Sim] Mengirim uji coba: ${type.toUpperCase()}`, 'info');
  }

  getUpdateApiBaseUrl() {
    if (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null' && !window.location.origin.startsWith('file:')) {
      return window.location.origin;
    }
    return 'http://127.0.0.1:8765';
  }

  initAutoUpdater() {
    if (this.isOverlayMode || this._updaterInitialized || typeof fetch !== 'function') {
      return;
    }
    this._updaterInitialized = true;
    this._updateDismissedThisSession = false;
    this._latestUpdateInfo = null;
    this._updateSkipStorageKey = 'zover_skipped_update_version';

    const banner = document.getElementById('update-banner');
    const btnNow = document.getElementById('btn-update-now');
    const btnLater = document.getElementById('btn-update-later');
    const btnSkip = document.getElementById('btn-update-skip');
    const statusEl = document.getElementById('update-banner-status');

    if (btnLater) {
      btnLater.addEventListener('click', () => {
        this._updateDismissedThisSession = true;
        if (banner) banner.hidden = true;
      });
    }

    if (btnSkip) {
      btnSkip.addEventListener('click', () => {
        const ver = this._latestUpdateInfo && this._latestUpdateInfo.latest_version;
        if (ver) {
          try {
            localStorage.setItem(this._updateSkipStorageKey, ver);
          } catch (_) {}
        }
        this._updateDismissedThisSession = true;
        if (banner) banner.hidden = true;
      });
    }

    if (btnNow) {
      btnNow.addEventListener('click', async () => {
        const info = this._latestUpdateInfo;
        if (!info) return;

        if (!info.installer_url) {
          if (info.release_url && typeof window !== 'undefined' && typeof window.open === 'function') {
            window.open(info.release_url, '_blank', 'noopener,noreferrer');
          }
          return;
        }

        btnNow.disabled = true;
        if (btnLater) btnLater.disabled = true;
        if (btnSkip) btnSkip.disabled = true;
        if (statusEl) {
          statusEl.classList.remove('is-error');
          statusEl.textContent = 'Mengunduh installer pembaruan...';
        }

        try {
          const res = await fetch(`${this.getUpdateApiBaseUrl()}/api/update/install`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              installer_url: info.installer_url,
              installer_name: info.installer_name || ''
            })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
          }
          if (statusEl) {
            statusEl.classList.remove('is-error');
            statusEl.textContent = data.message || 'Installer siap. ZoVer akan ditutup sebentar untuk melanjutkan pembaruan.';
          }
        } catch (err) {
          if (statusEl) {
            statusEl.classList.add('is-error');
            statusEl.textContent = `Gagal mengunduh update: ${err.message}`;
          }
          btnNow.disabled = false;
          if (btnLater) btnLater.disabled = false;
          if (btnSkip) btnSkip.disabled = false;
        }
      });
    }

    this.checkForUpdates(false);
    setInterval(() => this.checkForUpdates(false), 6 * 60 * 60 * 1000);
  }

  async checkForUpdates(force = false) {
    if (this.isOverlayMode || typeof fetch !== 'function') return null;

    try {
      const qs = force ? '?force=1' : '';
      const res = await fetch(`${this.getUpdateApiBaseUrl()}/api/update/check${qs}`, { cache: 'no-store' });
      if (!res.ok) return null;

      const info = await res.json();
      this._latestUpdateInfo = info;

      const brandVer = document.getElementById('app-brand-version');
      if (brandVer && info.current_version) {
        brandVer.textContent = `v${info.current_version}`;
      }

      let skippedVersion = '';
      try {
        skippedVersion = localStorage.getItem(this._updateSkipStorageKey || 'zover_skipped_update_version') || '';
      } catch (_) {}

      const banner = document.getElementById('update-banner');
      const titleEl = document.getElementById('update-banner-title');
      const statusEl = document.getElementById('update-banner-status');
      const changelogEl = document.getElementById('btn-update-changelog');
      const btnNow = document.getElementById('btn-update-now');

      if (!this._updateDismissedThisSession && shouldShowUpdateBanner(info, skippedVersion)) {
        if (titleEl) {
          titleEl.textContent = `ZoVer v${info.latest_version} tersedia`;
        }
        if (statusEl) {
          statusEl.classList.remove('is-error');
          statusEl.textContent = `Versi terpasang v${info.current_version}`;
        }
        if (changelogEl && info.release_url) {
          changelogEl.href = info.release_url;
        }
        if (btnNow) {
          btnNow.textContent = info.installer_url ? 'Update' : 'Unduh Rilis';
        }
        if (banner) banner.hidden = false;
      } else if (banner) {
        banner.hidden = true;
      }

      return info;
    } catch (_) {
      return null;
    }
  }
}

function initApp() {
  if (window.app) return;

  // Prompts user to start local server whenever page is loaded over direct file URI
  if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') {
    let warningEl = document.getElementById('file-protocol-warning');
    if (!warningEl && document.body) {
      warningEl = document.createElement('div');
      warningEl.id = 'file-protocol-warning';
      warningEl.style.cssText = 'position:fixed; top:0; left:0; right:0; z-index:999999; background:#dc2626; color:#ffffff; padding:10px 16px; text-align:center; font-family:"Geist", -apple-system, sans-serif; font-size:13px; font-weight:600; box-shadow:0 4px 12px rgba(0,0,0,0.5);';
      warningEl.innerHTML = 'Aplikasi dibuka via file://. Jalankan ZoVer.exe lalu buka <a href="http://127.0.0.1:8765" style="color:#ffffff; text-decoration:underline; font-weight:700;">http://127.0.0.1:8765</a>';
      document.body.prepend(warningEl);
    } else if (warningEl) {
      warningEl.style.display = 'block';
    }
  }

  const urlParams = new URLSearchParams(window.location.search || '');
  const path = (window.location.pathname || '').toLowerCase();
  const isChalertOverlay = path.endsWith('overlay_chalert.html') || urlParams.get('mode') === 'chalert';
  const isChatOverlay = path.endsWith('overlay_chat.html') || urlParams.get('mode') === 'overlay';
  const isOverlayMode = isChalertOverlay || isChatOverlay;

  if (isOverlayMode && document.body) {
    document.body.classList.add('mode-overlay');
    if (isChalertOverlay) {
      document.body.classList.add('mode-chalert-overlay');
    }
  }

  // Initialize Application Instance
  window.app = new Application(isOverlayMode, isChalertOverlay);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
}

// Lifecycle Guard: Putus koneksi socket & stop TTS saat window/OBS di-refresh atau ditutup
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    try {
      if (window.app) {
        if (window.app.kick && typeof window.app.kick.disconnect === 'function') {
          window.app.kick.disconnect();
        }
        if (window.app.youtube && typeof window.app.youtube.disconnect === 'function') {
          window.app.youtube.disconnect();
        }
        if (window.app.tiktok && typeof window.app.tiktok.disconnect === 'function') {
          window.app.tiktok.disconnect();
        }
        if (window.app.tikfinity && typeof window.app.tikfinity.disconnect === 'function') {
          window.app.tikfinity.disconnect();
        }
        if (window.app.tts && typeof window.app.tts.stop === 'function') {
          window.app.tts.stop();
        }
        if (typeof window.app.stopStatsReporting === 'function') {
          window.app.stopStatsReporting();
        }
        if (typeof window.app.stopDockStatePolling === 'function') {
          window.app.stopDockStatePolling();
        }
        if (typeof window.app.closeStatsSessionOnExit === 'function') {
          window.app.closeStatsSessionOnExit();
        }
      }
    } catch (_) {}
  });
}
