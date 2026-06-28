---
name: recipe-setpoint-tuning
description: 工艺设定值/配方调优。提议设定值变更，经服务端硬限幅与策略评估后挂起为待审批工单；真正下发需人工双人审批 + 带凭据二次确认。
allowed-tools: [read_tag, propose_setpoint, confirm_setpoint]
tier: write
---

# 工艺设定值调优（需审批）

用于在**安全范围内**提议工艺参数变更的技能。它永远不会让 Agent 直接改动产线。

## 两步写入
1. `propose_setpoint(line_id, tag, value, reason)` — 提议。网关在服务端做：
   - **硬限幅**：越界当场拒绝（限值来自双签配置，不靠 Agent 自觉）。
   - **策略评估**：配方/工艺参数判为「写」层级，要求人工审批。
   - 返回待审批工单，PLC 无任何变化。
2. 人工在审批面板核对值/理由/影响半径，配方需**两名授权人**签发审批令牌。
3. `confirm_setpoint(ticket, approval_token)` — 带令牌二次确认，写入后**读回核验**。

## 红线
- 不暴露急停 / 联锁 / 物理控制 / SIS——这些能力根本不存在于网关接口。
- 任一层不过，都不会有信号到达控制器。
