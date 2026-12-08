# 实时对话

用户发出的消息要在 200ms 内回显，并实时出现在对方屏幕上。

## 取舍

| 方案 | 延迟 | 复杂度 | 结论 |
| --- | --- | --- | --- |
| 轮询 | 高 | 低 | 否 |
| SSE | 中 | 低 | 仅下行，否 |
| WebSocket | 低 | 中 | **采用** |

为了满足[延迟目标](#node:latency)，发送路径先回显再异步落库（见[消息历史](#node:history)）。

## 由谁实现

- 接入层：[API 网关](#entity:gateway)
- 业务：[Chat 服务](#node:impl-services/chat)，内部的[发送用例](#node:impl-chat/send)
