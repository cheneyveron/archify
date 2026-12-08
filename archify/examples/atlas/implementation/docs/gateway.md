# API 网关

终止客户端连接、校验令牌，把聊天流量转发给 Chat 服务。

## 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/ws` | 升级为 WebSocket |
| POST | `/api/messages` | 无长连接时的降级发送 |

部署在 [gateway 容器](#entity:gateway-pod)，实现的能力见[身份与会话](#entity:cap-identity)。
