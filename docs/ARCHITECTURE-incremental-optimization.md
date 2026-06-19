# 新人带教系统 · 增量架构设计

> 版本：v1.4.0  
> 日期：2026-05-13  
> 架构师：高见远  
> 范围：P0（OPT-01~05）+ P1（OPT-06~08）

---

## 1. 实现方案概述

### 1.1 整体思路

本次增量优化在现有 **原生HTML单页应用 + Bun后端代理** 架构上，围绕 **安全、效率、自动化、权限** 四个维度展开，共实施 8 项需求。所有变更遵循以下原则：

1. **向后兼容**：旧明文密码、旧 ROLE_CONFIG、旧记录结构全部兼容，首次交互时自动迁移。
2. **最小侵入**：不推翻现有 DataAdapter 三策略架构，仅在 `index.html` 和 `server.js` 中追加模块。
3. **前后对齐**：前端 token 与后端中间件使用同一套简易 UUID 机制；权限矩阵前端渲染 + 后端透传。
4. **状态驱动**：表单解锁链、审核路由、催办提醒均以 **record.status + session 时间线** 为唯一状态源。

### 1.2 与现有架构的衔接

```
┌─────────────────────────────────────────────────────────────┐
│                     现有架构（v1.3.0）                        │
│  index.html  ──►  DataAdapter ──►  localStorage / WeCom      │
│       │                                                       │
│       └──  ROLE_CONFIG（硬编码）                              │
│       └──  reviewLogs / status / sessionId                   │
│                                                               │
│  server.js  ──►  WeCom HTTP Proxy（无鉴权）                  │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼ 增量注入（v1.4.0）
┌─────────────────────────────────────────────────────────────┐
│  安全层：PasswordCodec + TokenManager（前后端）              │
│  业务层：BatchReview + BatchResubmit + AuditReminder         │
│  规则层：UnlockChain + AutoReviewer + RoleMatrix            │
│  配置层：zf_role_config / zf_audit_alert_days（localStorage）│
└─────────────────────────────────────────────────────────────┘
```

---

## 2. 文件列表及变更清单

| 文件 | 变更类型 | 说明 |
|------|---------|------|
| `index.html` | **Modify** | 核心增量：安全工具函数、批量操作UI、解锁链逻辑、自动路由、权限配置页、催办提醒 |
| `server.js` | **Modify** | 新增 token 中间件、auth 路由、写操作鉴权、CORS 头扩展 |
| `docs/ARCHITECTURE-incremental-optimization.md` | **New** | 本文档 |
| `docs/sequence-batch-review.mermaid` | **New** | 批量审核时序图 |
| `docs/sequence-unlock-chain.mermaid` | **New** | 表单解锁链时序图 |
| `docs/sequence-auto-router.mermaid` | **New** | 审核人自动路由时序图 |
| `docs/sequence-backend-auth.mermaid` | **New** | 后端鉴权时序图 |

> 注：本项目为原生 HTML + Bun，无 `package.json`、`vite.config` 等构建配置，因此"项目基础设施"任务合并到 `server.js` 与 `index.html` 的常量/工具函数模块中。

---

## 3. 数据结构与接口变更

### 3.1 localStorage 新增键

| 键名 | 类型 | 说明 |
|------|------|------|
| `zf_role_config` | JSON Object | 用户自定义角色权限矩阵，覆盖硬编码 ROLE_CONFIG |
| `zf_audit_alert_days` | Number | 催办提醒天数阈值，默认 3，范围 1-7 |
| `zf_token` | String | 简易 UUID token，前端登录后写入，后续请求携带 |
| `zf_token_expires` | ISO String | token 过期时间，默认登录后 24h |

### 3.2 现有数据结构变更

#### User.password（兼容升级）
```javascript
// 写入前编码
user.password = encodePassword(rawPassword);  // Base64

// 校验时双轨兼容
function verifyPassword(input, stored) {
  if (input === stored) return true;           // 旧明文兼容
  try { return decodePassword(stored) === input; } catch(e) { return false; }
}

// 首次登录自动升级
function autoUpgradePassword(user) {
  if (!isEncoded(user.password)) {
    user.password = encodePassword(user.password);
    persistDB(DB);  // 静默持久化
  }
}
```

#### Record.reviewer（提交时预填）
```javascript
// 原结构已支持，本次改为"提交时预分配"而非"审核时回填"
{
  id: 'r001',
  code: 'F01',
  status: '待审核',
  reviewer: '刘霞',        // ← 提交时由 AutoReviewer 计算并写入
  submitTime: '2025-05-10',
  reviewLogs: [],
  sessionId: 's01',
  // ...
}
```

#### Record.reviewLogs（追加 resubmit 类型）
```javascript
// 新增 action 类型：resubmit
{
  action: 'resubmit',      // 批量更正/重新提交时追加
  reviewer: '张小明',      // 操作人（提交人）
  reviewTime: '2025-05-12T09:00:00',
  comment: '批量重新提交'
}
```

### 3.3 server.js 新增路由/中间件

```javascript
// ── 新增全局常量 ──
const AUTH_TOKENS = new Map();  // token -> { userId, role, expiresAt }
const TOKEN_TTL_MS = 24 * 3600 * 1000;

// ── 新增中间件：tokenAuth ──
function tokenAuth(req) {
  const token = req.headers.get('x-auth-token');
  if (!token) return { ok: false, error: '缺少 x-auth-token' };
  const record = AUTH_TOKENS.get(token);
  if (!record) return { ok: false, error: 'token 无效' };
  if (Date.now() > record.expiresAt) {
    AUTH_TOKENS.delete(token);
    return { ok: false, error: 'token 已过期' };
  }
  return { ok: true, user: record };
}

// ── 新增路由 ──
POST /api/auth/login    → 验证账号密码，返回 { token, expiresAt }
POST /api/auth/refresh  → 刷新 token 有效期
GET  /api/auth/verify   → 验证 token 有效性

// ── 受保护路由（写操作） ──
POST   /api/sheet/:sheetName      → 需通过 tokenAuth
PUT    /api/sheet/all             → 需通过 tokenAuth
DELETE /api/sheet/:sheetName      → 需通过 tokenAuth
```

---

## 4. 程序调用流程（时序图）

### 4.1 批量审核流程

```mermaid
sequenceDiagram
    actor Auditor as 审核人
    participant UI as index.html
    participant Auth as TokenManager
    participant Batch as BatchReview
    participant DA as DataAdapter

    Auditor->>UI: 进入"表单中心"，筛选"待审核"
    UI->>Auth: getValidToken()
    Auth-->>UI: token (或触发重新登录)
    UI->>UI: renderFormList() 渲染复选框
    Auditor->>UI: 勾选多条记录（≤20）
    Auditor->>UI: 点击"批量通过"
    UI->>Batch: batchReview(ids, 'approve')
    loop 逐条校验（上限20）
        Batch->>UI: canReviewCode(r.code)
        UI-->>Batch: true/false
        alt 无权审核
            Batch->>UI: 累计跳过，记录失败项
        else 有权
            Batch->>UI: 更新 record.status='已审核'
            Batch->>UI: 追加 reviewLogs
        end
    end
    Batch->>DA: updateRecord(id, patch) × N
    DA-->>Batch: ok
    Batch->>UI: toast('批量通过 X 条，跳过 Y 条')
    UI->>UI: renderFormList() 刷新列表
```

### 4.2 表单解锁链流程

```mermaid
sequenceDiagram
    actor Submitter as 提交人/系统
    participant UI as index.html
    participant UC as UnlockChain
    participant DA as DataAdapter

    Submitter->>UI: 打开表单 F01 并提交
    UI->>UI: submitForm('F01')
    UI->>DA: addRecord(record)
    DA-->>UI: record.id = r001
    UI->>UI: toast('已提交，等待审核')

    actor Auditor as 审核人
    Auditor->>UI: 对 F01 执行"通过"
    UI->>UI: submitReview() → action='approve'
    UI->>DA: updateRecord(r001, {status:'已审核'})
    DA-->>UI: ok

    UI->>UC: unlockSessionForms(sessionId, 'F01')
    UC->>UC: 查询同 session 的 F02/F03/F04
    UC->>UC: 这些表单原状态为"未提交"且带锁标记
    UC->>DA: updateSession(sessionId, {unlocked: ['F02','F03','F04']})
    DA-->>UC: ok
    UC->>UI: 触发进度刷新
    UI->>UI: renderProgress() 显示 F02/F03/F04 已解锁

    Submitter->>UI: 尝试提交 F02
    UI->>UC: isFormUnlocked('F02', sessionId)
    UC-->>UI: true
    UI->>UI: 允许提交
```

### 4.3 审核人自动路由流程

```mermaid
sequenceDiagram
    actor Submitter as 提交人
    participant UI as index.html
    participant AR as AutoReviewer
    participant DA as DataAdapter

    Submitter->>UI: submitForm('F08')
    UI->>UI: 收集表单数据 formData
    UI->>AR: getAutoReviewer('F08', formData)
    AR->>AR: 查 AUTO_ROUTE_CONFIG
    Note over AR: F08 → ['manager','trainer']
    AR->>UI: 按优先级查找：manager → trainer → admin
    UI->>DA: DB.users.find(u=>u.role==='manager' && active)
    DA-->>UI: user 刘霞
    AR-->>UI: reviewer = '刘霞'

    alt 找不到 manager
        AR->>UI: 降级找 trainer
        UI->>DA: DB.users.find(u=>u.role==='trainer' && active)
        DA-->>UI: user 小李
        AR-->>UI: reviewer = '小李'
    end
    alt 全找不到
        AR-->>UI: reviewer = 'admin'
    end

    UI->>UI: record.reviewer = reviewer
    UI->>DA: addRecord(record)
    DA-->>UI: ok
    UI->>UI: toast('已提交，审核人：' + reviewer)
```

### 4.4 后端鉴权流程

```mermaid
sequenceDiagram
    actor Client as 浏览器
    participant FE as index.html
    participant BE as server.js
    participant WeCom as 企微API

    Client->>FE: 输入账号密码登录
    FE->>FE: doLogin() → verifyPassword()
    FE->>BE: POST /api/auth/login {username, password}
    BE->>BE: 验证账号密码（查内存/企微 users 表）
    BE->>BE: crypto.randomUUID() 生成 token
    BE->>BE: AUTH_TOKENS.set(token, {userId, role, expiresAt})
    BE-->>FE: {token, expiresAt}
    FE->>FE: localStorage.setItem('zf_token', token)

    Client->>FE: 执行"新增记录"
    FE->>FE: 取 token = localStorage.getItem('zf_token')
    FE->>BE: POST /api/sheet/records<br/>Headers: x-auth-token: <token>
    BE->>BE: tokenAuth(req) 校验
    alt token 无效或过期
        BE-->>FE: 401 Unauthorized
        FE->>FE: 清除 zf_token，提示重新登录
    else token 有效
        BE->>WeCom: 代理写入企微智能表格
        WeCom-->>BE: ok
        BE-->>FE: 200 {success:true}
    end
```

---

## 5. 任务列表（CRITICAL — 工程师执行依据）

| 序号 | 任务 | 文件 | 依赖 | 优先级 |
|------|------|------|------|--------|
| **T01** | **安全与鉴权基础设施**（密码编解码 + Token 管理 + 后端鉴权中间件 + 常量配置） | `index.html`（新增 `PasswordCodec`、`TokenManager`、`AUTH_CONFIG` 模块）<br>`server.js`（新增 `tokenAuth` 中间件、`/api/auth/*` 路由、CORS 扩展） | 无 | **P0** |
| **T02** | **批量操作与催办提醒**（批量审核UI/逻辑、批量更正、催办横幅、逾期标签） | `index.html`（修改 `renderFormList` 添加复选框与批量工具栏；新增 `batchReview`、`batchResubmit`、`AuditReminder` 模块；修改 `submitReview` 支持批量日志） | T01 | **P0** |
| **T03** | **表单解锁链与审核路由**（解锁状态检查、F01 解锁联动、周期时间线解锁、审核人自动分配） | `index.html`（新增 `UnlockChain`、`AutoReviewer` 模块；修改 `submitForm` 预填 reviewer；修改 `submitReview` 成功后触发解锁；修改进度渲染显示锁定状态） | T01 | **P0** |
| **T04** | **权限配置界面与动态角色**（系统设置新增"角色权限"标签页、6×15 矩阵渲染、zf_role_config 持久化、ROLE_CONFIG 动态合并） | `index.html`（修改 `view-settings` HTML 结构添加 tab；新增 `renderRoleMatrix`、`saveRoleConfig`、`loadRoleConfig`；修改 `getCanReview`/`getCanViewForms` 支持动态覆盖） | T01 | **P1** |
| **T05** | **集成测试与数据迁移**（端到端 token 传递验证、旧数据密码自动升级、所有新增 localStorage 键的读写一致性、联调） | `index.html`（新增 `migrateV130ToV140` 数据迁移函数）<br>`server.js`（新增 `/api/auth/verify` 调试验证路由） | T02, T03, T04 | **P0/P1** |

### 任务依赖图

```mermaid
graph TD
    T01[ T01: 安全与鉴权基础设施 ] --> T02
    T01 --> T03
    T01 --> T04
    T02 --> T05
    T03 --> T05
    T04 --> T05
```

> **执行顺序**：T01 → （T02、T03、T04 可并行） → T05

---

## 6. 依赖包列表

本次增量 **不需要新增任何 npm/bun 依赖**，原因如下：

| 需求 | 所需能力 | 现有支持 |
|------|---------|---------|
| Base64 编解码 | `btoa` / `atob` | 浏览器原生 API |
| UUID 生成 | `crypto.randomUUID()` | Bun / 现代浏览器原生支持 |
| Token 校验 | 内存 Map + Date 比较 | JS 原生能力 |
| 批量操作 | Array 遍历 | JS 原生能力 |
| 日期计算 | `Date` 运算 | JS 原生能力 |

---

## 7. 共享知识与跨文件约定

### 7.1 密码编码约定

```javascript
// 位置：index.html 顶部工具函数区（在 loadData 之前定义）

const PASSWORD_PREFIX = 'enc:';  // 编码前缀，用于识别已升级密码

function encodePassword(pwd) {
  if (!pwd) return '';
  if (pwd.startsWith(PASSWORD_PREFIX)) return pwd;  // 已编码则跳过
  return PASSWORD_PREFIX + btoa(unescape(encodeURIComponent(pwd)));
}

function decodePassword(enc) {
  if (!enc || !enc.startsWith(PASSWORD_PREFIX)) return enc;
  return decodeURIComponent(escape(atob(enc.slice(PASSWORD_PREFIX.length))));
}

function isEncodedPassword(enc) {
  return typeof enc === 'string' && enc.startsWith(PASSWORD_PREFIX);
}

function verifyPassword(input, stored) {
  if (!stored || input === stored) return true;          // 明文兼容
  if (isEncodedPassword(stored)) {
    try { return decodePassword(stored) === input; } catch(e) { return false; }
  }
  return false;
}
```

**约定**：
- 所有写入 `DB.users[i].password` 的地方必须调用 `encodePassword()`
- `doLogin`、`saveUser`、`changePwd` 三处必须升级
- `DEFAULT_USERS` 初始数据保持明文 `123456`，首次 `loadData` 时通过 `migratePasswords` 静默升级

### 7.2 Token 生成与传递约定

```javascript
// 前端（index.html）
const TOKEN_KEY = 'zf_token';
const TOKEN_EXPIRES_KEY = 'zf_token_expires';

function getAuthHeaders() {
  return { 'x-auth-token': localStorage.getItem(TOKEN_KEY) || '' };
}

// 后端（server.js）
// 写操作路由统一加入：
const auth = tokenAuth(req);
if (!auth.ok) return jsonResponse({ error: auth.error }, 401);
```

**约定**：
- 登录成功后前端存储 `zf_token`，有效期 24h
- 前端所有 DataAdapter 策略（HTTP/MCP）在写请求中携带 `x-auth-token`
- 后端 `corsHeaders()` 必须暴露 `x-auth-token`
- token 过期时后端返回 401，前端自动清除并跳转登录页

### 7.3 权限配置数据结构约定

```javascript
// zf_role_config 存储结构（与 ROLE_CONFIG 子集同构）
{
  "admin": {
    "canViewForms": ["F01","F02",...,"F15"],
    "canReview": ["F01","F02",...,"F15"],
    "dataScope": "all"
  },
  "trainee": {
    "canViewForms": ["F01","F06","F07","F09"],
    "canReview": [],
    "dataScope": "self"
  },
  // ... manager, master, trainer, candidate
}
```

**约定**：
- `zf_role_config` 只存储与硬编码 ROLE_CONFIG 的 **差异** 或 **完整覆盖**
- 启动时 `loadRoleConfig()` 读取并合并：`effectiveConfig = { ...ROLE_CONFIG[role], ...customConfig[role] }`
- 权限矩阵 UI 中 `👁` 控制 `canViewForms`，`✓` 控制 `canReview`
- 若 `zf_role_config` 不存在，完全回退到硬编码 ROLE_CONFIG（向后兼容）

### 7.4 审核人自动路由表

```javascript
const AUTO_ROUTE_CONFIG = {
  'F01': { roles: ['manager'],     fallback: 'admin' },
  'F02': { roles: ['auto'],        fallback: 'admin', resolver: 'resolveF02Reviewer' },
  'F03': { roles: ['admin'],       fallback: 'admin' },
  'F05': { roles: ['admin'],       fallback: 'admin' },
  'F08': { roles: ['manager','trainer'], fallback: 'admin' },
  'F09': { roles: ['trainer'],     fallback: 'admin' },
  'F10': { roles: ['trainer'],     fallback: 'admin' },
  'F12': { roles: ['trainer'],     fallback: 'admin' },
  'F13': { roles: ['trainer'],     fallback: 'admin' },
  // 其余表单默认 roles: []，不预分配审核人
};
```

### 7.5 表单解锁链配置

```javascript
const UNLOCK_CHAIN_CONFIG = {
  // 里程碑解锁：F01 审核通过后解锁同 session 的 F02/F03/F04
  'F01': { unlocks: ['F02','F03','F04'], trigger: 'onApproved' },
  // 周期时间线解锁：基于 session.startDate
  'F05': { type: 'timeline', unlockAfterDays: 7,  prerequisite: 'F01' },
  'F06': { type: 'timeline', unlockAfterDays: 14, prerequisite: 'F01' },
  'F07': { type: 'timeline', unlockAfterDays: 21, prerequisite: 'F01' },
};
```

**约定**：
- `isFormUnlocked(code, sessionId)` 为唯一判断入口
- 时间线解锁以 `session.startDate` 为基准，精确到日
- 未解锁的表单在"进度追踪"中显示 `🔒 未解锁` 状态徽章
- 已解锁但"未提交"的表单显示正常的 `未提交` 灰色徽章

### 7.6 批量操作上限与校验

```javascript
const BATCH_REVIEW_MAX = 20;

// 批量审核时逐条校验 canReviewCode，无权限项计入 skip 列表
// 批量更正仅对 status === '已驳回' 的记录生效
// 批量更正后 status 变为 '待审核'，reviewLogs 追加 {action:'resubmit'}
```

---

## 8. 待明确事项

| 编号 | 问题 | 当前假设 | 风险等级 |
|------|------|---------|---------|
| Q1 | **F02 审核人"自动计算"的具体规则** | 假设：取 F02 表单中 `formData.supervisor` 字段值，匹配 users 表 name；若匹配不到则按 fallback 为 admin | 中 |
| Q2 | **F05/F06/F07 周期解锁的具体天数** | 假设：startDate + 7天 / +14天 / +21天；若业务规则不同需调整 UNLOCK_CHAIN_CONFIG | 低 |
| Q3 | **后端 token 与企微 access_token 的关系** | 假设：两者独立。`x-auth-token` 仅用于前后端鉴权，企微 `access_token` 仍由 server.js 内部管理 | 低 |
| Q4 | **权限配置界面是否允许非 admin 角色查看** | 假设：仅 admin 可见"角色权限"标签页；其他角色隐藏该 tab | 低 |
| Q5 | **审核催办横幅是全局顶部还是仅"表单中心"页** | 假设：全局顶部横幅（复用现有 alert-banner 区域），任何页面登录后均显示；点击可跳转到"表单中心-待审核" | 低 |
| Q6 | **企微智能表格子表是否需要新增字段** | 假设：不需要新增列。password 编码后仍存为 text；reviewer 已有字段；role_config 仅存在 localStorage | 中 |
| Q7 | **批量操作时部分失败如何处理** | 假设：已成功的保持成功状态，失败的记录保留原状态，统一 toast 提示"成功 X 条，失败 Y 条，无权限 Z 条" | 低 |
| Q8 | **server.js 是否需要在企微模式也鉴权** | 假设：是。无论 DataAdapter 策略是 local / wecom-mcp / wecom-http，后端代理路由统一鉴权 | 低 |

---

## 附录：关键模块函数签名

```typescript
// ===== PasswordCodec =====
function encodePassword(pwd: string): string;
function decodePassword(enc: string): string;
function isEncodedPassword(enc: string): boolean;
function verifyPassword(input: string, stored: string): boolean;
function migratePasswords(users: User[]): void;  // 静默升级旧明文

// ===== TokenManager（前端） =====
function getValidToken(): string | null;
function setToken(token: string, expiresAt: number): void;
function clearToken(): void;
function getAuthHeaders(): Record<string, string>;

// ===== BatchReview =====
function batchReview(ids: string[], action: 'approve' | 'reject', comment?: string): { success: number; skip: number; fail: number };
function batchResubmit(ids: string[]): { success: number; fail: number };
function getSelectedRecordIds(): string[];

// ===== AuditReminder =====
function checkAuditReminder(): { count: number; records: Record[] };  // 登录时调用
function renderAuditBanner(count: number): void;
function isOverdueForAudit(record: Record, thresholdDays: number): boolean;

// ===== UnlockChain =====
function isFormUnlocked(code: string, sessionId: string): boolean;
function unlockSessionForms(sessionId: string, triggerCode: string): void;
function getTimelineUnlockDate(session: Session, code: string): Date | null;

// ===== AutoReviewer =====
function getAutoReviewer(code: string, formData: object): string;  // 返回 reviewer displayName
function resolveF02Reviewer(formData: object): string | null;

// ===== RoleMatrix =====
function renderRoleMatrix(): void;
function saveRoleConfig(): void;
function loadRoleConfig(): RoleConfigMap;
function getEffectiveRoleConfig(role: string): RoleConfig;

// ===== server.js 中间件 =====
function tokenAuth(req: Request): { ok: boolean; user?: object; error?: string };
function requireAuth(req: Request): Response | null;  // 返回 null 表示通过，否则返回 401 Response
```

---

*文档结束*
