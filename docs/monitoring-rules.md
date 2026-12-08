# AEON 监测口径

资产为 Arbitrum One 上的 AEON，合约 `0x13140c368ed9edb0ad446ef2a6fd4df6ef241319`。行情使用 [Uniswap AEON/USDC v4 池](https://app.uniswap.org/explore/pools/arbitrum/0xc49d2f2793ac232a75c9df2ac8243f1fe3e39e5ac1747642c1f1d78b96e8f2a6?chart=price)。池身份由 [Initialize 事件](https://arbiscan.io/tx/0x35fecc098243f6d7fc318b0447e0ac19766e2941d0a528a1620ed8cf48481c86) 和两侧代币精度核对。

## 业务规则

根据 2026 年 12 月 8 日用户确认：

- AEON 为 DORY 官方迁移后的新币。
- AEON 开矿和卖出均无限制。
- AEON 收益规则沿用 DORY。按既有基础计产口径，设计产本金为 E U，基础日收益为 E × 0.85% U，每天结算 96 次，每次按当次结算价换算为 AEON。累计收益额度为 E × 200% U，按结算时的 U 价值累计。

以上为业务口径。实际计产、领取和到账以账户或结算流水为准。

## 链上统计

- 链上窗口为滚动 24 小时和 7 日。新币发行前的窗口截到合约部署，池事件最多回溯到池初始化。价格涨跌需要相应历史基线。
- Swap 按两侧代币方向统计事件与 USDC 净流入。ModifyLiquidity 统计加减仓事件次数。该池含自定义会计 Hook，两侧精确本金不展示，TVL 与虚拟储备保留各自口径。
- 当前 totalSupply 与历史区块读数的差额独立于 Transfer 统计。零地址两侧分别识别发行和销毁，并全精度对账。代币发行前基线为零。
- 兑换监测使用 [AEON 合约已验证 ABI](https://sourcify.dev/server/v2/contract/42161/0x13140c368ed9edb0ad446ef2a6fd4df6ef241319?fields=abi) 中的 Swapped 事件。次数按事件计，兑换发行已计入总发行；事件数无需等同钱包数。
- 持币地址由 Blockscout 索引提供，页面标注读取时间。数据缺失留空，实际零值照实显示。旧币的市场和每日数据留在 Git 历史中。
