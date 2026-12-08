# 网关 → Chat 服务

gRPC，内网明文，超时 2 秒。网关把令牌里的用户 id 放进 metadata `x-user-id`。

| 调用 | 类型 | 超时 |
| --- | --- | --- |
| SendMessage | unary | 2s |
| History | server stream | 30s |
