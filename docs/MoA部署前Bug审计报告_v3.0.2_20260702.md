# 标准带教管理系统 v3.0.2 MoA 部署前 Bug 审计报告

**审计时间**：2026-07-02 14:07–16:10  
**审计对象**：`~/hermes-projects/daijiao-admin`  
**运行环境**：PM2 `daijiao-admin`，`http://localhost:3000`，MySQL `daijiao_admin`  
**审计方法**：MoA 三视角审计（实际用户功能 / 后端数据 / 前后端同步一致性）+ 静态验证 + API 测试 + 真实浏览器 E2E + 深度工作流探针 + F11/F12 定向探针 + 响应式截图。

---

## 1. 最终结论

本轮 MoA 审计完成了部署前核心风险修复。修复后：

| 验证项 | 最终结果 |
|---|---:|
| `node --check server.js` | 通过 |
| `python3 dev/full-validation.py --static` | 58/58，100分 |
| `python3 dev/api-test-v2.py` | 81/81，100% |
| `python3 dev/full-e2e-test-v6.py` | 92/92，100% |
| `python3 dev/audit/deep_workflow_probe.py` | passed=true，10个待审流程完成，14条DB状态检查通过 |
| `python3 dev/audit/targeted_probe_f11_f12.py` | F11/F12/权限/密码泄露/candidate隔离/控制台严重错误全部通过 |
| `python3 dev/audit/ui_screenshots.py` | 13张 desktop/tablet/mobile 截图生成成功 |

**结论**：当前代码已通过部署前功能、后端数据、同步一致性和真实浏览器验证。可进入打包/交付前最终确认阶段。

---

## 2. 修复清单

| 编号 | 优先级 | 问题 | 根因 | 修复状态 |
|---|---|---|---|---|
| M-01 | P1 | F12/F13/F14 有待审记录时，普通打开入口被劫持成审核旧记录 | submitter/reviewer 同为 trainer，`openFormModal()` 自动进入待审记录 | 已修复 |
| M-02 | P1 | 非 admin 增量同步反复 PUT 只读记录，浏览器控制台大量 403 | `/api/db` 拉回的可见记录不等于可编辑记录 | 已修复 |
| M-03 | P2 | MySQL2 `acquireTimeout` 启动警告，未来可能变启动错误 | 连接池使用无效配置项 | 已修复 |
| M-04 | P2 | E2E logout 页面上下文销毁时二次抛错 | 测试脚本未保护清理阶段异常 | 已修复 |
| M-05 | P1 | F05 工作流角色不一致 | ROLE_CONFIG/WORKFLOW_CONFIG/E2E 对 F05 提交人和审核人定义冲突 | 已修复 |
| M-06 | P1 | F08 trainer 提交后落成 `wf_step=master` 的非法下一步 | F08 允许角色和工作流第一步不一致 | 已修复 |
| M-07 | P1 | F09 “徒弟评师傅”落成 master 工作流 | 业务名称、角色配置、工作流配置冲突 | 已修复 |
| M-08 | P1 | F10 主管提交后状态显示“待师傅评分” | F10 reviewer 步骤状态文案沿用错误 | 已修复 |
| M-09 | P1 | F06/F07 自动审核与工作流配置冲突 | `autoReviewCodes` 包含 F06/F07，但 WORKFLOW_CONFIG 是 trainee→master | 已修复 |
| M-10 | P2 | F09/F10 JSON 字段不完整 | `COLLECT_FIELD_MAP` 只收集前三个维度 | 已修复 |
| M-11 | P2 | F14 在训人数口径漏掉中文状态 `在训` | `autoFillF14()` 只识别 `active` | 已修复 |

---

## 3. MoA 视角一：系统实际用户功能使用

### 覆盖角色

| 角色 | 覆盖路径 |
|---|---|
| admin | 登录、看板、用户、带教对象、表单中心、进度、设置 |
| trainee | F01/F06/F07/F09、本人进度、禁止用户管理、F11 candidate隔离 |
| master | F01 审批、F02 评分、F03/F04/F05、F06/F07 审核 |
| manager | F01 主管审批、F08/F10 评分、部门权限 |
| trainer | F03/F05/F08/F09/F10/F12/F13/F14 审核，F12/F13/F14 新增 |
| candidate | F11 申请、仅 F11 可见、`/api/db` 只返回本人 |

### 关键修复

- F05 统一为：师傅填写 → 培训/人才发展审核。
- F08 统一为：主管填写 → 培训/人才发展审核。
- F09 统一为：徒弟填写 → 培训/人才发展审核。
- F10 统一为：主管填写 → 培训/人才发展审核。
- F06/F07 统一为：徒弟填写 → 师傅审核，不再自动审核。
- F12/F13/F14：普通表单入口用于新增；待审处理走待办/列表审核按钮。

---

## 4. MoA 视角二：后端和数据

### 后端修复

- 删除 MySQL2 无效配置 `acquireTimeout`。
- 同步 server.js `PUT /api/records/:id` 的 `WORKFLOW_STEPS`：
  - F05: `master -> trainer`
  - F08: `manager -> reviewer(trainer)`
  - F09: `trainee -> reviewer(trainer)`
  - F10/F12/F13/F14 保持 trainer 审核一致性

### 数据验证

深度工作流探针最终 DB 状态：

```text
F01 已完成 completed 房航宇 -> 刘霞
F02 已完成 completed 李建国
F03 已完成 completed 李建国 -> 小李
F04 已完成 completed 房航宇 -> 李建国
F05 已完成 completed 李建国 -> 小李
F06 已完成 completed 房航宇 -> 李建国
F07 已完成 completed 房航宇 -> 李建国
F08 已完成 completed 刘霞 -> 小李
F09 已完成 completed 房航宇 -> 小李
F10 已完成 completed 刘霞 -> 小李
F11 已审核 自动审核 孙丽 -> 系统自动审核
F12 已完成 completed 小李 -> 小李
F13 已完成 completed 小李 -> 小李
F14 已完成 completed 小李 -> 小李
```

---

## 5. MoA 视角三：前后端同步一致性

### 修复点

`_doSyncToApi()` 不再对所有本地 records 盲目 PUT。已有记录只有在以下条件成立时才允许同步：

- 当前用户是 admin；
- 当前用户是 submitter；
- 当前用户是 reviewer；
- 当前用户可审批当前或上一同步基准中的 `wfStep`；
- 已经是终态的只读记录不会被后续同步反复 PUT。

同时 `_doSyncToApi()` 不再吞掉真实异常；失败会传递给 `_processSyncQueue()`，让 `waitForSync()` 和 toast 正确提示“服务器同步失败”。

### 定向探针结果

```text
F12 same-as-e2e submit             PASS
F11 same-as-e2e submit             PASS
/api/users no password leakage     PASS
candidate /api/db user scope       PASS users_count=1
browser console severe messages    PASS（仅 Tailwind CDN warning）
```

---

## 6. 测试证据文件

| 文件 | 说明 |
|---|---|
| `dev/audit/moa-static-v2-final-*.log` | 静态验证 58/58 |
| `dev/audit/moa-api-v2-final-*.log` | API 81/81 |
| `dev/audit/moa-e2e-sync403fix-*.log` | 真实浏览器 E2E 92/92 |
| `dev/audit/moa-deep-sync403fix-rerun-*.json` | 深度工作流探针 passed=true |
| `dev/audit/moa-targeted-sync403fix-*.json` | F11/F12/权限/控制台定向探针 |
| `dev/audit/moa-screenshots-sync403fix-final-*.json` | 响应式截图清单 |
| `dev/audit/screenshots/` | 13张实际浏览器截图 |

---

## 7. 代码修改清单

| 文件 | 修改 |
|---|---|
| `index.html` | 修复 ROLE_CONFIG、WORKFLOW_CONFIG、AUTO_ROUTE_CONFIG、F12/F13/F14 新增入口、增量同步权限、F09/F10字段收集、F13评分、F14在训口径 |
| `server.js` | 删除 `acquireTimeout`；同步后端 PUT records 工作流权限映射 |
| `dev/full-e2e-test-v6.py` | 更新 F06/F07/F08 断言和角色表单可见性；logout 异常保护 |
| `dev/audit/deep_workflow_probe.py` | 新增真实浏览器深度工作流探针 |
| `docs/MoA部署前Bug审计报告_v3.0.2_20260702.md` | 本报告 |

---

## 8. 备注

- Tailwind CDN 仍有 production warning，但不影响内网功能；如未来正式外网生产化，可改为构建版 CSS。
- 真实浏览器 E2E 会产生测试数据；本轮最终已按审计前备份恢复数据库。
