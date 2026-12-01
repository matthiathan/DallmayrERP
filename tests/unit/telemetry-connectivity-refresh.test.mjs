import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the actual device-page loader with a failing secondary SIM/usage query.
// Fresh contact must still replace an old offline snapshot.
const source = await readFile(new URL('../../components/telemetry-platform/TelemetryDevicesWorkspace.tsx', import.meta.url), 'utf8');
const start = source.indexOf('  const load = useCallback(');
const end = source.indexOf('\n  useEffect', start);
const loader = source.slice(start, end).replace('const load =', 'globalThis.load =');

test('fresh device contact is applied even when a supporting usage query fails', async () => {
  const fresh = { id: 'd1', status: 'active', machine_id: null, last_heartbeat_at: '2026-12-01T12:00:00Z' };
  let devices = [{ ...fresh, last_heartbeat_at: '2026-11-30T12:00:00Z' }];
  const noop = () => {};
  const deviceResult = { data: [fresh], error: null };
  const query = { select() { return this; }, order() { return this; }, range() { return Promise.resolve(deviceResult); } };
  const client = { from() { return query; }, rpc(name) { return name === 'get_telemetry_data_usage'
    ? { range: async () => ({ data: [], error: new Error('usage temporarily unavailable') }) }
    : name === 'get_telemetry_prepaid_balances' ? { range: async () => ({ data: [], error: null }) }
    : Promise.resolve({ data: { device_states: [] }, error: null }); } };
  const context = vm.createContext({
    useCallback: (fn) => fn, loadVersion: { current: 0 }, loadInFlight: { current: false },
    getSupabaseClient: () => client,
    collectSupabasePagesResult: (fetch) => fetch(0, 999),
    loadDeviceHealthPolicies: async () => [{ device_id: 'd1', heartbeat_interval_minutes: 1 }],
    withDeviceHealthPolicies: (rows) => rows.map(row => ({ ...row, heartbeat_interval_minutes: 1 })),
    DEVICE_SELECT: '', MACHINE_SELECT: '', MACHINE_LOOKUP_BATCH_SIZE: 100,
    setDevices: (rows) => { devices = rows; }, setSelectedId: noop,
    setLoading: noop, setMachines: noop, setModes: noop, setUsage: noop,
    setPrepaid: noop, setLastUpdated: noop, setError: noop, Date, Error,
  });
  vm.runInContext(ts.transpileModule(loader, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  await context.load(false);
  assert.equal(devices[0].last_heartbeat_at, fresh.last_heartbeat_at);
});
