# 运维手册

- 告警 `chat_outbox_lag_seconds > 30`：检查 [NATS](#entity:nats) 是否可达。
- 扩容：调整 chat 容器副本数，无状态，可直接滚动。
