import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {AEON, USDC, POOL, PM, INIT_BLOCK, DEPLOY_BLOCK} from './asset.mjs';
import {LENS, STATE_VIEW, INITIALIZE, MODIFY_LIQUIDITY, words, poolKey, decodeReserves, decodeSlot0, liquidityActivity, virtualDepth, indexedHolders} from './evidence.mjs';
import {collectUniswapMarket} from './uniswap-market.mjs';

const DATA = path.resolve('data');
const RPC = process.env.AEON_RPC_URL || process.env.ARBITRUM_RPC_URL || 'https://arb1.arbitrum.io/rpc';
const ZERO_TOPIC = "0x" + "0".repeat(64);
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
// keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"), verified with web3_sha3.
const SWAP = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
const hex = n => "0x" + BigInt(n).toString(16);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const budgetValue = (name, fallback, min, max) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= min ? Math.min(n, max) : fallback;
};

export function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
export function beijingDay(when = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(when);
  const value = type => parts.find(p => p.type === type).value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}
export async function blockscoutRequest(request, endpoint, label, key = process.env.BLOCKSCOUT_API_KEY || '') {
  // Never store an authenticated URL in public snapshots or diagnostics.
  const url = new URL((key ? 'https://api.blockscout.com/42161' : 'https://arbitrum.blockscout.com') + '/api/v2/' + endpoint);
  if (key) url.searchParams.set('apikey', key);
  try { return await request(url.href, {}, label); }
  catch (e) {
    let message = String(e.message);
    for (const secret of [key, encodeURIComponent(key)].filter(Boolean)) message = message.replaceAll(secret, '[REDACTED]');
    message = message.replace(/https?:\/\/\S+/g, '[source URL]');
    if (/HTTP (401|402|403)/.test(message)) message += key
      ? '; Blockscout API authorization rejected; check BLOCKSCOUT_API_KEY and plan access'
      : '; Blockscout public API restricted; configure BLOCKSCOUT_API_KEY in Actions secrets';
    throw new Error(message);
  }
}
function signedWord(word) {
  if (!/^[0-9a-f]{64}$/i.test(word)) throw new Error("Invalid ABI integer word");
  const n = BigInt("0x" + word);
  return n >> 255n ? n - (1n << 256n) : n;
}
export function decodeSwap(log, identity) {
  if (!identity || ![identity.currency0, identity.currency1].includes(AEON) ||
      ![identity.currency0, identity.currency1].includes(USDC)) throw new Error("Unverified pool currencies");
  if (log.address?.toLowerCase() !== PM || log.topics?.[0]?.toLowerCase() !== SWAP ||
      log.topics?.[1]?.toLowerCase() !== POOL) throw new Error("Swap log is outside the configured pool");
  const data = log.data?.slice(2) || "";
  const amount0 = signedWord(data.slice(0, 64)), amount1 = signedWord(data.slice(64, 128));
  return { aeon: Number(identity.currency0 === AEON ? amount0 : amount1) / 1e18,
    usdc: Number(identity.currency0 === USDC ? amount0 : amount1) / 1e6 };
}
function makeClient() {
  const deadline = Date.now() + budgetValue("AEON_MAX_RUN_MS", 600000, 1000, 1800000);
  const maxRequests = budgetValue("AEON_MAX_REQUESTS", 2400, 1, 10000);
  const timeout = budgetValue("AEON_REQUEST_TIMEOUT_MS", 12000, 100, 30000);
  let requests = 0;
  async function request(url, options = {}, label = "data source") {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (Date.now() >= deadline || requests >= maxRequests) throw new Error("Collection request/time budget exhausted");
      requests++;
      try {
        const r = await fetch(url, { ...options, cache: 'no-store',
          headers: {'user-agent': 'AeonDashboard/1.0', 'cache-control': 'no-store', ...options.headers},
          signal: AbortSignal.timeout(Math.max(1, Math.min(timeout, deadline - Date.now()))) });
        if (!r.ok) {
          const payload = await r.json().catch(() => null);
          const detail = String(payload?.error?.message || '').replace(/https?:\/\/\S+/g, '[source URL]').slice(0, 200);
          const e = new Error(`${label}: HTTP ${r.status}${detail ? '; ' + detail : ''}`);
          const limit = detail.match(/ranges over (\d+) blocks|up to (?:a )?(\d+) block|0\s*-\s*(\d+) blocks/i);
          if (limit) e.maxBlockRange = Number(limit[1] || limit[2] || limit[3]);
          e.retryable = r.status === 429 || r.status >= 500;
          e.rangeRetryable = e.retryable;
          throw e;
        }
        return await r.json();
      } catch (e) {
        const transient = e.retryable || ["TypeError", "AbortError", "TimeoutError"].includes(e.name);
        e.rangeRetryable ||= transient;
        if (!transient || attempt === 2) throw e;
        await sleep(Math.min(4000, 500 * 2 ** attempt));
      }
    }
  }
  async function rpcAt(url, method, params = []) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let response;
      try { response = await request(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }, "Arbitrum RPC"); }
      catch (e) { if (method === 'eth_getLogs' && /HTTP (400|413)/.test(e.message)) e.rangeRetryable = true; throw e; }
      if (response.error) {
        const e = new Error(`${method}: ${response.error.message || "RPC error"}`);
        e.rangeRetryable = /range|too many|limit|response size|timeout|timed out/i.test(e.message);
        if (attempt < 2 && /rate limit|too many requests|temporar|timeout|timed out/i.test(e.message)) {
          await sleep(500 * 2 ** attempt); continue;
        }
        throw e;
      }
      if (response.result === null || response.result === undefined) throw new Error(`${method}: missing RPC result`);
      return response.result;
    }
  }
  const archiveEvidence = new Map(), verifiedChains = new Set();
  const rpcProviders = [...new Set([RPC, 'https://arbitrum.gateway.tenderly.co', 'https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum.drpc.org', 'https://arbitrum-one.public.blastapi.io'])];
  let preferred = RPC;
  let logsPreferred = process.env.AEON_RPC_URL || process.env.ARBITRUM_RPC_URL ? RPC : 'https://arbitrum.gateway.tenderly.co';
  let logQueue = Promise.resolve();
  async function verifyChain(url) {
    if (!verifiedChains.has(url)) {
      if (BigInt(await rpcAt(url, 'eth_chainId', [])) !== 42161n) throw Error('RPC chain mismatch');
      verifiedChains.add(url);
    }
  }
  async function rpcUnqueued(method, params = []) {
    let last;
    const failures = [];
    for (const url of [...new Set(method === 'eth_getLogs' ? [logsPreferred, RPC, 'https://arbitrum.gateway.tenderly.co', 'https://arbitrum.drpc.org'] : [preferred, ...rpcProviders])]) {
      try { await verifyChain(url); const value = await rpcAt(url, method, params);
        if (method === 'eth_getLogs') logsPreferred = url; else preferred = url; return value; }
      catch (e) { last = e; failures.push((url === RPC ? 'configured RPC' : new URL(url).hostname) + ': ' + e.message); if (/budget exhausted/.test(e.message)) throw e;
        if (!/HTTP|timeout|fetch failed|temporar|rate limit|too many requests|missing trie|state .*not available|not supported|chain mismatch/i.test(e.message)) throw e;
      }
    }
    last.message = failures.join('; '); throw last;
  }
  async function rpc(method, params = []) {
    if (method !== 'eth_getLogs') return rpcUnqueued(method, params);
    const previous = logQueue;
    let release;
    logQueue = new Promise(resolve => { release = resolve; });
    await previous;
    try { return await rpcUnqueued(method, params); }
    finally { await sleep(250); release(); }
  }
  async function pinnedCall(contract, data, block) {
    const providers = [...new Set(contract === LENS ? ['https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum-one.public.blastapi.io', RPC] :
      [preferred, RPC, 'https://arbitrum-one.public.blastapi.io', 'https://arbitrum-one-rpc.publicnode.com'])];
    let last;
    for (const url of providers) {
      try {
        await verifyChain(url);
        const actual = await rpcAt(url, 'eth_getBlockByNumber', [block.number, false]);
        if (actual.hash?.toLowerCase() !== block.hash?.toLowerCase()) throw Error('Archive RPC block hash mismatch');
        const value = await rpcAt(url, 'eth_call', [{to: contract, data}, block.number]);
        if (!/^0x(?:[0-9a-f]{64})+$/i.test(value)) throw Error('Empty or malformed historical eth_call');
        const provider = url === RPC ? 'configured RPC' : new URL(url).hostname;
        archiveEvidence.set(provider + ':' + block.number, {provider, block: Number(BigInt(block.number)), hash: block.hash});
        return value;
      } catch (e) { last = e; if (/budget exhausted/.test(e.message)) throw e; }
    }
    throw last;
  }
  return {rpc, request, pinnedCall, diagnostics: () => ({requests, pinned_reads: [...archiveEvidence.values()]})};
}
export async function getLogs(rpc, address, from, to, topics, options = {}) {
  const out = [], minimum = options.minStep || 128;
  let maximum = options.maxStep || 8000;
  let cursor = from, step = maximum;
  while (cursor <= to) {
    const end = Math.min(to, cursor + step - 1);
    try {
      const logs = await rpc("eth_getLogs", [{ address, fromBlock: hex(cursor), toBlock: hex(end), topics }]);
      if (!Array.isArray(logs)) throw new Error("eth_getLogs: result is not an array");
      out.push(...logs); cursor = end + 1; step = Math.min(maximum, step * 2);
    } catch (e) {
      if (!e.rangeRetryable || step <= minimum) throw e;
      if (Number.isSafeInteger(e.maxBlockRange) && e.maxBlockRange > 0) maximum = Math.min(maximum, e.maxBlockRange);
      step = Math.min(maximum, Math.max(minimum, Math.floor(step / 2)));
    }
  }
  return out;
}
async function blockAt(rpc, target, latest) {
  const timestamp = async n => Number(BigInt((await rpc("eth_getBlockByNumber", [hex(n), false])).timestamp));
  let distance = 400000, lo = Math.max(0, latest - distance), hi = latest;
  while (lo > 0 && await timestamp(lo) > target) { distance *= 2; lo = Math.max(0, latest - distance); }
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (await timestamp(mid) < target) lo = mid + 1; else hi = mid;
  }
  return lo;
}
const MIGRATION = '0xa54201e99d8e1488291e015a3af88c7a169bcf4932617ecd9536e1f1ad435110';
const units = amount => Number(amount) / 1e18;
const timestamp = block => Number(BigInt(block.timestamp));
const iso = seconds => new Date(seconds * 1000).toISOString();

function uniqueLogs(logs, address, topic, start, end) {
  const seen = new Set();
  for (const log of logs) {
    const id = log.transactionHash + ':' + BigInt(log.logIndex);
    if (log.removed || log.address?.toLowerCase() !== address || log.topics?.[0] !== topic ||
        !/^0x[0-9a-f]{64}$/i.test(log.transactionHash) || BigInt(log.blockNumber) < start ||
        BigInt(log.blockNumber) > end || seen.has(id)) throw Error('Invalid, duplicate or out-of-window chain log');
    seen.add(id);
  }
  return logs;
}

export async function collect() {
  const {rpc, request, pinnedCall, diagnostics} = makeClient();
  const d = {schema_version: 3, symbol: 'AEON', token_address: AEON, pool_id: POOL, chain_id: 42161,
    market: {}, pool: {}, supply: {}, holders: {}, migration: {}, sources: {}, errors: []};
  async function source(name, collectValue) {
    try {
      const result = await collectValue();
      d.sources[name] = {status: 'ok'};
      return result;
    } catch (error) {
      const message = String(error.message).replace(/https?:\/\/\S+/g, '[URL]').slice(0, 260);
      d.sources[name] = {status: 'failed', error: message};
      d.errors.push({source: name, message});
      return null;
    }
  }
  const market = await collectUniswapMarket(request);
  d.market = {...market.market};
  d.market_source = {provider: market.provider, source_url: market.source_url, generated_at: market.generated_at};
  d.pool.liquidity_usd = market.market.liquidity_usd;
  const [latestRaw, birth, poolBirth] = await Promise.all([rpc('eth_blockNumber'), rpc('eth_getBlockByNumber', [hex(DEPLOY_BLOCK), false]), rpc('eth_getBlockByNumber', [hex(INIT_BLOCK), false])]);
  const latest = Number(BigInt(latestRaw));
  const at = await rpc('eth_getBlockByNumber', [hex(latest), false]);
  const end = timestamp(at), born = timestamp(birth), poolBorn = timestamp(poolBirth);
  const [start24, start7] = await Promise.all([86400, 604800].map(seconds =>
    end - seconds <= born ? DEPLOY_BLOCK : blockAt(rpc, end - seconds, latest)));
  const poolStart = Math.max(start24, INIT_BLOCK);
  if (BigInt(await pinnedCall(AEON, '0x313ce567', at)) !== 18n) throw Error('AEON decimals mismatch');
  d.blocks = {to: latest, hash: at.hash, to_ts: iso(end), from_24h: start24, from_7d: start7,
    first_24h_ts: iso(Math.max(born, end - 86400)), first_7d_ts: iso(Math.max(born, end - 604800)),
    pool_first_24h_ts: iso(Math.max(poolBorn, end - 86400)), deployed_at: iso(born)};
  const scan = async (address, start, topics) =>
    uniqueLogs(await getLogs(rpc, address, start, latest, topics, {maxStep: 50000}), address, topics[0], start, latest);
  const [mintLogs, burnLogs] = await Promise.all([
    source('mint', () => scan(AEON, start7, [TRANSFER, ZERO_TOPIC])),
    source('burn', () => scan(AEON, start7, [TRANSFER, null, ZERO_TOPIC])),
    source('holders', async () => { d.holders = indexedHolders(await blockscoutRequest(request, 'tokens/' + AEON, 'Blockscout token index'), new Date().toISOString()); }),
    source('migration', async () => {
      const totals = [{claims: 0, legacy_in: 0n, aeon_minted: 0n}, {claims: 0, legacy_in: 0n, aeon_minted: 0n}];
      for (const log of await scan(AEON, start7, [MIGRATION])) {
        if (log.topics.length !== 3) throw Error('Invalid Swapped event');
        const [legacy, minted] = words(log.data, 3);
        for (const row of (BigInt(log.blockNumber) >= start24 ? totals : totals.slice(1))) {
          row.claims++; row.legacy_in += legacy; row.aeon_minted += minted;
        }
      }
      for (const [i, row] of totals.entries()) d.migration[i === 0 ? 'day' : 'week'] =
        {claims: row.claims, legacy_in: units(row.legacy_in), aeon_minted: units(row.aeon_minted)};
    }),
    source('swaps', async () => {
      let buys = 0, sells = 0, buy = 0, sell = 0, net = 0;
      for (const log of await scan(PM, poolStart, [SWAP, POOL])) {
        const {aeon, usdc} = decodeSwap(log, {currency0: AEON, currency1: USDC});
        if (aeon > 0 && usdc < 0) { buys++; buy -= usdc; }
        else if (aeon < 0 && usdc > 0) { sells++; sell += usdc; }
        net -= aeon;
      }
      Object.assign(d.market, {buys, sells, buy_usdc: buy, sell_usdc: sell});
      Object.assign(d.pool, {swap_net_usdc: buy - sell, swap_net_aeon: net});
    }),
    source('lp_activity', async () => {
      d.pool.lp_activity = liquidityActivity(await scan(PM, poolStart, [MODIFY_LIQUIDITY, POOL]), poolStart, latest);
    }),
    source('pool_state', async () => {
      const state = decodeSlot0(await pinnedCall(STATE_VIEW, '0xc815641c' + POOL.slice(2), at));
      d.pool.state_view = {...state, ...virtualDepth(state, await pinnedCall(STATE_VIEW, '0xfa6793d5' + POOL.slice(2), at))};
    }),
    source('pool_reserves', async () => {
      const logs = await getLogs(rpc, PM, INIT_BLOCK, INIT_BLOCK, [INITIALIZE, POOL]);
      if (logs.length !== 1) throw Error('Pool initialization missing or ambiguous');
      const key = poolKey(logs[0]);
      if ((await rpc('web3_sha3', ['0x' + key.encoded])).toLowerCase() !== POOL) throw Error('Pool key hash mismatch');
      d.pool.key = {fee: key.fee, hooks: key.hooks, initialize_tx: key.initialize_tx};
      const reserves = decodeReserves(await pinnedCall(LENS, '0xf95138f2' + PM.slice(2).padStart(64, '0') + key.encoded, at), key, at);
      d.pool.has_custom_accounting = reserves.has_custom_accounting;
      if (!reserves.has_custom_accounting) Object.assign(d.pool, {usdc_reserve: reserves.usdc_reserve, aeon_reserve: reserves.aeon_reserve});
    })
  ]);
  const eventSum = (logs, start) => logs === null ? null :
    logs.filter(l => BigInt(l.blockNumber) >= start).reduce((sum, log) => {
      if (log.topics.length !== 3) throw Error('Invalid Transfer event');
      return sum + words(log.data, 1)[0];
    }, 0n);
  const supply = BigInt(await pinnedCall(AEON, '0x18160ddd', at));
  d.supply.total = units(supply);
  for (const [label, start] of [['24h', start24], ['7d', start7]]) {
    const minted = eventSum(mintLogs, start), burned = eventSum(burnLogs, start);
    d.supply['minted_' + label] = minted === null ? null : units(minted);
    d.supply['burned_' + label] = burned === null ? null : units(burned);
    await source('supply_' + label, async () => {
      // Before deployment the token had no supply. Include premint events in the first window.
      const baseline = start === DEPLOY_BLOCK ? 0n : BigInt(await pinnedCall(AEON, '0x18160ddd',
        await rpc('eth_getBlockByNumber', [hex(start - 1), false])));
      const change = supply - baseline;
      d.supply['change_' + label] = units(change);
      d.supply['reconciled_' + label] = minted === null || burned === null ? null : minted - burned === change;
      if (d.supply['reconciled_' + label] === false) throw Error('Supply and Transfer events do not reconcile');
    });
  }
  if ((await rpc('eth_getBlockByNumber', [hex(latest), false])).hash !== at.hash) throw Error('Chain snapshot reorg');
  d.generated_at = new Date().toISOString();
  d.date_bj = beijingDay(new Date(d.generated_at));
  d.status = d.errors.length ? 'partial' : 'ok';
  console.log(JSON.stringify({status:d.status, generated_at:d.generated_at, errors:d.errors, requests:diagnostics().requests}));
  return d;
}

function writeAtomic(file, value) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
}

export function saveResult(result, directory = DATA) {
  fs.mkdirSync(directory, {recursive:true});
  const file = path.join(directory, 'history.json');
  const history = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const snapshots = (Array.isArray(history.snapshots) ? history.snapshots : []).filter(row =>
    row.symbol === 'AEON' && row.token_address === AEON && row.pool_id === POOL && row.date_bj !== result.date_bj);
  snapshots.push(result);
  snapshots.sort((a, b) => a.date_bj.localeCompare(b.date_bj));
  writeAtomic(file, {schema_version: 3, symbol: 'AEON', snapshots});
  writeAtomic(path.join(directory, 'latest.json'), result);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) saveResult(await collect());
