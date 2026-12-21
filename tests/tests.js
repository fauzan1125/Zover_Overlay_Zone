/**
 * ZoVer Unit & Integration Test Suite
 * Tests every component and logic branch across all client-side files:
 * - tts.js (MbakGoogleTTS)
 * - overlay.js (OverlayRenderer)
 * - viewcount.js (ViewCountMonitor)
 * - connectors/kick.js (KickConnector)
 * - connectors/tikfinity.js (TikFinityConnector)
 * - connectors/tiktok.js (TikTokConnector)
 * - connectors/youtube.js (YouTubeConnector)
 * - alerts.js (AlertOverlayManager)
 * - app.js (Application State & Cross-Window Sync)
 */

(function (root) {
  const runner = {
    total: 0,
    passed: 0,
    failed: 0,
    results: [],

    assert(testName, condition, details = '') {
      this.total++;
      if (condition) {
        this.passed++;
        this.results.push({ name: testName, status: 'pass' });
        console.log(`%c[PASS] ${testName}`, 'color: #10b981');
      } else {
        this.failed++;
        this.results.push({ name: testName, status: 'fail', details });
        console.error(`[FAIL] ${testName}`, details);
      }
    },

    assertEqual(testName, actual, expected) {
      const match = JSON.stringify(actual) === JSON.stringify(expected);
      this.assert(testName, match, `Expected: ${JSON.stringify(expected)} | Received: ${JSON.stringify(actual)}`);
    }
  };

  root.TestRunner = runner;

  // =========================================================================
  // SUITE 1: TTS Logic (tts.js - MbakGoogleTTS)
  // =========================================================================
  function runTtsTests() {
    console.group('--- 1. MbakGoogleTTS Tests ---');
    const tts = new MbakGoogleTTS();

    // 1.1 sanitizeForSpeech
    runner.assertEqual(
      'TTS: Sanitize run of @@@@ into single space (not mention)',
      tts.sanitizeForSpeech('Halo @@@@ kawan'),
      'Halo kawan'
    );

    runner.assertEqual(
      'TTS: Retain valid mention @budi',
      tts.sanitizeForSpeech('Halo @budi apa kabar?'),
      'Halo @budi apa kabar?'
    );

    runner.assertEqual(
      'TTS: Collapse duplicate exclamation / question marks',
      tts.sanitizeForSpeech('Keren banget nih!!!!!!???'),
      'Keren banget nih'
    );

    runner.assertEqual(
      'TTS: Clean multiple spaces and whitespace',
      tts.sanitizeForSpeech('  tes   spasi   banyak  '),
      'tes spasi banyak'
    );

    // 1.2 Blacklist Filtering
    tts.updateConfig({
      blacklistedWords: ['toxic', 'kasar'],
      ignoredPrefixes: ['!', '/']
    });

    tts.queue = [];
    tts.isPlaying = false;

    tts.speakMessage({ platform: 'youtube', username: 'User1', message: '!drop command' });
    runner.assertEqual('TTS: Ignore command prefixes (!)', tts.queue.length, 0);

    tts.speakMessage({ platform: 'youtube', username: 'User1', message: 'Kamu sangat toxic sekali' });
    runner.assertEqual('TTS: Blacklist filter ignores toxic message', tts.queue.length, 0);

    // 1.3 Platform Disable Filter
    tts.updateConfig({
      platforms: { kick: false, youtube: true }
    });
    tts.speakMessage({ platform: 'kick', username: 'KickGuy', message: 'Halo dari Kick' });
    runner.assertEqual('TTS: Disable platform filter suppresses kick', tts.queue.length, 0);

    // 1.4 URL Replacement
    tts.updateConfig({
      platforms: { youtube: true },
      template: '{user} berkata {message}'
    });
    const origPlayNext = tts.playNext;
    tts.playNext = function () {}; // Stub to prevent shifting from queue
    tts.queue = [];
    tts.speakMessage({ platform: 'youtube', username: 'Andi', message: 'Kunjungi https://example.com/test dong' });
    runner.assert(
      'TTS: URL replaced with readable phrase "sebuah tautan"',
      tts.queue.length > 0 && tts.queue[0].includes('sebuah tautan')
    );
    tts.playNext = origPlayNext;

    // 1.5 Template Multiple Substitution Check
    tts.queue = [];
    tts.template = '{user} dari {platform} menyapa {user}: {message}';
    const origPlayNext2 = tts.playNext;
    tts.playNext = function () {};
    tts.speakMessage({ platform: 'youtube', username: 'Budi', message: 'Semangat' });
    const formatted = tts.queue[0] || '';
    tts.playNext = origPlayNext2;
    // Check if second {user} was replaced or remained unparsed (detecting single-replace bug)
    runner.assert(
      'TTS: Multiple occurrences of {user} in template replaced properly',
      !formatted.includes('{user}'),
      `Formatted result was: "${formatted}"`
    );

    // 1.6 Event UUID Deduplication (ZoVer v3.0 Specification)
    runner.assert('TTS: Has isDuplicateEvent method', typeof tts.isDuplicateEvent === 'function');
    const testUUID = 'test-uuid-' + Date.now();
    runner.assertEqual('TTS: First encounter of UUID is not duplicate', tts.isDuplicateEvent(testUUID), false);
    runner.assertEqual('TTS: Second encounter of same UUID is detected as duplicate', tts.isDuplicateEvent(testUUID), true);

    tts.queue = [];
    const origPlayNext3 = tts.playNext;
    tts.playNext = function () {};
    const dupEvent = { id: 'evt-dup-12345', platform: 'youtube', username: 'Citra', message: 'Halo dunia' };
    tts.speakMessage(dupEvent);
    runner.assertEqual('TTS: Initial message with ID enqueued', tts.queue.length, 1);
    tts.speakMessage(dupEvent);
    runner.assertEqual('TTS: Duplicate event with same ID within retention rejected', tts.queue.length, 1);
    tts.playNext = origPlayNext3;

    // 1.7 Deterministic FIFO Queue & Stop Teardown
    tts.queue = [];
    tts.isPlaying = true; // Simulate active playback lock
    tts.speakMessage({ id: 'evt-fifo-1', platform: 'youtube', username: 'Doni', message: 'Antrean satu' });
    tts.speakMessage({ id: 'evt-fifo-2', platform: 'youtube', username: 'Eka', message: 'Antrean dua' });
    runner.assertEqual('TTS: Serial queuing respects isPlaying lock', tts.queue.length, 2);
    tts.stop();
    runner.assertEqual('TTS: stop() empties queue and releases playback lock', tts.queue.length, 0);
    runner.assertEqual('TTS: isPlaying reset to false after stop()', tts.isPlaying, false);

    // 1.8 Cross-instance TTS lock persists across busy queue delays (>30s) and matches content fingerprint across distinct IDs
    localStorage.clear();
    const ttsA = new MbakGoogleTTS();
    const ttsB = new MbakGoogleTTS();
    ttsA.playNext = function () {};
    ttsB.playNext = function () {};
    ttsA.speakMessage({ id: 'msg-win-a', platform: 'tiktok', username: 'Rina', message: 'Halo saat lagi rame banget' });
    // Simulate 30 seconds of queue delay before second window/instance processes the same comment with a different ID
    const fpLockKey = Array.from(Object.keys(localStorage._data || {})).find(k => k.startsWith('zover_tts_lock_'));
    if (fpLockKey) {
      localStorage.setItem(fpLockKey, String(Date.now() - 30000));
    }
    ttsB.speakMessage({ id: 'msg-win-b', platform: 'tiktok', username: 'Rina', message: 'Halo saat lagi rame banget' });
    runner.assertEqual('TTS: Second instance blocked from speaking same comment even after 30s queue delay with different ID', ttsB.queue.length, 0);

    // 1.9 Watchdog force-finish cancels speechSynthesis to prevent overlapping voice
    let cancelCalledOnWatchdog = false;
    const ttsWatch = new MbakGoogleTTS();
    ttsWatch.selectedVoice = { name: 'Google Bahasa Indonesia', lang: 'id-ID' };
    ttsWatch.synth = {
      speaking: false,
      speak() {},
      cancel() { cancelCalledOnWatchdog = true; }
    };
    const origSetTimeout = global.setTimeout;
    let capturedWatchdogCb = null;
    global.setTimeout = (cb, ms) => {
      if (ms >= 10000 && !capturedWatchdogCb) {
        capturedWatchdogCb = cb;
        return 999;
      }
      return origSetTimeout(cb, ms);
    };
    ttsWatch.speakWithSpeechSynthesis('Kalimat uji watchdog macet');
    global.setTimeout = origSetTimeout;
    if (capturedWatchdogCb) capturedWatchdogCb();
    runner.assert('TTS: Watchdog force-finish calls synth.cancel() to prevent overlapping speech', cancelCalledOnWatchdog);
    ttsWatch.stop();

    // 1.10 Repeated isTest simulation clicks with identical text but new IDs are not blocked by 60s fingerprint lock
    const ttsSim = new MbakGoogleTTS();
    ttsSim.playNext = () => {};
    ttsSim.speakMessage({ id: 'sim_1', platform: 'kick', username: 'KickGamer', message: 'GGWP Bang!', isTest: true });
    ttsSim.speakMessage({ id: 'sim_2', platform: 'kick', username: 'KickGamer', message: 'GGWP Bang!', isTest: true });
    runner.assertEqual('TTS: Repeated isTest simulation clicks with new IDs are both enqueued', ttsSim.queue.length, 2);
    ttsSim.stop();

    // 1.11 Server-side atomic claim rejection aborts duplicate playback before calling online TTS
    const ttsClaim = new MbakGoogleTTS();
    let onlineAudioCalls = 0;
    ttsClaim.selectedVoice = null;
    ttsClaim.shouldUseServerClaim = () => true;
    ttsClaim.claimServerAudio = () => ({
      then(cb) { cb(false); }
    });
    ttsClaim.speakWithOnlineAudio = () => { onlineAudioCalls++; };
    ttsClaim.speakMessage({ id: 'claim_dup_1', platform: 'tiktok', username: 'lazuri', message: 'oke' });
    runner.assertEqual('TTS: Server claim rejection prevents duplicate online TTS request', onlineAudioCalls, 0);
    runner.assertEqual('TTS: Server claim rejection resets isPlaying lock', ttsClaim.isPlaying, false);
    ttsClaim.stop();

    // 1.12 Stale messages older than 30 seconds are not spoken (prevents replay pile-up)
    const ttsAge = new MbakGoogleTTS();
    ttsAge.playNext = () => {};
    ttsAge.speakMessage({
      id: 'stale_msg_1',
      platform: 'tiktok',
      username: 'PenontonLama',
      message: 'pesan dua menit lalu',
      timestamp: Date.now() - 35000
    });
    runner.assertEqual('TTS: Stale message older than 30s is skipped', ttsAge.queue.length, 0);
    ttsAge.speakMessage({
      id: 'fresh_msg_1',
      platform: 'tiktok',
      username: 'PenontonBaru',
      message: 'pesan baru masuk',
      timestamp: Date.now() - 5000
    });
    runner.assertEqual('TTS: Fresh message within 30s is enqueued', ttsAge.queue.length, 1);
    ttsAge.stop();

    tts.stop();
    console.groupEnd();
  }

  // =========================================================================
  // SUITE 2: Overlay Renderer (overlay.js - OverlayRenderer)
  // =========================================================================
  function runOverlayTests() {
    console.group('--- 2. OverlayRenderer Tests ---');
    const container = document.createElement('ul');
    container.className = 'chat-stream-list';
    document.body.appendChild(container);

    const renderer = new OverlayRenderer(container);
    renderer.updateConfig({
      theme: 'theme-gamer-neon',
      fontSize: 18,
      maxMessages: 3,
      showBadges: true,
      showAvatars: true,
      hideDuration: 0 // Keep in DOM for tests
    });

    // 2.1 CSS / Styles Application
    runner.assert('Overlay: Wrapper applied active theme class', document.body.classList.contains('theme-gamer-neon'));
    runner.assertEqual(
      'Overlay: CSS variable font-size matches configuration',
      document.documentElement.style.getPropertyValue('--overlay-font-size'),
      '18px'
    );

    // 2.2 Color Sanitization
    runner.assertEqual('Overlay: Valid 6-digit hex color accepted', renderer.sanitizeColor('#53FC18'), '#53FC18');
    runner.assertEqual('Overlay: Valid 3-digit hex color accepted', renderer.sanitizeColor('#fff'), '#fff');
    runner.assertEqual('Overlay: Malicious CSS injection string rejected', renderer.sanitizeColor('red; background:url(x);'), '');
    runner.assertEqual('Overlay: JavaScript pseudo-protocol rejected', renderer.sanitizeColor('javascript:alert(1)'), '');

    // 2.3 HTML Escaping & XSS Protection in Usernames & Messages
    const maliciousChat = {
      id: 'test-xss-1',
      platform: 'youtube',
      username: 'Hacker<script>alert(1)</script>',
      userColor: '#ff0000',
      message: 'Hello <img src="x" onerror="alert(2)"> & "quotes"',
      avatar: 'https://example.com/avatar.png'
    };

    renderer.addMessage(maliciousChat);
    const renderedCard = container.querySelector('#msg-test-xss-1');
    runner.assert('Overlay: Chat card DOM element created', !!renderedCard);

    // Verify script tag is not executed and escaped
    const textNodeHtml = renderedCard.querySelector('.chat-text')?.innerHTML || '';
    runner.assert('Overlay: Script / img tags in message are escaped', !textNodeHtml.includes('<img src="x"') && textNodeHtml.includes('&lt;img'));

    // Check attribute injection on alt attribute
    const avatarImg = renderedCard.querySelector('.chat-avatar');
    runner.assert(
      'Overlay: Avatar alt tag escapes malicious username',
      avatarImg && !avatarImg.outerHTML.includes('<script>')
    );

    // 2.4 Max Messages (FIFO Trimming)
    renderer.addMessage({ id: 'msg-2', platform: 'kick', username: 'User2', message: 'P2' });
    renderer.addMessage({ id: 'msg-3', platform: 'tiktok', username: 'User3', message: 'P3' });
    renderer.addMessage({ id: 'msg-4', platform: 'youtube', username: 'User4', message: 'P4' });

    runner.assertEqual(
      'Overlay: Active messages strictly clamped to maxMessages (3)',
      container.querySelectorAll('.chat-card').length,
      3
    );
    runner.assert('Overlay: Oldest message msg-test-xss-1 was evicted', !container.querySelector('#msg-test-xss-1'));

    // 2.5 Clear
    renderer.clear();
    runner.assertEqual('Overlay: Clear removes all cards', container.children.length, 0);

    container.remove();
    console.groupEnd();
  }

  // =========================================================================
  // SUITE 3: ViewCount Monitor (viewcount.js - ViewCountMonitor)
  // =========================================================================
  function runViewCountTests() {
    console.group('--- 3. ViewCountMonitor Tests ---');
    const bar = document.createElement('div');
    bar.id = 'viewcount-bar';
    document.body.appendChild(bar);

    const monitor = new ViewCountMonitor();
    monitor.enabled = true;
    monitor.platforms = { kick: true, youtube: true, tiktok: true };

    // 3.1 YouTube ID Extraction across diverse formats
    const singleRaw = 'QWZXv51H918';
    runner.assertEqual('ViewCount: Parse raw 11-char ID', monitor.parseYtIds(singleRaw), ['QWZXv51H918']);

    const standardUrl = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    runner.assertEqual('ViewCount: Parse standard watch URL', monitor.parseYtIds(standardUrl), ['dQw4w9WgXcQ']);

    const liveShareUrl = 'https://www.youtube.com/live/QWZXv51H918?si=3tD17Y_a0xBGmO7Q';
    runner.assertEqual('ViewCount: Parse /live/ URL with query param', monitor.parseYtIds(liveShareUrl), ['QWZXv51H918']);

    const multiInput = 'https://youtu.be/vid11111111, https://www.youtube.com/shorts/vid22222222; vid33333333';
    const parsedMulti = monitor.parseYtIds(multiInput);
    runner.assertEqual(
      'ViewCount: Parse multi-live tokens (comma, semicolon, spaces)',
      parsedMulti,
      ['vid11111111', 'vid22222222', 'vid33333333']
    );

    // 3.2 Number Regex Extraction
    const htmlKick = '{"viewers":42,"other":123}';
    const kickCount = monitor.extractNumber(htmlKick, [/"viewer_count"\s*:\s*(\d+)/, /"viewers"\s*:\s*(\d+)/]);
    runner.assertEqual('ViewCount: Extract viewer count from JSON/HTML string', kickCount, 42);

    const htmlYt = '<span class="view-count">"viewCount":"1250"</span>';
    const ytCount = monitor.extractNumber(htmlYt, [/"viewCount"\s*:\s*"(\d+)"/]);
    runner.assertEqual('ViewCount: Extract YouTube viewCount with quotes', ytCount, 1250);

    // 3.3 TikTok Count Set and Render
    monitor.setTikTokCount(88);
    runner.assertEqual('ViewCount: setTikTokCount updates state', monitor.counts.tiktok, 88);

    // 3.4 DOM Rendering
    monitor.render();
    runner.assert('ViewCount: Bar element is visible (display flex)', bar.style.display === 'flex');
    const items = bar.querySelectorAll('.viewcount-item');
    runner.assertEqual('ViewCount: Renders 3 platform pill items', items.length, 3);

    // 3.5 Disabled ViewCount
    monitor.updateConfig({ enabled: false });
    runner.assertEqual('ViewCount: Disabled state hides bar element', bar.style.display, 'none');

    // 3.6 Localized number parsing & YouTube concurrent viewers (no total-views fallback)
    runner.assertEqual(
      'ViewCount: parseLocalizedNumber handles rb suffix (1,2 rb)',
      typeof monitor.parseLocalizedNumber === 'function' ? monitor.parseLocalizedNumber('1,2 rb') : null,
      1200
    );
    runner.assertEqual(
      'ViewCount: parseLocalizedNumber handles jt suffix (1.5 jt)',
      typeof monitor.parseLocalizedNumber === 'function' ? monitor.parseLocalizedNumber('1.5 jt') : null,
      1500000
    );
    const liveYtHtml = '{"viewCount":{"simpleText":"1,5 rb penonton"}}';
    runner.assertEqual(
      'ViewCount: extractYouTubeConcurrentViewers parses Indonesian rb penonton',
      typeof monitor.extractYouTubeConcurrentViewers === 'function' ? monitor.extractYouTubeConcurrentViewers(liveYtHtml) : null,
      1500
    );
    const endedYtHtml = '{"viewCount":"120","simpleText":"120 views"}';
    runner.assertEqual(
      'ViewCount: extractYouTubeConcurrentViewers does NOT fallback to total views',
      typeof monitor.extractYouTubeConcurrentViewers === 'function' ? monitor.extractYouTubeConcurrentViewers(endedYtHtml) : 'MISSING',
      null
    );

    // 3.7 YouTube updated_metadata & /watch runs format
    const liveMetaJson = JSON.stringify({
      actions: [{
        updateViewershipAction: {
          viewCount: {
            videoViewCountRenderer: {
              viewCount: { simpleText: '42 watching now' },
              isLive: true,
              originalViewCount: '42'
            }
          }
        }
      }],
      continuation: { timedContinuationData: { timeoutMs: 5000 } }
    });
    const liveMetaRes = typeof monitor.extractYouTubeUpdatedMetadata === 'function'
      ? monitor.extractYouTubeUpdatedMetadata(liveMetaJson)
      : { found: false, isLive: false, count: null, timeoutMs: null };
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata live found', liveMetaRes.found, true);
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata live isLive', liveMetaRes.isLive, true);
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata live count', liveMetaRes.count, 42);
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata live timeoutMs', liveMetaRes.timeoutMs, 5000);

    const liveRunsMetaJson = JSON.stringify({
      actions: [{
        updateViewershipAction: {
          viewCount: {
            videoViewCountRenderer: {
              viewCount: { runs: [{ text: '1,2 rb' }, { text: ' penonton' }] },
              isLive: true
            }
          }
        }
      }]
    });
    const liveRunsMetaRes = typeof monitor.extractYouTubeUpdatedMetadata === 'function'
      ? monitor.extractYouTubeUpdatedMetadata(liveRunsMetaJson)
      : { found: false, isLive: false, count: null, timeoutMs: null };
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata runs found', liveRunsMetaRes.found, true);
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata runs isLive', liveRunsMetaRes.isLive, true);
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata runs count (1,2 rb)', liveRunsMetaRes.count, 1200);

    const endedMetaJson = JSON.stringify({
      actions: [{
        updateViewershipAction: {
          viewCount: {
            videoViewCountRenderer: {
              viewCount: { simpleText: '120 views' },
              originalViewCount: '120'
            }
          }
        }
      }],
      continuation: { timedContinuationData: { timeoutMs: 60000 } }
    });
    const endedMetaRes = typeof monitor.extractYouTubeUpdatedMetadata === 'function'
      ? monitor.extractYouTubeUpdatedMetadata(endedMetaJson)
      : { found: false, isLive: false, count: 'MISSING', timeoutMs: null };
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata ended found', endedMetaRes.found, true);
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata ended isLive false', endedMetaRes.isLive, false);
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata ended count null', endedMetaRes.count, null);
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata ended timeoutMs', endedMetaRes.timeoutMs, 60000);

    const watchRunsSingleHtml = '{"videoViewCountRenderer":{"viewCount":{"runs":[{"text":"1 watching now"}]},"isLive":true,"originalViewCount":"1"}}';
    runner.assertEqual(
      'ViewCount: extractYouTubeConcurrentViewers parses watch runs single-run format',
      monitor.extractYouTubeConcurrentViewers(watchRunsSingleHtml),
      1
    );

    const watchRunsSplitHtml = '{"videoViewCountRenderer":{"viewCount":{"runs":[{"text":"2,5 rb"},{"text":" penonton"}]}}}';
    runner.assertEqual(
      'ViewCount: extractYouTubeConcurrentViewers parses watch runs split-run Indonesian format',
      monitor.extractYouTubeConcurrentViewers(watchRunsSplitHtml),
      2500
    );

    const endedRendererHtml = '{"videoViewCountRenderer":{"viewCount":{"simpleText":"120 views"},"originalViewCount":"120"}}';
    runner.assertEqual(
      'ViewCount: extractYouTubeConcurrentViewers ignores ended videoViewCountRenderer without isLive',
      monitor.extractYouTubeConcurrentViewers(endedRendererHtml),
      null
    );

    const invalidMetaRes = typeof monitor.extractYouTubeUpdatedMetadata === 'function'
      ? monitor.extractYouTubeUpdatedMetadata('{not-valid-json')
      : { found: 'MISSING', count: 'MISSING' };
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata invalid JSON found false', invalidMetaRes.found, false);
    runner.assertEqual('ViewCount: extractYouTubeUpdatedMetadata invalid JSON count null', invalidMetaRes.count, null);

    // 3.8 YouTube concurrent viewer provenance (Central Dock Fase 1)
    runner.assert('ViewCount: Has ytConcurrentProven boolean flag', typeof monitor.ytConcurrentProven === 'boolean');
    runner.assert('ViewCount: Has getYouTubeStats method', typeof monitor.getYouTubeStats === 'function');
    runner.assert('ViewCount: Has extractYouTubeViewersWithProvenance method', typeof monitor.extractYouTubeViewersWithProvenance === 'function');

    if (typeof monitor.extractYouTubeViewersWithProvenance === 'function') {
      const provenWatching = monitor.extractYouTubeViewersWithProvenance('{"viewCount":{"simpleText":"87 watching now"}}');
      runner.assertEqual('ViewCount Provenance: watching pattern sets concurrentProven true', provenWatching.concurrentProven, true);
      runner.assertEqual('ViewCount Provenance: watching pattern extracts viewers count', provenWatching.viewers, 87);

      const provenPenonton = monitor.extractYouTubeViewersWithProvenance('{"viewCount":{"simpleText":"1,4 rb penonton"}}');
      runner.assertEqual('ViewCount Provenance: penonton pattern sets concurrentProven true', provenPenonton.concurrentProven, true);
      runner.assertEqual('ViewCount Provenance: penonton pattern extracts viewers count', provenPenonton.viewers, 1400);

      const plainTotalViews = monitor.extractYouTubeViewersWithProvenance('{"viewCount":"1250","simpleText":"1,250 views"}');
      runner.assertEqual('ViewCount Provenance: plain viewCount fallback sets concurrentProven false', plainTotalViews.concurrentProven, false);
      runner.assertEqual('ViewCount Provenance: plain viewCount fallback yields viewers null', plainTotalViews.viewers, null);

      const liveRendererOnlyWithoutWatching = monitor.extractYouTubeViewersWithProvenance('{"videoViewCountRenderer":{"viewCount":{"simpleText":"1250 views"},"originalViewCount":"1250"}}');
      runner.assertEqual('ViewCount Provenance: renderer without watching/penonton/isLive yields concurrentProven false', liveRendererOnlyWithoutWatching.concurrentProven, false);
      runner.assertEqual('ViewCount Provenance: renderer without watching/penonton/isLive yields viewers null', liveRendererOnlyWithoutWatching.viewers, null);
    }

    if (typeof monitor.getYouTubeStats === 'function') {
      monitor.counts.youtube = 1250;
      monitor.ytConcurrentProven = false;
      monitor.ytViewersUpdatedAt = 1766050000;
      const unprovenStats = monitor.getYouTubeStats();
      runner.assertEqual('ViewCount Provenance: getYouTubeStats returns viewers null when unproven', unprovenStats.viewers, null);
      runner.assertEqual('ViewCount Provenance: getYouTubeStats preserves source viewers_updated_at', unprovenStats.viewers_updated_at, 1766050000);

      monitor.counts.youtube = 42;
      monitor.ytConcurrentProven = true;
      const provenStats = monitor.getYouTubeStats();
      runner.assertEqual('ViewCount Provenance: getYouTubeStats returns numeric viewers when proven', provenStats.viewers, 42);
    }

    bar.remove();
    console.groupEnd();
  }

  // =========================================================================
  // SUITE 4: Kick Connector (kick.js - KickConnector)
  // =========================================================================
  function runKickTests() {
    console.group('--- 4. KickConnector Tests ---');
    let receivedMsg = null;
    let receivedAlert = null;
    let receivedStatus = null;

    const connector = new KickConnector(
      (msg) => { receivedMsg = msg; },
      (st) => { receivedStatus = st; },
      (alt) => { receivedAlert = alt; }
    );

    // 4.1 Chat Message Event Parsing
    const sampleChatEvent = {
      event: 'App\\Events\\ChatMessageEvent',
      data: JSON.stringify({
        id: 'kick-msg-123',
        content: 'GGWP Bang mantap siarannya!',
        sender: {
          username: 'GamerSultan',
          identity: { color: '#53FC18', badges: [{ type: 'subscriber' }] },
          profile_pic: 'https://kick.com/avatar.jpg'
        }
      })
    };

    connector.handlePusherEvent(sampleChatEvent);
    runner.assert('Kick: Chat event routed to onMessage callback', !!receivedMsg);
    runner.assertEqual('Kick: Sender username parsed correctly', receivedMsg?.username, 'GamerSultan');
    runner.assertEqual('Kick: Message content parsed correctly', receivedMsg?.message, 'GGWP Bang mantap siarannya!');
    runner.assertEqual('Kick: User color parsed correctly', receivedMsg?.userColor, '#53FC18');

    // 4.2 Subscription Alert Event Parsing
    const sampleSubEvent = {
      event: 'App\\Events\\SubscriptionEvent',
      data: JSON.stringify({
        username: 'DonaturKick',
        months: 3
      })
    };

    connector.handlePusherEvent(sampleSubEvent);
    runner.assert('Kick: Subscription event routed to onAlert callback', !!receivedAlert);
    runner.assertEqual('Kick: Alert type is kick_sub', receivedAlert?.type, 'kick_sub');
    runner.assertEqual('Kick: Alert subscriber username matches', receivedAlert?.user, 'DonaturKick');

    // 4.3 Cleanup
    connector.disconnect();
    runner.assertEqual('Kick: Disconnect resets state to disconnected', connector.isConnected, false);
    runner.assertEqual('Kick: ChatroomId cleared on disconnect', connector.chatroomId, null);

    console.groupEnd();
  }

  // =========================================================================
  // SUITE 5: TikFinity Connector (tikfinity.js - TikFinityConnector)
  // =========================================================================
  function runTikFinityTests() {
    console.group('--- 5. TikFinityConnector Tests ---');
    let receivedAlert = null;
    let receivedViewCount = null;

    const connector = new TikFinityConnector(
      (alt) => { receivedAlert = alt; },
      (vc) => { receivedViewCount = vc; },
      () => {}
    );

    // 5.1 Follow Event
    const followPacket = JSON.stringify({
      event: 'follow',
      data: {
        uniqueId: 'tiktoker_gemoy',
        nickname: 'Gemoy Official',
        avatarUrl: 'https://p16.tiktokcdn.com/avatar.jpg'
      }
    });

    connector.handleMessage(followPacket);
    runner.assert('TikFinity: Follow event routed to onAlert', !!receivedAlert);
    runner.assertEqual('TikFinity: Follow alert type is tiktok_follow', receivedAlert?.type, 'tiktok_follow');
    runner.assertEqual('TikFinity: User name captures nickname', receivedAlert?.user, 'Gemoy Official');

    // 5.2 Deduplication of rapid duplicate follow packets
    receivedAlert = null;
    connector.handleMessage(followPacket);
    runner.assertEqual('TikFinity: Rapid duplicate follow packet is suppressed', receivedAlert, null);

    // 5.3 Viewer Count Event
    const viewCountPacket = JSON.stringify({
      event: 'roomUser',
      data: { viewerCount: 254 }
    });

    connector.handleMessage(viewCountPacket);
    runner.assertEqual('TikFinity: Viewer count parsed and routed', receivedViewCount, 254);

    // 5.4 Tap-Tap Like Milestone Per Individual User
    receivedAlert = null;
    connector.setMilestoneStep(100);

    // User A sends 40 likes -> no milestone yet
    connector.handleMessage(JSON.stringify({
      event: 'like',
      data: { uniqueId: 'user_a', nickname: 'User A', likeCount: 40 }
    }));
    runner.assertEqual('TikFinity: Likes below milestone do not trigger alert', receivedAlert, null);

    // User B sends 70 likes -> no milestone yet (separate bucket)
    connector.handleMessage(JSON.stringify({
      event: 'like',
      data: { uniqueId: 'user_b', nickname: 'User B', likeCount: 70 }
    }));
    runner.assertEqual('TikFinity: Independent user likes do not combine', receivedAlert, null);

    // User A sends 65 more likes -> total 105 -> triggers milestone 100 for User A
    connector.handleMessage(JSON.stringify({
      event: 'like',
      data: { uniqueId: 'user_a', nickname: 'User A', likeCount: 65 }
    }));
    runner.assert('TikFinity: User A milestone 100 triggers alert', !!receivedAlert);
    runner.assertEqual('TikFinity: Alert user is User A', receivedAlert?.user, 'User A');
    runner.assertEqual('TikFinity: Alert count is milestone 100', receivedAlert?.count, 100);
    runner.assertEqual('TikFinity: Alert type is tiktok_like', receivedAlert?.type, 'tiktok_like');

    // 5.5 Share Event Tracking (Central Dock Fase 1)
    let receivedTikFinityShare = null;
    connector.onShare = (s) => { receivedTikFinityShare = s; };
    connector.handleMessage(JSON.stringify({
      event: 'share',
      data: { uniqueId: 'sharer_tf', nickname: 'Sharer TF', timestamp: 1766050300000 }
    }));
    runner.assertEqual('TikFinity: Share event increments shareSessionCount', connector.shareSessionCount, 1);
    runner.assertEqual('TikFinity: Share event invokes onShare callback with uniqueId', receivedTikFinityShare?.uniqueId, 'sharer_tf');

    connector.disconnect();
    console.groupEnd();
  }

  // =========================================================================
  // SUITE 6: TikTok Connector (tiktok.js - TikTokConnector)
  // =========================================================================
  function runTikTokTests() {
    console.group('--- 6. TikTokConnector Tests ---');
    let receivedChat = null;
    let receivedAlert = null;

    const connector = new TikTokConnector(
      (chat) => { receivedChat = chat; },
      () => {},
      (alt) => { receivedAlert = alt; }
    );
    connector.username = 'streamerpro';

    // 6.1 Socket.IO Packet Strip & Comment Parse
    const socketIoFrame = '42["chat",{"nickname":"BudiSantoso","comment":"Halo streamer!","uniqueId":"budi99"}]';
    connector.parseIndoFinityPayload(socketIoFrame);
    runner.assert('TikTok: Socket.IO frame packet number stripped and parsed', !!receivedChat);
    runner.assertEqual('TikTok: Comment text matches payload', receivedChat?.message, 'Halo streamer!');
    runner.assertEqual('TikTok: Nickname extracted', receivedChat?.username, 'BudiSantoso');

    // 6.2 Host / Creator Detection
    receivedChat = null;
    const hostComment = JSON.stringify({
      event: 'chat',
      data: {
        nickname: 'streamerpro',
        uniqueId: 'streamerpro',
        comment: 'Selamat datang di live saya!',
        isHost: true
      }
    });
    connector.parseIndoFinityPayload(hostComment);
    runner.assert('TikTok: Host user detected with Creator badge', receivedChat?.badges.includes('HOST'));
    runner.assert('TikTok: Host username tagged with Creator crown', receivedChat?.username.includes('👑'));

    // 6.3 Gift Alert Event
    receivedAlert = null;
    const giftEvent = JSON.stringify({
      event: 'gift',
      data: {
        nickname: 'SultanGifter',
        giftName: 'Paus Menyelam',
        repeatCount: 1,
        repeat_end: 1
      }
    });
    connector.parseIndoFinityPayload(giftEvent);
    runner.assert('TikTok: Gift event parsed into alert', !!receivedAlert);
    runner.assertEqual('TikTok: Gift alert type is tiktok_gift', receivedAlert?.type, 'tiktok_gift');
    runner.assertEqual('TikTok: Gift name matches', receivedAlert?.gift, 'Paus Menyelam');

    // 6.4 IndoFinity skips room like events (routed to TikFinity)
    receivedAlert = null;
    const likePacket = JSON.stringify({
      event: 'like',
      data: {
        nickname: 'Liker1',
        totalLikes: 105
      }
    });
    connector.parseIndoFinityPayload(likePacket);
    runner.assertEqual('TikTok: IndoFinity skips room total like packet', receivedAlert, null);

    // 6.5 Native Follow Alert Parsing & Deduplication
    receivedAlert = null;
    connector.handleNativePayload({
      type: 'follow',
      data: {
        uniqueId: 'follower_1',
        nickname: 'Follower Keren',
        profilePictureUrl: 'https://p16.tiktokcdn.com/avatar.jpg'
      }
    });
    runner.assert('TikTok: Native follow event routed to onAlert', !!receivedAlert);
    runner.assertEqual('TikTok: Follow alert type is tiktok_follow', receivedAlert?.type, 'tiktok_follow');
    runner.assertEqual('TikTok: User captures nickname', receivedAlert?.user, 'Follower Keren');
    runner.assertEqual('TikTok: Avatar captures profilePictureUrl', receivedAlert?.avatar, 'https://p16.tiktokcdn.com/avatar.jpg');

    // Duplicate follow in same session is ignored
    receivedAlert = null;
    connector.handleNativePayload({
      type: 'follow',
      data: {
        uniqueId: 'follower_1',
        nickname: 'Follower Keren',
        profilePictureUrl: 'https://p16.tiktokcdn.com/avatar.jpg'
      }
    });
    runner.assertEqual('TikTok: Native duplicate follow in same session is ignored', receivedAlert, null);

    // 6.6 Native Viewers Count Event
    let receivedViewCount = 0;
    connector.onViewCount = (count) => { receivedViewCount = count; };
    connector.handleNativePayload({
      type: 'viewers',
      data: {
        viewerCount: 420
      }
    });
    runner.assertEqual('TikTok: Native viewers count parsed and routed to onViewCount', receivedViewCount, 420);

    // 6.7 Disconnect Resets Viewcount to 0
    connector.disconnect();
    runner.assertEqual('TikTok: Disconnect resets viewcount to 0', receivedViewCount, 0);

    // 6.8 Like Alert Only on Milestone (100), Never on 1-Like or Sub-100 Bursts
    receivedAlert = null;
    connector.accumulatedLikes = 0;
    connector.lastLikeMilestone = 0;
    connector.lastLikeAlertTime = 0;
    connector.setMilestoneStep(100);

    const origSetTimeout = global.setTimeout;
    const pendingLikeTimers = [];
    global.setTimeout = (cb, ms) => {
      if (ms === 2000) {
        pendingLikeTimers.push(cb);
        return 777;
      }
      return origSetTimeout(cb, ms);
    };

    connector.processLikeEvent({ uniqueId: 'tapper1', nickname: 'Tapper 1', likeCount: 1 });
    connector.processLikeEvent({ uniqueId: 'tapper2', nickname: 'Tapper 2', likeCount: 15 });
    connector.processLikeEvent({ uniqueId: 'tapper1', nickname: 'Tapper 1', likeCount: 40 });
    pendingLikeTimers.forEach(cb => cb());
    global.setTimeout = origSetTimeout;

    runner.assertEqual('TikTok: Likes below 100 (1, 15, 40 = 56 total) never trigger alert even after burst window', receivedAlert, null);
    runner.assertEqual('TikTok: No unbounded userLikeBursts map created', connector.userLikeBursts, undefined);

    // 6.9 Reaching 100 Likes Triggers Milestone Alert With Deterministic ID
    connector.processLikeEvent({ uniqueId: 'tapper3', nickname: 'Tapper 3', likeCount: 44 });
    runner.assert('TikTok: Reaching 100 total likes triggers milestone alert', !!receivedAlert);
    runner.assertEqual('TikTok: Milestone alert count is 100', receivedAlert?.count, 100);
    runner.assert('TikTok: Milestone alert includes deterministic id', typeof receivedAlert?.id === 'string' && receivedAlert.id.length > 0);

    // 6.10 Bounded seenFollowers Set (prevents unbounded growth during long streams)
    for (let i = 0; i < 1100; i++) {
      connector.processFollowEvent({ uniqueId: `fol_${i}`, nickname: `Follower ${i}` });
    }
    runner.assert('TikTok: seenFollowers size is bounded to <= 1000', connector.seenFollowers.size <= 1000);

    // 6.11 Suppress duplicate connected status broadcasts when already connected
    let connectedStatusCount = 0;
    connector.isConnected = false;
    connector.username = 'lazuri1125';
    connector.onStatus = (st) => {
      if (st.state === 'connected') connectedStatusCount++;
    };
    connector.handleNativePayload({ type: 'status', status: 'connected' });
    connector.handleNativePayload({ type: 'status', status: 'connected' });
    runner.assertEqual('TikTok: Duplicate connected status broadcasts are suppressed once connected', connectedStatusCount, 1);
    connector.disconnect();

    // 6.12 Deterministic fallback msgId (no Math.random) & 2000-item seenMessageIds retention
    const c1 = new TikTokConnector(() => {}, () => {}, () => {});
    const c2 = new TikTokConnector(() => {}, () => {}, () => {});
    let id1 = null;
    let id2 = null;
    c1.onMessage = (m) => { id1 = m.id; };
    c2.onMessage = (m) => { id2 = m.id; };
    c1.processChatEvent({ uniqueId: 'userA', comment: 'halo bang', createTime: 1700000000000 });
    c2.processChatEvent({ uniqueId: 'userA', comment: 'halo bang', createTime: 1700000000000 });
    runner.assert('TikTok: Deterministic msgId generated when msgId missing', !!id1 && id1 === id2);

    const cCap = new TikTokConnector(() => {}, () => {}, () => {});
    for (let i = 0; i < 1000; i++) {
      cCap.processChatEvent({ msgId: `tt_cap_${i}`, uniqueId: 'u', comment: `msg ${i}`, createTime: 1700000000000 + i });
    }
    runner.assert('TikTok: seenMessageIds retains 1000+ IDs without 500-cap eviction', cCap.seenMessageIds.size === 1000);
    c1.disconnect();
    c2.disconnect();
    cCap.disconnect();

    // 6.13 Share Counter (Native + IndoFinity), Follow Session Count, and Explicit vs Transient Reconnect Session Reset
    let sharedEvents = [];
    let resetAlerts = [];
    const cs = new TikTokConnector(
      () => {},
      () => {},
      (alt) => { resetAlerts.push(alt); },
      () => {},
      (sh) => { sharedEvents.push(sh); }
    );
    cs.username = 'lazuri1125';
    cs.liveStartedAt = 1766045000;

    // Native share event
    cs.handleNativePayload({
      type: 'share',
      data: { uniqueId: 'sharer_native', nickname: 'Sharer Native', timestamp: 1766050100000 }
    });
    runner.assertEqual('TikTok: Native share event increments shareSessionCount to 1', cs.shareSessionCount, 1);
    runner.assertEqual('TikTok: Native share event calls onShare callback', sharedEvents.length, 1);

    // IndoFinity share event
    cs.parseIndoFinityPayload(JSON.stringify({
      event: 'share',
      data: { uniqueId: 'sharer_indo', nickname: 'Sharer Indo' }
    }));
    runner.assertEqual('TikTok: IndoFinity share event increments shareSessionCount to 2', cs.shareSessionCount, 2);

    // Follow session count reflects deduped seenFollowers.size
    cs.processFollowEvent({ uniqueId: 'fol_unique_a', nickname: 'Follower A' });
    cs.processFollowEvent({ uniqueId: 'fol_unique_a', nickname: 'Follower A' });
    cs.processFollowEvent({ uniqueId: 'fol_unique_b', nickname: 'Follower B' });
    runner.assertEqual('TikTok: followSessionCount matches deduped seenFollowers.size (2)', cs.followSessionCount, 2);

    // Accumulate likes & milestone
    cs.setMilestoneStep(100);
    cs.processLikeEvent({ uniqueId: 'tapper_s', nickname: 'Tapper S', likeCount: 150 });
    runner.assertEqual('TikTok: accumulatedLikes is 150 before transient reconnect', cs.accumulatedLikes, 150);
    runner.assertEqual('TikTok: lastLikeMilestone is 100 before transient reconnect', cs.lastLikeMilestone, 100);

    // Transient disconnect(true) & reconnect (same username, isReconnect: true) MUST preserve session counters
    cs.disconnect(true);
    runner.assertEqual('TikTok: disconnect(true) preserves accumulatedLikes', cs.accumulatedLikes, 150);
    runner.assertEqual('TikTok: disconnect(true) preserves lastLikeMilestone', cs.lastLikeMilestone, 100);
    runner.assertEqual('TikTok: disconnect(true) preserves followSessionCount', cs.followSessionCount, 2);
    runner.assertEqual('TikTok: disconnect(true) preserves shareSessionCount', cs.shareSessionCount, 2);
    runner.assertEqual('TikTok: disconnect(true) preserves liveStartedAt', cs.liveStartedAt, 1766045000);

    // Follow alert for already-seen follower after transient disconnect MUST NOT re-fire
    const alertsBeforeDupFollow = resetAlerts.length;
    cs.processFollowEvent({ uniqueId: 'fol_unique_a', nickname: 'Follower A' });
    runner.assertEqual('TikTok: Already-seen follower does not duplicate alert after transient disconnect', resetAlerts.length, alertsBeforeDupFollow);

    // Explicit streamEnd resets session counters
    cs.handleNativePayload({ type: 'status', status: 'disconnected', reason: 'streamEnd' });
    runner.assertEqual('TikTok: streamEnd resets accumulatedLikes to 0', cs.accumulatedLikes, 0);
    runner.assertEqual('TikTok: streamEnd resets lastLikeMilestone to 0', cs.lastLikeMilestone, 0);
    runner.assertEqual('TikTok: streamEnd resets followSessionCount to 0', cs.followSessionCount, 0);
    runner.assertEqual('TikTok: streamEnd resets shareSessionCount to 0', cs.shareSessionCount, 0);
    runner.assertEqual('TikTok: streamEnd resets liveStartedAt to null', cs.liveStartedAt, null);

    // Re-populate then trigger explicit manual connect (without isReconnect) -> resets session counters
    cs.connectNativeWebSocket = async () => true;
    cs.connectIndoFinityFallback = async () => false;
    cs.accumulatedLikes = 250;
    cs.lastLikeMilestone = 200;
    cs.shareSessionCount = 5;
    cs.processFollowEvent({ uniqueId: 'fol_c', nickname: 'Follower C' });
    cs.liveStartedAt = 1766046000;
    cs.connect('lazuri1125', '', { isReconnect: true });
    runner.assertEqual('TikTok: connect with isReconnect=true preserves accumulatedLikes', cs.accumulatedLikes, 250);
    runner.assertEqual('TikTok: connect with isReconnect=true preserves shareSessionCount', cs.shareSessionCount, 5);
    runner.assertEqual('TikTok: connect with isReconnect=true preserves followSessionCount', cs.followSessionCount, 1);

    // Username change even with isReconnect=true resets session counters
    cs.connect('other_streamer', '', { isReconnect: true });
    runner.assertEqual('TikTok: username change resets accumulatedLikes to 0', cs.accumulatedLikes, 0);
    runner.assertEqual('TikTok: username change resets shareSessionCount to 0', cs.shareSessionCount, 0);
    runner.assertEqual('TikTok: username change resets followSessionCount to 0', cs.followSessionCount, 0);

    // Explicit manual connect (no isReconnect option) resets session counters
    cs.accumulatedLikes = 90;
    cs.shareSessionCount = 3;
    cs.connect('other_streamer', '');
    runner.assertEqual('TikTok: manual connect resets accumulatedLikes to 0', cs.accumulatedLikes, 0);
    runner.assertEqual('TikTok: manual connect resets shareSessionCount to 0', cs.shareSessionCount, 0);
    cs.disconnect(true);

    console.groupEnd();
  }

  // =========================================================================
  // SUITE 7: YouTube Connector (youtube.js - YouTubeConnector)
  // =========================================================================
  function runYouTubeTests() {
    console.group('--- 7. YouTubeConnector Tests ---');
    let receivedChat = null;
    let receivedAlert = null;

    const connector = new YouTubeConnector(
      (chat) => { receivedChat = chat; },
      () => {},
      (alt) => { receivedAlert = alt; }
    );

    // 7.1 Video ID Extraction
    runner.assertEqual('YouTube: Extract 11-char ID', connector.extractVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    runner.assertEqual(
      'YouTube: Extract from live URL',
      connector.extractVideoId('https://www.youtube.com/live/QWZXv51H918?si=123'),
      'QWZXv51H918'
    );
    runner.assertEqual(
      'YouTube: Extract multi live IDs from comma-separated input',
      connector.extractVideoIds('dQw4w9WgXcQ, QWZXv51H918'),
      ['dQw4w9WgXcQ', 'QWZXv51H918']
    );

    // 7.2 InnerTube JSON Parser
    const ytJsonPayload = {
      contents: {
        liveChatRenderer: {
          actions: [
            {
              addChatItemAction: {
                item: {
                  liveChatTextMessageRenderer: {
                    id: 'yt-msg-001',
                    authorName: { simpleText: 'PenontonSetia' },
                    message: { runs: [{ text: 'Halo bang, mantap streamnya!' }] },
                    authorPhoto: { thumbnails: [{ url: 'https://yt.com/photo.jpg' }] }
                  }
                }
              }
            },
            {
              addChatItemAction: {
                item: {
                  liveChatMembershipItemRenderer: {
                    authorName: { simpleText: 'MemberBaru' }
                  }
                }
              }
            }
          ]
        }
      }
    };

    connector.parseLiveChatJson(ytJsonPayload);
    runner.assert('YouTube: Live chat message extracted from InnerTube JSON', !!receivedChat);
    runner.assertEqual('YouTube: Chat username parsed', receivedChat?.username, 'PenontonSetia');
    runner.assertEqual('YouTube: Chat message text parsed', receivedChat?.message, 'Halo bang, mantap streamnya!');

    runner.assert('YouTube: Membership item triggered yt_sub alert', !!receivedAlert);
    runner.assertEqual('YouTube: Alert subscriber name matches', receivedAlert?.user, 'MemberBaru');

    // 7.3 Seen Message Deduplication
    receivedChat = null;
    connector.parseLiveChatJson(ytJsonPayload);
    runner.assertEqual('YouTube: Duplicate message with existing ID is ignored', receivedChat, null);

    // 7.4 Balanced-brace ytInitialData parsing (nested }; inside string must not break parse)
    let nestedChat = null;
    const nestedConnector = new YouTubeConnector((chat) => { nestedChat = chat; }, () => {}, () => {});
    const trickyHtml = `<html><script>window["ytInitialData"] = {"contents":{"liveChatRenderer":{"actions":[{"addChatItemAction":{"item":{"liveChatTextMessageRenderer":{"id":"yt-nested-1","authorName":{"simpleText":"Budi"},"message":{"runs":[{"text":"halo }; dunia"}]},"authorPhoto":{"thumbnails":[{"url":"https://yt.com/a.jpg"}]}}}}}],"continuations":[{"reloadContinuationData":{"continuation":"CONT_RELOAD_123"}}]}}};</script></html>`;
    const parsedOk = nestedConnector.parseLiveChatHtml(trickyHtml, false);
    runner.assert('YouTube: parseLiveChatHtml handles nested }; inside ytInitialData', parsedOk && nestedChat?.message === 'halo }; dunia');

    // 7.5 Extract continuation including reloadContinuationData
    const extractedCont = typeof nestedConnector.extractContinuationFromHtml === 'function'
      ? nestedConnector.extractContinuationFromHtml(trickyHtml)
      : null;
    runner.assertEqual('YouTube: extractContinuationFromHtml extracts reloadContinuationData', extractedCont, 'CONT_RELOAD_123');

    const ytReloadJson = {
      continuationContents: {
        liveChatContinuation: {
          continuations: [
            { reloadContinuationData: { continuation: 'NEXT_RELOAD_456' } }
          ]
        }
      }
    };
    const nextCont = typeof nestedConnector.extractNextContinuation === 'function'
      ? nestedConnector.extractNextContinuation(ytReloadJson)
      : null;
    runner.assertEqual('YouTube: extractNextContinuation supports reloadContinuationData', nextCont, 'NEXT_RELOAD_456');

    // 7.6 Subscriber count parsing, channel snapshot delta & gift membership / Super Chat alerts
    runner.assertEqual(
      'YouTube: parseSubscriberCount parses 663 subscribers',
      typeof nestedConnector.parseSubscriberCount === 'function' ? nestedConnector.parseSubscriberCount('663 subscribers') : null,
      663
    );
    runner.assertEqual(
      'YouTube: parseSubscriberCount parses 1,234 pelanggan',
      typeof nestedConnector.parseSubscriberCount === 'function' ? nestedConnector.parseSubscriberCount('1,234 pelanggan') : null,
      1234
    );
    runner.assertEqual(
      'YouTube: parseSubscriberCount parses 1,2 rb subscriber',
      typeof nestedConnector.parseSubscriberCount === 'function' ? nestedConnector.parseSubscriberCount('1,2 rb subscriber') : null,
      1200
    );
    runner.assertEqual(
      'YouTube: parseSubscriberCount parses 1.05K subscribers',
      typeof nestedConnector.parseSubscriberCount === 'function' ? nestedConnector.parseSubscriberCount('1.05K subscribers') : null,
      1050
    );
    runner.assertEqual(
      'YouTube: parseSubscriberCount returns null for No subscribers',
      typeof nestedConnector.parseSubscriberCount === 'function' ? nestedConnector.parseSubscriberCount('No subscribers') : 'MISSING',
      null
    );
    runner.assertEqual(
      'YouTube: parseSubscriberCount returns null for empty string',
      typeof nestedConnector.parseSubscriberCount === 'function' ? nestedConnector.parseSubscriberCount('') : 'MISSING',
      null
    );

    const nextPayload = {
      contents: {
        twoColumnWatchNextResults: {
          results: {
            results: {
              contents: [{
                videoSecondaryInfoRenderer: {
                  owner: {
                    videoOwnerRenderer: {
                      navigationEndpoint: { browseEndpoint: { browseId: 'UCtest123' } },
                      subscriberCountText: { simpleText: '663 subscribers' },
                      thumbnail: { thumbnails: [{ url: 'https://yt.com/ch.jpg' }] }
                    }
                  }
                }
              }]
            }
          }
        }
      }
    };
    const subInfo = typeof nestedConnector.extractChannelSubscriberInfo === 'function'
      ? nestedConnector.extractChannelSubscriberInfo(nextPayload)
      : null;
    runner.assertEqual('YouTube: extractChannelSubscriberInfo channelId', subInfo?.channelId, 'UCtest123');
    runner.assertEqual('YouTube: extractChannelSubscriberInfo count', subInfo?.count, 663);
    runner.assertEqual('YouTube: extractChannelSubscriberInfo avatar', subInfo?.avatar, 'https://yt.com/ch.jpg');

    let subAlert = null;
    const subConnector = new YouTubeConnector(() => {}, () => {}, (a) => { subAlert = a; });
    const snap = (cnt) => ({ channelId: 'UC1', count: cnt, avatar: 'https://yt.com/ch.jpg' });

    if (typeof subConnector.processSubscriberSnapshot === 'function') {
      subConnector.processSubscriberSnapshot('v1', snap(663));
      runner.assertEqual('YouTube: First subscriber snapshot sets baseline without alert', subAlert, null);

      subConnector.processSubscriberSnapshot('v1', snap(663));
      runner.assertEqual('YouTube: Unchanged subscriber snapshot emits no alert', subAlert, null);

      subConnector.processSubscriberSnapshot('v1', snap(664));
      runner.assert('YouTube: Subscriber +1 emits yt_sub alert', !!subAlert);
      runner.assertEqual('YouTube: Subscriber +1 platform', subAlert?.platform, 'youtube');
      runner.assertEqual('YouTube: Subscriber +1 id', subAlert?.id, 'yt_sub_count_UC1_664');
      runner.assertEqual('YouTube: Subscriber +1 user', subAlert?.user, 'Subscriber Baru (#664)');
      runner.assertEqual('YouTube: Subscriber +1 count', subAlert?.count, 1);

      subAlert = null;
      subConnector.processSubscriberSnapshot('v1', snap(663));
      subConnector.processSubscriberSnapshot('v1', snap(664));
      runner.assertEqual('YouTube: Cache flicker dip 663->664 does not re-emit alert', subAlert, null);

      subConnector.processSubscriberSnapshot('v1', snap(667));
      runner.assert('YouTube: Subscriber +3 burst emits summarized alert', !!subAlert);
      runner.assertEqual('YouTube: Subscriber +3 burst user', subAlert?.user, '3 Subscriber Baru (#667)');
      runner.assertEqual('YouTube: Subscriber +3 burst count', subAlert?.count, 3);
    } else {
      runner.assert('YouTube: processSubscriberSnapshot exists', false);
    }
    subConnector.disconnect();

    let extAlerts = [];
    const extConnector = new YouTubeConnector(() => {}, () => {}, (a) => extAlerts.push(a));
    const extPayload = {
      continuationContents: {
        liveChatContinuation: {
          actions: [
            {
              addChatItemAction: {
                item: {
                  liveChatSponsorshipsGiftPurchaseAnnouncementRenderer: {
                    id: 'gift-sub-1',
                    header: {
                      liveChatSponsorshipsHeaderRenderer: {
                        authorName: { simpleText: 'SultanYT' },
                        primaryText: { runs: [{ text: 'Gifted 5 channel memberships' }] }
                      }
                    }
                  }
                }
              }
            },
            {
              addChatItemAction: {
                item: {
                  liveChatPaidMessageRenderer: {
                    id: 'sc-1',
                    authorName: { simpleText: 'DonaturYT' },
                    purchaseAmountText: { simpleText: 'Rp50.000' },
                    message: { runs: [{ text: 'Semangat bang' }] }
                  }
                }
              }
            }
          ]
        }
      }
    };
    extConnector.parseLiveChatJson(extPayload, true);
    runner.assertEqual('YouTube: History gift membership & Super Chat skip alerts', extAlerts.length, 0);

    extConnector.parseLiveChatJson(extPayload, false);
    const giftSubAlert = extAlerts.find(a => a.type === 'yt_sub');
    const scAlert = extAlerts.find(a => a.type === 'yt_superchat');
    runner.assert('YouTube: Gift membership announcement triggers yt_sub alert', !!giftSubAlert);
    runner.assertEqual('YouTube: Gift membership user matches', giftSubAlert?.user, 'SultanYT');
    runner.assert('YouTube: Super Chat triggers yt_superchat alert', !!scAlert);
    runner.assertEqual('YouTube: Super Chat user matches', scAlert?.user, 'DonaturYT');
    runner.assertEqual('YouTube: Super Chat gift amount matches', scAlert?.gift, 'Rp50.000');
    runner.assertEqual('YouTube: Super Chat comment matches', scAlert?.comment, 'Semangat bang');

    const prevExtCount = extAlerts.length;
    extConnector.parseLiveChatJson(extPayload, false);
    runner.assertEqual('YouTube: Duplicate gift-sub-1 / sc-1 alerts are suppressed', extAlerts.length, prevExtCount);
    extConnector.disconnect();

    nestedConnector.disconnect();
    connector.disconnect();
    console.groupEnd();
  }

  // =========================================================================
  // SUITE 8: Alert Overlay Manager (alerts.js - AlertOverlayManager)
  // =========================================================================
  function runAlertOverlayTests() {
    console.group('--- 8. AlertOverlayManager Tests ---');
    const container = document.createElement('div');
    container.id = 'alert-container';
    document.body.appendChild(container);

    const audio = document.createElement('audio');
    audio.id = 'alert-audio-player';
    document.body.appendChild(audio);

    const manager = new AlertOverlayManager();
    manager.config.alertDuration = 2; // Fast for testing

    // 8.1 Config Merging
    manager.mergeConfig({
      alertDuration: 8,
      alertSoundVolume: 0.5,
      alerts: {
        yt_sub: { title: 'SUBS BARU: {user}' }
      }
    });

    runner.assertEqual('Alerts: mergeConfig updates alertDuration', manager.config.alertDuration, 8);
    runner.assertEqual('Alerts: mergeConfig updates alertSoundVolume', manager.config.alertSoundVolume, 0.5);
    runner.assertEqual('Alerts: mergeConfig deep merges alert title', manager.config.alerts.yt_sub.title, 'SUBS BARU: {user}');

    // 8.2 HTML Escaping in Alerts
    runner.assertEqual(
      'Alerts: escapeHtml escapes dangerous characters (&, <, >, ", \')',
      manager.escapeHtml('<script>alert("x") & \'y\'</script>'),
      '&lt;script&gt;alert(&quot;x&quot;) &amp; &#039;y&#039;&lt;/script&gt;'
    );

    // 8.3 Deduplication by Alert ID & Rapid Fingerprint
    manager.queue = [];
    manager.isPlaying = false;
    const testPayload = {
      type: 'ALERT_TRIGGER',
      id: 'unique-alert-1',
      data: {
        platform: 'youtube',
        type: 'yt_sub',
        user: 'Ahmad'
      }
    };

    manager.handleIncomingBroadcast(testPayload);
    runner.assertEqual('Alerts: First trigger enqueued into alert queue', manager.queue.length + (manager.isPlaying ? 1 : 0), 1);

    // Immediate duplicate send
    manager.handleIncomingBroadcast(testPayload);
    runner.assertEqual('Alerts: Duplicate alert ID rejected and ignored', manager.queue.length + (manager.isPlaying ? 1 : 0), 1);

    // 8.4 Cross-Overlay Audio Mutex Survives Queue Drift (> 3.5s) During Busy Streams
    localStorage.clear();
    let audioPlayCount = 0;
    audio.play = () => {
      audioPlayCount++;
      return Promise.resolve();
    };
    const alertItemA = { id: 'alert-busy-1', type: 'tiktok_gift', platform: 'tiktok', user: 'Donatur', gift: 'Rose', count: 10 };
    manager.playSound('media/alerts/default_alert.mp3', alertItemA);
    runner.assertEqual('Alerts: First overlay plays alert audio', audioPlayCount, 1);

    // Simulate 15 seconds of queue drift before a second overlay/scene reaches the same alert (even if its ID differed across 3s window)
    for (const k of Object.keys(localStorage._data || {})) {
      if (k.startsWith('zover_alert_lock_')) {
        localStorage.setItem(k, String(Date.now() - 15000));
      }
    }
    const alertItemB = { id: 'alert-busy-2', type: 'tiktok_gift', platform: 'tiktok', user: 'Donatur', gift: 'Rose', count: 10 };
    manager.playSound('media/alerts/default_alert.mp3', alertItemB);
    runner.assertEqual('Alerts: Second overlay blocked from playing duplicate alert audio after 15s queue drift', audioPlayCount, 1);

    manager.destroy();
    container.remove();
    audio.remove();
    console.groupEnd();
  }

  // =========================================================================
  // SUITE 9: Application State & Activity Log (app.js - Application)
  // =========================================================================
  function runApplicationTests() {
    console.group('--- 9. Application Logic Tests ---');
    const app = new Application(false);

    // 9.1 Activity Log Limiting
    const logBox = document.createElement('div');
    logBox.id = 'activity-log';
    document.body.appendChild(logBox);

    for (let i = 0; i < 150; i++) {
      app.logActivity(`Test Log Item ${i}`);
    }

    runner.assert('App: Activity log is capped at max 120 items', logBox.children.length <= 120);

    // 9.2 Broadcast Payload Structure
    let sentPayload = null;
    app.alertBroadcastChannel = {
      postMessage: (p) => { sentPayload = p; }
    };

    app.broadcastAlert({
      platform: 'kick',
      type: 'kick_sub',
      user: 'Sultan99'
    });

    runner.assert('App: broadcastAlert includes ALERT_TRIGGER envelope', sentPayload?.type === 'ALERT_TRIGGER');
    runner.assert('App: broadcastAlert generates unique ID', !!sentPayload?.id);
    runner.assertEqual('App: broadcastAlert preserves payload data', sentPayload?.data?.user, 'Sultan99');

    // 9.3 Running Text Broadcast Payload Structure
    let sentRtPayload = null;
    app.runningTextBroadcastChannel = {
      postMessage: (p) => { sentRtPayload = p; }
    };
    app.broadcastRunningTextConfig();
    runner.assert('App: broadcastRunningTextConfig includes RUNNING_TEXT_CONFIG envelope', sentRtPayload?.type === 'RUNNING_TEXT_CONFIG');
    runner.assert('App: broadcastRunningTextConfig includes settings', !!sentRtPayload?.data?.settings);
    runner.assert('App: broadcastRunningTextConfig includes slides array', Array.isArray(sentRtPayload?.data?.slides));

    // 9.4 Chalert Overlay Mode Does Not Double-Speak Deferred Chat When Alert Is Active
    const chalertApp = new Application(true, true);
    let appTtsCount = 0;
    let widgetTtsCount = 0;
    chalertApp.tts.speakMessage = () => { appTtsCount++; };
    if (chalertApp.chalertWidget && chalertApp.chalertWidget.tts && chalertApp.chalertWidget.tts !== chalertApp.tts) {
      chalertApp.chalertWidget.tts.speakMessage = () => { widgetTtsCount++; };
    }
    if (chalertApp.chalertWidget) {
      runner.assertEqual('App: ChalertWidget shares single MbakGoogleTTS instance with Application', chalertApp.chalertWidget.tts, chalertApp.tts);
      chalertApp.chalertWidget.currentAlert = { type: 'tiktok_gift', user: 'Sultan' };
      chalertApp.handleIncomingChat({ id: 'chat-during-alert-1', platform: 'tiktok', username: 'Viewer1', message: 'Halo saat ada alert' }, false);
      runner.assertEqual('App: Chat arriving during active Chalert alert is spoken immediately by app.tts', appTtsCount, 1);
      runner.assertEqual('App: Pending chat in ChalertWidget has skipTTS set to true', chalertApp.chalertWidget.pendingChat?.skipTTS, true);
    }

    // 9.5 triggerChalertSimulation('chat') speaks even when ttsOverlayOnly is true in Dashboard
    let dashSimTtsCount = 0;
    app.config.ttsOverlayOnly = true;
    app.tts.speakMessage = () => { dashSimTtsCount++; };
    app.triggerChalertSimulation('chat');
    runner.assertEqual('App: triggerChalertSimulation(chat) speaks in dashboard even when ttsOverlayOnly is true', dashSimTtsCount, 1);

    // 9.6 Overlay mode does not re-broadcast incoming connector chat or alerts
    let overlayChatBroadcasts = 0;
    let overlayAlertBroadcasts = 0;
    chalertApp.broadcastLiveChat = () => { overlayChatBroadcasts++; };
    chalertApp.broadcastAlert = () => { overlayAlertBroadcasts++; };
    chalertApp.handleIncomingChat({ id: 'obs-no-echo-chat', platform: 'tiktok', username: 'Viewer2', message: 'Tidak echo' }, false);
    chalertApp.handleIncomingAlert({ id: 'obs-no-echo-alert', platform: 'tiktok', type: 'tiktok_follow', user: 'Viewer2' }, false);
    runner.assertEqual('App: Overlay mode does not re-broadcast live chat to other windows', overlayChatBroadcasts, 0);
    runner.assertEqual('App: Overlay mode does not re-broadcast alerts to other windows', overlayAlertBroadcasts, 0);

    // 9.7 Auto-update banner visibility logic (shouldShowUpdateBanner)
    runner.assert('App: shouldShowUpdateBanner shows banner when newer version available', shouldShowUpdateBanner({ update_available: true, latest_version: '3.1.0', offline: false }, '') === true);
    runner.assert('App: shouldShowUpdateBanner hides banner when version is skipped', shouldShowUpdateBanner({ update_available: true, latest_version: '3.1.0', offline: false }, '3.1.0') === false);
    runner.assert('App: shouldShowUpdateBanner shows banner again when newer version beats skipped', shouldShowUpdateBanner({ update_available: true, latest_version: '3.2.0', offline: false }, '3.1.0') === true);
    runner.assert('App: shouldShowUpdateBanner hides banner when offline or up to date', shouldShowUpdateBanner({ update_available: false, latest_version: '3.0.0', offline: true }, '') === false);

    // 9.8 Central Dock Fase 1: Connection state saved BEFORE overlay return
    chalertApp.handleStatusUpdate({ platform: 'youtube', state: 'connected', message: 'Terhubung' });
    runner.assertEqual('App Stats: Overlay mode still stores youtube connection state before early return', chalertApp.connectionStates?.youtube, 'connected');
    chalertApp.handleStatusUpdate({ platform: 'youtube', state: 'disconnected', message: 'Putus' });
    runner.assertEqual('App Stats: Overlay mode updates youtube connection state to disconnected', chalertApp.connectionStates?.youtube, 'disconnected');

    // 9.9 Central Dock Fase 1: chat_rate_per_min ring buffer excludes isHistory
    const statsApp = new Application(false);
    const nowMs = Date.now();
    statsApp.handleIncomingChat({ id: 'rate_yt_1', platform: 'youtube', username: 'U1', message: 'Halo 1' }, false);
    statsApp.handleIncomingChat({ id: 'rate_yt_hist', platform: 'youtube', username: 'U2', message: 'Backlog', isHistory: true }, false);
    statsApp.handleIncomingChat({ id: 'rate_tt_1', platform: 'tiktok', username: 'T1', message: 'TikTok 1' }, false);
    statsApp.handleIncomingChat({ id: 'rate_tt_2', platform: 'tiktok', username: 'T2', message: 'TikTok 2' }, false);
    runner.assertEqual('App Stats: YT chat_rate_per_min counts non-history only (1)', typeof statsApp.getChatRatePerMin === 'function' ? statsApp.getChatRatePerMin('youtube', nowMs) : -1, 1);
    runner.assertEqual('App Stats: TT chat_rate_per_min counts non-history only (2)', typeof statsApp.getChatRatePerMin === 'function' ? statsApp.getChatRatePerMin('tiktok', nowMs) : -1, 2);
    // After 61 seconds, old timestamps drop out of 60s window
    runner.assertEqual('App Stats: chat_rate_per_min expires events older than 60s', typeof statsApp.getChatRatePerMin === 'function' ? statsApp.getChatRatePerMin('tiktok', nowMs + 61000) : -1, 0);

    // 9.10 Central Dock Fase 1: buildStatsSnapshot schema, no yt_likes, provenance, taptap delta
    statsApp.handleStatusUpdate({ platform: 'youtube', state: 'connected', message: 'YT Connected' });
    statsApp.handleStatusUpdate({ platform: 'tiktok', state: 'connected', message: 'TT Connected' });
    if (statsApp.viewcount) {
      statsApp.viewcount.counts.youtube = 55;
      statsApp.viewcount.ytConcurrentProven = false;
      statsApp.viewcount.ytViewersUpdatedAt = 1766050000;
      statsApp.viewcount.counts.tiktok = 128;
    }
    statsApp.tiktok.accumulatedLikes = 1000;
    statsApp.tiktok.processFollowEvent({ uniqueId: 'stats_fol_1', nickname: 'Fol 1' });
    statsApp.tiktok.processShareEvent({ uniqueId: 'stats_sh_1', nickname: 'Sh 1' });
    statsApp.tiktok.liveStartedAt = 1766045000;

    if (typeof statsApp.buildStatsSnapshot === 'function') {
      const snapBaseMs = Date.now() + 100;
      const snap1 = statsApp.buildStatsSnapshot(snapBaseMs);
      runner.assertEqual('App Stats: yt_likes does not exist at top-level or inside yt', ('yt_likes' in snap1) || ('yt_likes' in snap1.yt), false);
      runner.assertEqual('App Stats: yt.connected is true', snap1.yt.connected, true);
      runner.assertEqual('App Stats: yt.viewers is null when ytConcurrentProven is false', snap1.yt.viewers, null);
      runner.assertEqual('App Stats: yt.viewers_updated_at comes from viewcount source time', snap1.yt.viewers_updated_at, 1766050000);
      runner.assertEqual('App Stats: tt.connected is true', snap1.tt.connected, true);
      runner.assertEqual('App Stats: tt.viewers is 128', snap1.tt.viewers, 128);
      runner.assertEqual('App Stats: tt.taptap_session is 1000', snap1.tt.taptap_session, 1000);
      runner.assertEqual('App Stats: tt.follow_session is 1', snap1.tt.follow_session, 1);
      runner.assertEqual('App Stats: tt.share_session is 1', snap1.tt.share_session, 1);
      runner.assertEqual('App Stats: live_started_at is 1766045000', snap1.live_started_at, 1766045000);

      // Proven concurrent viewers + taptap delta over 60s
      if (statsApp.viewcount) statsApp.viewcount.ytConcurrentProven = true;
      statsApp.tiktok.accumulatedLikes = 1210;
      const snap2 = statsApp.buildStatsSnapshot(snapBaseMs + 60000);
      runner.assertEqual('App Stats: yt.viewers is 55 when ytConcurrentProven is true', snap2.yt.viewers, 55);
      runner.assertEqual('App Stats: tt.taptap_delta_per_min is 210 after 60s', snap2.tt.taptap_delta_per_min, 210);
    } else {
      runner.assert('App Stats: buildStatsSnapshot method exists', false);
    }

    // 9.11 Central Dock Fase 1: POST /api/stats only when !isOverlayMode
    const origFetch = global.fetch;
    const postedStatsCalls = [];
    global.fetch = (url, opts) => {
      if (String(url).includes('/api/stats')) {
        postedStatsCalls.push({ url, opts });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    };
    try {
      if (typeof statsApp.postStatsSnapshot === 'function') {
        statsApp.postStatsSnapshot();
      }
      if (typeof chalertApp.postStatsSnapshot === 'function') {
        chalertApp.postStatsSnapshot();
      }
    } finally {
      global.fetch = origFetch;
    }
    runner.assertEqual('App Stats: Dashboard POSTs /api/stats while overlay mode NEVER POSTs', postedStatsCalls.length, 1);

    if (typeof statsApp.stopStatsReporting === 'function') statsApp.stopStatsReporting();

    // 9.12 Central Dock Fase 2: Sidebar shortcut toggle & active state sync
    const dockBtn = document.createElement('button');
    dockBtn.id = 'btn-central-dock-shortcut';
    document.body.appendChild(dockBtn);

    const dockApp = new Application(false);
    const dockFetchCalls = [];
    const origDockFetch = global.fetch;
    global.fetch = (url, opts) => {
      dockFetchCalls.push({ url: String(url), opts: opts || {} });
      if (String(url).includes('/api/dock/state')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ running: true, visible: true, manual_hidden: false, ws_connected: true })
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ status: 'ok' }) });
    };

    try {
      runner.assert('App Dock: toggleCentralDock method exists', typeof dockApp.toggleCentralDock === 'function');
      runner.assert('App Dock: applyDockShortcutState method exists', typeof dockApp.applyDockShortcutState === 'function');
      if (typeof dockApp.toggleCentralDock === 'function') {
        dockApp.toggleCentralDock();
        const ctrlCall = dockFetchCalls.find(c => c.url.includes('/api/dock/control'));
        runner.assert('App Dock: toggleCentralDock sends POST /api/dock/control', !!ctrlCall && ctrlCall.opts.method === 'POST');
        runner.assertEqual('App Dock: toggleCentralDock sends action toggle payload', ctrlCall?.opts?.body, JSON.stringify({ action: 'toggle' }));
      }
      if (typeof dockApp.applyDockShortcutState === 'function') {
        dockApp.applyDockShortcutState({ running: true, visible: true });
        runner.assert('App Dock: active class applied when running and visible', dockBtn.classList.contains('active'));
        runner.assertEqual('App Dock: aria-pressed true when active', dockBtn.getAttribute('aria-pressed'), 'true');
        dockApp.applyDockShortcutState({ running: true, visible: false });
        runner.assert('App Dock: active class removed when hidden', !dockBtn.classList.contains('active'));
        runner.assertEqual('App Dock: aria-pressed false when hidden', dockBtn.getAttribute('aria-pressed'), 'false');
        dockApp.applyDockShortcutState({ running: false });
        runner.assert('App Dock: active class removed when not running', !dockBtn.classList.contains('active'));
      }
      if (typeof dockApp.stopDockStatePolling === 'function') {
        dockApp.stopDockStatePolling();
      }
    } finally {
      global.fetch = origDockFetch;
      dockBtn.remove();
    }

    logBox.remove();
    console.groupEnd();
  }

  // =========================================================================
  // SUITE 10: Running Text (Dynamic Branding Carousel - RunningTextEngine)
  // =========================================================================
  function runRunningTextTests() {
    console.group('--- 10. RunningTextEngine Tests ---');

    const fixture = document.createElement('div');
    fixture.innerHTML = `
      <div class="rt-viewport">
        <div class="rt-stage">
          <div class="rt-logo-wrapper" style="display:none;">
            <img class="rt-logo-img" alt="Logo">
          </div>
          <div class="rt-text-wrapper">
            <div class="rt-line1"></div>
            <div class="rt-line2"></div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(fixture);

    const engine = new RunningTextEngine(fixture, { disableSync: true });

    // 10.1 Active slide sorting & filtering
    engine.updateConfig({
      settings: { is_enabled: true },
      slides: [
        { id: 's3', sort_order: 3, is_active: true, text_line_1: 'Slide 3' },
        { id: 's1', sort_order: 1, is_active: true, text_line_1: 'Slide 1' },
        { id: 's2', sort_order: 2, is_active: false, text_line_1: 'Slide 2 Inactive' }
      ]
    });

    runner.assertEqual('RunningText: Filters out inactive slides', engine.activeSlides.length, 2);
    runner.assertEqual('RunningText: Sorts active slides by sort_order ascending', engine.activeSlides[0].id, 's1');
    runner.assertEqual('RunningText: Second slide in sorted order is s3', engine.activeSlides[1].id, 's3');

    // 10.2 Anti-XSS Verification
    const xssPayload = '<img src=x onerror="alert(1)"><b>Malicious</b>';
    engine.applySlideContent({ text_line_1: xssPayload, text_line_2: xssPayload, show_logo: false }, false);

    runner.assertEqual('RunningText: Anti-XSS text_line_1 uses textContent (safe raw string)', engine.dom.line1.textContent, xssPayload);
    runner.assert('RunningText: Anti-XSS ensures no img element created in DOM', engine.dom.line1.querySelector('img') === null);
    runner.assertEqual('RunningText: Anti-XSS text_line_2 uses textContent', engine.dom.line2.textContent, xssPayload);

    // 10.3 URL Sanitization
    runner.assertEqual('RunningText: Sanitize javascript: URL', engine.sanitizeLogoUrl('javascript:alert(1)'), '');
    runner.assertEqual('RunningText: Sanitize data:text/html URL', engine.sanitizeLogoUrl('data:text/html,<script>alert(1)</script>'), '');
    runner.assertEqual('RunningText: Preserve safe media URL', engine.sanitizeLogoUrl('media/alerts/logo.png'), 'media/alerts/logo.png');

    // 10.4 Smart Logo Transition logic
    // Same logo transition: Logo stays visible and does not get flip-out class
    const slideA = { id: 'a', show_logo: true, logo_url: 'media/alerts/logo.png', text_line_1: 'Text A', duration_ms: 10000 };
    const slideB = { id: 'b', show_logo: true, logo_url: 'media/alerts/logo.png', text_line_1: 'Text B', duration_ms: 10000 };
    const slideC = { id: 'c', show_logo: false, logo_url: '', text_line_1: 'Text C', duration_ms: 10000 };

    engine.currentSlide = slideA;
    engine.dom.logoWrapper.classList.add('flip-in');
    engine.dom.logoWrapper.classList.remove('flip-out');

    engine.showSlide(slideB);
    runner.assert('RunningText Smart Logo: Same logo keeps logoWrapper in flip-in state (no flip-out)', !engine.dom.logoWrapper.classList.contains('flip-out'));

    // Different logo / logo off: Logo receives flip-out
    engine.showSlide(slideC);
    runner.assert('RunningText Smart Logo: Disabled logo triggers flip-out on logoWrapper', engine.dom.logoWrapper.classList.contains('flip-out'));

    // 10.5 Timer teardown
    engine.scheduleNextSlide(5000);
    runner.assert('RunningText: slideTimer is active before destroy', engine.slideTimer !== null);
    engine.destroy();
    runner.assert('RunningText: destroy cleans up all active timers', engine.slideTimer === null && engine.transitionTimer === null);

    fixture.remove();
    console.groupEnd();
  }

  // =========================================================================
  // SUITE 11: Chalert (Dynamic Island Widget - ChalertWidget)
  // =========================================================================
  function runChalertTests() {
    console.group('--- 11. ChalertWidget Tests ---');

    const fixture = document.createElement('div');
    fixture.innerHTML = `
      <div id="testChalertStage" class="chalert-stage pos-top-center">
        <div id="testChalertIsland" class="chalert-island state-idle">
          <div id="testIslandIdleView" class="island-idle-view">
            <span id="testIslandIdleText" class="idle-text">@live</span>
          </div>
          <div id="testIslandCardView" class="island-card-view">
            <img id="testIslandAvatar" class="island-avatar">
            <div id="testIslandPlatformBadge" class="island-platform-badge">
              <img id="testIslandPlatformImg">
            </div>
            <div class="island-body">
              <span id="testIslandUsername" class="island-username"></span>
              <span id="testIslandTag" class="island-tag"></span>
              <div id="testIslandHighlight" class="island-highlight"></div>
              <div id="testIslandText" class="island-text"></div>
            </div>
            <div id="testIslandSideGraphic" class="island-side-graphic">
              <img id="testIslandSideIcon" class="side-gift-icon">
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(fixture);

    const widget = new ChalertWidget();
    widget.init({
      stage: fixture.querySelector('#testChalertStage'),
      island: fixture.querySelector('#testChalertIsland'),
      idleView: fixture.querySelector('#testIslandIdleView'),
      idleText: fixture.querySelector('#testIslandIdleText'),
      cardView: fixture.querySelector('#testIslandCardView'),
      avatar: fixture.querySelector('#testIslandAvatar'),
      platformBadge: fixture.querySelector('#testIslandPlatformBadge'),
      platformImg: fixture.querySelector('#testIslandPlatformImg'),
      username: fixture.querySelector('#testIslandUsername'),
      tag: fixture.querySelector('#testIslandTag'),
      text: fixture.querySelector('#testIslandText'),
      highlight: fixture.querySelector('#testIslandHighlight'),
      sideIcon: fixture.querySelector('#testIslandSideIcon'),
      sideGraphic: fixture.querySelector('#testIslandSideGraphic')
    });

    // 11.1 URL Sanitization
    runner.assert('Chalert: Sanitize javascript: URL into safe avatar fallback', widget.sanitizeUrl('javascript:alert(1)').startsWith('data:image/svg+xml'));
    runner.assertEqual('Chalert: Allow safe media/ path', widget.sanitizeUrl('media/alerts/kaching-sound-fx.mp3'), 'media/alerts/kaching-sound-fx.mp3');
    runner.assertEqual('Chalert: Allow safe https URL', widget.sanitizeUrl('https://example.com/avatar.jpg'), 'https://example.com/avatar.jpg');

    // 11.2 Anti-XSS Rendering Verification
    const xssUsername = '<b onclick="alert(1)">Hacker</b>';
    const xssMessage = '<img src=x onerror="alert(1)">Normal message';
    widget.renderChatCard({
      platform: 'tiktok',
      username: xssUsername,
      message: xssMessage,
      avatar: 'logo_platform/tiktok.jpg'
    });

    runner.assertEqual('Chalert: Anti-XSS username preserved via textContent', widget.dom.username.textContent, xssUsername);
    runner.assert('Chalert: Anti-XSS ensures no b tag in username DOM', widget.dom.username.querySelector('b') === null);
    runner.assertEqual('Chalert: Anti-XSS message preserved via textContent', widget.dom.text.textContent, xssMessage);
    runner.assert('Chalert: Anti-XSS ensures no img tag in message DOM', widget.dom.text.querySelector('img') === null);
    runner.assert('Chalert: Immediate chat rendering puts island in state-chat', widget.dom.island.classList.contains('state-chat'));

    // 11.3 Alert Rendering & Preemption
    widget.handleIncomingAlert({
      type: 'tiktok_gift',
      user: 'Sultan',
      gift: 'Kopi',
      count: 5,
      avatar: 'logo_platform/tiktok.jpg',
      comment: 'Semangat bang!'
    });

    runner.assert('Chalert: Gift alert puts island in state-major-alert', widget.dom.island.classList.contains('state-major-alert'));
    runner.assertEqual('Chalert: Highlight text displays gift and count', widget.dom.highlight.textContent, 'Kopi x5');

    // 11.4 Micro Alert Rendering
    widget.currentAlert = null;
    widget.handleIncomingAlert({
      type: 'tiktok_follow',
      user: 'FollowerBaru',
      avatar: 'logo_platform/tiktok.jpg'
    });

    runner.assert('Chalert: Follow alert puts island in state-micro-alert', widget.dom.island.classList.contains('state-micro-alert'));

    // 11.5 Deduplication & Alert Config Parity
    widget.applyFullConfig({
      alertSoundVolume: 0.8,
      alertDuration: 6,
      alerts: {
        tiktok_gift: {
          enabled: true,
          title: 'TERIMA KASIH {user} SUDAH GIFT {gift} x{count}',
          soundUrl: 'media/alerts/kaching-sound-fx.mp3'
        }
      }
    });

    const giftCfg = widget.getAlertConfig('gift', 'tiktok');
    runner.assertEqual('Chalert: Map gift type to tiktok_gift config', giftCfg.soundUrl, 'media/alerts/kaching-sound-fx.mp3');

    // Duplicate ID protection test
    const dupAlertId = 'test_dup_123';
    widget.currentAlert = null;
    widget.handleIncomingAlert({ id: dupAlertId, type: 'tiktok_gift', user: 'User1', gift: 'Rose', count: 1 });
    runner.assert('Chalert: First alert with ID processes into processedAlertIds', widget.processedAlertIds.has(dupAlertId));

    const queueBefore = widget.alertQueue.length;
    widget.handleIncomingAlert({ id: dupAlertId, type: 'tiktok_gift', user: 'User1', gift: 'Rose', count: 1 });
    runner.assertEqual('Chalert: Duplicate alert with same ID is blocked and not added to queue', widget.alertQueue.length, queueBefore);

    // 11.6 Audio & TTS Integration
    runner.assert('Chalert: TTS instance initialized on widget', widget.tts !== null && typeof widget.tts === 'object');
    runner.assertEqual('Chalert: soundVolume option parsed', typeof widget.options.soundVolume, 'number');

    widget.currentAlert = null;
    let ttsSpoke = false;
    const origSpeak = widget.tts.speakMessage;
    widget.tts.speakMessage = () => { ttsSpoke = true; };
    widget.handleIncomingChat({ platform: 'tiktok', username: 'Tester', message: 'Tes Suara TTS Chalert' }, false);
    runner.assert('Chalert: handleIncomingChat triggers tts.speakMessage when skipTTS is false', ttsSpoke);
    widget.tts.speakMessage = origSpeak;

    // 11.7 Idle State
    widget.currentAlert = null;
    widget.showIdle();
    runner.assert('Chalert: showIdle returns island to state-idle', widget.dom.island.classList.contains('state-idle'));

    // 11.8 Chalert Throttles tiktok_like Queue Flood During Busy Tap-Tap Streams
    widget.currentAlert = null;
    widget.alertQueue = [];
    widget.seenAlertFingerprints.clear();
    widget.processedAlertIds.clear();
    widget.handleIncomingAlert({ id: 'like_ms_100', type: 'tiktok_like', platform: 'tiktok', user: 'UserA', count: 100 });
    widget.handleIncomingAlert({ id: 'like_ms_200', type: 'tiktok_like', platform: 'tiktok', user: 'UserB', count: 200 });
    widget.handleIncomingAlert({ id: 'like_ms_300', type: 'tiktok_like', platform: 'tiktok', user: 'UserC', count: 300 });
    runner.assertEqual('Chalert: Does not pile up tiktok_like alerts in queue while one is active', widget.alertQueue.filter(x => x.type === 'tiktok_like').length, 0);

    // 11.9 Chalert Overlay (disableSync: true, isDashboardPreview: false) speaks LIVE_CHAT from /api/events
    let overlayPollSpoke = 0;
    const obsChalert = new ChalertWidget({ disableSync: true, enableServerEvents: false });
    obsChalert.init({
      stage: fixture.querySelector('#chalertStage'),
      island: fixture.querySelector('#chalertIsland'),
      idleView: fixture.querySelector('#islandIdleView'),
      idleText: fixture.querySelector('#islandIdleText'),
      cardView: fixture.querySelector('#islandCardView'),
      avatar: fixture.querySelector('#islandAvatar'),
      platformBadge: fixture.querySelector('#islandPlatformBadge'),
      platformImg: fixture.querySelector('#islandPlatformImg'),
      username: fixture.querySelector('#islandUsername'),
      tag: fixture.querySelector('#islandTag'),
      text: fixture.querySelector('#islandText'),
      highlight: fixture.querySelector('#islandHighlight'),
      sideIcon: fixture.querySelector('#islandSideIcon'),
      sideGraphic: fixture.querySelector('#islandSideGraphic')
    });
    obsChalert.tts.speakMessage = () => { overlayPollSpoke++; };
    obsChalert.processServerEvent({
      id: 'server-uuid-envelope-1',
      type: 'LIVE_CHAT',
      timestamp: Date.now(),
      data: { id: '7707965313736968980', platform: 'tiktok', username: 'lazuri1125', message: 'ngak ada tts' }
    });
    runner.assertEqual('Chalert: LIVE_CHAT from /api/events in OBS overlay triggers TTS speakMessage', overlayPollSpoke, 1);

    // 11.10 YouTube yt_sub & yt_superchat badge labels and Super Chat handling
    widget.currentAlert = null;
    widget.alertQueue = [];
    widget.seenAlertFingerprints.clear();
    widget.processedAlertIds.clear();
    widget.handleIncomingAlert({
      id: 'yt_sub_badge_test_1',
      type: 'yt_sub',
      platform: 'youtube',
      user: 'Subscriber Baru (#664)',
      avatar: 'logo_platform/youtube.png'
    });
    runner.assert('Chalert: yt_sub puts island in state-major-alert', widget.dom.island.classList.contains('state-major-alert'));
    runner.assertEqual('Chalert: yt_sub renders SUBS badge (not GIFT)', widget.dom.tag.textContent, 'SUBS');

    widget.currentAlert = null;
    widget.alertQueue = [];
    widget.handleIncomingAlert({
      id: 'yt_sc_badge_test_1',
      type: 'yt_superchat',
      platform: 'youtube',
      user: 'DonaturYT',
      gift: 'Rp50.000',
      count: 1,
      comment: 'Semangat bang',
      avatar: 'logo_platform/youtube.png'
    });
    runner.assert('Chalert: yt_superchat puts island in state-major-alert', widget.dom.island.classList.contains('state-major-alert'));
    runner.assertEqual('Chalert: yt_superchat renders SUPER CHAT badge', widget.dom.tag.textContent, 'SUPER CHAT');
    runner.assertEqual('Chalert: yt_superchat displays amount in highlight', widget.dom.highlight.textContent, 'Rp50.000');

    widget.currentAlert = null;
    widget.alertQueue = [];
    widget.handleIncomingAlert({
      id: 'yt_sc_badge_test_2',
      type: 'yt_superchat',
      platform: 'youtube',
      user: 'DonaturYT2',
      gift: 'Rp20.000',
      count: 1,
      avatar: 'logo_platform/youtube.png'
    });
    runner.assert('Chalert: yt_superchat without comment does not use SUDAH SUBS title fallback', !/SUDAH\s+SUBS/i.test(widget.dom.text.textContent));

    // Teardown
    if (widget.chatHideTimer) clearTimeout(widget.chatHideTimer);
    if (widget.alertTimer) clearTimeout(widget.alertTimer);
    fixture.remove();
    console.groupEnd();
  }

  // Main Test Runner Entrypoint
  root.runAllTests = function () {
    console.clear();
    console.log('%c🚀 Starting ZoVer Comprehensive Test Suite...', 'font-size: 16px; font-weight: bold; color: #00f2fe');

    runner.total = 0;
    runner.passed = 0;
    runner.failed = 0;
    runner.results = [];

    runTtsTests();
    runOverlayTests();
    runViewCountTests();
    runKickTests();
    runTikFinityTests();
    runTikTokTests();
    runYouTubeTests();
    runAlertOverlayTests();
    runApplicationTests();
    runRunningTextTests();
    runChalertTests();

    console.log(
      `%c=======================================================\n🏁 Test Finished: ${runner.passed} Passed, ${runner.failed} Failed out of ${runner.total} Tests\n=======================================================`,
      `font-size: 14px; font-weight: bold; color: ${runner.failed === 0 ? '#10b981' : '#ff3333'}`
    );

    return {
      total: runner.total,
      passed: runner.passed,
      failed: runner.failed,
      results: runner.results
    };
  };

})(window);
