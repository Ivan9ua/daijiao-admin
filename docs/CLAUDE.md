# 带教管理系统 (daijiao-admin)

## 项目概述

传发金融标准带教管理系统。管理从入职到出师的完整带教生命周期。
部署目标：公司内网 HTTP（非HTTPS）。

## 技术约束（不可违反）

- **单文件架构**：所有前端代码在 `index.html`（~11400行），无构建工具
- **纯JavaScript**：无框架（React/Vue/Angular），无TypeScript
- **密码系统**：SHA-256 + salt，纯JS实现（HTTP环境不支持Web Crypto API）
- **⚠️ server.js 受保护**：564行 http 原生版本，含15个安全修复（timingSafeEqual/限速/Body限制/docId校验/安全头/sheetPath校验/setInterval清理）。**禁止重写为 Express/MySQL/Redis 架构**——已多次被误替换，每次都需要 `git checkout HEAD -- server.js` 恢复。
- **部署**：静态文件 + Node.js ≥ 18
- **修改后验证**：`new Function(script)` 必须通过才可保存

## 架构要点

- **DataAdapter模式**：适配器+策略，支持 localStorage（企业微信框架已移除）
- **14个表单**：F01入职登记 → F14其他，每个独立modal
- **审核工作流引擎**：`WORKFLOW_CONFIG` 配置驱动，`advanceWorkflow()` 统一推进
- **组织架构**：6个分中心（太原、晋中、长沙中电、长沙芯城、南宁、沈阳）
- **角色**：admin、trainee、master、manager、trainer、candidate
- **自动出师**：30天周期 + 进度100% + F01/F02通过
- **防重复提交**：`_submitLock` 全局锁 + 500ms 超时自动解锁

## 审核工作流引擎

```javascript
// 配置驱动的多级审批
WORKFLOW_CONFIG = {
  'F01': {
    steps: [
      { id: 'trainee', label: '徒弟填写', status: '待师傅审批', role: 'trainee', next: 'master' },
      { id: 'master',  label: '师傅审批', status: '待主管审批', role: 'master',  next: 'manager' },
      { id: 'manager', label: '主管审批', status: '已完成',     role: 'manager', next: null },
    ],
    onComplete: 'createTraineeAndUnlock',
  },
}

// 核心函数
advanceWorkflow(rec, comment, action)     // 推进到下一步 / 驳回
resubmitWorkflowRecord(rec, comment)      // 驳回后重提
canUserApproveStep(code, stepId, rec)     // 角色+身份双重校验
```

## 表单速查

| 表单 | 用途 | 特殊逻辑 |
|------|------|----------|
| F01 | 入职登记/师徒协议 | 工作流引擎三步审批，签署后自动添加学员 |
| F02 | 带教评分（16项） | 工作流引擎四步协同打分 |
| F03 | 阶段评估（3维度） | 循环表单，15次，审批后计入带教次数 |
| F04 | 话术对练 | 循环表单，12次 |
| F05 | 带教跟教 | 循环表单，15次 |
| F06 | 新人周心得 | 循环表单，4次，自动审核 |
| F07 | 录音拆解 | 循环表单，3次，自动审核 |
| F08 | 综合评分 | 6维度100分 |
| F09 | 月度评估 | 3×10=30分 |
| F10 | 转正评估 | 3×10=30分 |
| F11 | 师傅资格认证 | 候选人角色专用 |
| F12 | 带教激励核算 | 培训专员填写 |
| F13 | 60天对标报告 | 出师后自动生成 |
| F14 | 汇总台账 | 培训专员汇总 |

## 关键文件

| 文件 | 用途 |
|------|------|
| `index.html` | 主应用（单文件，~9900行） |
| `server.js` | Node.js后端代理（预留） |
| `AGENTS.md` | 架构地图 |
| `CLAUDE.md` | 本文件，项目开发规则 |
| `DECISIONS.md` | 设计决策日志 |
| `DEV-TASKS.md` | 开发任务跟踪（v2.1） |
| `DEPLOYMENT.md` | 部署指南 |
| `PRD-enhancement.md` | 增强需求 PRD |
| `docs/` | PRD、架构、审计文档 |

## 开发规则

1. 修改 `index.html` 前先搜索定位目标区域，不要盲目编辑
2. 使用 `grep -n` 定位行号，用 `Read` 的 offset/limit 读取局部
3. 修改后必须验证语法：`new Function(script)` 必须通过才可保存
4. 表单逻辑修改要同步检查工作流引擎（`WORKFLOW_CONFIG` + `advanceWorkflow`）
5. 组织架构变更要更新 `ORG_STRUCTURE` 常量
6. 新增多级审批表单只需在 `WORKFLOW_CONFIG` 中添加配置，无需编写审批代码
7. 提交类函数需加 `_submitLock` 防重复提交保护
8. **HTML 结构验证**：修改 HTML div 结构后，必须验证所有 view div（`view-dashboard`、`view-users`、`view-trainees`、`view-form-list`、`view-progress`、`view-settings`）的嵌套层级一致（depth=3），缺少闭合标签会导致后续视图被嵌套隐藏。验证方法：`python3 -c "..."` 检查 `<div>` 和 `</div>` 数量是否匹配。
9. **每次代码修改后必须运行验证流水线**（见下方）

## 验证流水线（必跑）

### 快速验证（静态分析，不需要服务器）

```bash
python3 dev/full-validation.py --static
```

**检查项（58项）：**
- JS 语法验证（Node.js --check）
- HTML div 嵌套深度（6个 view div 必须 depth=3）
- 14个模态框（modal-F01 ~ modal-F14）完整性
- 安全扫描（硬编码密码、eval、innerHTML XSS、verifyPassword 空密码）
- server.js 安全（bcrypt.compare、限速、Body限制、安全头）
- WORKFLOW_CONFIG 完整性（F01/F02 配置、advanceWorkflow、canUserApproveStep）
- 6角色 × 6分中心 定义
- 数据层（DataAdapter、4子表引用）

### 完整验证（需要 localhost:3000 运行）

```bash
# 先启动服务器
node server.js &

# 运行全部（静态 + API + E2E）
python3 dev/full-validation.py --all --run-e2e
```

**额外检查项：**
- API 端点测试（健康检查、认证、CRUD）
- Playwright E2E 测试（6角色×14表单）

### 验证报告

- 控制台彩色输出（PASS/FAIL/WARN）
- JSON 报告：`dev/validation-report.json`
- 质量评分：90+ 为合格

### Codex 工作流

每次代码修改后，Codex 应自动执行：
1. 修改代码
2. `python3 dev/full-validation.py --static` — 确认静态分析通过
3. 如有服务器：`python3 dev/full-validation.py --all --run-e2e`
4. 检查评分 ≥ 90，如有 FAIL 必须修复后重新验证

## 已知 Bug 与修复记录

### 2026-06-18: view-trainees 缺少闭合标签导致多个页面空白

**现象**：表单中心（所有表单）、进度追踪、系统设置页面完全空白，侧边栏正常。

**根因**：`view-trainees` 的 `<div>` 缺少一个 `</div>` 闭合标签，导致 `view-form-list`、`view-progress`、`view-settings` 被嵌套在 `view-trainees` 内部。当 `classList.toggle('hidden', ...)` 隐藏 `view-trainees` 时，所有子视图一起被隐藏。

**修复**：在 `view-trainees` 最后一个 `</div>` 之后添加缺失的 `</div>`。

**验证方法**：
```python
# 检查所有 view div 嵌套层级
python3 -c "
with open('index.html') as f:
    lines = f.readlines()
depth = 0
for i, line in enumerate(lines):
    depth += line.count('<div') - line.count('</div>')
    for vid in ['view-dashboard','view-users','view-trainees','view-form-list','view-progress','view-settings']:
        if f'id=\"{vid}\"' in line and '<div' in line:
            print(f'L{i+1}: depth={depth} OPEN  {vid}')
"
# 期望输出：所有 view div 的 depth 都是 3
```

**预防措施**：每次修改 HTML 结构后，运行上述验证脚本确认所有 view div 嵌套层级一致。

### 2026-06-19: server.js 安全审计修复（15 个漏洞）

**审计方式**：Hermes Agent 调度 Claude Code 自动化审计 + 修复

**修复清单**：

| # | 严重度 | 问题 | 修复方式 |
|---|--------|------|----------|
| 1 | HIGH | `USER_ROLES` 未定义，登录崩溃 | 新增 `ADMIN_USERS` 环境变量解析 |
| 2 | HIGH | `ADMIN_PASSWORD_HASH` 为空时绕过认证 | 空值拒绝登录，返回 500 |
| 3 | HIGH | `readBody` 无大小限制 | 新增 2MB 上限 |
| 4 | HIGH | 登录无限速 | 新增 10次/60秒 限速 |
| 5 | MEDIUM | SHA-256 硬编码盐 | 迁移到 `PASSWORD_SALT` 环境变量 |
| 6 | MEDIUM | 密码比较有计时攻击风险 | 改用 `crypto.timingSafeEqual` |
| 7 | MEDIUM | 缺少安全响应头 | 添加 nosniff/DENY/no-store |
| 8 | MEDIUM | Cache-Control 缺失 | 已合并到安全头 |
| 9 | MEDIUM | docId 未校验 | 新增正则白名单 `validateDocId()` |
| 10 | MEDIUM | 明文 HTTP 传输 | 已知风险，内网可接受 |
| 11 | LOW | 健康检查泄露配置状态 | 移除 corpid 信息 |
| 12 | LOW | 错误日志泄露堆栈 | 生产环境仅打印 message |
| 13 | LOW | Token 内存存储 | 已知限制 |
| 14 | LOW | sheetIdCache 原型污染 | 改用 Map |
| 15 | LOW | Map 无定期清理 | 待修复（审查建议） |

**环境变量要求**：
- `ADMIN_USERS`：逗号分隔的管理员用户名（如 `admin,zhangxiao`）
- `PASSWORD_SALT`：密码盐值（生产环境必须设置）
- `ADMIN_PASSWORD_HASH`：SHA-256 密码哈希（必须设置）

**待优化**（代码审查发现）：
- ✅ sheetIdCache Map 需要定期清理过期条目（2026-06-19）
- ✅ `e.message` 应改为 `e instanceof Error ? e.message : e`（2026-06-19）

### 2026-06-19: 表单审批流自动化测试 + 3个Bug修复

**测试方式**：Hermes Agent 编写自动化测试 `dev/workflow-test.js`（95个用例，100%通过）

**修复清单**：

| # | 严重度 | 问题 | 修复方式 |
|---|--------|------|----------|
| 1 | HIGH | F10(主管评师傅) AUTO_ROUTE 路由到 trainer，但 trainer.canReview 缺少 F10 | trainer 的 forms/canReview/canViewForms 加入 F10 |
| 2 | MEDIUM | F01 manager 步骤 status='已完成'，审批前就显示已完成 | 改为 '待主管最终审批' |
| 3 | MEDIUM | `advanceWorkflow(null)` 无 null 保护 | 添加 `if (!rec \|\| !rec.code) return false;` |

**已知设计特性**：
- admin 不能直接审批工作流步骤（`canUserApproveStep` 要求角色精确匹配）
- F01 状态流转: 待师傅审批 → 待主管审批 → 待主管最终审批 → 已完成
- F02 状态流转: 待师傅评分 → 待徒弟自评 → 待主管评分 → 待专员汇总 → 已完成

**测试覆盖**：配置完整性、F01/F02完整链路、驳回→重提、单级审批、自动审核、权限校验、解锁链、审核日志、边界情况

### 2026-06-19: Claude Code 全面代码审计 + 10个安全漏洞修复

**审计方式**：Claude Code (print mode, $0.62) + Hermes Agent 独立验证
**审计范围**：index.html 安全区域 + server.js 全文

**修复清单**：

| # | 严重度 | 问题 | 修复方式 | 行号 |
|---|--------|------|----------|------|
| 1 | CRITICAL | verifyPassword 空密码返回 true | 改为 return false | L2907 |
| 2 | CRITICAL | doWechatSelect 硬编码密码 123456 | 清空密码字段，要求用户输入 | L5170 |
| 3 | CRITICAL | canUserApproveStep 对非F01/F02默认放行 | 添加 reviewer 匹配检查 | L7454 |
| 4 | HIGH | restoreSession 信任 localStorage 角色 | 从 DB 验证角色 | L5190 |
| 5 | HIGH | saveUser 无角色变更确认 | 修改自身角色需 confirm | L5612 |
| 6 | HIGH | 演示账号在生产环境可用 | 仅 localhost 可用 | L5003 |
| 7 | MEDIUM | F01 审批路径绕过 canUserApproveStep | 添加权限校验 | L9059 |
| 8 | MEDIUM | advanceWorkflow 无 completed 守卫 | 添加 wfStep===completed 检查 | L7471 |
| 9 | MEDIUM | encodePassword 已哈希值不重哈希 | 总是重新哈希 | L2887 |
| 10 | MEDIUM | 明文密码直接比较 | 移除 input===stored | L2908 |

**server.js 回退修复**：工作目录的 Express 版(154行)丢失了之前15个安全修复，已恢复为安全版(549行)。
