# 标准带教管理系统 - 开发任务跟踪

> 最后更新：2026-06-25
> 版本：v2.2

---

## 📋 任务状态总览

| 状态 | 数量 | 说明 |
|------|------|------|
| 🔄 待开发 | 5 | 制度V2.2口径对齐（系统代码同步） |
| ✅ 已完成 | 17 | 核心功能 + 工作流引擎 + 全面审计修复 + 数据导出 + 代码瘦身 |

---

## 🔄 待开发任务（下次迭代）

> 来源：2026-06-25 制度V2.2全口径比对，以带教系统代码为准的反向同步
> 背景：制度/Excel/试题已全部修订完毕，以下5项需在系统代码中同步更新

### T01. F-04/F-05 提交人改为师傅
**现状**：WORKFLOW_CONFIG 中 F-04/F-05 均为 `trainee` 提交 → `master` 审批
**目标**：改为 `master`(师傅) 自己提交，无需审批（或 trainer 审核）
**影响范围**：`WORKFLOW_CONFIG['F04']`、`WORKFLOW_CONFIG['F05']` 的 steps 配置
**优先级**：🟡 中

### T02. F-08 功能定位对齐为录音评分卡
**现状**：WORKFLOW_CONFIG 中 F-08 为"师傅自评 + 徒弟自评 + 专员审核"三方互评
**目标**：改为"录音抽检评分卡"，由 trainer(培训专员/主管) 单人评分，6维度100分
**影响范围**：`WORKFLOW_CONFIG['F08']` steps、F-08 模态框 UI（当前含师傅自评/徒弟自评两个输入区）
**优先级**：🟡 中

### T03. F-01 WORKFLOW_CONFIG 补入第4步专员接收
**现状**：F-01 HTML 显示4步（①徒弟→②师傅→③主管→④专员接收），WORKFLOW_CONFIG 仅3步
**目标**：以HTML 4步为准，在 WORKFLOW_CONFIG 中增加第4步 `{ id: 'trainer', label: '专员接收', role: 'trainer', action: 'acknowledge', next: null }`
**依据**：制度V2.2审核链条已对齐为员工申请→师傅审批→主管审批→培训专员接收归档
**影响范围**：`WORKFLOW_CONFIG['F01'].steps`
**优先级**：🟡 中

### T04. F-05 循环次数确认
**现状**：`FORM_CYCLE_CONFIG['F05']` 设为 `total: 15`（按跟教次数计）
**目标**：确认 F-05 是"每周提交1次=4次"还是"每次跟教后提交=15次"，与制度对齐
**影响范围**：`FORM_CYCLE_CONFIG['F05'].total`、进度计算 `getSessionProgress()`
**优先级**：🟡 中

### T05. 出师逻辑补入业务指标校验
**现状**：`checkAndAutoGraduate()` 仅检查进度100% + F01/F02 已审核
**目标**：补入制度4项必达条件校验（业绩排名/话术考核/合规违规/表单完整），并区分业务类别（资产保全自营、资产保全BPO、客服）
**影响范围**：`checkAndAutoGraduate()` 函数、出师评估 UI
**优先级**：🔴 高（影响出师判定准确性）

---

## ✅ 已完成任务

### 1. 组织架构导入（2026-06-15）
**需求**：从HR周报中提取太原、晋中、长沙的组织架构数据

**实现**：
- 更新 `ORG_STRUCTURE` 常量，包含6个分中心
- 添加 `groupMap` 支持组别级联选择
- 删除模拟队列（新星队列、博睿队列等），使用真实组别

---

### 2. F01师徒带教协议书多级审批（2026-06-15）
**需求**：徒弟填写→师傅审批→主管审批→流转至培训专员

**实现**：
- 添加审批流程状态机：`trainee → master → manager → completed`
- 修改F01模态框，添加审批状态指示器
- 实现 `findPendingF01Record()`、`loadF01ForReview()`、`updateF01StepIndicator()` 函数

---

### 3. F03带教过程评估表计入带教次数（2026-06-15）
**需求**：F03提交并审批后应计入带教次数

**实现**：
- 将F03从 `milestone` 类型改为 `cycle` 类型
- 配置：`{ type: 'cycle', label: '带教过程评估', total: 15, unit: '次' }`

---

### 4. F06/F07自动审核（2026-06-15）
**需求**：新人周心得和录音学习心得提交后自动审核

**实现**：
- F06、F07提交后状态直接设置为"已审核"
- 审核人标记为"系统自动审核"

---

### 5. 用户管理表单优化（2026-06-15）
**需求**：字段位置调整为：分中心/一级部门 → 二级部门/队列组别 → 职位/职级

---

### 6. 组织筛选功能优化（2026-06-15）
**需求**：数据看板、带教对象管理页面支持组别筛选

---

### 7. 测试数据清理（2026-06-15）
**需求**：清理测试数据，每个表单保留一个示例

---

### 8. 角色名称修改（2026-06-15）
**需求**：管理员角色名称改为"系统管理员"

---

### 9. F01签署后自动添加学员（2026-06-15）
**需求**：F01签署完成后自动添加学员到带教对象管理页面

---

### 10. 带教状态自动管理（2026-06-15）
**需求**：30天内完成所有任务自动出师

**实现**：
- `checkAndAutoGraduate()` 函数
- 出师条件：进度100% + F01/F02审核通过
- 自动执行：更新状态、记录出师日期、生成60天待办

---

### 11. 30天节点提醒（2026-06-15）
**需求**：系统内配置30天节点提醒

**实现**：
- 数据看板添加"30天节点提醒"统计卡片
- 带教对象管理表格添加"30天进度"列
- 颜色标识：绿色（正常）→ 橙色（即将到期）→ 红色（已超期）

---

### 12. 部署文档（2026-06-15）
**需求**：内网部署指南

**实现**：
- 创建 `DEPLOYMENT.md`，包含3种部署方案：纯静态、Node.js、Docker

---

### 13. 审核工作流引擎（2026-06-17）
**需求**：通用多级审批引擎，任何表单通过配置即可启用多级审批

**实现**：
- 新增 `WORKFLOW_CONFIG` 可配置化审批流定义
- 核心引擎函数：
  - `advanceWorkflow(rec, comment, action)` — 推进工作流
  - `resubmitWorkflowRecord(rec, comment)` — 驳回后重提
  - `canUserApproveStep(code, stepId, rec)` — 角色+身份双重校验
  - `handleWorkflowComplete(rec, wf)` — 完成回调
  - `createTraineeFromF01(rec)` — F01 完成自动创建学员
  - `renderWorkflowStepIndicator()` — 步骤进度条 UI
- F01/F02 审批逻辑重构为引擎调用
- 审核时间线支持步骤标签（`stepLabel`）
- 统一 `wfStep` 字段替代 `f01Step`/`f02Step`
- `migrateRecords()` 自动迁移旧数据

**配置示例**：
```javascript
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
```

---

### 14. 全面审计与修复（2026-06-17）
**需求**：代码、安全、UI/UX、工作流逻辑四维审计

**审计结果**：发现 39 个问题，已修复 30+ 个

#### CRITICAL 修复（10 项）
| 问题 | 修复 |
|------|------|
| `msCodes` 未定义 → 运行时崩溃 | → `forms` |
| `destroyCharts()` 用 `window.*` → Chart.js 内存泄漏 | 移除 `window.` 前缀 |
| `migrateOrg()` 回退键不存在 → TypeError | 修正为 `'培训'` + 默认对象 |
| `currentUser.config` 缺少 `?.` → TypeError | 加可选链 |
| `populateProgOrgFilterSelects()` 是空函数 | 补全 DOM 写入 |
| 8 个级联选择器缺少 null 检查 | 全部加 `if(!sel) return` |
| 编辑学员时 `week` 被重置为 1 | 仅新建时设置 |
| F01 完成后学员数据未持久化 | 审批后加 `persistDB(DB)` |
| F01 提交重复 toast | 加 `return` 跳过通用 toast |
| 双击提交产生重复记录 | 全局 `_submitLock` 防重机制 |

#### Security 修复（4 项）
| 问题 | 修复 |
|------|------|
| 登录 console.log 泄露密码哈希 | 移除 3 行日志 |
| onclick 注入 XSS | 用 `escHtml()` 转义 |
| 任意用户可导入备份覆盖数据 | 加 admin 角色检查 |
| 密码哈希暴露在 WeCom 适配器 | （已识别） |

#### UI/UX 修复（4 项）
| 问题 | 修复 |
|------|------|
| 侧边栏遮罩 `z-150` 无效 | → `z-40` |
| `.table-wrap` 缺少基础 CSS | 加 `overflow-x: auto` |
| 模态框打开时背景可滚动 | 加 `body.style.overflow = 'hidden'` |
| 模态框关闭后滚动未恢复 | 加 `overflow = ''` |

#### Workflow 修复（4 项）
| 问题 | 修复 |
|------|------|
| F01 双重状态更新不同步 | `advanceWorkflow` 后同步 f01Step |
| `canUserApproveStep` 仅检查角色 | 加 F01 师傅/主管身份校验 |
| `findPendingF02Record` 回退抓取任意记录 | 移除回退逻辑 |
| `findPendingF01Record` 主管不区分部门 | 加部门范围过滤 |

#### Logic 修复（8 项）
| 问题 | 修复 |
|------|------|
| `ROLE_CONFIG[role]` 未走 `getEffectiveRoleConfig` | 修正 |
| F06/F07 循环表单重复 toast | 跳过通用 toast |
| F02 评分表每次按键弹错误 toast | 静默返回 |
| 提交后待审徽章不更新 | 加 `updatePendingBadge()` |
| F08 无记录时显示 "❌ 0分" | 改为 "📋 未录入" |
| 催办日志无上限 | 限制 500 条 |
| 进度过滤函数不生效 | 补全 `innerHTML` 赋值 |
| 级联选择器 null 崩溃 | 8 处加 null 检查 |

---

### 15. 防重复提交机制（2026-06-17）
**需求**：防止双击产生重复记录

**实现**：
- 全局 `_submitLock` 锁 + 500ms 超时自动解锁
- 保护范围：`submitForm()`、`submitReview()`、`saveUser()`、`saveTrainee()`
- 设计：锁+超时双保险，异常退出不死锁

---

### 16. 数据导出功能（2026-06-17）
**需求**：支持导出学员数据、表单记录为 Excel

**实现**：
- SheetJS (xlsx) CDN 动态加载（`loadXlsxLib()`）
- 4 个 Sheet：带教对象、表单记录、带教任务、用户列表
- `exportExcel(type)` 支持单表/全量导出
- 数据看板右上角下拉菜单入口
- 文件名：`带教系统_数据类型_YYYY-MM-DD.xlsx`

---

### 17. 代码瘦身（2026-06-17）
**需求**：降低 index.html 代码量，提升可维护性

**实现**（9,895 行 → 9,170 行，-725 行）：
- 死代码删除：`isFormUnlocked`、`migratePasswords`（-27 行）
- Org cascade 参数化：13 个函数 → 2 通用 + 11 wrapper（-120 行）
- `openFormModal` 数据驱动化：`FIELD_MAP` 配置替代 if/else（-125 行）
- `collectFormData` 字段映射复用：`COLLECT_FIELD_MAP`（-94 行）
- `correctRecord` 字段映射复用 + 通用按钮替换（-223 行）
- `submitForm` 验证提取：`FORM_VALIDATORS` + 辅助函数（-65 行）
- WeCom Strategy CRUD 去重：3 类 27 方法 → 基类 3 通用方法（-196 行）

**设计模式**：
```javascript
// 字段映射配置（collectFormData + correctRecord 共享）
COLLECT_FIELD_MAP = {
  F04: {trainee:'f04-trainee', mentor:'f04-mentor', ...},
  F06: {trainee:'f06-name', week:'f06-week', ...},
}

// 验证辅助函数
const _req = (id, msg) => { ... };
const _range = (id, min, max, msg) => { ... };
function validateForm(code) { ... }

// WeCom CRUD 基类
class IStrategy {
  async _add(coll, item) { ... }
  async _update(coll, id, patch, label) { ... }
  async _delete(coll, id) { ... }
}
```

---

## 📁 文件变更清单

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `index.html` | 修改 | 主应用（9,170 行，含工作流引擎、Excel 导出、代码瘦身） |
| `CLAUDE.md` | 修改 | 更新架构说明、开发规则 |
| `DECISIONS.md` | 修改 | 新增 D006-D008 决策记录 |
| `DEV-TASKS.md` | 修改 | 更新至 v2.2 |
| `DEPLOYMENT.md` | 已有 | 部署指南文档 |
| `README.md` | 已有 | 项目说明文档 |
| `AGENTS.md` | 已有 | 项目架构说明 |

---

## 🔧 技术要点

### 审批流程配置（v2.1 工作流引擎）
```javascript
WORKFLOW_CONFIG = {
  'F01': { steps: [...], onComplete: 'createTraineeAndUnlock' },
  'F02': { steps: [...], onComplete: 'calculateF02Score' },
}
```

### 统一工作流字段
```javascript
rec.wfStep        // 当前步骤 ID（替代 f01Step/f02Step）
rec.wfRejectStep  // 驳回时所在的步骤
rec.reviewLogs[].stepLabel  // 审核日志中的步骤标签
```

### 防重复提交
```javascript
let _submitLock = false;
function submitForm(code) {
  if (_submitLock) return;
  _submitLock = true;
  setTimeout(() => { _submitLock = false; }, 500);
  // ...
  _submitLock = false;
}
```

---

*文档生成时间：2026-06-17*
