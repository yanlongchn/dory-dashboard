# AEON 市场监控

[线上看板](https://yanlongchn.github.io/dory-dashboard/)跟踪 Arbitrum One 上从旧币迁移到的 AEON，使用指定 Uniswap v4 AEON/USDC 池。现有 Pages 地址沿用，行情、每日快照和图表使用 AEON 的独立记录。详见[监测口径](docs/monitoring-rules.md)。

行情通常在每小时第 7、37 分钟采集。北京时间每天 22:00 采集全链快照和行情，因此 22:07 无重复任务。GitHub 定时触发可能延迟。

监测工作流每小时第 17、47 分钟及发布结束后检查。行情过 45 分钟时补行情，22:25 后仍缺当晚快照时补全量。发布失败的同一轮最多尝试三次，达到上限后冷却 30 分钟再判断。Mac 上的 LaunchAgent 每十分钟检查并根据工作流状态补触发监测，使用现有 GitHub CLI 登录。

采集入口为 `node scripts/update-market.mjs` 和 `node scripts/update-data.mjs`。可通过 `ARBITRUM_RPC_URL` 和 `BLOCKSCOUT_API_KEY` 配置采集。线上健康检查为 `node scripts/site-health.mjs`。
