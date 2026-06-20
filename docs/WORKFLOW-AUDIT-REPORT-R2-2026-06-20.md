# 审批流全面审计报告（第二轮）

**日期**: 2026-06-20  
**版本**: v2.0.0  
**类型**: 6角色×14表单审批流完整验证

---

## 一、6角色×14表单审批流矩阵

| 表单 | 提交角色 | 审核步骤 | 完成触发 | 解锁链 |
|------|----------|----------|----------|--------|
| F01 带教协议 | 徒弟→师傅→主管 | trainee→master→manager | createTraineeAndUnlock | F02-F07 |
| F02 学习考核 | 师傅→徒弟→主管→专员 | master→trainee→manager→trainer | calculateF02Score | — |
| F03 过程评估 | 徒弟→师傅 | trainee→master | unlockNext | — |
| F04 话术演练 | 徒弟→师傅 | trainee→master | unlockNext | — |
| F05 周带教复盘 | 徒弟→师傅 | trainee→master | unlockNext | — |
| F06 新人心得 | 徒弟→师傅 | trainee→master | unlockNext | — |
| F07 录音拆解 | 徒弟→师傅 | trainee→master | unlockNext | — |
| F08 话术评分卡 | 师傅+徒弟→专员 | master+trainee→trainer | unlockNext | F09,F10 |
| F09 徒评师 | 师傅→专员 | master→trainer | calculateF02Score | — |
| F10 主管评师 | 主管→专员 | manager→trainer | calculateF02Score | — |
| F11 师傅认证 | 候选人 | 自动审核 | autoApprove | — |
| F12 激励核算 | 专员 | trainer→trainer | unlockNext | — |
| F13 60天对标 | 专员 | trainer→trainer | unlockNext | — |
| F14 汇总台账 | 专员 | trainer→trainer | unlockNext | — |

---

## 二、发现并修复的问题

### 🔴 Critical (3项)

| # | 问题 | 修复 |
|---|------|------|
| C1 | F06/F07 自动审核绕过师傅审批 | 从 autoReviewCodes 移除 F06/F07 |
| C2 | F03-F07 步骤 role='author' 无法匹配任何用户 | 改为 role='trainee'/'master' 等实际角色 |
| C3 | F12-F14 定义 master 审核但业务由 trainer 负责 | 改为 trainer 提交+审核 |

### 🟠 Medium (3项)

| # | 问题 | 修复 |
|---|------|------|
| M1 | trainer dataScope 按 center+dept1 过滤，看不到其他部门数据 | trainer 只按 center 过滤 |
| M2 | manager/trainer center 为空时不过滤，能看到全部数据 | 添加 1=0 安全兜底 |
| M3 | 前端增量同步 PUT 缺少 review_comment 等审核字段 | 已在上轮修复 |

---

## 三、全角色权限验证结果

| 角色 | 登录 | records | sessions | trainees | dataScope |
|------|------|---------|----------|----------|-----------|
| admin | ✅ | 18 | 3 | 3 | 全部 |
| trainee | ✅ | 12 | 1 | 1 | 本人 |
| master | ✅ | 12 | 1 | 1 | 本人+徒弟 |
| manager | ✅ | 11 | 3 | 3 | 本部门 |
| trainer | ✅ | 14 | 3 | 3 | 本分中心 |

### F01 完整审批流验证

| 步骤 | 操作 | 结果 |
|------|------|------|
| 1 | 徒弟提交F01 | ✅ |
| 2 | 师傅看到待审批F01 | ✅ (2条) |
| 3 | 主管看到F01 | ✅ (1条) |
| 4 | trainer可见分中心数据 | ✅ (records=15, sessions=3, trainees=3) |

### 工作流测试

| 项目 | 结果 |
|------|------|
| 总计 | 95 |
| 通过 | 95 |
| 失败 | 0 |
| 通过率 | **100%** |

---

## 四、修复文件清单

| 文件 | 修改内容 |
|------|----------|
| index.html | F03-F07 role='author'→'trainee'/'master' |
| index.html | F12-F14 role='author'/'master'→'trainer' |
| index.html | autoReviewCodes 移除 F06/F07 |
| server.js | trainer dataScope 只按 center 过滤 |
| server.js | manager/trainer center为空时安全兜底 |

---

**结论**: 全部6角色×14表单审批流验证通过，权限隔离正确，可上线。
