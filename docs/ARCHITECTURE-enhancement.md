# 传发金融带教管理系统 — P0 功能增强架构设计

> 文档版本：v1.0 | 编写：Architect (Bob) | 日期：2025-05-13

---

## 目录

1. [实现方案](#1-实现方案)
2. [文件列表与修改区域](#2-文件列表与修改区域)
3. [数据结构与接口](#3-数据结构与接口)
4. [程序调用流程](#4-程序调用流程)
5. [任务列表](#5-任务列表)
6. [依赖包列表](#6-依赖包列表)
7. [共享知识](#7-共享知识)
8. [待明确事项](#8-待明确事项)
9. [任务依赖图](#9-任务依赖图)

---

## 1. 实现方案

### 1.1 核心技术挑战

| 挑战 | 说明 | 应对策略 |
|------|------|----------|
| 单文件 6232 行代码 | 所有逻辑在一个 HTML 文件中，修改风险高 | 精确定位行号范围，避免大段重写；使用补丁式修改 |
| 向后兼容 localStorage | 旧数据没有 `reviewComment`、`reviewLogs` 等字段 | 在 `loadData()` 中增加迁移函数，缺失字段填充默认值 |
| 权限模型从布尔值升级为数组+枚举 | `canViewAllForms: true` → `canViewForms: ['F01'...]` + `dataScope` | 在 `loadData()` 中检测旧格式并自动转换；新字段缺失时回退旧逻辑 |
| 审核从单按钮改为双按钮+意见 | 原 `reviewRecord()` 仅切换状态，现需驳回弹窗+意见填写 | 新增审核模态框（内嵌在 viewRecord 模态框中），审核操作走统一入口 |
| 多轮审核日志 | record 新增 `reviewLogs` 数组，支持驳回→重提循环 | 每次审核操作追加 log 条目，viewRecord 中渲染时间线 |

### 1.2 框架/库选型

本次不引入新框架，维持 **原生 JS + Tailwind CDN** 技术栈。原因：
- 项目约束为单文件 HTML，不适合引入构建工具
- 所有需求均可通过现有技术实现
- 减少对外部依赖的风险

### 1.3 各 P0 需求实现策略

#### A1：新增"已驳回"状态

- **修改区域**：`badgeMap`（line ~3767, ~3566）、`fl-status` 下拉选项（line ~524）、仪表盘饼图统计（line ~3474）
- **实现**：在所有 `badgeMap` 字典中增加 `'已驳回': 'badge-red'`；状态筛选下拉增加"已驳回"选项；仪表盘统计中增加已驳回计数
- **注意**：`badge-red` 已存在 CSS 样式，无需新增

#### A2：审核双按钮（通过/驳回）+ 驳回必填意见

- **修改区域**：`renderFormList()` 审核按钮（line ~3791）、`viewRecord()` 底部按钮区（line ~3953-3968）、新增审核意见模态框 HTML
- **实现**：
  1. `renderFormList()` 中原单审核按钮改为双按钮：`✅ 通过` / `❌ 驳回`
  2. `viewRecord()` 底部区域同样增加双按钮
  3. 新增 `modal-review-action` 模态框：含意见输入框，驳回时必填，通过时可选
  4. 原 `reviewRecord(id)` 函数重写为 `approveRecord(id)` 和 `rejectRecord(id)` 两个函数
  5. 新增 `submitReview(action)` 统一处理审核提交，写入 `reviewLogs`、更新状态

#### A3：record 新增 reviewComment 字段

- **修改区域**：`DEFAULT_FORM_RECORDS`（line ~1771）、`loadData()` 迁移逻辑（line ~1867）、`viewRecord()` 展示区（line ~3842-3851）
- **实现**：
  1. `reviewComment` 为最终审核意见字符串
  2. `viewRecord()` 基本信息区增加"审核意见"展示
  3. `loadData()` 迁移：对缺少 `reviewComment` 的记录填充 `''`

#### A4：record 新增 reviewer + reviewTime 字段

- **修改区域**：同 A3
- **实现**：
  1. `reviewer` 为最终审核人姓名字符串
  2. `reviewTime` 为最终审核时间字符串（ISO 格式）
  3. `viewRecord()` 基本信息区增加"审核人"和"审核时间"展示
  4. `loadData()` 迁移：对缺少字段的记录填充 `''`

#### A5：record 新增 reviewLogs 数组

- **修改区域**：`submitReview()` 新函数、`viewRecord()` 时间线展示（line ~3851 后追加）
- **实现**：
  1. `reviewLogs` 为数组，每条含 `{action, reviewer, reviewTime, comment}`
  2. `submitReview(action)` 中 `unshift`（最新在前）追加日志
  3. `viewRecord()` 中在基本信息区下方渲染审核时间线（竖向时间轴样式）
  4. `loadData()` 迁移：对缺少 `reviewLogs` 的记录填充 `[]`

#### A6：已驳回记录可重新编辑提交

- **修改区域**：`correctRecord()`（line ~4475）、`submitCorrection()`（line ~4845）、`renderFormList()` 更正按钮逻辑（line ~3775-3778）、`viewRecord()` 更正按钮逻辑（line ~3957-3964）
- **实现**：
  1. `correctRecord()` 状态判断增加 `'已驳回'`
  2. `submitCorrection()` 提交更正后状态改为 `'待审核'`（而非原逻辑）
  3. 更正提交时追加一条 `{action:'resubmit', ...}` 到 `reviewLogs`
  4. `renderFormList()` 中 `canCorrect` 判断增加 `r.status === '已驳回'`
  5. `viewRecord()` 中 `canCorrect` 判断增加 `rec.status === '已驳回'`

#### A7：viewRecord 增加审核时间线展示

- **修改区域**：`viewRecord()` 函数（line ~3851 之后插入）
- **实现**：
  1. 在基本信息区下方、表单内容区上方插入审核时间线区块
  2. 时间线使用竖向左侧线 + 圆点 + 内容卡片样式（纯 Tailwind 实现）
  3. 每条 log 展示：操作类型图标、操作人、时间、意见
  4. 操作类型图标映射：`approve` → ✅ 通过，`reject` → ❌ 驳回，`resubmit` → 🔄 重新提交

#### B1：ROLE_CONFIG 新增 canReview 字段

- **修改区域**：`ROLE_CONFIG` 定义（line ~2166-2221）
- **实现**：
  1. 每个 role 增加字段，例如 `admin: { ..., canReview: ['F01','F02',...,'F15'] }`
  2. `canReview` 为表单编号数组，表示该角色可审核哪些表单

#### B2：审核按钮按 canReview 过滤

- **修改区域**：`renderFormList()` 审核按钮判断（line ~3791）、`viewRecord()` 审核按钮（line ~3953-3968）
- **实现**：
  1. 原逻辑 `(isAdmin || isManager)` 改为 `canReviewCode(code)` 判断
  2. 新增 `canReviewCode(code)` 函数：检查 `currentUser.config.canReview?.includes(code)`
  3. 向后兼容：若 `canReview` 不存在，回退到 `isAdmin || isManager`

#### B3：canViewAllForms 改为 canViewForms 数组

- **修改区域**：`ROLE_CONFIG`（line ~2166）、`renderFormList()` 数据过滤（line ~3738-3759）、`applyRoleMenu()`（line ~2391）、`loadData()` 迁移逻辑
- **实现**：
  1. 每个 role 增加字段，例如 `admin: { ..., canViewForms: ['F01',...,'F15'] }`
  2. `renderFormList()` 中数据过滤使用 `canViewForms` 替代 `canViewAllForms`
  3. `applyRoleMenu()` 中侧边栏表单菜单使用 `canViewForms`（原用 `forms` 字段，保持 `forms` 不变）
  4. 向后兼容：若 `canViewForms` 不存在，回退到 `canViewAllForms ? allForms : forms`

#### B4：新增 dataScope 字段

- **修改区域**：`ROLE_CONFIG`（line ~2166）、`renderFormList()` 数据过滤（line ~3738-3759）
- **实现**：
  1. 每个 role 增加 `dataScope: 'all'|'department'|'self'`
  2. `renderFormList()` 中根据 `dataScope` 过滤记录：
     - `'all'`：看全部记录
     - `'department'`：看同分中心+同一级部门记录
     - `'self'`：仅看自己提交的记录
  3. 新增 `getDataScope()` 函数：获取当前用户的 dataScope
  4. 向后兼容：若 `dataScope` 不存在，回退到 `canViewAllForms ? 'all' : 'self'`

#### B5：向后兼容新字段缺失时回退旧逻辑

- **修改区域**：`loadData()` 迁移逻辑（line ~1867）
- **实现**：
  1. 在 `loadData()` 中增加 `migrateRecords(records)` 和 `migrateRoleConfig()` 两个迁移函数
  2. `migrateRecords(records)`：为缺少新字段的 record 填充默认值
  3. `migrateRoleConfig()`：在 `currentUser.config` 赋值时（login 函数 line ~2251），自动补全新字段
  4. 关键兼容函数：
     - `getCanReview(role)`: 返回 canReview 数组，缺失时回退旧逻辑
     - `getCanViewForms(role)`: 返回 canViewForms 数组，缺失时回退旧逻辑
     - `getDataScope(role)`: 返回 dataScope 字符串，缺失时回退旧逻辑

---

## 2. 文件列表与修改区域

> 本项目为单文件 HTML 应用，所有代码均在 `index.html` 中。以下按功能区域列出修改行号范围。

| 序号 | 修改区域 | 行号范围 | 修改内容 |
|------|---------|---------|---------|
| 1 | CSS 样式 | ~52-58 | 无需修改（badge-red 已存在），可选：增加审核时间线 CSS |
| 2 | fl-status 下拉选项 | ~524-531 | 增加"已驳回"选项 |
| 3 | 审核操作模态框 HTML | ~1702 后（modal-view-record 之后） | 新增 `modal-review-action` 模态框 |
| 4 | DEFAULT_FORM_RECORDS | ~1771-1799 | 增加示例已驳回记录 |
| 5 | loadData() 迁移逻辑 | ~1867-1905 | 增加 `migrateRecords()` 和 `migrateRoleConfig()` |
| 6 | ROLE_CONFIG 定义 | ~2166-2221 | 增加 canReview、canViewForms、dataScope 字段 |
| 7 | login 函数 | ~2251-2257 | currentUser.config 赋值后补全新字段 |
| 8 | applyRoleMenu() | ~2391-2413 | 可选：可使用 canViewForms 过滤侧边栏（当前用 forms 字段，保持不变） |
| 9 | 仪表盘 renderDashboard() | ~3474-3478 | 饼图统计增加"已驳回" |
| 10 | 带教对象详情 badgeMap | ~3566 | 增加"已驳回"映射 |
| 11 | renderFormList() badgeMap | ~3767 | 增加"已驳回"映射 |
| 12 | renderFormList() 更正按钮 | ~3775-3778 | canCorrect 增加"已驳回"判断 |
| 13 | renderFormList() 审核按钮 | ~3789-3792 | 改为双按钮（通过/驳回），按 canReview 过滤 |
| 14 | reviewRecord() 函数 | ~3813-3824 | 重写为 approveRecord() + rejectRecord() |
| 15 | viewRecord() 基本信息 | ~3842-3851 | 增加审核人、审核时间、审核意见展示 |
| 16 | viewRecord() 审核时间线 | ~3851 后插入 | 新增 reviewLogs 时间线渲染 |
| 17 | viewRecord() 底部按钮 | ~3953-3968 | 增加双审核按钮，canCorrect 增加"已驳回" |
| 18 | correctRecord() 状态判断 | ~4488 | 增加"已驳回"状态判断 |
| 19 | submitCorrection() | ~4845+ | 更正提交后状态改为"待审核"，追加 resubmit 日志 |

---

## 3. 数据结构与接口

### 3.1 Record 数据结构（扩展后）

```mermaid
classDiagram
    class FormRecord {
        +string id
        +string traineeId
        +string traineeName
        +string code
        +string name
        +string submitTime
        +string status
        +string dueDate
        +object data
        +string sessionId
        +string submitterCenter
        +string submitterDept1
        +string submitterDept2
        +string submitterPosition
        +string submitterLevel
        +string submitterName
        +string reviewer
        +string reviewTime
        +string reviewComment
        +ReviewLog[] reviewLogs
    }

    class ReviewLog {
        +string action
        +string reviewer
        +string reviewTime
        +string comment
    }

    FormRecord "1" *-- "0..*" ReviewLog : reviewLogs
```

### 3.2 ROLE_CONFIG 数据结构（扩展后）

```mermaid
classDiagram
    class RoleConfig {
        +string label
        +string avatar
        +string bgColor
        +string[] forms
        +boolean canViewTrainees
        +boolean canViewAllForms
        +boolean canViewProgress
        +string[] canReview
        +string[] canViewForms
        +string dataScope
    }

    class RoleConfigEntry {
        +string[] canReview
        +string[] canViewForms
        +string dataScope
    }

    RoleConfig *-- RoleConfigEntry : 每个role的扩展字段
```

### 3.3 状态枚举

```mermaid
classDiagram
    class RecordStatus {
        <<enumeration>>
        未提交
        逾期
        已提交
        待审核
        已审核
        已驳回
    }
```

### 3.4 审核操作枚举

```mermaid
classDiagram
    class ReviewAction {
        <<enumeration>>
        approve
        reject
        resubmit
    }
```

### 3.5 数据范围枚举

```mermaid
classDiagram
    class DataScope {
        <<enumeration>>
        all
        department
        self
    }
```

### 3.6 关键函数接口

```mermaid
classDiagram
    class ReviewFunctions {
        +approveRecord(id string) void
        +rejectRecord(id string) void
        +submitReview(action string) void
        +canReviewCode(code string) boolean
    }

    class PermissionFunctions {
        +getCanReview(role string) string[]
        +getCanViewForms(role string) string[]
        +getDataScope(role string) string
        +filterByDataScope(records FormRecord[]) FormRecord[]
    }

    class MigrationFunctions {
        +migrateRecords(records FormRecord[]) FormRecord[]
        +migrateRoleConfig(role string, config object) object
    }
```

### 3.7 ROLE_CONFIG 各角色详细配置

| 角色 | canReview | canViewForms | dataScope |
|------|-----------|-------------|-----------|
| admin | F01-F15（全部） | F01-F15（全部） | all |
| manager | F01,F02,F08,F10 | F01,F02,F08,F10 | department |
| trainer | F08,F09,F12,F13,F14 | F01,F08,F09,F12,F13,F14 | all |
| master | []（空） | F01,F02,F03,F04,F05,F15 | self |
| trainee | []（空） | F01,F06,F07,F09 | self |
| candidate | []（空） | F11 | self |

---

## 4. 程序调用流程

### 4.1 审核通过流程

```mermaid
sequenceDiagram
    actor User as 审核人
    participant RL as renderFormList()
    participant AR as approveRecord(id)
    participant SR as submitReview('approve')
    participant DB as localStorage
    participant FL as renderFormList()刷新

    User->>RL: 点击"✅ 通过"按钮
    RL->>AR: approveRecord(recordId)
    AR->>AR: 打开 modal-review-action<br/>预填 action=approve
    User->>SR: 填写意见(可选) → 点击"确认通过"
    SR->>DB: loadData()
    SR->>SR: rec.status = '已审核'
    SR->>SR: rec.reviewer = currentUser.displayName
    SR->>SR: rec.reviewTime = new Date().toISOString()
    SR->>SR: rec.reviewComment = comment
    SR->>SR: rec.reviewLogs.unshift({action:'approve',...})
    SR->>DB: saveData(DB)
    SR->>FL: renderFormList() + toast('已审核通过')
```

### 4.2 审核驳回流程

```mermaid
sequenceDiagram
    actor User as 审核人
    participant RL as renderFormList()
    participant RR as rejectRecord(id)
    participant SR as submitReview('reject')
    participant DB as localStorage
    participant FL as renderFormList()刷新

    User->>RL: 点击"❌ 驳回"按钮
    RL->>RR: rejectRecord(recordId)
    RR->>RR: 打开 modal-review-action<br/>预填 action=reject, 意见必填
    User->>SR: 填写意见(必填) → 点击"确认驳回"
    SR->>SR: 验证意见不为空
    SR->>DB: loadData()
    SR->>SR: rec.status = '已驳回'
    SR->>SR: rec.reviewer = currentUser.displayName
    SR->>SR: rec.reviewTime = new Date().toISOString()
    SR->>SR: rec.reviewComment = comment
    SR->>SR: rec.reviewLogs.unshift({action:'reject',...})
    SR->>DB: saveData(DB)
    SR->>FL: renderFormList() + toast('已驳回')
```

### 4.3 已驳回记录重新编辑提交流程

```mermaid
sequenceDiagram
    actor User as 提交人
    participant RL as renderFormList()
    participant CR as correctRecord(id)
    participant Modal as 表单模态框
    participant SC as submitCorrection(code)
    participant DB as localStorage

    User->>RL: 看到"已驳回"记录的"✏️ 更正"按钮
    RL->>CR: correctRecord(recordId)
    CR->>CR: 检查 status === '已驳回' ✓
    CR->>Modal: 打开表单模态框，填充现有数据
    User->>SC: 修改数据 → 点击"提交更正"
    SC->>DB: loadData()
    SC->>SC: rec.status = '待审核'
    SC->>SC: rec.reviewComment = ''
    SC->>SC: rec.reviewer = ''
    SC->>SC: rec.reviewTime = ''
    SC->>SC: rec.reviewLogs.unshift({action:'resubmit',...})
    SC->>DB: saveData(DB)
    SC->>RL: renderFormList() + toast('已重新提交')
```

### 4.4 数据加载与迁移流程

```mermaid
sequenceDiagram
    participant App as 应用启动
    participant LD as loadData()
    participant MR as migrateRecords()
    participant LS as localStorage

    App->>LD: 页面加载/刷新
    LD->>LS: 读取 zf_records
    LS-->>LD: records JSON
    LD->>MR: migrateRecords(records)
    MR->>MR: 遍历每条 record
    MR->>MR: 缺 reviewComment → 填 ''
    MR->>MR: 缺 reviewer → 填 ''
    MR->>MR: 缺 reviewTime → 填 ''
    MR->>MR: 缺 reviewLogs → 填 []
    MR-->>LD: 返回迁移后 records
    LD-->>App: 返回完整 DB 对象
```

### 4.5 权限过滤流程

```mermaid
sequenceDiagram
    participant User as 登录用户
    participant RL as renderFormList()
    participant GCV as getCanViewForms(role)
    participant GDS as getDataScope(role)
    participant DB as DB.records

    User->>RL: 进入表单中心
    RL->>GCV: getCanViewForms(currentUser.role)
    GCV->>GCV: config.canViewForms 存在? → 返回<br/>不存在? → 回退 canViewAllForms ? all : forms
    RL->>GDS: getDataScope(currentUser.role)
    GDS->>GDS: config.dataScope 存在? → 返回<br/>不存在? → 回退 canViewAllForms ? 'all' : 'self'
    RL->>DB: 获取 records
    RL->>RL: 按 canViewForms 过滤 code
    RL->>RL: 按 dataScope 过滤归属
    Note over RL: dataScope='all' → 全部<br/>dataScope='department' → 同分中心+同部门<br/>dataScope='self' → 自己的记录
    RL-->>User: 展示过滤后的记录列表
```

---

## 5. 任务列表

### T01: 数据层扩展（ROLE_CONFIG + Record 迁移 + 权限兼容函数）

**源文件**：index.html
- ROLE_CONFIG 定义（line ~2166-2221）
- loadData() 迁移逻辑（line ~1867-1905）
- login 函数中 currentUser 赋值（line ~2251-2257）
- 新增权限兼容函数（loadData 之后插入）

**修改内容**：
1. ROLE_CONFIG 每个 role 增加 `canReview`、`canViewForms`、`dataScope` 三个字段
2. 在 `loadData()` 中新增 `migrateRecords(records)` 函数，为旧记录补全新字段
3. 新增全局函数 `getCanReview(role)`、`getCanViewForms(role)`、`getDataScope(role)`，缺失字段时回退旧逻辑
4. login 函数中 `currentUser.config` 赋值后调用 `migrateRoleConfig()` 补全新字段
5. DEFAULT_FORM_RECORDS 增加一条"已驳回"示例记录

**依赖**：无
**优先级**：P0

---

### T02: 审核流程核心（审核双按钮 + 驳回模态框 + reviewRecord 重写）

**源文件**：index.html
- 审核操作模态框 HTML（在 modal-view-record 之后插入）
- reviewRecord() 函数（line ~3813-3824）重写
- 新增 approveRecord()、rejectRecord()、submitReview() 函数
- renderFormList() 审核按钮区域（line ~3789-3792）

**修改内容**：
1. 在 HTML 中新增 `modal-review-action` 模态框，包含：审核意见输入框、确认通过/确认驳回按钮
2. 原 `reviewRecord(id)` 重命名为 `approveRecord(id)`：打开模态框预填 action=approve
3. 新增 `rejectRecord(id)`：打开模态框预填 action=reject
4. 新增 `submitReview(action)`：统一处理审核提交，写入 reviewer/reviewTime/reviewComment/reviewLogs
5. `renderFormList()` 中审核按钮改为：
   - 条件：`canReviewCode(r.code)` 且 `r.status === '待审核'`
   - 渲染双按钮：`✅ 通过` + `❌ 驳回`

**依赖**：T01（需要 ROLE_CONFIG.canReview 字段和 canReviewCode() 函数）
**优先级**：P0

---

### T03: 查看详情增强（审核时间线 + 审核字段展示 + 已驳回更正）

**源文件**：index.html
- viewRecord() 基本信息区（line ~3842-3851）
- viewRecord() 审核时间线（line ~3851 后插入）
- viewRecord() 底部按钮区（line ~3953-3968）
- correctRecord() 状态判断（line ~4488）
- submitCorrection()（line ~4845+）
- renderFormList() canCorrect 判断（line ~3775-3778）
- fl-status 下拉选项（line ~524-531）

**修改内容**：
1. `viewRecord()` 基本信息区增加"审核人"、"审核时间"、"审核意见"展示
2. `viewRecord()` 在基本信息区下方新增审核时间线区块（reviewLogs 渲染）
3. `viewRecord()` 底部增加双审核按钮（通过/驳回），使用 `canReviewCode()` 过滤
4. `viewRecord()` canCorrect 判断增加 `rec.status === '已驳回'`
5. `correctRecord()` 状态判断增加 `r.status === '已驳回'`
6. `submitCorrection()` 提交更正后状态设为 `'待审核'`，并追加 resubmit 日志到 reviewLogs
7. `renderFormList()` 中 canCorrect 判断增加 `r.status === '已驳回'`
8. `fl-status` 下拉选项增加"已驳回"

**依赖**：T01（数据结构）、T02（审核函数）
**优先级**：P0

---

### T04: 权限细化落地（canViewForms + dataScope 过滤 + 状态展示统一）

**源文件**：index.html
- renderFormList() 数据过滤逻辑（line ~3738-3759）
- renderDashboard() 饼图统计（line ~3474-3478）
- 带教对象详情 badgeMap（line ~3566）
- renderFormList() badgeMap（line ~3767）
- 其他 status 比较代码散点

**修改内容**：
1. `renderFormList()` 数据过滤使用 `getCanViewForms()` 替代原 `canViewAllForms` 布尔值
2. `renderFormList()` 数据过滤使用 `getDataScope()` 实现 all/department/self 三级过滤
3. `renderDashboard()` 饼图统计增加"已驳回"状态计数
4. 所有 `badgeMap` 字典统一增加 `'已驳回': 'badge-red'`
5. 散点修改：所有 `['已提交','待审核','已审核'].includes(r.status)` 的数组增加 `'已驳回'`（视业务语义决定是否包含）

**依赖**：T01（权限兼容函数）
**优先级**：P0

---

### T05: 集成验证与向后兼容测试

**源文件**：index.html
- 全文件

**修改内容**：
1. 验证旧数据（无 reviewLogs/reviewer 等字段）加载后自动补全
2. 验证 ROLE_CONFIG 缺失 canReview/canViewForms/dataScope 时回退逻辑
3. 验证审核完整流程：待审核 → 通过/驳回 → 驳回后重新编辑 → 再次提交 → 再次审核
4. 验证各角色权限：admin 可审全部、manager 可审 F01/F02/F08/F10、trainer 可审 F08/F09/F12/F13/F14
5. 验证 dataScope 过滤：admin 看全部、manager 看本部门、普通用户看自己
6. 验证审核时间线正确渲染多轮操作
7. 修复集成过程中发现的 bug

**依赖**：T01 + T02 + T03 + T04
**优先级**：P0

---

## 6. 依赖包列表

```
无需新增第三方包。维持现有技术栈：
- tailwindcss@CDN: UI 样式
- chart.js@4.4.0: 图表展示
```

---

## 7. 共享知识

### 7.1 状态枚举约定

```
完整状态列表（按生命周期）：
'未提交' → '已提交'/'逾期' → '待审核' → '已审核'/'已驳回' → (已驳回)→'待审核'
```

### 7.2 审核字段语义

```
reviewer:      最终审核人（最后一次审核操作的人）
reviewTime:    最终审核时间（ISO 8601 格式，如 '2025-05-20T14:30:00'）
reviewComment: 最终审核意见
reviewLogs:    完整审核操作日志（最新在前，unshift），包含所有轮次
```

### 7.3 reviewLogs 操作类型

```
approve:   审核通过
reject:    审核驳回
resubmit:  驳回后重新提交（操作人为原提交人）
```

### 7.4 权限兼容约定

```
所有权限判断函数必须使用兼容版本：
- canReviewCode(code) 替代 (isAdmin || isManager)
- getCanViewForms(role) 替代 config.canViewAllForms
- getDataScope(role) 替代 config.canViewAllForms

禁止直接读取 config.canReview / config.canViewForms / config.dataScope，
必须通过兼容函数，确保旧数据不报错。
```

### 7.5 审核按钮显示规则

```
审核按钮显示条件 = canReviewCode(record.code) && record.status === '待审核'
（注意：只有"待审核"状态才显示审核按钮，"已提交"状态不显示）
```

### 7.6 更正按钮显示规则

```
更正按钮显示条件（扩展后）：
  原条件：提交人本人 && (已提交 | 待审核)
  新条件：提交人本人 && (已提交 | 待审核 | 已驳回)
```

### 7.7 localStorage 键名

```
zf_users     → 用户数据
zf_trainees  → 学员数据
zf_records   → 表单记录数据
zf_sessions  → 带教会话数据
zf_auth      → 登录状态
zf_user      → 当前用户信息
```

### 7.8 数据迁移策略

```
loadData() 中执行迁移，不修改 localStorage 中的原始数据。
每次 loadData() 都会重新执行迁移（幂等），确保新旧数据均正常工作。
迁移函数不 saveData()，由业务逻辑在适当时机保存。
```

---

## 8. 待明确事项

| # | 事项 | 当前假设 | 影响 |
|---|------|---------|------|
| 1 | "已提交"状态的记录是否需要审核？ | 目前"已提交"和"待审核"是不同状态；"待审核"才需要审核。保持现有逻辑 | T02 审核按钮仅对"待审核"显示 |
| 2 | 驳回后重新编辑提交，是否需要清空 reviewer/reviewTime/reviewComment？ | 假设：清空，因为重新审核后会重新填写 | T03 submitCorrection() |
| 3 | F02 多阶段评分表的审核流程是否与普通表单一致？ | 假设：F02 有独立的 f02Step 状态机，本次不改 F02 审核流程，仅对最终态记录生效 | T02 reviewRecord 不处理 F02 中间态 |
| 4 | dataScope='department' 的"部门"粒度是 dept1 还是 dept2？ | 假设：dept1（一级部门），因为 dept2 太细 | T04 filterByDataScope |
| 5 | 审核时间线中"重新提交"的操作人取谁的姓名？ | 假设：取 currentUser.displayName（即原提交人） | T03 submitCorrection |
| 6 | 仪表盘饼图增加"已驳回"后，颜色分配？ | 假设：已驳回使用 `#f97316`（橙色），区别于逾期的红色 | T04 renderDashboard |

---

## 9. 任务依赖图

```mermaid
graph LR
    T01[T01: 数据层扩展] --> T02[T02: 审核流程核心]
    T01 --> T04[T04: 权限细化落地]
    T02 --> T03[T03: 查看详情增强]
    T01 --> T03
    T02 --> T05[T05: 集成验证]
    T03 --> T05
    T04 --> T05

    style T01 fill:#f59e0b,stroke:#92400e,color:#fff
    style T02 fill:#3b82f6,stroke:#1e40af,color:#fff
    style T03 fill:#10b981,stroke:#065f46,color:#fff
    style T04 fill:#8b5cf6,stroke:#5b21b6,color:#fff
    style T05 fill:#ef4444,stroke:#991b1b,color:#fff
```

---

*文档结束*
