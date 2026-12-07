const DATA_MARKET = './data/market.json';
const POOL = '0xc49d2f2793ac232a75c9df2ac8243f1fe3e39e5ac1747642c1f1d78b96e8f2a6';
const TOKEN = '0x13140c368ed9edb0ad446ef2a6fd4df6ef241319';
const $ = id => document.getElementById(id);
const known = Number.isFinite;
const fmt = (n, digits = 2) => known(n) ? n.toLocaleString('zh-CN', {maximumFractionDigits:digits}) : '暂无数据';
const money = n => known(n) ? '$' + fmt(n,0) : '暂无数据';
const asOf = value => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '暂无时间';
const set = (id, value) => { $(id).textContent = value; };
const isAeon = d => d?.symbol === 'AEON' && d.pool_id === POOL && d.chain_id === 42161;
let chartGeometry, chartHoverIndex = null, chartSelectedIndex = null;
let historyCollectedAt, pricesAll = [], chartRange = 'all', lastMarketAttempt = 0;

async function read(url) {
  const r = await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(15000)});
  if (!r.ok) throw Error('HTTP ' + r.status);
  return r.json();
}

function row(values) {
  const tr = document.createElement('tr');
  for (const value of values) {
    const td = document.createElement('td');
    td.textContent = value;
    tr.append(td);
  }
  return tr;
}

async function loadMarket() {
  const button = $('marketBtn');
  if (button.disabled) return;
  button.disabled = true;
  lastMarketAttempt = Date.now();
  try {
    const d = await read(DATA_MARKET);
    if (!isAeon(d) || d.provider !== 'Uniswap' || !(d.market?.price_usd > 0)) throw Error('行情池身份或报价不匹配');
    set('price', '$' + fmt(d.market.price_usd,8));
    set('volume', money(d.market.volume_24h));
    set('tvl', money(d.market.liquidity_usd));
    set('chg24', known(d.market.change_24h_pct) ? fmt(d.market.change_24h_pct) + '%' : '窗口不足或缺数据');
    set('marketAsOf', asOf(d.generated_at) + ' · 北京时间');
    set('srcMarket', Date.now() - Date.parse(d.generated_at) > 90 * 60000 ? '行情：更新延迟' : '行情：Uniswap');
    const points = d.price_history?.filter(p => known(p.t) && known(p.p) && p.p > 0);
    if (points?.length) {
      pricesAll = points.sort((a,b) => a.t - b.t);
      historyCollectedAt = d.history_generated_at || d.generated_at;
      drawChart();
    }
  } catch (error) { set('srcMarket','行情读取失败 · ' + error.message); }
  finally { button.disabled = false; }
}

function renderSnapshot(d) {
  const {market:m, pool:p, supply:s, migration:g} = d;
  set('reportDate', d.date_bj + ' · 每日数据观察');
  set('snapshotTime', '采集于 ' + asOf(d.generated_at) + ' · 北京时间');
  set('srcChain', Date.now() - Date.parse(d.generated_at) > 36 * 3600000 ? '快照：已过期' : d.status === 'ok' ? '快照：采集完成' : '快照：部分数据缺失');
  set('srcRpc', 'Arbitrum 区块 ' + d.blocks.to);
  set('srcHolders', d.holders.count == null ? '持币地址：索引缺失' : '持币地址：' + asOf(d.holders.as_of));
  set('reserve', money(p.usdc_reserve));
  set('supply', fmt(s.total,0));
  set('supplyDelta', fmt(s.change_24h,0));
  set('holders', fmt(d.holders.count,0));
  set('coverage', '链上覆盖自 ' + asOf(d.blocks.first_7d_ts) + ' 起。24 小时与 7 日的窗口早于发行时，从发行算起；换手和流动性事件从入池算起。');
  const metrics = [
    ['24h 池买入 / 卖出 Swap 事件', fmt(m.buys,0) + ' / ' + fmt(m.sells,0)],
    ['24h 池买入 / 卖出资金', money(m.buy_usdc) + ' / ' + money(m.sell_usdc)],
    ['24h 池 Swap 净流入', money(p.swap_net_usdc)],
    ['池内 AEON 本金', fmt(p.aeon_reserve)],
    ['24h 流动性增加 / 减少事件', fmt(p.lp_activity?.add_events,0) + ' / ' + fmt(p.lp_activity?.remove_events,0)],
    ['链上池价 · USDC/AEON', fmt(p.state_view?.price_usdc_per_aeon,8)],
    ['24h / 7日净供应变化', fmt(s.change_24h) + ' / ' + fmt(s.change_7d)],
    ['24h / 7日新增发行', fmt(s.minted_24h) + ' / ' + fmt(s.minted_7d)],
    ['24h / 7日零地址销毁', fmt(s.burned_24h) + ' / ' + fmt(s.burned_7d)],
    ['24h / 7日 Swapped 事件', fmt(g.day?.claims,0) + ' / ' + fmt(g.week?.claims,0)],
    ['24h / 7日兑换发行 AEON', fmt(g.day?.aeon_minted) + ' / ' + fmt(g.week?.aeon_minted)],
    ['24h / 7日供应事件对账', [s.reconciled_24h,s.reconciled_7d].map(v => v === true ? '相符' : v === false ? '不相符' : '数据不足').join(' / ')],
  ];
  $('metricRows').replaceChildren(...metrics.map(row));
  set('sourceErrors', d.errors.map(e => e.source + ' · ' + e.message).join('；'));
}

async function deepScan() {
  const button = $('chainBtn');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const d = await read('./data/latest.json');
    if (!isAeon(d) || d.token_address !== TOKEN) throw Error('链上快照身份不匹配');
    renderSnapshot(d);
    const h = await read('./data/history.json');
    $('historyRows').replaceChildren(...(h.snapshots || []).filter(s => isAeon(s) && s.token_address === TOKEN)
      .slice().reverse().map(s => row([s.date_bj, asOf(s.generated_at), fmt(s.supply?.total,0), money(s.pool?.usdc_reserve), fmt(s.migration?.day?.aeon_minted)])));
  } catch (error) { set('refreshNote','快照或留档读取失败 · ' + error.message); }
  finally { button.disabled = false; }
}
function visiblePrices(){
 if(chartRange==='all'||!pricesAll.length)return pricesAll;
 const start=pricesAll.at(-1).t-Number(chartRange)*86400000;
 return pricesAll.filter(point=>point.t>=start);
}
function priceDate(t){return new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}
function setRange(r,el){
 chartRange=r;chartHoverIndex=null;chartSelectedIndex=null;
 document.querySelectorAll('.cbtn').forEach(button=>{button.classList.remove('active');button.setAttribute('aria-pressed','false')});
 el.classList.add('active');el.setAttribute('aria-pressed','true');drawChart();
}
function themeColor(name,fallback){return window.getComputedStyle?.(document.documentElement).getPropertyValue(name).trim()||fallback}
function drawChart(){
 const points=visiblePrices(),cv=$('chart'),box=cv.getBoundingClientRect();
 if(!points.length||box.width<=0||box.height<=0)return;
 const dpr=devicePixelRatio||1,W=box.width,H=box.height,L=W<400?48:62,R=14,T=18,B=33,PH=H-T-B;
 cv.width=W*dpr;cv.height=H*dpr;
 const x=cv.getContext('2d');x.scale(dpr,dpr);
 const low=Math.min(...points.map(point=>point.p)),high=Math.max(...points.map(point=>point.p));
 const padding=Math.max((high-low)*.05,high*.005),min=Math.max(0,low-padding),max=high+padding;
 const first=points[0],last=points.at(-1),span=Math.max(1,last.t-first.t);
 const px=i=>points.length===1?(L+W-R)/2:L+(points[i].t-first.t)/span*(W-L-R);
 const py=p=>T+(max-p)/(max-min)*PH;
 chartGeometry={points,W,H,L,R,T,PH,px,py};
 x.clearRect(0,0,W,H);x.strokeStyle=themeColor('--chart-grid','#dce6f1');x.fillStyle=themeColor('--chart-label','#4d617d');x.font='10px sans-serif';x.lineWidth=1;
 for(let j=0;j<=4;j++){
   const y=T+j*PH/4;
   x.beginPath();x.moveTo(L,y);x.lineTo(W-R,y);x.stroke();x.fillText(fmt(max-j*(max-min)/4,5),1,y+3);
 }
 const color=themeColor('--navy','#184cad');
 x.beginPath();points.forEach((point,i)=>{if(i===0)x.moveTo(px(i),py(point.p));else x.lineTo(px(i),py(point.p))});
 x.strokeStyle=color;x.lineWidth=2;x.stroke();
 x.lineTo(px(points.length-1),T+PH);x.lineTo(px(0),T+PH);x.closePath();x.fillStyle=color;x.globalAlpha=.09;x.fill();x.globalAlpha=1;
 x.fillStyle=themeColor('--chart-label','#4d617d');
 const step=Math.max(1,Math.ceil(points.length/(W<500?4:8)));
 for(let i=0;i<points.length;i+=step){
   const date=new Date(points[i].t);
   const label=span>365*86400000?String(date.getUTCFullYear()).slice(2)+'/'+(date.getUTCMonth()+1):(date.getUTCMonth()+1)+'/'+date.getUTCDate();
   x.fillText(label,px(i)-11,H-7);
 }
 $('chartMeta').textContent='最新 '+fmt(last.p,6)+' · 区间高 '+fmt(high,6)+' · 低 '+fmt(low,6)+' · '+points.length+' 个价格点';
 $('chartNote').textContent='Uniswap 官方历史价格 · AEON/USDC · '+priceDate(first.t)+' 至 '+priceDate(last.t)+'。'+(historyCollectedAt?' 采集于 '+asOf(historyCollectedAt)+'。':'');
 const slider=$('chartScrubber');slider.disabled=false;slider.max=points.length-1;
 const selected=Math.min(chartSelectedIndex??points.length-1,points.length-1);slider.value=selected;renderPriceReading(selected,chartHoverIndex!==null);
 if(chartHoverIndex!==null){
   const point=points[chartHoverIndex];
   if(point){x.save();x.strokeStyle=color;x.setLineDash([3,4]);x.beginPath();x.moveTo(px(chartHoverIndex),T);x.lineTo(px(chartHoverIndex),T+PH);x.stroke();x.restore()}
 }
}
function renderPriceReading(index,tooltip=false){
 const g=chartGeometry,point=g?.points[index];if(!point)return;
 const text=priceDate(point.t)+' · '+fmt(point.p,6)+' USDC/AEON';
 $('chartReadout').textContent=new Date(point.t).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'});
 $('chartAccessible').textContent=text;$('chartScrubber').setAttribute?.('aria-valuetext',text);
 const tip=$('chartTooltip');tip.hidden=!tooltip;
 if(tooltip){tip.textContent=text;tip.style.left=Math.max(8,Math.min(g.px(index)+12,g.W-235))+'px';tip.style.top='22px'}
}
function initEditorial(){
 if(typeof AeonTheme!=='undefined'){AeonTheme.syncButton();$('themeToggle').addEventListener?.('click',()=>AeonTheme.toggle());AeonTheme.subscribe(()=>{if(pricesAll.length)drawChart()})}
 const cv=$('chart');
 const point=e=>{
   if(!chartGeometry)return;
   const g=chartGeometry,box=cv.getBoundingClientRect(),target=e.clientX-box.left;
   let nearest=0;
   for(let i=1;i<g.points.length;i++)if(Math.abs(g.px(i)-target)<Math.abs(g.px(nearest)-target))nearest=i;
   chartHoverIndex=nearest;chartSelectedIndex=nearest;drawChart();
 };
 cv.addEventListener?.('pointermove',e=>{if(e.pointerType!=='touch')point(e)});cv.addEventListener?.('click',point);cv.addEventListener?.('pointerleave',()=>{chartHoverIndex=null;$('chartTooltip').hidden=true;if(pricesAll.length)drawChart()});
 $('chartScrubber').addEventListener?.('input',e=>{chartSelectedIndex=Number(e.target.value);chartHoverIndex=chartSelectedIndex;drawChart()});$('chartScrubber').addEventListener?.('blur',()=>{chartHoverIndex=null;$('chartTooltip').hidden=true;if(pricesAll.length)drawChart()});
}

initEditorial();
window.addEventListener('resize', drawChart);
void deepScan();
void loadMarket();
setInterval(() => { if (!document.hidden && Date.now() - lastMarketAttempt >= 30 * 60000) void loadMarket(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastMarketAttempt >= 30 * 60000) void loadMarket(); });
