/**
 * Unit tests for sidecar/tiktok_worker.js event forwarding (share, social, unknown event logging).
 */
const assert = require('assert');
const worker = require('../sidecar/tiktok_worker.js');

assert.strictEqual(typeof worker.handleTikliveEvent, 'function', 'handleTikliveEvent must be exported');
assert.strictEqual(typeof worker._setSendToHubForTest, 'function', '_setSendToHubForTest must be exported');

const emitted = [];
worker._setSendToHubForTest((payload) => emitted.push(payload));
if (typeof worker._resetForTest === 'function') worker._resetForTest();

// 1. Direct share event
worker.handleTikliveEvent({
  type: 'share',
  timestamp: 1766050123000,
  user: { uniqueId: 'sharer1', nickname: 'Sharer Satu', profilePictureUrl: 'https://img/1.jpg' }
});
assert.strictEqual(emitted.length, 1, 'share event should emit 1 payload');
assert.strictEqual(emitted[0].type, 'share');
assert.strictEqual(emitted[0].platform, 'tiktok');
assert.strictEqual(emitted[0].data.uniqueId, 'sharer1');
assert.strictEqual(emitted[0].data.nickname, 'Sharer Satu');
assert.strictEqual(emitted[0].data.timestamp, 1766050123000);

// 2. Social event classified as share (via action / displayText)
emitted.length = 0;
worker.handleTikliveEvent({
  type: 'social',
  action: 'share',
  displayText: 'shared the LIVE',
  timestamp: 1766050200000,
  user: { uniqueId: 'sharer2', nickname: 'Sharer Dua' }
});
assert.strictEqual(emitted.length, 1, 'social share should emit 1 payload');
assert.strictEqual(emitted[0].type, 'share');
assert.strictEqual(emitted[0].data.uniqueId, 'sharer2');
assert.strictEqual(emitted[0].data.timestamp, 1766050200000);

// 3. Social event classified as share via numeric TikTok action = 3
emitted.length = 0;
worker.handleTikliveEvent({
  type: 'social',
  action: 3,
  user: { uniqueId: 'sharer3', nickname: 'Sharer Tiga' }
});
assert.strictEqual(emitted.length, 1, 'social action=3 should emit share');
assert.strictEqual(emitted[0].type, 'share');
assert.strictEqual(emitted[0].data.uniqueId, 'sharer3');
assert.ok(typeof emitted[0].data.timestamp === 'number' && emitted[0].data.timestamp > 0);

// 4. Social event classified as follow
emitted.length = 0;
worker.handleTikliveEvent({
  type: 'social',
  action: 'follow',
  displayText: 'followed the host',
  user: { uniqueId: 'follower1', nickname: 'Follower Satu' }
});
assert.strictEqual(emitted.length, 1, 'social follow should emit 1 payload');
assert.strictEqual(emitted[0].type, 'follow');
assert.strictEqual(emitted[0].data.uniqueId, 'follower1');

// 5. Unknown ev.type logged ONCE per type
const logs = [];
const origLog = console.log;
console.log = (...args) => logs.push(args.join(' '));
try {
  worker.handleTikliveEvent({ type: 'mystery_event_xyz', user: { uniqueId: 'u1' } });
  worker.handleTikliveEvent({ type: 'mystery_event_xyz', user: { uniqueId: 'u2' } });
  worker.handleTikliveEvent({ type: 'another_unknown_abc', user: { uniqueId: 'u3' } });
} finally {
  console.log = origLog;
}
const mysteryLogs = logs.filter((l) => l.includes('mystery_event_xyz'));
const anotherLogs = logs.filter((l) => l.includes('another_unknown_abc'));
assert.strictEqual(mysteryLogs.length, 1, `mystery_event_xyz should be logged once, got ${mysteryLogs.length}`);
assert.strictEqual(anotherLogs.length, 1, `another_unknown_abc should be logged once, got ${anotherLogs.length}`);

console.log('All sidecar tiktok_worker tests passed!');
