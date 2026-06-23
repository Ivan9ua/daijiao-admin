# 架构设计文档：企业微信智能表格对接

> 项目：daijiao-admin（带教管理系统）  
> 架构师：高见远（Gao）  
> 日期：2025-05-13  

---

## 1. 实现方案概述

### 1.1 核心挑战

| # | 挑战 | 说明 |
|---|------|------|
| C1 | **单文件约束** | 所有新增代码必须在 index.html 的 `<script>` 块内，无构建工具，无模块系统 |
| C2 | **双存储切换** | localStorage 与企业微信智能表格两套存储，需无缝切换且互不干扰 |
| C3 | **dataJson 字段长度** | 企业微信智能表格文本字段有长度限制（~5000-10000字），F02 评分表含 10 项×3 方评分 + 评语，序列化后可能超限 |
| C4 | **MCP 异步通信** | 企业微信 API 通过 MCP 协议调用，所有操作均为异步，需改造现有同步调用模式 |
| C5 | **离线降级** | 网络中断时写操作需本地排队，恢复后自动同步，需冲突解决策略 |
| C6 | **初始化引导** | 首次使用需自动创建表格+4 子表+字段 Schema，交互体验需流畅 |

### 1.2 技术选型决策

| 决策点 | 选项 | 选定 | 理由 |
|--------|------|------|------|
| 适配层模式 | A) 全局替换  B) 适配层代理 | **B 适配层代理** | 向后兼容，未初始化时仍用 localStorage |
| 数据同步模型 | A) 实时双向  B) 读写分离+缓存 | **B 读写分离** | 简单可靠，读优先云端回退本地，写先云端后缓存 |
| dataJson 存储策略 | A) 单字段 JSON  B) 拆分多字段  C) 压缩存储 | **A 单字段 JSON + 超长拆分** | 大多数表单 data < 5000字；F02 等超长场景使用 dataJson2 辅助字段 |
| 离线队列 | A) localStorage 队列  B) IndexedDB | **A localStorage 队列** | 与现有存储一致，实现简单，数据量不大 |
| 初始化 | A) 自动全量创建  B) 引导式交互 | **B 引导式交互** | 支持新建/连接已有/纯本地三种模式 |

### 1.3 架构模式

采用 **适配器模式（Adapter Pattern）** + **策略模式（Strategy Pattern）**：

- **DataAdapter**：统一数据访问接口，屏蔽底层存储差异
- **LocalStorageStrategy**：localStorage 读写策略（现有逻辑）
- **WeComSheetStrategy**：企业微信智能表格读写策略（新增）
- **OfflineQueue**：离线写操作队列，网络恢复后自动重放

---

## 2. 框架选型

本项目无需引入额外前端框架，所有新增能力通过原生 JavaScript 实现：

| 依赖 | 版本 | 用途 | 引入方式 |
|------|------|------|----------|
| 无新依赖 | — | 所有代码原生 JS | 直接写在 `<script>` 块内 |
| 企业微信 MCP | 已有 | 智能表格 CRUD | 通过 MCP 协议调用，无需前端引入 |

> 说明：企业微信 API 不在前端直接调用，而是通过 CodeBuddy Agent 的 MCP 工具间接调用。前端只需调用 DataAdapter 暴露的接口，DataAdapter 内部通过 `window.__wecom_mcp_call` 桥接函数与 MCP 通信。

---

## 3. 文件列表及修改区域

由于项目为单文件 HTML，以下标注修改区域在 index.html 中的位置：

| 区域 | 位置 | 操作 | 说明 |
|------|------|------|------|
| `<!-- WECOM_ADAPTER -->` | `<head>` 末尾（`</head>` 前） | 新增 | DataAdapter 类定义 + 策略类 + 离线队列 |
| `loadData()` | ~行1985 | 修改 | 重定向到 `DataAdapter.load()` |
| `saveData(data)` | ~行2021 | 修改 | 重定向到 `DataAdapter.save(data)` |
| `persistDB(DB)` | ~行1821 | 修改 | 重定向到 `DataAdapter.persist(DB)` |
| `let DB = loadData()` | ~行2087 | 修改 | 改为异步初始化 `await DataAdapter.init()` |
| `doLogin()` | ~行2436 | 修改 | 适配异步 loadData |
| `initApp()` | ~行2896 | 修改 | 增加云端连接状态检测 |
| `<!-- WECOM_INIT_MODAL -->` | 登录页 HTML 区域 | 新增 | 初始化引导模态框（新建/连接/本地模式） |
| `<!-- WECOM_STATUS_BAR -->` | 主应用顶部栏 | 新增 | 云端连接状态指示器 |
| 设置页 | settings view | 修改 | 增加云端配置入口 |

---

## 4. 数据结构和接口

### 4.1 类图

```mermaid
classDiagram
    class DataAdapter {
        -strategy: IStorageStrategy
        -offlineQueue: OfflineQueue
        -cache: DBCache
        -mode: string
        -config: WeComConfig
        -initialized: boolean
        +init(): Promise~boolean~
        +load(): Promise~DB~
        +save(data: DB): Promise~boolean~
        +persist(data: DB): Promise~boolean~
        +addRecord(sheet: string, record: object): Promise~string~
        +updateRecord(sheet: string, id: string, data: object): Promise~boolean~
        +deleteRecord(sheet: string, id: string): Promise~boolean~
        +getRecords(sheet: string, filter?: object): Promise~array~
        +isOnline(): boolean
        +getMode(): string
        +switchMode(mode: string): Promise~boolean~
        +syncNow(): Promise~SyncResult~
    }

    class IStorageStrategy {
        <<interface>>
        +load(): Promise~DB~
        +save(data: DB): Promise~boolean~
        +addRecord(sheet: string, record: object): Promise~string~
        +updateRecord(sheet: string, id: string, data: object): Promise~boolean~
        +deleteRecord(sheet: string, id: string): Promise~boolean~
        +getRecords(sheet: string, filter?: object): Promise~array~
    }

    class LocalStorageStrategy {
        +load(): Promise~DB~
        +save(data: DB): Promise~boolean~
        +addRecord(sheet: string, record: object): Promise~string~
        +updateRecord(sheet: string, id: string, data: object): Promise~boolean~
        +deleteRecord(sheet: string, id: string): Promise~boolean~
        +getRecords(sheet: string, filter?: object): Promise~array~
    }

    class WeComSheetStrategy {
        -docId: string
        -sheetIds: object
        -fieldMaps: object
        -mcpBridge: MCPBridge
        +init(config: WeComConfig): Promise~boolean~
        +load(): Promise~DB~
        +save(data: DB): Promise~boolean~
        +addRecord(sheet: string, record: object): Promise~string~
        +updateRecord(sheet: string, id: string, data: object): Promise~boolean~
        +deleteRecord(sheet: string, id: string): Promise~boolean~
        +getRecords(sheet: string, filter?: object): Promise~array~
        -toRow(sheet: string, obj: object): object
        -fromRow(sheet: string, row: object): object
        -ensureSchema(): Promise~boolean~
    }

    class OfflineQueue {
        -queueKey: string
        -maxRetries: number
        +enqueue(op: QueuedOp): void
        +dequeue(): QueuedOp
        +peek(): QueuedOp[]
        +size(): number
        +processAll(adapter: DataAdapter): Promise~SyncResult~
        +clear(): void
    }

    class QueuedOp {
        +id: string
        +type: string
        +sheet: string
        +data: object
        +recordId: string
        +timestamp: number
        +retryCount: number
    }

    class MCPBridge {
        +call(tool: string, params: object): Promise~object~
        +isAvailable(): boolean
    }

    class WeComConfig {
        +docId: string
        +mode: string
        +sheetNames: object
    }

    class DBCache {
        -cacheKey: string
        -ttl: number
        +get(): DB
        +set(data: DB): void
        +invalidate(): void
        +getLastSyncTime(): number
    }

    class DB {
        +users: array
        +trainees: array
        +records: array
        +sessions: array
    }

    DataAdapter --> IStorageStrategy : uses
    DataAdapter --> OfflineQueue : manages
    DataAdapter --> DBCache : reads/writes
    DataAdapter --> WeComConfig : reads
    IStorageStrategy <|.. LocalStorageStrategy : implements
    IStorageStrategy <|.. WeComSheetStrategy : implements
    WeComSheetStrategy --> MCPBridge : calls
    OfflineQueue --> QueuedOp : stores
```

### 4.2 关键数据结构

#### 4.2.1 DB 对象（现有，不变）

```javascript
// 现有 DB 结构，保持不变
{
  users:    [{id, name, username, password, role, team, status, lastLogin, center, dept1, dept2, position, level, masterId, managerId}],
  trainees: [{id, name, team, mentor, supervisor, joinDate, score, status, week, center, dept1, dept2, position, level}],
  records:  [{id, traineeId, traineeName, code, name, submitTime, status, dueDate, data, sessionId, submitterName, submitterCenter, submitterDept1, submitterDept2, submitterPosition, submitterLevel, reviewer, reviewTime, reviewComment, reviewLogs, f02Step, f02MentorScores, f02TraineeScores, f02ManagerScores}],
  sessions: [{id, traineeId, traineeName, masterName, startDate, status, cycleCounts}]
}
```

#### 4.2.2 企业微信智能表格 Schema（4 个子表）

**子表1: users**

| 字段名 | 类型 | 说明 |
|--------|------|------|
| rowId | 文本 | 记录唯一标识（对应 DB.users[].id） |
| name | 文本 | 姓名 |
| username | 文本 | 登录账号 |
| password | 文本 | 密码 |
| role | 单选 | 角色：admin/trainee/master/manager/trainer/candidate |
| team | 文本 | 队列/团队 |
| status | 单选 | 状态：active/inactive |
| lastLogin | 文本 | 最后登录日期 |
| center | 文本 | 分中心 |
| dept1 | 文本 | 一级部门 |
| dept2 | 文本 | 二级部门 |
| position | 文本 | 岗位 |
| level | 文本 | 级别 |
| masterId | 文本 | 带教师傅ID（徒弟角色） |
| managerId | 文本 | 上级主管ID（徒弟/师傅角色） |
| updatedAt | 文本 | 最后更新时间 |

**子表2: trainees**

| 字段名 | 类型 | 说明 |
|--------|------|------|
| rowId | 文本 | 记录唯一标识 |
| name | 文本 | 姓名 |
| team | 文本 | 队列 |
| mentor | 文本 | 带教师傅姓名 |
| supervisor | 文本 | 主管 |
| joinDate | 文本 | 入职日期 |
| score | 数字 | 综合评分 |
| status | 单选 | 状态：在训/已出师/暂停 |
| week | 数字 | 在训周数 |
| center | 文本 | 分中心 |
| dept1 | 文本 | 一级部门 |
| dept2 | 文本 | 二级部门 |
| position | 文本 | 岗位 |
| level | 文本 | 级别 |
| f01Signed | 复选框 | 是否签署带教协议 |
| f01SignDate | 文本 | 协议签署日期 |
| updatedAt | 文本 | 最后更新时间 |

**子表3: records**

| 字段名 | 类型 | 说明 |
|--------|------|------|
| rowId | 文本 | 记录唯一标识 |
| traineeId | 文本 | 学员ID |
| traineeName | 文本 | 学员姓名 |
| code | 单选 | 表单编号：F01-F15 |
| name | 文本 | 表单名称 |
| submitTime | 文本 | 提交时间 |
| status | 单选 | 状态：未提交/已提交/待审核/已审核/已驳回/待师傅评分/待徒弟评分/待主管评分/已完成 |
| dueDate | 文本 | 截止日期 |
| dataJson | 文本 | 表单差异化数据（JSON序列化） |
| dataJson2 | 文本 | 表单数据续字段（超长时使用） |
| sessionId | 文本 | 带教任务ID |
| submitterName | 文本 | 提交人姓名 |
| submitterCenter | 文本 | 提交人分中心 |
| submitterDept1 | 文本 | 提交人一级部门 |
| submitterDept2 | 文本 | 提交人二级部门 |
| submitterPosition | 文本 | 提交人岗位 |
| submitterLevel | 文本 | 提交人级别 |
| reviewer | 文本 | 审核人 |
| reviewTime | 文本 | 审核时间 |
| reviewComment | 文本 | 审核意见 |
| reviewLogsJson | 文本 | 审核日志（JSON序列化） |
| f02Step | 文本 | F02多阶段步骤 |
| f02MentorScoresJson | 文本 | F02师傅评分（JSON序列化） |
| f02TraineeScoresJson | 文本 | F02徒弟评分（JSON序列化） |
| f02ManagerScoresJson | 文本 | F02主管评分（JSON序列化） |
| updatedAt | 文本 | 最后更新时间 |

**子表4: sessions**

| 字段名 | 类型 | 说明 |
|--------|------|------|
| rowId | 文本 | 记录唯一标识 |
| traineeId | 文本 | 学员ID |
| traineeName | 文本 | 学员姓名 |
| masterName | 文本 | 带教师傅姓名 |
| startDate | 文本 | 开始日期 |
| status | 单选 | 状态：active/completed/paused |
| cycleCountsJson | 文本 | 循环表单完成次数（JSON序列化） |
| updatedAt | 文本 | 最后更新时间 |

#### 4.2.3 离线队列条目

```javascript
// localStorage key: 'zf_offline_queue'
{
  id: 'op_' + Date.now(),      // 队列条目唯一ID
  type: 'add'|'update'|'delete', // 操作类型
  sheet: 'users'|'trainees'|'records'|'sessions', // 目标子表
  data: {...},                   // 操作数据（add/update时）
  recordId: 'xxx',              // 目标记录ID（update/delete时）
  timestamp: 1715xxx,           // 操作时间戳
  retryCount: 0                 // 重试次数
}
```

#### 4.2.4 云端配置

```javascript
// localStorage key: 'zf_wecom_config'
{
  docId: '',              // 企业微信智能表格文档ID
  mode: 'local'|'cloud', // 当前模式
  sheetIds: {             // 各子表的 sheet_id（初始化后填充）
    users: '',
    trainees: '',
    records: '',
    sessions: ''
  }
}
```

### 4.3 关键接口方法签名

#### 4.3.1 DataAdapter（统一入口）

```javascript
class DataAdapter {
  // 初始化：读取配置，决定使用哪种策略
  static async init(): Promise<boolean>

  // 加载全部数据（读优先云端 → 回退本地缓存）
  static async load(): Promise<DB>

  // 保存全部数据（写优先云端 → 成功后更新缓存）
  static async save(data: DB): Promise<boolean>

  // 容错保存（兼容现有 persistDB 调用）
  static async persist(data: DB): Promise<boolean>

  // 单条增删改（细粒度操作，减少网络传输）
  static async addRecord(sheet: string, record: object): Promise<string>
  static async updateRecord(sheet: string, id: string, updates: object): Promise<boolean>
  static async deleteRecord(sheet: string, id: string): Promise<boolean>

  // 查询记录（支持简单过滤）
  static async getRecords(sheet: string, filter?: {field: string, op: string, value: any}): Promise<Array>

  // 状态查询
  static isOnline(): boolean
  static getMode(): string  // 'local' | 'cloud'

  // 模式切换
  static async switchMode(mode: string): Promise<boolean>

  // 手动触发同步
  static async syncNow(): Promise<{synced: number, failed: number}>

  // 初始化引导：创建新文档
  static async createNewDoc(): Promise<string>

  // 初始化引导：连接已有文档
  static async connectDoc(docId: string): Promise<boolean>
}
```

#### 4.3.2 WeComSheetStrategy 数据转换

```javascript
// DB 对象 → 智能表格行（写入时调用）
toRow(sheet: string, obj: object): object

// 智能表格行 → DB 对象（读取时调用）
fromRow(sheet: string, row: object): object
```

**转换规则**：
- `rowId` 字段 ↔ `id` 字段：智能表格记录的唯一标识存入 `rowId` 列
- `dataJson` 字段：`record.data` 对象 JSON.stringify 后存入，超 5000 字时拆分为 `dataJson` + `dataJson2`
- `reviewLogsJson` 字段：`reviewLogs` 数组 JSON.stringify 后存入
- `cycleCountsJson` 字段：`cycleCounts` 对象 JSON.stringify 后存入
- `f02MentorScoresJson`/`f02TraineeScoresJson`/`f02ManagerScoresJson`：对应数组 JSON.stringify 后存入
- 复合字段拆分规则：JSON > 5000 字时，前 5000 字存 dataJson，剩余存 dataJson2；读取时拼接还原

#### 4.3.3 MCPBridge（MCP 通信桥接）

```javascript
class MCPBridge {
  // 调用 MCP 工具
  static async call(toolName: string, params: object): Promise<object>

  // 检测 MCP 是否可用
  static isAvailable(): boolean
}
```

**MCP 工具映射表**：

| 操作 | MCP 工具 | 说明 |
|------|----------|------|
| 创建文档 | `mcp__企业微信文档__create_doc` | doc_type=10（智能表格） |
| 获取子表 | `mcp__企业微信文档__smartsheet_get_sheet` | 获取 sheet_id |
| 获取字段 | `mcp__企业微信文档__smartsheet_get_fields` | 读取字段列表 |
| 添加字段 | `mcp__企业微信文档__smartsheet_add_fields` | 创建 Schema |
| 更新字段 | `mcp__企业微信文档__smartsheet_update_fields` | 重命名默认字段 |
| 添加记录 | `mcp__企业微信文档__smartsheet_add_records` | 写入行数据 |
| 获取记录 | `mcp__企业微信文档__smartsheet_get_records` | 读取行数据 |
| 更新记录 | `mcp__企业微信文档__smartsheet_update_records` | 修改行数据 |
| 删除记录 | `mcp__企业微信文档__smartsheet_delete_records` | 删除行数据 |

---

## 5. 程序调用流程

### 5.1 初始化流程（首次使用 → 创建智能表格）

```mermaid
sequenceDiagram
    participant User as 用户
    participant UI as 登录页
    participant DA as DataAdapter
    participant LS as LocalStorage
    participant MCP as MCPBridge
    participant WEC as 企业微信API

    User->>UI: 打开应用
    UI->>DA: init()
    DA->>LS: 读取 zf_wecom_config
    alt 无配置（首次使用）
        DA-->>UI: mode='local', 需初始化
        UI->>User: 显示初始化引导模态框
        User->>UI: 选择"创建新文档"
        UI->>DA: createNewDoc()
        DA->>MCP: create_doc(doc_type=10, title="带教管理系统")
        MCP->>WEC: API调用
        WEC-->>MCP: 返回 docId
        MCP-->>DA: docId
        
        loop 每个子表 (users/trainees/records/sessions)
            DA->>MCP: smartsheet_get_sheet(docId)
            MCP->>WEC: API调用
            WEC-->>MCP: 返回默认子表 sheet_id
            Note over DA: 首个子表重命名为对应名称
            DA->>MCP: smartsheet_update_fields(重命名默认字段)
            DA->>MCP: smartsheet_add_fields(添加其余字段)
        end
        
        DA->>LS: 保存 zf_wecom_config {docId, mode:'cloud', sheetIds}
        DA-->>UI: 初始化完成
    else 已有配置
        DA->>DA: switchMode(config.mode)
        DA-->>UI: 初始化完成
    end
    
    UI->>DA: load()
    DA->>MCP: smartsheet_get_records(sheetId) × 4
    MCP->>WEC: API调用 × 4
    WEC-->>MCP: 返回数据
    MCP-->>DA: 原始行数据
    DA->>DA: fromRow() 转换为 DB 对象
    DA->>LS: 更新本地缓存
    DA-->>UI: DB 对象
    UI->>UI: 渲染界面
```

### 5.2 读数据流程（load）

```mermaid
sequenceDiagram
    participant UI as 业务代码
    participant DA as DataAdapter
    participant Cache as DBCache
    participant Strategy as WeComSheetStrategy
    participant LS as LocalStorageStrategy
    participant MCP as MCPBridge

    UI->>DA: load()
    
    alt 云端模式 + 在线
        DA->>Strategy: load()
        Strategy->>MCP: get_records('users')
        MCP-->>Strategy: users数据
        Strategy->>MCP: get_records('trainees')
        MCP-->>Strategy: trainees数据
        Strategy->>MCP: get_records('records')
        MCP-->>Strategy: records数据
        Strategy->>MCP: get_records('sessions')
        MCP-->>Strategy: sessions数据
        Strategy->>Strategy: fromRow() × 4子表
        Strategy-->>DA: DB对象
        DA->>Cache: set(DB) 更新缓存
        DA-->>UI: DB对象
    else 云端模式 + 离线 或 本地模式
        DA->>Cache: get()
        Cache-->>DA: DB对象（可能为null）
        alt 缓存存在
            DA-->>UI: 缓存DB
        else 缓存不存在
            DA->>LS: load()
            LS-->>DA: DB对象
            DA-->>UI: DB对象
        end
    end
```

### 5.3 写数据流程（save/persist）

```mermaid
sequenceDiagram
    participant UI as 业务代码
    participant DA as DataAdapter
    participant OQ as OfflineQueue
    participant Strategy as WeComSheetStrategy
    participant Cache as DBCache
    participant LS as LocalStorageStrategy
    participant MCP as MCPBridge

    UI->>DA: persist(DB)
    
    alt 云端模式 + 在线
        DA->>Strategy: save(DB)
        loop 每个子表
            Strategy->>Strategy: diff计算（对比缓存）
            loop 新增的记录
                Strategy->>MCP: add_records(sheet, toRow(record))
                MCP-->>Strategy: 成功
            end
            loop 修改的记录
                Strategy->>MCP: update_records(sheet, rowId, toRow(record))
                MCP-->>Strategy: 成功
            end
            loop 删除的记录
                Strategy->>MCP: delete_records(sheet, rowId)
                MCP-->>Strategy: 成功
            end
        end
        Strategy-->>DA: 成功
        DA->>Cache: set(DB) 更新缓存
        DA->>OQ: processAll() 处理积压队列
        DA-->>UI: true
    else 云端模式 + 离线
        DA->>OQ: enqueue({type:'fullSave', data:DB})
        DA->>LS: save(DB) 降级本地存储
        DA->>Cache: set(DB) 更新缓存
        DA-->>UI: true（提示离线模式）
    else 本地模式
        DA->>LS: save(DB)
        DA-->>UI: true
    end
```

### 5.4 单条 CRUD 流程（以 addRecord 为例）

```mermaid
sequenceDiagram
    participant UI as 业务代码(submitForm)
    participant DA as DataAdapter
    participant OQ as OfflineQueue
    participant Strategy as WeComSheetStrategy
    participant Cache as DBCache
    participant LS as LocalStorageStrategy
    participant MCP as MCPBridge

    UI->>DA: addRecord('records', newRecord)
    
    alt 云端模式 + 在线
        DA->>Strategy: addRecord('records', newRecord)
        Strategy->>Strategy: toRow('records', newRecord)
        Strategy->>MCP: add_records(sheetId, [row])
        MCP-->>Strategy: 返回记录ID
        Strategy-->>DA: recordId
        DA->>Cache: 更新本地缓存中的records
        DA-->>UI: recordId
    else 云端模式 + 离线
        DA->>OQ: enqueue({type:'add', sheet:'records', data:newRecord})
        DA->>LS: 更新本地DB.records
        DA->>Cache: 更新缓存
        DA-->>UI: 本地临时ID
    else 本地模式
        DA->>LS: 更新本地DB.records
        DA-->>UI: 本地ID
    end
```

### 5.5 离线恢复同步流程

```mermaid
sequenceDiagram
    participant DA as DataAdapter
    participant OQ as OfflineQueue
    participant Strategy as WeComSheetStrategy
    participant MCP as MCPBridge

    Note over DA: 网络恢复 / 手动触发 syncNow()
    DA->>OQ: processAll(DA)
    
    loop 队列中每个条目
        OQ->>DA: 执行单条操作
        alt type='add'
            DA->>Strategy: addRecord(sheet, data)
            Strategy->>MCP: add_records(...)
            MCP-->>Strategy: 成功
        else type='update'
            DA->>Strategy: updateRecord(sheet, recordId, data)
            Strategy->>MCP: update_records(...)
            MCP-->>Strategy: 成功
        else type='delete'
            DA->>Strategy: deleteRecord(sheet, recordId)
            Strategy->>MCP: delete_records(...)
            MCP-->>Strategy: 成功
        end
        
        alt 操作成功
            OQ->>OQ: dequeue() 移除该条目
        else 操作失败
            OQ->>OQ: retryCount++
            alt retryCount < maxRetries
                Note over OQ: 保留，下次重试
            else retryCount >= maxRetries
                OQ->>OQ: 移除该条目，记录错误日志
            end
        end
    end
    
    OQ-->>DA: {synced: N, failed: M}
```

---

## 6. 任务列表

### T01: DataAdapter 基础框架 + LocalStorage 策略 + 配置管理

**描述**：搭建 DataAdapter 静态类框架、ILocalStorageStrategy 策略实现、WeComConfig 配置管理、DBCache 缓存层。确保现有 loadData/saveData/persistDB 功能通过 DataAdapter 代理后行为完全不变。

**修改区域**：
- `<head>` 末尾新增 `<!-- WECOM_ADAPTER -->` 代码块（DataAdapter 类、LocalStorageStrategy 类、DBCache 类、WeComConfig 配置）
- `loadData()` 函数重定向到 `DataAdapter.load()`
- `saveData()` 函数重定向到 `DataAdapter.save()`
- `persistDB()` 函数重定向到 `DataAdapter.persist()`
- `let DB = loadData()` 改为异步初始化模式

**依赖**：无

**优先级**：P0

**验收标准**：
1. 引入 DataAdapter 后，纯本地模式下所有功能与改造前完全一致
2. `DataAdapter.getMode()` 返回 `'local'`
3. localStorage 键名 `zf_users/zf_trainees/zf_records/zf_sessions` 读写正常
4. `zf_wecom_config` 配置读写正常

---

### T02: 企业微信 WeComSheetStrategy + Schema 创建 + 数据转换

**描述**：实现 WeComSheetStrategy 完整策略类，包括：通过 MCPBridge 调用企业微信 API、4 子表 Schema 创建（字段定义）、toRow/fromRow 数据双向转换（含 dataJson 拆分合并逻辑）。

**修改区域**：
- `<head>` 的 `<!-- WECOM_ADAPTER -->` 块内新增：WeComSheetStrategy 类、MCPBridge 类
- 4 子表 Schema 常量定义（SHEET_SCHEMAS）
- 数据转换工具函数（toRow/fromRow/dataJson 拆分合并）

**依赖**：T01

**优先级**：P0

**验收标准**：
1. `DataAdapter.createNewDoc()` 能通过 MCP 创建智能表格 + 4 子表 + 全部字段
2. `toRow('records', recordObj)` 能正确将 records 行转为智能表格行格式
3. `fromRow('records', sheetRow)` 能正确将智能表格行转为 records 对象
4. dataJson 超长时自动拆分到 dataJson2，读取时自动合并还原
5. 复合字段（reviewLogs, cycleCounts, f02XxxScores）正确序列化/反序列化

---

### T03: 初始化引导 UI + 模式切换 + 状态指示器

**描述**：实现初始化引导模态框（新建文档/连接已有/纯本地三种模式）、云端连接状态指示器、设置页云端配置入口。用户首次使用时可选择模式，后续可在设置页切换。

**修改区域**：
- 登录页 HTML：新增 `<!-- WECOM_INIT_MODAL -->` 模态框
- 主应用顶部栏：新增 `<!-- WECOM_STATUS_BAR -->` 连接状态指示
- 设置页 view：新增云端配置面板
- `initApp()` 函数：增加云端状态检测逻辑
- `doLogin()` 函数：登录成功后检查是否需要初始化引导

**依赖**：T01、T02

**优先级**：P0

**验收标准**：
1. 首次打开应用，显示初始化引导模态框
2. 选择"创建新文档"→ 调用 MCP 创建表格 → 跳转主页
3. 选择"连接已有"→ 输入 docId → 验证连接 → 跳转主页
4. 选择"纯本地"→ 跳过云端，直接使用 localStorage
5. 顶部状态栏显示：☁ 已连接 / ⚠ 离线 / 💾 本地模式
6. 设置页可切换模式、查看文档链接

---

### T04: 离线队列 + 网络监听 + 自动同步

**描述**：实现 OfflineQueue 离线写操作队列、网络状态监听（online/offline 事件）、网络恢复后自动同步、同步结果提示。包含冲突解决策略（最后写入者胜）。

**修改区域**：
- `<head>` 的 `<!-- WECOM_ADAPTER -->` 块内新增：OfflineQueue 类、QueuedOp 类
- DataAdapter.persist() 中增加离线检测和入队逻辑
- DataAdapter.init() 中增加网络状态监听注册
- 新增全局函数：`onNetworkStatusChange()`

**依赖**：T01、T02

**优先级**：P1

**验收标准**：
1. 离线时写操作自动入队，本地缓存正常更新
2. 网络恢复后自动触发同步，队列按序处理
3. 同步完成后 toast 提示：已同步 N 条操作
4. 失败操作重试最多 3 次，超过后丢弃并提示
5. 队列状态可在设置页查看

---

### T05: 现有业务函数适配 + 权限过滤对接 + 全量集成测试

**描述**：将现有所有业务函数（submitForm/correctRecord/approveRecord/rejectRecord/saveUser/deleteUser/saveTrainee/deleteTrainee 等）从直接操作 DB+saveData 模式改为调用 DataAdapter 细粒度 API（addRecord/updateRecord/deleteRecord），实现真正的增量同步。同时确保权限过滤（filterRecordsByScope 等）在云端模式下正确工作。

**修改区域**：
- `submitForm()`：最后 `DB.records.push(newRec); persistDB(DB)` → `DataAdapter.addRecord('records', newRec)`
- `correctRecord()` / `submitCorrection()`：`persistDB(DB)` → `DataAdapter.updateRecord('records', id, updates)`
- `approveRecord()` / `rejectRecord()` / `submitReview()`：同上
- `saveUser()`：新增/编辑用户 → `DataAdapter.addRecord('users', ...)` / `DataAdapter.updateRecord('users', ...)`
- `deleteUser()`：→ `DataAdapter.deleteRecord('users', id)`
- `saveTrainee()` / `deleteTrainee()`：同上
- `filterRecordsByScope()`：确保云端模式下 getRecords 后的过滤逻辑正确
- 所有 `DB = loadData()` 调用点改为 `DataAdapter.load()`
- 全局搜索 `persistDB(DB)` 替换为 `DataAdapter.persist(DB)`

**依赖**：T01、T02、T03、T04

**优先级**：P0

**验收标准**：
1. 所有 CRUD 操作在云端模式下正常工作
2. 提交表单 → 数据出现在企业微信智能表格
3. 审核通过/驳回 → 状态在智能表格中同步更新
4. 用户/学员增删改 → 智能表格同步
5. 权限过滤（组织架构、角色）在云端数据下正确
6. 纯本地模式（未初始化云端）功能完全不受影响

---

## 7. 依赖包列表

本项目无需新增任何 npm 包或 CDN 库。所有新增代码均为原生 JavaScript。

| 依赖 | 版本 | 用途 | 说明 |
|------|------|------|------|
| （无新依赖） | — | — | 全部使用原生 JS，通过 MCP 协议调用企业微信 API |

> 企业微信 MCP 工具由 CodeBuddy Agent 运行时环境提供，无需前端引入任何库。

---

## 8. 共享知识

### 8.1 命名规范

| 项目 | 规范 | 示例 |
|------|------|------|
| localStorage 键名 | `zf_` 前缀 | `zf_users`, `zf_wecom_config`, `zf_offline_queue` |
| 智能表格子表名 | 与 DB 属性一致 | `users`, `trainees`, `records`, `sessions` |
| 智能表格字段名 | 驼峰命名 | `rowId`, `traineeName`, `dataJson` |
| JSON 序列化字段 | 后缀 `Json` | `dataJson`, `reviewLogsJson`, `cycleCountsJson` |
| 超长续字段 | 后缀 `2` | `dataJson2` |
| 队列条目 ID | `op_` 前缀 + 时间戳 | `op_1715551234567` |
| DB 记录 ID | 保持现有格式 | `u1234567890`, `t1234567890`, `r1234567890`, `s1234567890` |

### 8.2 跨模块约定

1. **异步模式**：DataAdapter 所有方法均为 async，业务代码调用时需 `await` 或 `.then()` 处理
2. **缓存一致性**：任何写操作成功后必须更新 DBCache，保证后续读操作获取最新数据
3. **错误处理**：MCP 调用失败时抛出 `WeComMCPError`，包含 `toolName`、`params`、`originalError`
4. **模式切换安全**：从 cloud 切换到 local 模式时，不清除云端数据；从 local 切换到 cloud 时，提示用户是否上传本地数据
5. **dataJson 长度阈值**：5000 字符。超过时拆分到 dataJson2
6. **离线队列最大容量**：100 条。超过时最早的条目被丢弃并提示用户
7. **智能表格行 ID 映射**：`rowId` 字段存储 DB 记录的 `id` 值，用于双向查找

### 8.3 MCP 调用约定

1. 所有 MCP 调用通过 `MCPBridge.call(toolName, params)` 统一出口
2. MCP 不可用时（非 Agent 环境），`MCPBridge.isAvailable()` 返回 false，自动降级到本地模式
3. 每次写操作后等待 MCP 返回成功才更新缓存，避免数据不一致
4. 批量操作（如全量 save）按子表顺序执行：users → trainees → records → sessions

---

## 9. 待明确事项

| # | 问题 | 影响 | 建议处理方式 |
|---|------|------|-------------|
| U1 | **企业微信智能表格文本字段实际长度限制** | dataJson 存储，特别是 F02 评分表 | 实测确认；当前按 5000 字拆分设计，可调整 |
| U2 | **MCP 调用频率限制** | 批量操作可能触发限流 | 需确认限流策略；可考虑操作间隔 200ms |
| U3 | **多用户并发写入冲突** | 两人同时修改同一条记录 | P0 使用"最后写入者胜"策略；P2 考虑乐观锁 |
| U4 | **智能表格单表记录数上限** | 大量历史记录场景 | 企业微信智能表格通常支持数万条，但需确认 |
| U5 | **MCP 工具在纯浏览器环境是否可用** | 非 Agent 环境下无法调用 MCP | `MCPBridge.isAvailable()` 检测，自动降级本地模式 |
| U6 | **现有 `DB = loadData()` 同步调用点** | 改为异步后需确保所有调用点适配 | 逐个改为 `await DataAdapter.load()`，T05 任务覆盖 |
| U7 | **F02 多阶段协同的云端状态管理** | f02Step 状态需跨端同步 | 将 f02Step 作为 records 子表的独立字段存储 |
| U8 | **企业微信智能表格单选字段选项预定义** | status/role/code 等字段的选项值 | Schema 创建时预设选项，运行时新增选项需 update_fields |

---

## 10. 任务依赖图

```mermaid
graph TD
    T01[T01: DataAdapter基础框架 + LocalStorage策略 + 配置管理<br/>P0]
    T02[T02: WeComSheetStrategy + Schema创建 + 数据转换<br/>P0]
    T03[T03: 初始化引导UI + 模式切换 + 状态指示器<br/>P0]
    T04[T04: 离线队列 + 网络监听 + 自动同步<br/>P1]
    T05[T05: 业务函数适配 + 权限过滤对接 + 集成测试<br/>P0]
    
    T01 --> T02
    T01 --> T03
    T01 --> T04
    T02 --> T03
    T02 --> T04
    T01 --> T05
    T02 --> T05
    T03 --> T05
    T04 --> T05
```

**关键路径**：T01 → T02 → T03 → T05

**可并行**：T03 和 T04 可以并行开发（都依赖 T01+T02，互不依赖）
