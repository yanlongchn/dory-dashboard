import {AEON, POOL} from './asset.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSite, verifyPublishedSite} from './site-health.mjs';
import {deployPages, writeManifest} from './deploy-pages.mjs';
import {monitorDeployment, overdueCollection} from './monitor-deployment.mjs';
import {runWatchdog} from './local-watchdog.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const now = Date.parse('2026-11-25T00:00:00Z');
const timestamp = new Date(now - 10 * 60000).toISOString();
const manifest = {run_id: '123', run_attempt: '1', commit: 'a'.repeat(40), market_generated_at: timestamp, daily_generated_at: timestamp};
const market = {generated_at: timestamp, provider: 'Uniswap', symbol: 'AEON', chain_id: 42161,
  pool_id: POOL, market: {price_usd: 718}};
const daily = {generated_at: timestamp, status: 'ok', symbol: 'AEON', token_address: AEON, pool_id: POOL, chain_id: 42161, supply:{total: 1}};
const health = {...manifest};
const context = {repo: {owner: 'yanlongchn', repo: 'dory-dashboard'}, sha: 'a'.repeat(40)};
function coreMock() {
  const messages = [], outputs = {};
  const summary = {addHeading() {return this;}, addRaw() {return this;}, addCodeBlock() {return this;}, async write() {}};
  return {messages, outputs, summary, info: m => messages.push(m), warning: m => messages.push(m),
    getIDToken: async () => 'secret-oidc', setSecret() {}, setOutput: (key,value) => outputs[key] = value};
}
function fetchMock(changes = {}) {
  const files = {'deployment.json': manifest, 'data/market.json': market, 'data/latest.json': daily,
    '': '<title>AEON</title><script src="dashboard.js"></script>', 'dashboard.js': 'const DATA_MARKET = "data/market.json";', ...changes};
  return async url => {
    const name = url.pathname.replace('/dory-dashboard/', '');
    const value = files[name];
    return {ok: value !== null, status: value === null ? 503 : 200,
      json: async () => value, text: async () => value};
  };
}
test('online checks require fresh pool data, matching manifest, and actual page assets', async () => {
  assert.equal((await checkSite({now, expected: manifest, fetcher: fetchMock()})).run_id, '123');
  for (const [changes, pattern] of [
    [{'deployment.json': {...manifest, run_id: '122'}}, /expected deployment/],
    [{'data/market.json': {...market, generated_at: new Date(now - 91 * 60000).toISOString()}}, /stale/],
    [{'data/latest.json': {...daily, generated_at: new Date(now - 37 * 3600000).toISOString()}}, /stale/],
    [{'data/market.json': {...market, pool_id: 'wrong'}}, /quote/],
    [{'data/latest.json': {...daily, token_address: 'different'}}, /identity/],
    [{'deployment.json': {...manifest, market_generated_at: 'old'}}, /timestamps/],
    [{'dashboard.js': 'broken'}, /incomplete/],
    [{'data/market.json': null}, /HTTP 503/],
  ]) await assert.rejects(checkSite({now, expected: manifest, fetcher: fetchMock(changes)}), pattern);
});
test('publication verification tolerates a CDN version delay then succeeds', async () => {
  let requests = 0, waits = 0;
  const fresh = fetchMock();
  const result = await verifyPublishedSite(manifest, {now, wait: async () => waits++, attempts: 2,
    fetcher: async (...args) => {
      if (++requests <= 5) return fetchMock({'deployment.json': {...manifest, run_id: '122'}})(...args);
      return fresh(...args);
    }});
  assert.equal(result.run_id, '123'); assert.equal(waits, 1);
});
test('deployment uses the uploaded artifact ID without listing artifacts and verifies production', async () => {
  const calls = [], core = coreMock();
  const github = {request: async (route, params) => {
    calls.push({route, params});
    return {data: route.startsWith('POST') ? {id: 'deployment-1'} : {status: 'succeed'}};
  }};
  let verified = false;
  await deployPages({github, core, context, artifactId: '14972550808', expected: manifest, wait: async () => {},
    verify: async expected => {assert.deepEqual(expected, manifest); verified = true; return health;}});
  assert.equal(calls[0].params.artifact_id, 14972550808);
  assert.equal(calls[0].params.oidc_token, 'secret-oidc');
  assert.equal(calls.length, 2); assert.ok(verified);
  assert.ok(core.outputs.page_url.endsWith('/dory-dashboard/'));
  assert.ok(!core.messages.join('').includes('secret-oidc'));
  await assert.rejects(deployPages({github, core, context, artifactId: undefined}), /artifact ID/);
});
test('deployment fails on terminal status or unsuccessful online verification', async () => {
  for (const status of ['deployment_failed', 'succeed']) {
    await assert.rejects(deployPages({context, core: coreMock(), artifactId: '1', expected: manifest,
      github: {request: async route => ({data: route.startsWith('POST') ? {id: '1'} : {status}})},
      wait: async () => {}, verify: async () => {throw Error('CDN still old');}}),
    status === 'succeed' ? /CDN still old/ : /deployment_failed/);
  }
});
test('manifest binds the uploaded data to the run and actual checked-out commit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dory-manifest-'));
  try {
    fs.mkdirSync(dir + '/data');
    fs.writeFileSync(dir + '/data/market.json', JSON.stringify(market));
    fs.writeFileSync(dir + '/data/latest.json', JSON.stringify(daily));
    const result = writeManifest(dir, {SITE_COMMIT: manifest.commit, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2'});
    assert.equal(result.run_attempt, '2'); assert.equal(result.market_generated_at, timestamp);
    assert.deepEqual(JSON.parse(fs.readFileSync(dir + '/deployment.json')), result);
    assert.throws(() => writeManifest(dir, {}), /Invalid deployment/);
  } finally {fs.rmSync(dir, {recursive: true, force: true});}
});
function monitorMock({runs, storedMarket = market, storedDaily = daily, result = health, failure = null, jobs = []}) {
  const actions = [];
  const github = {rest: {actions: {
    listWorkflowRuns: async () => ({data: {workflow_runs: runs}}),
    listJobsForWorkflowRun: async () => ({data: {jobs}}),
    reRunWorkflowFailedJobs: async params => actions.push({type: 'rerun', ...params}),
    createWorkflowDispatch: async params => actions.push({type: 'dispatch', ...params}),
  }, repos: {getContent: async ({path: name}) => ({data: {content: Buffer.from(JSON.stringify(name.includes('market') ? storedMarket : storedDaily)).toString('base64')}})}}};
  return {actions, run: () => monitorDeployment({github, context, core: coreMock(), now,
    check: async () => {if (failure) throw Error(failure); return result;}})};
}
const run = {id: 123, status: 'completed', conclusion: 'success', run_attempt: 1, event: 'schedule', html_url: 'https://github.com/example/run/123', updated_at: timestamp};
test('monitor confirms healthy production and avoids duplicate recovery while a run is active', async () => {
  const healthy = monitorMock({runs: [run]});
  assert.equal((await healthy.run()).action, 'healthy'); assert.equal(healthy.actions.length, 0);
  const active = monitorMock({runs: [{...run, status: 'in_progress'}], failure: 'offline'});
  assert.equal((await active.run()).action, 'wait'); assert.equal(active.actions.length, 0);
});
test('monitor retries only failed jobs and stops at three attempts', async () => {
  const failure = monitorMock({runs: [{...run, conclusion: 'failure'}], failure: 'offline'});
  assert.equal((await failure.run()).action, 'rerun_failed_jobs');
  assert.equal(failure.actions[0].run_id, 123);
  const capped = monitorMock({runs: [{...run, conclusion: 'failure', run_attempt: 3}], failure: 'offline'});
  await assert.rejects(capped.run(), /3 attempts/); assert.equal(capped.actions.length, 0);
  const cooled = monitorMock({runs: [{...run, conclusion: 'failure', run_attempt: 3, updated_at: '2026-11-24T23:30:00Z'}],
    storedMarket: {...market, generated_at: '2026-11-24T22:54:00Z'}, failure: 'stale'});
  assert.equal((await cooled.run()).action, 'dispatch_deployment');
  assert.equal(cooled.actions[0].inputs.mode, 'market_only');
});
test('monitor republishes fresh stored data but collects again when repository data is stale', async () => {
  const offline = monitorMock({runs: [run], failure: 'offline'});
  assert.equal((await offline.run()).action, 'dispatch_deployment');
  assert.equal(offline.actions[0].inputs.mode, 'deploy_only');
  const stale = {...market, generated_at: new Date(now - 120 * 60000).toISOString()};
  const refresh = monitorMock({runs: [{...run, conclusion: 'failure'}], storedMarket: stale, failure: 'stale'});
  await refresh.run(); assert.equal(refresh.actions[0].inputs.mode, 'market_only');
  const missedDaily = monitorMock({runs: [run], storedDaily: {...daily, generated_at: '2026-11-24T13:00:00Z'}});
  await missedDaily.run(); assert.equal(missedDaily.actions[0].inputs.mode, 'collect_and_deploy');
  const collectionFailed = monitorMock({runs: [{...run, conclusion: 'failure'}], storedMarket: stale,
    jobs: [{name: 'collect', conclusion: 'failure'}]});
  await collectionFailed.run(); assert.equal(collectionFailed.actions[0].type, 'rerun');
});
test('monitor catches data collected but missing online and bounds successive recovery dispatches', async () => {
  const newer = {...market, generated_at: new Date(now - 20 * 60000).toISOString()};
  const mismatch = monitorMock({runs: [run], storedMarket: newer, result: {...health, market_generated_at: new Date(now - 60 * 60000).toISOString()}});
  await mismatch.run(); assert.equal(mismatch.actions[0].inputs.mode, 'deploy_only');
  const recoveries = Array.from({length: 3}, () => ({...run, event: 'workflow_dispatch', display_title: 'AEON automatic recovery'}));
  const capped = monitorMock({runs: [...recoveries, run], failure: 'offline'});
  await assert.rejects(capped.run(), /3 deployment recoveries/); assert.equal(capped.actions.length, 0);
  const cooled = monitorMock({runs: recoveries.map(r => ({...r, updated_at: '2026-11-24T23:29:00Z'})), failure: 'offline'});
  assert.equal((await cooled.run()).action, 'dispatch_deployment');
  assert.equal(cooled.actions[0].inputs.mode, 'deploy_only');
});


test('the daily slot is overdue only after its Beijing 22:25 grace period', () => {
  const times = {market: '2026-11-25T14:15:00Z', daily: '2026-11-24T14:05:00Z'};
  assert.equal(overdueCollection(times, Date.parse('2026-11-25T14:24:00Z')), null);
  assert.equal(overdueCollection(times, Date.parse('2026-11-25T14:25:00Z')), 'collect_and_deploy');
  assert.equal(overdueCollection({...times, daily: '2026-11-25T14:03:00Z'}, Date.parse('2026-11-25T14:26:00Z')), null);
});

test('a healthy Mac watchdog is read-only and stale data triggers the monitor once when idle', async () => {
  const check = async () => ({market_generated_at: timestamp, daily_generated_at: timestamp});
  assert.equal((await runWatchdog({now, check, gh() {assert.fail('healthy watchdog should not call GitHub');}})).action, 'healthy');
  const stale = async () => ({market_generated_at: new Date(now - 46 * 60000).toISOString(), daily_generated_at: timestamp});
  const calls = [];
  const gh = args => {
    calls.push(args);
    if (args[0] === 'run') return '[]';
    assert.deepEqual(args, ['workflow', 'run', 'dory-monitor.yml', '--ref', 'main']);
    return 'https://github.com/example/run/45';
  };
  assert.equal((await runWatchdog({now, check: stale, gh})).action, 'monitor_dispatched');
  assert.equal(calls.length, 3);
  const statusGh = args => {
    assert.equal(args[0], 'run');
    return args.includes('dory-monitor.yml') ? JSON.stringify([{databaseId: 45, status: 'completed', createdAt: new Date(now - 60_000).toISOString()}]) : '[]';
  };
  assert.equal((await runWatchdog({now, check: stale, gh: statusGh})).action, 'wait');
  const failedGh = args => {
    assert.equal(args[0], 'run');
    return JSON.stringify([{databaseId: 46, status: 'completed', attempt: 3, conclusion: 'failure', updatedAt: timestamp}]);
  };
  assert.equal((await runWatchdog({now, check: stale, gh: failedGh})).action, 'cooldown');
});

test('earlier successful automatic recoveries do not stop a later missed market slot', async () => {
  const repairs = Array.from({length: 3}, () => ({...run, event: 'workflow_dispatch', display_title: 'AEON automatic recovery'}));
  const next = monitorMock({runs: repairs, storedMarket: {...market, generated_at: '2026-11-24T22:55:00Z'}});
  assert.equal((await next.run()).action, 'dispatch_deployment');
  assert.equal(next.actions[0].inputs.mode, 'market_only');
});
