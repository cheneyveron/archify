# 发送用例

1. 校验会话归属。
2. 开启事务：写 `messages`，写 `outbox`。
3. 提交后立即返回，回显给发送者。

这一步实现了设计里的[实时对话](#entity:cap-conversation)「先回显再落库」取舍。
