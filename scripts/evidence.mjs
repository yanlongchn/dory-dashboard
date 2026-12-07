import {AEON, USDC, POOL, PM, HOOK, INIT_BLOCK} from './asset.mjs';
export const LENS = '0x0000001b173c3bbf3984d417d8614e3eed34865b';
export const INITIALIZE = '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438';
export function words(data, count) {
  if (!new RegExp('^0x[0-9a-f]{' + count * 64 + '}$', 'i').test(data || '')) throw Error('Incomplete ABI response');
  return Array.from({length: count}, (_, i) => BigInt('0x' + data.slice(2 + i * 64, 66 + i * 64)));
}
export function poolKey(log) {
  const w = words(log?.data, 5);
  if (log.removed || log.address?.toLowerCase() !== PM || log.topics?.length !== 4 ||
      log.topics[0]?.toLowerCase() !== INITIALIZE || log.topics[1]?.toLowerCase() !== POOL ||
      log.topics[2]?.toLowerCase() !== '0x' + AEON.slice(2).padStart(64, '0') ||
      log.topics[3]?.toLowerCase() !== '0x' + USDC.slice(2).padStart(64, '0') ||
      Number(BigInt(log.blockNumber)) !== INIT_BLOCK) throw Error('Pool Initialize identity mismatch');
  if (w[0] !== 0n || w[1] !== 60n || w[2] !== BigInt(HOOK)) throw Error('Unexpected pool key');
  return {currency0: AEON, currency1: USDC, fee: Number(w[0]), tick_spacing: Number(w[1]),
    hooks: '0x' + w[2].toString(16).padStart(40, '0'), encoded: log.topics[2].slice(2) + log.topics[3].slice(2) + log.data.slice(2, 194),
    initialize_tx: log.transactionHash, block: INIT_BLOCK};
}
export function decodeReserves(data, key, block) {
  const w = words(data, 14), permissions = Number(BigInt(key.hooks) & 0x3fffn);
  if (w[11] !== BigInt(permissions) || w[12] > 1n || (w[12] === 1n) !== !!(permissions & 15) || w[13] > 7n)
    throw Error('Reserve lens hook flags mismatch');
  // Arbitrum EVM NUMBER is the L1 block, unlike eth_getBlockByNumber's L2 number.
  if (block.l1BlockNumber && w[9] !== BigInt(block.l1BlockNumber)) throw Error('Reserve lens L1 snapshot mismatch');
  if (w[6] <= 0n || w[6] >= 2n ** 160n || w[8] >= 2n ** 128n) throw Error('Invalid pool state');
  return {aeon_reserve: Number(w[0]) / 1e18, usdc_reserve: Number(w[1]) / 1e6,
    has_custom_accounting: w[12] === 1n, hook_stats_status: Number(w[13]),
    semantics: 'fee-excluded core liquidity principal; excludes fees, donations and hook-held assets',
    block: Number(BigInt(block.number)), block_hash: block.hash, lens_l1_block: Number(w[9]), lens: LENS};
}
export function indexedHolders(j, collectedAt) {
  if (j?.address_hash?.toLowerCase() !== AEON || j.type !== 'ERC-20' || j.decimals !== '18' ||
      !/^\d+$/.test(j.holders_count) || !Number.isSafeInteger(Number(j.holders_count))) throw Error('Holder index token identity/count mismatch');
  return {count: Number(j.holders_count), status: 'indexed', as_of: collectedAt,
    source: 'https://arbitrum.blockscout.com/api/v2/tokens/' + AEON,
    timing: 'retrieval time; indexer does not expose an exact indexed block or update timestamp'};
}
export const STATE_VIEW = '0x76fd297e2d437cd7f76d50f01afe6160f86e9990';
export const POSITION_MANAGER = '0xd88f38f930b7952f2db2432cb002e7abbf3dd869';
export const MODIFY_LIQUIDITY = '0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec';
export function decodeSlot0(data) {
  const w=words(data,4);
  const tick=w[1] >= 1n<<255n?w[1]-(1n<<256n):w[1];
  if(w[0]<=0n||w[0]>=1n<<160n||tick < -887272n||tick>887272n||w[2]>=1n<<24n||w[3]>1000000n)throw Error('Invalid StateView slot0');
  return {sqrt_price_x96:w[0].toString(),tick:Number(tick),protocol_fee:Number(w[2]),lp_fee:Number(w[3]),
    price_usdc_per_aeon:(Number(w[0])/2**96)**2*1e12};
}
export function liquidityActivity(logs,firstBlock,lastBlock){
  let adds=0,removes=0,zero=0,official=0;const seen=new Set(),txs=new Set();
  for(const l of logs){
    if(l.removed||l.address?.toLowerCase()!==PM||l.topics?.length!==3||l.topics[0]?.toLowerCase()!==MODIFY_LIQUIDITY||l.topics[1]?.toLowerCase()!==POOL||!/^0x0{24}[0-9a-f]{40}$/i.test(l.topics[2]||'')||!/^0x[0-9a-f]{64}$/i.test(l.transactionHash||'')||!/^0x[0-9a-f]+$/i.test(l.logIndex||'')||!/^0x[0-9a-f]+$/i.test(l.blockNumber||''))throw Error('Invalid ModifyLiquidity log');
    const block=Number(BigInt(l.blockNumber));if(block<firstBlock||block>lastBlock)throw Error('LP event outside requested window');
    const id=l.transactionHash.toLowerCase()+':'+BigInt(l.logIndex);if(seen.has(id))throw Error('Duplicate LP event');seen.add(id);txs.add(l.transactionHash.toLowerCase());
    const w=words(l.data,4),delta=w[2]>=1n<<255n?w[2]-(1n<<256n):w[2];
    if(delta>0n)adds++;else if(delta<0n)removes++;else zero++;
    if(l.topics[2].slice(-40).toLowerCase()===POSITION_MANAGER.slice(2))official++;
  }
  return {add_events:adds,remove_events:removes,zero_delta_events:zero,total_events:logs.length,transactions:txs.size,position_manager_events:official,
    single_withdrawal_pct:null,lp_owner:null,automation_status:'unverified',note:'Event sender is a routing contract, not proof of NFT ownership or automated operation; no withdrawal value percentage inferred from liquidityDelta.'};
}

export function virtualDepth(state,liquidityData){
 const L=words(liquidityData,1)[0];if(L>=1n<<128n)throw Error('Invalid active liquidity');
 const sqrt=Number(BigInt(state.sqrt_price_x96))/2**96;
 if(!Number.isFinite(sqrt)||sqrt<=0)throw Error('Invalid square root price for virtual reserves');
 const virtualUSDC=Number(L)*sqrt/1e6;
 return {active_liquidity:L.toString(),virtual_aeon:Number(L)/sqrt/1e18,virtual_usdc:virtualUSDC,virtual_equivalent_tvl_usdc:2*virtualUSDC,
  virtual_semantics:'Local constant-active-L virtual reserves, not fee-excluded principal, withdrawable funds or treasury backing; crossing ticks requires a new liquidity curve.'};
}
