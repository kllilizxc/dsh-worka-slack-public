# Slack 桌面收件场景调研

本机没有公网回调地址时，以具备 connections:write 的应用令牌调用 POST https://slack.com/api/apps.connections.open，使用返回的临时 URL 建立出站 WebSocket。收到事件后按 envelope_id 确认。连接会定期刷新，需要处理 disconnect 与 refresh_requested。[Socket Mode 官方指南](https://docs.slack.dev/apis/events-api/using-socket-mode/)

用户配置时，分别用机器人和用户令牌调用 POST https://slack.com/api/auth.test，展示身份与工作区。invalid_auth 表示凭据无效，token_revoked 表示令牌已撤销。身份有效后仍要检查读取频道历史所需的权限，业务方法可能返回 missing_scope。[auth.test 官方文档](https://docs.slack.dev/reference/methods/auth.test/)

补齐期间，GET https://slack.com/api/conversations.history 按频道与 oldest 游标读取，线程使用 conversations.replies。HTTP 429 的 Retry-After 以秒计。用户在冷却时重复点击刷新应复用排队任务，重启后也应保留最早可执行时间。[Web API 限流规则](https://docs.slack.dev/apis/web-api/rate-limits/)

实际开发者曾把周期性断线当作部署故障，Slack 维护者确认连接刷新属于预期行为。界面应区分主动暂停、凭据失效和自动重连，并用消息时间戳补齐中断窗口。[Bolt JS 开发者反馈 #1906](https://github.com/slackapi/bolt-js/issues/1906)

2026-12-01 再次联网核对以上四个页面。Socket Mode、身份验证、限流均以 Slack 官方页面为依据；周期性断线的用户体验来自维护者参与答复的 Bolt JS 工单。
