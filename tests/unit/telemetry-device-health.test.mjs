import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deviceConfigSyncState,
  deviceConnectionState,
  deviceContactAt,
} from '../../lib/telemetry/device-health.ts';

const NOW = Date.UTC(2026, 8, 11, 10, 0, 0);

test('device health uses the newest confirmed contact and effective heartbeat configuration', () => {
  const staleHeartbeat = new Date(NOW - (45 * 60 * 1000)).toISOString();
  const freshUpload = new Date(NOW - (5 * 60 * 1000)).toISOString();
  const device = { status: 'active', last_heartbeat_at: staleHeartbeat, last_seen_at: null, last_upload_at: freshUpload, last_config_ack_at: null, heartbeat_interval_minutes: 5 };

  assert.equal(deviceContactAt(device), freshUpload);
  assert.equal(deviceConnectionState(device, NOW).key, 'online');
  assert.equal(deviceConnectionState({ ...device, last_upload_at: new Date(NOW - (10 * 60 * 1000) - 1).toISOString() }, NOW).key, 'delayed');
  assert.equal(deviceConnectionState({ ...device, heartbeat_interval_minutes: 30, last_upload_at: new Date(NOW - (45 * 60 * 1000)).toISOString() }, NOW).key, 'online');
  assert.equal(deviceConnectionState({ ...device, heartbeat_interval_minutes: null, last_upload_at: new Date(NOW - 31 * 60_000).toISOString() }, NOW).key, 'unknown');
  assert.equal(deviceConnectionState({ status: 'active' }, NOW).label, 'Never seen');
  assert.equal(deviceConnectionState({ ...device, status: 'disabled' }, NOW).key, 'disabled');
});

test('device health distinguishes an acknowledged configuration from pending or unsent configuration', () => {
  const sent = new Date(NOW - 60_000).toISOString();
  const acknowledged = new Date(NOW - 30_000).toISOString();

  assert.deepEqual(deviceConfigSyncState({ last_config_at: sent, last_config_ack_at: acknowledged }), { key: 'acknowledged', label: 'Acknowledged', timestamp: acknowledged });
  assert.deepEqual(deviceConfigSyncState({ last_config_at: sent, last_config_ack_at: null }), { key: 'pending', label: 'Awaiting device ACK', timestamp: sent });
  assert.deepEqual(deviceConfigSyncState({ last_config_at: null, last_config_ack_at: null }), { key: 'not_sent', label: 'No config sent', timestamp: null });
});

test('connectivity has exact two-interval and five-interval boundaries', () => {
  const device = { status: 'active', heartbeat_interval_minutes: 5, last_seen_at: new Date(NOW).toISOString() };
  assert.equal(deviceConnectionState(device, NOW + 10 * 60_000).key, 'online');
  assert.equal(deviceConnectionState(device, NOW + 10 * 60_000 + 1).key, 'delayed');
  assert.equal(deviceConnectionState(device, NOW + 25 * 60_000).key, 'delayed');
  assert.equal(deviceConnectionState(device, NOW + 25 * 60_000 + 1).key, 'offline');
  assert.equal(deviceConnectionState({ ...device, heartbeat_interval_minutes: NaN }, NOW).key, 'unknown');
  assert.equal(deviceConnectionState({ ...device, heartbeat_interval_minutes: 0 }, NOW).key, 'unknown');
  assert.equal(deviceConnectionState({ ...device, last_seen_at: new Date(NOW + 60_000).toISOString() }, NOW).key, 'unknown');
});

test('one-minute heartbeat transitions offline and returns online on fresh server contact', () => {
  const device = { status: 'active', heartbeat_interval_minutes: 1, last_heartbeat_at: new Date(NOW).toISOString() };
  assert.equal(deviceConnectionState(device, NOW + 120_001).key, 'delayed');
  assert.equal(deviceConnectionState(device, NOW + 300_001).key, 'offline');
  const reconnectedAt = NOW + 360_000;
  assert.equal(deviceConnectionState({ ...device, last_seen_at: new Date(reconnectedAt).toISOString() }, reconnectedAt).key, 'online');
});
