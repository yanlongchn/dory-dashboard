# DORY 每日监控 Dashboard

看板展示 GitHub Actions 每日快照，并支持读取最新 Uniswap 行情。空缺指标按采集结果显示。界面提供日间与夜间主题，价格、资金、供应和成交指标按屏幕宽度重排。

## 发布地址

https://yanlongchn.github.io/dory-dashboard/

## 数据口径

- 网络：Arbitrum One
- DORY：`0x33b49f2264e85bB124d2730DC180182717D436Ae`
- USDC：`0xaf88d065e77c8cC2239327C5EDb3A432268e5831`
- Uniswap v4 Pool ID：`0xec6e37b2d66aa5ef5a9fc296b4da3474b121f512428dd425a51c6424955fc5eb`
- PoolManager：`0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32`
- X9 Charter：`0xecdDa172D2E8aa8efF55500fD28Da828CFfbc5B0`
- Zero Transfer与X9C原始认购销毁永久分列。X9C需原始TicketMinted、对应tokenId的ERC721 Mint、准确payer→dEaD金额三重一致；剔除拆分费用。dEaD不视为totalSupply减少。
- 7日Zero Transfer、X9C认购和Mint新增发行直接扫描完整7日范围，不累加可能重叠的滚动快照。X9C比率分母为Zero→非Zero新增发行，不称矿工理论产出。
- Swap解码前核验指定池的币种与精度；初始化事件的PoolKey哈希必须等于指定Pool ID。初始化基础费为1%，与用户提供的3%–5%总费用情景分列。
- 两侧本金通过官方ReservesLens固定区块读取全流动性曲线，不含未领取费用、捐赠或hook持有资产；不使用共享合约余额或TVL/2。该池hook没有return-delta权限。
- 归档调用验证chainId与相同L2区块哈希；lens在Arbitrum返回L1 NUMBER，与区块l1BlockNumber对照。供应比较从起始事件块前一块至固定终点。
- Blockscout持币数为核对币种、地址、精度后的索引快照；显示取回时间，不称精确链上更新时间。无同源7日前快照时不计算周变化。
- 5000U整数倍±8%的BUY按整笔交易归并，并剔除同笔BUY+SELL往返。`candidate_pools`为兼容历史快照保留的字段名，表示5000U金额份数，不表示实际矿池数、参与门槛或全量矿工本金；跨交易套利与复投仍未全量识别，不称新增用户。
- LP费用情景按快照StateView的当前LP费率估算，撤下早期3%–5%区间；不称X9已实现收入。示例计产美元额度与实际产币数量、领取、卖出分别展示。

## 11 月 9 日监控口径更新

根据用户最新确认，X9 App 内卖出 DORY 在任何价格下均自动转为算力复投。现金买卖仅在社区线下进行，团队可随时与持有人协商，以现金回收 DORY。页面已撤下旧的价格观察线。详见[每日监控规则](docs/monitoring-rules.md)。

## 5000U 与 10000U 开矿监测

X9 路由可以在同一笔交易先卖 DORY，再用卖出净额与账户支付的 USDC 一起买回 DORY。回执资金对账和后续同址 90/10 分流匹配后，按两条腿的合计投入分为约 5000U 和 10000U 两档。详见[采集口径](docs/monitoring-rules.md#x9-合并买回与销毁)。

## U 本位挖矿口径

来源为用户补充的16张图片（IMG_0024—IMG_0039）及用户随后确认的结算口径；属于资料/业务定义，不自动视为合约已核验事实。完整定义、公式与修正边界见[挖矿规则](docs/mining-rules.md)。

- 参与金额不限；5000USD只作为示例及历史BUY金额筛选单位。
- 用户复核后最终确认U本位：本金E U，累计上限2E U等值DORY（200%），按结算U价值核算；此前币本位表述撤回。
- 日计产比例0.0085（0.85%）；每15分钟一次，每天96次。单次比例保持`0.0085/96`计算，不采用已撤回的48次或0.00017708。
- 第i次币数`q_i=(E*0.0085/96)/P_i`，`P_i`为当次结算价格（USD/DORY）；日产DORY为96次币数之和，不能用当前行情、日末价格或普通算术均价替代逐次价格。
- 5000USD示例：日计产美元额度42.50USD，单次0.442708333…USD；实际日产币数缺少96次结算记录时保持未知，不当作实际卖压。
- 社区/SVIP加速最高70%，替换早期约30%的机制表述；不是全体矿工统一奖励，不擅自叠加到基础日产出。六项收益为个人、邀请、社区、级别、合伙人、办公室；邀请不改变200%本金公式，Claim由钱包自行签名。
- 课程中的直推、小区档位和级差按历史资料展示。链上供应以 totalSupply 与 Mint−Zero 对账为准。

## Uniswap 官方行情

行情使用用户指定池页面背后的官方服务。GetPool 返回美元报价、24h 成交额、TVL 及币种信息；GetPoolHistoryPrice 提供 DORY/USDC 历史价格点。采集端校验 Arbitrum、Pool ID、V4、两侧代币地址与精度。价格图展示原始历史点，并在滑杆中提供时间和 USDC/DORY 读数。

服务仅允许 Uniswap 网页跨域访问，因此由 GitHub Actions 采集为同站 JSON。首次打开、手动刷新和每 30 分钟自动刷新均读取该文件。接口失败保留上次成功文件及原采集时间，超过 90 分钟显示更新延迟。完整链上快照中的 BUY / SELL 来自池 Swap 事件。

## 每日更新与部署

工作流 `.github/workflows/dory-daily.yml` 每天北京时间 22:00 计划运行，也支持手动运行和代码推送触发。GitHub 的定时任务可能延迟，页面始终显示实际快照时间。看板打开时读取行情，保持可见时每 30 分钟刷新；切回页面时若已间隔 30 分钟，会立即补刷。行情和每日快照分别标注更新时间。后台通常在每小时第 7、37 分钟采集 Uniswap 官方行情服务，保存到 data/market.json 并部署。22:00 的运行同时采集行情和完整链上数据，因此 22:07 不重复刷新。

流程：验证脚本 → 行情及链上24h/7日采集 → 保存 `data/latest.json` → 按北京时间日期更新 `data/history.json` → 提交快照 → 部署 GitHub Pages。重复运行覆盖同一天快照；部分采集失败以状态和错误记录保留，不填虚假零值。超过36小时的快照显示过期并关闭风险灯颜色。

仓库 Settings → Pages → Source 设为 **GitHub Actions**。发布产物只含页面脚本和数据，不包含研究交接文档或采集源代码。

公共 RPC 有超时、限流和历史日志范围限制。可在仓库 Actions secrets 中配置 `ARBITRUM_RPC_URL` 作为可选 RPC；不要提交任何凭据。

Blockscout旧实例API可能返回HTTP 403。配置Actions secret `BLOCKSCOUT_API_KEY` 后，持币索引与X9C已验证源码改用官方通用API `https://api.blockscout.com/42161/api/v2/`。可从 https://dev.blockscout.com/ 申请API key；无密钥时保留旧公开接口尝试，受限会明确报错，不支付x402、不补造数据。密钥仅在采集端使用，不进入网页、JSON或错误日志。X9C仍须核对同区块运行字节码及原始Mint三重证据；持币数仍为索引快照，同一Blockscout索引的历史来源标识保持兼容。新采集不能补填过去缺失的索引快照；每日留档显示失败原因，真实零值与接口受限分开。

## 本地验证

需要 Node.js 22 或更新版本，无第三方 npm 依赖。

```sh
node --check dashboard.js
node --check monitoring.js
node --check scripts/update-data.mjs
node scripts/check-dashboard.mjs
node scripts/verify-data.mjs
node scripts/verify-uniswap-market.mjs
node scripts/verify-evidence.mjs
node scripts/verify-monitoring.mjs
node scripts/update-market.mjs
node scripts/update-data.mjs
python3 -m http.server 8080
```

打开 http://127.0.0.1:8080 。采用系统 HTTP 代理的 Node 版本可用 `NODE_USE_ENV_PROXY=1` 运行采集。

采集范围限于可归类的链上事件与窗口。显式processPendingBurn仅在直接调用参数与Zero Transfer账户匹配时单列。采集完成不会自动判定结构安全。

观察灯阈值：USDC本金与供应按增减方向；价格24h超过±3%；SELL/BUY超过1.1为红、低于0.9为绿；X9C/新增发行仅作中性流通转出参考，不以20%/100%阈值判定经营安全。无分母、无证据或过期保持灰色。本金减少、供应增加、SELL/BUY>1.1中至少两项出现时提示资金/供应承压，其余情况显示资金与供应快照或采集状态。价格曲线使用 Uniswap 官方历史价格点，区间与采集时间在图下展示。

依据：[Uniswap v4储备口径](https://developers.uniswap.org/docs/protocols/v4/guides/reading-pool-reserves)、[X9C已验证源码](https://arbitrum.blockscout.com/address/0xecdda172d2e8aa8eff55500fd28da828cffbc5b0?tab=contract)、[Blockscout索引](https://arbitrum.blockscout.com/api/v2/tokens/0x33b49f2264e85bb124d2730dc180182717d436ae)。

供应与事件对账分别读取真实totalSupply变化，再对照同窗口Mint与Zero Transfer净额（1e-6 DORY容差）；不以事件净额替代供应调用。对账不一致时记录差额、保留原始证据并关闭观察灯。历史价格使用 Uniswap GetPoolHistoryPrice，24h / 7 日涨幅用该接口对应窗口的历史点计算，快照记录实际比较起止时间。

## 课程补充后的每日机制监控

当前监控规则版本为 `2026-11-09-x9-terminal`。课程口述仍按历史材料标记。完整口径与边界见[每日监控规则](docs/monitoring-rules.md)。公开产物只发布必要规则摘要，不含录音、私密案例或本地路径。

- 直推一次性10%、V1—V7小区档位、级差、静态/动态共用200%额度标注为课堂口述；不自动当成链上已验证规则。
- 社区口述公式为小区金额×0.0085×等级比例，不能把70%统一加在个人基础日产上。Atlas官方公告公式Ψ=H+min(C,μH)已直接核对。页面展示公告公式和参数定义。
- 新`monitoring.js`供页面与采集器共用，每日快照保留`monitoring`规则版本、24h/7日Mint−Zero与独立供应变化对账、其他/未知销毁比例及九项经营证据缺口。经营状态独立于采集status；缺失值保持null。
- 705B 收款与 X9 Charter 原始认购分开统计。X9C→dEaD不抵扣totalSupply，也不冒充平台收入。
- 会议付费销毁、直播质押、打赏转账、持仓准入各自追踪；不以未分类销毁或历史宣传用户数填充应用指标。
- 额度演算恢复为本金U、剩余U额度两项输入，基础日额E×0.0085 U，每次日额/96按当次币价换币；仅基础计产假设天数，不计算未取得参数的Atlas个人收益。剩余额度0与无效输入明确提示。
- 页面新增脚本与公开口径文档由Pages工作流一并发布；保留核心表格与历史价格曲线。

### 705B链上观察

新增完整24h/7日DORY流入、同区块DORY余额、同笔同转出方90%→Zero / 10%→705B分流组数、去重转出地址数、对应金额及未匹配流入。仅观察Transfer模式，不替代Pending状态、开矿本金或NFT分红核验。Zero分流腿已包含在原销毁总量中，五类销毁分类继续保持互斥。分流数据缺失时按采集状态显示。

公开latest/history仅保留候选统计，不保留逐笔候选哈希或钱包示例。重跑时清理旧快照示例字段，保留原始指标、日期和采集时间；私人逐笔核验留在本地。

### 日间 / 夜间配色

页首按钮切换配色，文字、价格图、表格、状态灯和表单同步适配。首次跟随系统，手动选择保存在本机浏览器localStorage（dory-color-theme），刷新后保留，其他同站标签页同步；存储受限时仍可切换。主题脚本在首次绘制前应用选择，切换只重绘图表，不重新采集数据。手机端导航单独成行，打印使用日间配色。

## 2026-10-18资料更新验收范围

新增官方StateView快照价格和当前费率、24h ModifyLiquidity加减仓事件；官方PositionManager是路由，非实际LP所有人或自动化证明。90/10展示新开矿/复投指纹候选地址、交易及合计DORY；不证明算力登记。

十档分布只保存2026-10-18资料基线，缺完整账本不自动计算日变化；40169与40175相差6，剔除4个地址尚未完全对账。标准Transfer签名已经RPC独立哈希核对，不采纳资料“fake topic”判断。

本轮没有创建资料中所述30分钟通知任务，也没有公开个人钱包、收益或原始文档。

补充复核：资料约1831万与活跃L推算的虚拟等价深度一致，不是实际TVL或可提款USDC。pool_state新增同区块active_liquidity与virtual_*指标，页面与ReservesLens实际USDC本金并列，避免将虚拟储备当资金准备金。

## 部署修复与定时监测

Pages 部署直接使用上传步骤返回的 artifact ID，避免发布包刚上传后列表接口返回空结果导致部署失败。发布包附带 `deployment.json`，记录实际提交、运行 ID、运行次数及两个数据时间；部署成功后核对公开网页、脚本、指定 Uniswap 池行情与每日快照，线上版本相符才算部署完成。

独立工作流 `DORY deployment monitor` 在 GitHub Actions 上运行，每小时第 17、47 分钟检查，并在采集/部署工作流结束后立即检查；不依赖本地电脑开机。GitHub 调度可能延迟，页面显示实际采集时间。

- 行情超过 45 分钟时补采行情。北京时间 22:25 后仍缺当晚 22:00 的全链快照时补采全量数据。网页或数据不可读取、版本不一致时检查是否需重新发布。
- 有任务正在运行时等待，避免重复部署。新数据已入库而网站超过 15 分钟仍落后时重新部署；存储数据过期时重新采集并部署。
- 失败任务仅重跑失败的 job，初次加重试最多 3 次；30 分钟内的连续自动恢复发布最多 3 轮。达到上限后进入冷却，监测日志保留失败原因。冷却后如线上仍异常，可发起新一轮并重新判断应补采还是仅发布。GitHub 失败通知由账号的 Actions 通知设置决定。

本地回归：`node scripts/verify-deployment.mjs`。只读线上检查：`node scripts/site-health.mjs`。手动恢复入口为主工作流的 Run workflow，可选择 `deploy_only` 仅发布已有数据，`market_only` 只采集和发布行情，或 `collect_and_deploy` 采集并发布全量数据。

本机另用 macOS LaunchAgent 每 10 分钟运行 `scripts/local-watchdog.mjs`。线上数据逾期或读取异常时，它先检查生产和监测工作流的运行状态，再通过已有 GitHub CLI 登录触发监测。生产任务耗尽重试或手动触发的监测失败后，本机等待 30 分钟再补触发。它独立于 GitHub 的定时触发，依赖本机已登录、处于唤醒状态且能访问 GitHub。GitHub Actions 仍承担采集与部署。
