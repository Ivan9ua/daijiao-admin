# PRD：带教管理系统（daijiao-admin）企业微信智能表格对接

## 项目信息

| 项目 | 内容 |
|------|------|
| 项目名称 | daijiao-wecom-integration |
| 语言 | 中文 |
| 技术栈 | 单文件 HTML（Vite+React+MUI+Tailwind CSS） + 企业微信智能表格 API |
| 原始需求 | 将带教管理系统的 localStorage 数据存储迁移到企业微信智能表格，实现多端同步、多人协作、数据持久化 |

---

## 1. 产品目标

| # | 目标 | 衡量标准 |
|---|------|----------|
| G1 | **数据上云持久化** | 所有业务数据存储在企业微信智能表格中，清除浏览器缓存后数据不丢失 |
| G2 | **多端实时同步** | 手机/电脑/平板三端数据一致，操作后 ≤3s 其他端可见更新 |
| G3 | **操作体验无感迁移** | 用户操作流程不变，后端切换对用户透明，无额外学习成本 |

---

## 2. 用户故事

### 管理员（admin）
- As a 管理员, I want 在电脑端管理用户后手机端立刻可见 so that 我不需要手动同步数据
- As a 管理员, I want 清除浏览器缓存后重新打开页面数据仍在 so that 我不用担心误操作导致数据丢失

### 业务主管（manager）
- As a 业务主管, I want 在手机企业微信中审批徒弟表单 so that 我出差时也能及时处理审批
- As a 业务主管, I want 只看到本部门的数据 so that 我不会看到其他部门的敏感信息

### 带教师傅（master）
- As a 带教师傅, I want 在手机端填写话术演练记录 so that 我可以在带教现场即时记录
- As a 带教师傅, I want 网络不好时仍能填写表单 so that 我不会因为信号差而无法工作

### 徒弟（trainee）
- As a 徒弟, I want 在手机端查看自己需填写的表单 so that 我随时了解待办事项
- As a 徒弟, I want 提交的心得和评分数据不会丢失 so that 我的努力成果有保障

### 培训专员（trainer）
- As a 培训专员, I want 在任一设备查看所有学员的激励核算和汇总台账 so that 我能高效完成数据汇总工作

---

## 3. 需求池

### P0 — 必须完成（MVP）

| ID | 需求 | 说明 |
|----|------|------|
| P0-1 | 智能表格 Schema 创建 | 自动创建 4 个子表：用户表、学员表、表单记录表、会话表，字段映射完整 |
| P0-2 | 数据读取替代 loadData() | 应用启动时从智能表格拉取数据替代 localStorage 读取 |
| P0-3 | 数据写入替代 saveData() | 每次增/改/删操作调用智能表格 API，不再写 localStorage |
| P0-4 | 新建记录 | smartsheet_add_records 对接，覆盖 15 种表单的提交 |
| P0-5 | 更新记录 | smartsheet_update_records 对接，覆盖状态流转（提交/审核/驳回/更正） |
| P0-6 | 删除记录 | smartsheet_delete_records 对接，覆盖用户管理中的删除操作 |
| P0-7 | 基础权限过滤 | 前端根据角色 + dataScope 过滤展示数据（与现有逻辑一致） |
| P0-8 | 初始化引导流程 | 首次使用时自动创建智能表格文档，引导用户保存文档链接 |

### P1 — 应该完成

| ID | 需求 | 说明 |
|----|------|------|
| P1-1 | 旧数据迁移 | 提供迁移工具，将 localStorage 中的存量数据一键导入智能表格 |
| P1-2 | 离线降级 | 网络不可用时操作写入 localStorage 队列，恢复后自动同步到云端 |
| P1-3 | 冲突提示 | 同一记录被多人同时编辑时，后提交者收到冲突提示，可选择覆盖或合并 |
| P1-4 | 同步状态指示器 | 页面顶部/底部显示同步状态（已同步/同步中/离线模式） |
| P1-5 | 文档链接持久化 | 智能表格 docid 存储在 localStorage，下次打开自动连接 |
| P1-6 | 批量操作优化 | 用户/学员批量导入使用 smartsheet_add_records（≤500行/次） |

### P2 — 可以考虑

| ID | 需求 | 说明 |
|----|------|------|
| P2-1 | 数据快照/版本回溯 | 利用智能表格自带的历史版本功能，支持数据回退 |
| P2-2 | 后端权限校验 | 不依赖前端过滤，在数据读写层根据角色做服务端过滤（需企业微信审批流或中间层） |
| P2-3 | 数据备份导出 | 一键将智能表格数据导出为 Excel |
| P2-4 | 操作日志审计 | 记录所有数据变更操作（谁/何时/改了什么） |
| P2-5 | 企业微信消息通知 | 表单提交/审核时通过企业微信消息通知相关人员 |

---

## 4. 智能表格 Schema 设计

### 设计原则

1. **一个智能表格文档，4 个子表**：对应 4 个核心实体
2. **records 子表采用宽表设计**：将 formCode 作为字段区分，`data` 字段 JSON 序列化存储（企业微信智能表格无 JSON 字段类型，使用文本字段存储序列化 JSON）
3. **字段命名采用驼峰式**：与前端代码保持一致，减少映射复杂度
4. **主键使用原 id 字段**：保持与前端逻辑兼容

### 4.1 子表：用户表（users）

| 字段名 | 类型 | 说明 | 必填 |
|--------|------|------|------|
| id | 文本 | 用户唯一标识（u0, u1...） | 是 |
| name | 文本 | 姓名 | 是 |
| username | 文本 | 登录账号 | 是 |
| password | 文本 | 登录密码（后续可改为企业微信 OAuth） | 是 |
| role | 单选 | 角色：admin/trainee/master/manager/trainer/candidate | 是 |
| team | 单选 | 队列/部门：新星队列/博睿队列/金鹏队列/培训部 | 否 |
| status | 单选 | 状态：active/inactive | 是 |
| lastLogin | 日期 | 最后登录时间 | 否 |
| masterId | 文本 | 师傅用户ID（徒弟角色使用） | 否 |
| managerId | 文本 | 主管用户ID（徒弟角色使用） | 否 |
| center | 文本 | 中心（晋中分中心/太原分中心） | 否 |
| dept1 | 文本 | 一级部门 | 否 |
| dept2 | 文本 | 二级部门 | 否 |
| position | 文本 | 岗位 | 否 |
| level | 文本 | 级别 | 否 |

### 4.2 子表：学员表（trainees）

| 字段名 | 类型 | 说明 | 必填 |
|--------|------|------|------|
| id | 文本 | 学员唯一标识（t1, t2...） | 是 |
| name | 文本 | 姓名 | 是 |
| team | 单选 | 队列 | 否 |
| mentor | 文本 | 带教师傅姓名 | 是 |
| supervisor | 文本 | 主管姓名 | 否 |
| joinDate | 日期 | 入职日期 | 是 |
| score | 数字 | 综合评分 | 否 |
| status | 单选 | 状态：在训/已出师/已离职 | 是 |
| week | 数字 | 在训周数 | 否 |
| center | 文本 | 中心 | 否 |
| dept1 | 文本 | 一级部门 | 否 |
| dept2 | 文本 | 二级部门 | 否 |
| position | 文本 | 岗位 | 否 |
| level | 文本 | 级别 | 否 |

### 4.3 子表：表单记录表（records）

> **核心设计决策**：records 采用单表设计，`code` 字段区分表单类型，`dataJson` 字段以 JSON 文本存储各表单的差异化数据。原因：
> - 15 种表单的 data 结构各不相同，拆分为 15 个子表会导致子表过多、关联复杂
> - 智能表格单个文档子表数有限制
> - JSON 文本字段可灵活存储任意结构，前端解析即可

| 字段名 | 类型 | 说明 | 必填 |
|--------|------|------|------|
| id | 文本 | 记录唯一标识（r01, r02...） | 是 |
| traineeId | 文本 | 学员ID | 是 |
| traineeName | 文本 | 学员姓名 | 是 |
| code | 单选 | 表单编号：F01/F02/F03/F04/F05/F06/F07/F08/F09/F10/F11/F12/F13/F13B/F14/F15 | 是 |
| name | 文本 | 表单名称 | 是 |
| submitTime | 日期 | 提交时间 | 否 |
| status | 单选 | 状态：未提交/逾期/已提交/待审核/已审核/已驳回 | 是 |
| dueDate | 日期 | 截止日期 | 否 |
| sessionId | 文本 | 会话ID（关联 sessions 表） | 否 |
| submitterCenter | 文本 | 提交人中心 | 否 |
| submitterDept1 | 文本 | 提交人一级部门 | 否 |
| submitterDept2 | 文本 | 提交人二级部门 | 否 |
| submitterPosition | 文本 | 提交人岗位 | 否 |
| submitterLevel | 文本 | 提交人级别 | 否 |
| submitterName | 文本 | 提交人姓名 | 否 |
| reviewer | 文本 | 审核人 | 否 |
| reviewTime | 日期 | 审核时间 | 否 |
| reviewComment | 文本 | 审核意见 | 否 |
| reviewLogsJson | 文本 | 审核日志（JSON 序列化） | 否 |
| dataJson | 文本 | 表单业务数据（JSON 序列化，结构因 code 而异） | 是 |

**dataJson 各表单结构参考**：

| code | dataJson 典型结构 |
|------|-------------------|
| F01 | `{trainee, master, joindate, mentorLevel, supervisor, startDate, endDate, sign1, sign2, sign3}` |
| F02 | `{trainee, master, joindate, scores:[{item,mentor,self,supervisor}], total, grade}` |
| F03 | `{trainee, master, date, d1:[4项], d2:[4项], d3:[4项], d1Total, d2Total, d3Total, total, grade, comment, comment2}` |
| F04 | `{trainee, mentor, date, round, scene, score, feedback}` |
| F05 | `{mentor, trainee, week, date, d1:[5项], d2:[5项], d3:[5项], summary, action, comment}` |
| F06 | `{trainee, master, week, date, gain, trouble, goal}` |
| F07 | `{trainee, master, date, round, good, improve, practice}` |
| F08 | `{trainee, mentor, date, s1, s2, s3, s4, total}` |
| F09 | `{trainee, master, date, s1, s2, s3, total, comment}` |
| F10 | `{master, supervisor, trainee, date, s1, s2, s3, total, comment}` |
| F11 | `{candidate, center, dept, position, level, date, reason, selfEval, plan}` |
| F12 | `{mentor, masterTarget, month, f12-p1, f12-p2, f12-p3, f12-r1, f12-r2, f12-r3, f12-deduct, deductNote, total}` |
| F13 | `{trainee, mentor, date, performance, capability, comparison, conclusion}` |
| F14 | `{trainee, mentor, ...多维汇总字段}` |
| F15 | `{trainee, master, date, s1, s2, s3, total, comment}` |

### 4.4 子表：会话表（sessions）

| 字段名 | 类型 | 说明 | 必填 |
|--------|------|------|------|
| id | 文本 | 会话唯一标识（s01, s02...） | 是 |
| traineeId | 文本 | 学员ID | 是 |
| traineeName | 文本 | 学员姓名 | 是 |
| masterName | 文本 | 师傅姓名 | 是 |
| startDate | 日期 | 开始日期 | 是 |
| status | 单选 | 状态：active/completed | 是 |
| cycleCountsJson | 文本 | 循环计数（JSON: `{F04:0, F05:0, F06:0, F07:0}`） | 否 |

---

## 5. 同步策略建议

### 5.1 整体架构

```
┌─────────────────────────────────────────────────┐
│                  前端应用 (index.html)            │
│                                                  │
│  ┌──────────┐    ┌──────────────┐               │
│  │ UI 层    │───▶│  DataAdapter  │               │
│  │ (不变)    │    │ (新增适配层)   │               │
│  └──────────┘    └──────┬───────┘               │
│                         │                        │
│              ┌──────────┴──────────┐             │
│              │                     │             │
│         ┌────▼────┐          ┌────▼────┐        │
│         │ CloudDB │          │ LocalDB │        │
│         │(主存储)  │          │(缓存/   │        │
│         │         │          │ 离线队列)│        │
│         └────┬────┘          └────┬────┘        │
│              │                     │             │
└──────────────┼─────────────────────┼─────────────┘
               │                     │
        ┌──────▼──────┐       ┌──────▼──────┐
        │ 企业微信     │       │ localStorage│
        │ 智能表格 API │       │ (本地缓存)  │
        └─────────────┘       └─────────────┘
```

### 5.2 DataAdapter 接口设计

DataAdapter 是核心适配层，对上层暴露与现有 `loadData()/saveData()` 一致的接口，内部实现云端/本地切换：

```js
class DataAdapter {
  // 初始化：检查云端连接，加载本地缓存
  async init()

  // 读数据：优先云端，失败回退本地缓存
  async loadData(): { users, trainees, records, sessions }

  // 写操作：先写云端，成功后更新本地缓存
  async addRecord(sheet, records): Promise<void>
  async updateRecord(sheet, records): Promise<void>
  async deleteRecord(sheet, recordIds): Promise<void>

  // 同步状态
  getStatus(): 'synced' | 'syncing' | 'offline' | 'error'

  // 离线队列操作
  flushQueue(): Promise<void>  // 将离线队列中的操作同步到云端
}
```

### 5.3 读写流程

**读流程**：
1. 启动时调用 `smartsheet_get_records` 拉取全量数据
2. 解析 records 表的 `dataJson` 和 `reviewLogsJson` 字段为 JS 对象
3. 写入 localStorage 作为本地缓存
4. 返回结构化数据给 UI 层
5. 若云端请求失败，从 localStorage 缓存读取

**写流程**（单条记录）：
1. UI 层调用 `submitForm()` → 收集表单数据
2. DataAdapter 将 `data` 对象序列化为 `dataJson` 文本
3. 调用 `smartsheet_add_records` 写入云端
4. 成功后更新 localStorage 缓存
5. 失败时写入离线队列（localStorage 中的 `zf_offline_queue`）

**写流程**（状态流转，如审核/驳回）：
1. 调用 `smartsheet_update_records`，仅更新 status/reviewer/reviewTime/reviewComment/reviewLogsJson 字段
2. 其余同上

### 5.4 离线降级策略

```
状态机：online ──(网络断开)──▶ offline ──(网络恢复)──▶ syncing ──(同步完成)──▶ online

offline 模式：
- 所有写操作写入 localStorage 的离线队列：[{action, sheet, data, timestamp}]
- 读操作从 localStorage 缓存读取
- 页面显示"离线模式"指示器

syncing 模式（网络恢复触发）：
- 逐条执行离线队列中的操作
- 若某条失败，跳过并记录，继续后续操作
- 全部执行完毕后切换为 online
- 刷新页面数据
```

### 5.5 冲突处理

由于企业微信智能表格 API 不支持行级锁，采用"最后写入胜出"策略：
- 每条记录的 `updatedAt` 时间戳由前端在写入时生成
- `smartsheet_update_records` 时携带最新 `updatedAt`
- 读取数据时若发现 `updatedAt` 与本地缓存不一致，提示用户"数据已被他人修改，是否覆盖？"

### 5.6 数据缓存与刷新

| 场景 | 策略 |
|------|------|
| 页面首次加载 | 从云端全量拉取，缓存到 localStorage |
| 页面切换/导航 | 使用 localStorage 缓存，不重复拉取 |
| 执行写操作后 | 写成功后重新拉取受影响子表数据 |
| 手动刷新 | 提供刷新按钮，强制从云端拉取 |
| 定时刷新 | 可选：每 5 分钟自动拉取一次（P2） |

---

## 6. 初始化流程

```
1. 用户打开应用
2. 检查 localStorage 中是否有 'zf_wecom_docid'
   ├── 有 → 尝试连接该文档
   │       ├── 成功 → 进入主界面
   │       └── 失败（文档被删/权限变化）→ 提示重新创建
   └── 无 → 显示"初始化"引导页
            ├── 选择"创建新表格" → 调用 create_doc + smartsheet_add_fields 创建4个子表
            ├── 选择"连接已有表格" → 输入文档URL/ID
            └── 选择"使用本地模式" → 继续使用 localStorage（兼容模式）
3. 初始化成功后，将 docid 存入 localStorage
```

---

## 7. API 调用映射

| 前端操作 | 企业微信 API | 子表 | 说明 |
|---------|-------------|------|------|
| loadData() | smartsheet_get_records × 4 | 全部 | 启动时全量拉取 |
| saveData() | — | — | 不再直接使用，改为细粒度操作 |
| doLogin() | smartsheet_get_records | users | 验证用户名密码 |
| submitForm() | smartsheet_add_records | records | 新建表单记录 |
| approveRecord() | smartsheet_update_records | records | 更新状态+审核信息 |
| rejectRecord() | smartsheet_update_records | records | 更新状态+审核信息 |
| correctRecord() | smartsheet_update_records | records | 更新 dataJson+状态 |
| addUser() | smartsheet_add_records | users | 添加用户 |
| editUser() | smartsheet_update_records | users | 修改用户信息 |
| deleteUser() | smartsheet_delete_records | users | 删除用户 |
| addTrainee() | smartsheet_add_records | trainees | 添加学员 |
| editTrainee() | smartsheet_update_records | trainees | 修改学员信息 |
| deleteTrainee() | smartsheet_delete_records | trainees | 删除学员 |
| initDoc() | create_doc + smartsheet_add_fields | 全部 | 首次创建文档和子表 |

---

## 8. 待确认问题

| # | 问题 | 影响范围 | 建议 |
|---|------|---------|------|
| Q1 | 企业微信智能表格单行 dataJson 字段是否有长度限制？ | records 子表设计 | 若有限制（如 5000 字），需将 F02 等含大量评分项的表单 data 拆分为独立字段 |
| Q2 | smartsheet_get_records 是否支持分页？单次返回上限？ | 性能 | 若数据量超过 500 条需分页拉取 |
| Q3 | 企业微信智能表格 API 调用频率限制？ | 并发操作 | 需确认 QPS 限制，设计请求节流 |
| Q4 | 是否需要企业微信 OAuth 登录替代密码登录？ | 认证体系 | 短期保留密码登录，长期建议切换企业微信身份 |
| Q5 | 企业微信智能表格是否支持 Webhook/订阅变更通知？ | 实时同步 | 若支持，可替代轮询实现实时更新 |
| Q6 | 文档访问权限如何控制？是否所有用户都能访问同一文档？ | 权限模型 | 若所有人可访问，则前端过滤是唯一屏障；若支持行级权限，可加强安全 |
| Q7 | 现有用户密码明文存储，迁移后是否需要加密？ | 安全 | 建议至少做 Base64 编码，后续切换企业微信 OAuth 后移除密码字段 |
| Q8 | ROLE_CONFIG（角色权限配置）是否也需要上云？ | 配置管理 | 短期硬编码在前端；长期建议独立子表存储，管理员可在界面配置 |
| Q9 | 多人同时编辑同一记录时，企业微信 API 的行为？是覆盖还是报错？ | 冲突处理 | 需实测确认，决定冲突策略的实现方式 |
| Q10 | 是否需要在企业微信 H5 应用中嵌入本系统？ | 部署方式 | 若需要，需配置企业微信应用入口 |

---

## 9. 风险与缓解

| 风险 | 概率 | 影响 | 缓解措施 |
|------|------|------|---------|
| 智能表格 API 限频导致操作卡顿 | 中 | 高 | 请求队列+节流；本地缓存兜底 |
| dataJson 字段过长被截断 | 低 | 高 | 测试各表单序列化后长度；备选方案：拆分为独立字段 |
| 离线队列过大导致同步耗时 | 中 | 中 | 队列上限 100 条；超限提示用户 |
| 前端权限过滤可被绕过 | 中 | 中 | 短期可接受；长期需后端权限校验 |
| 文档被误删导致数据丢失 | 低 | 高 | 引导用户将文档放入企业微信知识库；定期导出备份 |
