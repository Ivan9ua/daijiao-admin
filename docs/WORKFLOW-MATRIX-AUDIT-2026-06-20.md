# daijiao-admin 表单审批流程矩阵审计报告

**审计日期**: 2026-06-20  
**审计范围**: F01-F14 全部14个表单  
**关键配置位置**:
- `ROLE_CONFIG`: L5185-5258
- `UNLOCK_CHAIN_CONFIG`: L7855-7859
- `WORKFLOW_CONFIG`: L7916-8017
- `advanceWorkflow`: L8095-8141
- `canUserApproveStep`: L8037-8079
- `handleWorkflowComplete`: L8175-8188

---

## 一、完整审批流程矩阵 (6角色 × 14表单)

### 矩阵总览

| 表单 | 提交角色 | 步骤1审核 | 步骤2审核 | 步骤3审核 | 步骤4审核 | 完成回调 | 解锁链 |
|------|----------|-----------|-----------|-----------|-----------|----------|--------|
| **F01 带教协议书** | trainee(徒弟) | master(师傅) | manager(主管) | - | - | createTraineeAndUnlock | F02,F03,F04,F05,F06,F07 |
| **F02 学习考核评分表** | master(师傅评分) | trainee(徒弟自评) | manager(主管评分) | trainer(专员汇总) | - | calculateF02Score | 无 |
| **F03 带教过程评估表** | author(提交者) | author(自动审核) | - | - | - | unlockNext | 无 |
| **F04 话术演练记录表** | author(提交者) | master(师傅审核) | - | - | - | unlockNext | 无 |
| **F05 周带教工作复盘** | author(提交者) | master(师傅审核) | - | - | - | unlockNext | 无 |
| **F06 新人周工作心得** | author(提交者) | master(师傅审核) | - | - | - | unlockNext | 无 |
| **F07 录音学习心得** | author(提交者) | master(师傅审核) | - | - | - | unlockNext | 无 |
| **F08 话术评分卡** | master(师傅自评)+trainee(徒弟自评) | trainer(专员审核) | - | - | - | unlockNext | F09,F10 |
| **F09 徒弟评师傅** | master(师傅评分) | trainer(专员审核) | - | - | - | calculateF02Score | 无 |
| **F10 主管评师傅** | manager(主管评分) | trainer(专员审核) | - | - | - | calculateF02Score | 无 |
| **F11 师傅资格认证申请** | candidate(候选人) | autoApprove(自动审核) | - | - | - | autoApprove | 无 |
| **F12 带教激励核算** | author(提交者) | master(师傅审核) | - | - | - | unlockNext | 无 |
| **F13 60天对标报告** | author(提交者) | master(师傅审核) | - | - | - | unlockNext | 无 |
| **F14 汇总台账** | author(提交者) | master(师傅审核) | - | - | - | unlockNext | 无 |

---

## 二、角色权限矩阵 (ROLE_CONFIG 验证)

| 角色 | 可见表单(forms) | 可审核(canReview) | 可查看(canViewForms) | 数据范围(dataScope) |
|------|-----------------|-------------------|----------------------|---------------------|
| **admin** | F01-F14全部 | F01-F14全部 | F01-F14全部 | all |
| **trainee** | F01,F02,F06,F07,F09 | 无 | F01,F02,F06,F07,F09 | self |
| **master** | F01,F02,F03,F04,F05,F09 | F01,F04,F05,F09 | F01,F02,F03,F04,F05,F09 | self |
| **manager** | F01,F02,F08,F10 | F01,F02,F08,F10 | F01,F02,F08,F10 | department |
| **trainer** | F01,F02,F08,F09,F10,F12,F13,F14 | F02,F08,F09,F10,F12,F13,F14 | F01,F02,F08,F09,F10,F12,F13,F14 | department |
| **candidate** | F11 | 无 | F11 | self |

---

## 三、审计发现的问题

### 🔴 严重问题 (CRITICAL)

#### [C1] F06/F07 工作流配置与代码实现不一致
- **位置**: L7942-7945 (WORKFLOW_CONFIG.F04注释), L10073-10074 (submitForm)
- **问题描述**: 
  - WORKFLOW_CONFIG 中 F04,F05,F06,F07 都定义为 `role: 'master'` 审核
  - 但 submitForm L10073 中 `autoReviewCodes = ['F06', 'F07', 'F11']`，将 F06/F07 设为自动审核
  - 这导致 F06/F07 提交后 status 直接设为 '已审核'，跳过了师傅审核步骤
- **影响**: F06/F07 的师傅审核流程被绕过，工作流引擎对这些表单无效
- **修复建议**: 
  ```javascript
  // L10073 修复：移除 F06,F07 从自动审核列表
  const autoReviewCodes = ['F11'];  // 仅 F11 应自动审核
  ```

#### [C2] F03 工作流定义 role='author' 无法验证
- **位置**: L7935-7940 (WORKFLOW_CONFIG.F03)
- **问题描述**: 
  - F03 步骤定义为 `{role: 'author', action: 'approve'}`
  - `canUserApproveStep` 函数 (L8037) 检查 `currentUser?.role !== step.role`
  - 'author' 不是 ROLE_CONFIG 中的有效角色，任何用户都无法匹配
- **影响**: F03 的审核步骤无法被任何角色审批（实际被自动审核逻辑绕过）
- **修复建议**: 
  - 方案1：明确 F03 为自动审核表单，修改 WORKFLOW_CONFIG 为 `{onComplete: 'autoApprove'}`
  - 方案2：如果 F03 需要人工审核，明确审核角色（如 trainer 或 admin）

#### [C3] F12/F13/F14 工作流角色不匹配业务需求
- **位置**: L7996-8016 (WORKFLOW_CONFIG.F12-F14)
- **问题描述**: 
  - F12/F13/F14 定义为 `role: 'master'` 审核
  - 但根据业务含义：
    - F12(带教激励核算)：应由 trainer(培训专员)核算，master 不应审核自己的激励
    - F13(60天对标报告)：应由 trainer 或 manager 审核
    - F14(汇总台账)：应由 trainer 或 admin 审核
  - ROLE_CONFIG.master.canReview 不包含 F12,F13,F14
- **影响**: 
  - 工作流定义要求 master 审核，但 master.canReview 权限不包含这些表单
  - canUserApproveStep 会因权限检查失败而拒绝操作
- **修复建议**: 
  ```javascript
  // F12 应由 trainer 审核
  'F12': {
    steps: [
      { id: 'submitter', label: '提交', status: '待专员审核', role: 'author', action: 'submit', next: 'trainer' },
      { id: 'trainer', label: '专员审核', status: '待专员审核', role: 'trainer', action: 'approve', next: null },
    ],
    onComplete: 'unlockNext',
  },
  // F13/F14 同理调整
  ```

---

### 🟠 中等问题 (MEDIUM)

#### [M1] UNLOCK_CHAIN_CONFIG 仅定义 F01 解锁链
- **位置**: L7855-7859
- **问题描述**: 
  - 仅 F01 定义了 `unlocks: ['F02','F03','F04','F05','F06','F07']`
  - F08 定义了 `onUnlockTarget: ['F09', 'F10']` 但不在 UNLOCK_CHAIN_CONFIG 中
  - 其他表单无解锁链配置
- **影响**: 
  - F08 完成后解锁 F09/F10 的逻辑分散在两个配置中
  - F04-F07 完成后可能需要解锁后续表单但未配置
- **修复建议**: 
  ```javascript
  const UNLOCK_CHAIN_CONFIG = {
    'F01': { unlocks: ['F02','F03','F04','F05','F06','F07'], trigger: 'onApproved' },
    'F04': { unlocks: ['F05'], trigger: 'onApproved' },  // 话术演练后解锁跟教复盘
    'F05': { unlocks: ['F06'], trigger: 'onApproved' },  // 复盘后解锁心得
    'F08': { unlocks: ['F09','F10'], trigger: 'onApproved' },  // 评分卡后解锁互评
  };
  ```

#### [M2] F08 工作流设计问题 - 并行步骤不支持
- **位置**: L7970-7978 (WORKFLOW_CONFIG.F08)
- **问题描述**: 
  - F08 定义了三个步骤：master自评 → trainee自评 → trainer审核
  - 但 master 和 trainee 是并行提交的（都 next: 'reviewer'）
  - `advanceWorkflow` 不支持并行步骤处理，会导致其中一个角色提交后直接跳到 reviewer
- **影响**: F08 的并行自评流程在工作流引擎中无法正确执行
- **修复建议**: 
  - 方案1：修改为串行流程（master先评 → trainee再评 → trainer审核）
  - 方案2：为 F08 实现特殊的并行步骤处理逻辑

#### [M3] F02 评分流程使用旧字段与新工作流混合
- **位置**: L9817-10068 (submitForm F02处理)
- **问题描述**: 
  - F02 使用 f02Step, f02MentorScores 等旧字段
  - 同时使用 wfStep 工作流字段
  - 存在两个状态映射表 `wfToF02` 和 `wfToOldF02`
- **影响**: 状态维护复杂，容易出现不一致
- **修复建议**: 统一使用 wfStep 作为唯一状态源，废弃 f02Step

---

### 🟢 轻微问题 (LOW)

#### [L1] canUserApproveStep 对非F01/F02表单的校验不完整
- **位置**: L8071-8076
- **问题描述**: 
  - 代码注释说"通用校验：仅对非工作流记录检查 reviewer"
  - 但实际逻辑对 F03-F14 的工作流记录也只检查角色匹配
  - 未验证审核人是否是表单中指定的 reviewer
- **影响**: 权限校验不够严格，但暂无安全风险（因为角色校验已生效）

#### [L2] F11 自动审核未调用 handleWorkflowComplete
- **位置**: L7993-7995, L10073-10074
- **问题描述**: 
  - F11 定义 `onComplete: 'autoApprove'` 但 handleWorkflowComplete 中未处理
  - submitForm 中直接设置 status='已审核', reviewer='系统自动审核'
- **影响**: F11 不走统一工作流引擎，一致性差

#### [L3] ROLE_CONFIG.trainer.canReview 与 WORKFLOW_CONFIG 不一致
- **位置**: L5242 (trainer.canReview)
- **问题描述**: 
  - trainer.canReview = ['F02','F08','F09','F10','F12','F13','F14']
  - WORKFLOW_CONFIG 中 F12/F13/F14 的审核角色是 master 而非 trainer
- **影响**: 权限配置和工作流定义冲突，trainer 有审核权限但工作流不允许

---

## 四、详细表单流程分析

### F01 带教协议书 ✅ 正常
- **流程**: trainee提交 → master审批 → manager审批 → 完成
- **验证**: canUserApproveStep 正确校验指定师傅/主管身份
- **完成回调**: createTraineeFromF01 + unlockSessionForms
- **解锁链**: ✅ 正确配置 F02-F07

### F02 学习考核评分表 ✅ 正常(有兼容性问题)
- **流程**: master评分(4周) → trainee自评 → manager评分 → trainer汇总
- **验证**: canUserApproveStep 校验指定师傅/徒弟/主管身份
- **问题**: M3 - 旧字段与新工作流混合

### F03 带教过程评估表 🔴 有问题
- **定义**: submitter(author) → reviewer(author)
- **实际**: submitForm 中无特殊处理，走通用流程
- **问题**: C2 - role='author' 无法匹配任何用户

### F04 话术演练记录表 ✅ 正常
- **流程**: author提交 → master审批 → 完成
- **验证**: WORKFLOW_CONFIG 正确，submitForm 中从 autoReviewCodes 移除

### F05 周带教工作复盘 ✅ 正常
- **流程**: author提交 → master审批 → 完成
- **配置**: 与 F04 相同结构

### F06 新人周工作心得 🔴 有问题
- **定义**: author提交 → master审批
- **实际**: submitForm L10073 自动审核，跳过师傅审批
- **问题**: C1 - 配置与实现不一致

### F07 录音学习心得 🔴 有问题
- **定义**: author提交 → master审批
- **实际**: submitForm L10073 自动审核，跳过师傅审批
- **问题**: C1 - 配置与实现不一致

### F08 话术评分卡 🟠 有问题
- **定义**: master自评 + trainee自评 → trainer审核(并行)
- **问题**: M2 - 并行步骤不支持，advanceWorkflow 无法处理

### F09 徒弟评师傅 ✅ 正常
- **流程**: master评分 → trainer审核 → 完成
- **回调**: calculateF02Score 更新师傅综合得分
- **注意**: master 是评分方(被徒弟评)，trainer 审核

### F10 主管评师傅 ✅ 正常
- **流程**: manager评分 → trainer审核 → 完成
- **回调**: calculateF02Score

### F11 师傅资格认证申请 🟢 有问题
- **定义**: onComplete: 'autoApprove' (无steps)
- **实际**: submitForm 直接设置已审核状态
- **问题**: L2 - 未走统一工作流引擎

### F12 带教激励核算 🔴 有问题
- **定义**: author提交 → master审批
- **问题**: C3 - 业务应由 trainer 审核，但定义为 master

### F13 60天对标报告 🔴 有问题
- **定义**: author提交 → master审批
- **问题**: C3 - 业务应由 trainer 或 manager 审核

### F14 汇总台账 🔴 有问题
- **定义**: author提交 → master审批
- **问题**: C3 - 业务应由 trainer 或 admin 审核

---

## 五、修复优先级建议

### P0 (立即修复)
1. **C1**: 移除 F06,F07 从自动审核列表 (L10073)
2. **C3**: 修正 F12/F13/F14 的审核角色为 trainer

### P1 (本周修复)
3. **C2**: 明确 F03 的审核流程或改为自动审核
4. **M1**: 完善 UNLOCK_CHAIN_CONFIG，添加 F08 解锁链
5. **M2**: 解决 F08 并行步骤问题

### P2 (后续迭代)
6. **M3**: 统一 F02 使用 wfStep 废弃旧字段
7. **L2**: 让 F11 走统一工作流引擎
8. **L3**: 同步 ROLE_CONFIG.trainer.canReview 与 WORKFLOW_CONFIG

---

## 六、函数逻辑审计

### advanceWorkflow (L8095-8141) ✅ 基本正确
- null/空对象保护 ✅
- completed 状态守卫 ✅ (L8097)
- 驳回逻辑 ✅ (保持 wfStep 供重提)
- 步骤推进 ✅ (使用 getNextWorkflowStep)
- 完成回调 ✅ (调用 handleWorkflowComplete)

### canUserApproveStep (L8037-8079) ✅ 基本正确
- 步骤存在检查 ✅
- 角色匹配检查 ✅
- F01/F02 身份绑定校验 ✅ (指定师傅/主管)
- admin 例外处理 ✅ (L8054, L8068)
- **缺失**: 对 role='author' 等非标准角色的处理

### handleWorkflowComplete (L8175-8188) ✅ 基本正确
- createTraineeAndUnlock ✅
- calculateF02Score ✅ (注释说明已在 submitForm 计算)
- unlockSessionForms ✅
- checkAndAutoGraduate ✅
- **缺失**: 对 'autoApprove' 回调的处理

---

## 七、测试覆盖验证

根据 `dev/workflow-test.js` 测试用例:
- ✅ F01: 3步工作流测试通过
- ✅ F02: 4步工作流测试通过
- ✅ UNLOCK_CHAIN_CONFIG: F01 解锁6表单测试通过
- ✅ ROLE_CONFIG: admin/trainee 权限测试通过
- ⚠️ F03-F14 无专项测试用例

建议补充 F03-F14 的专项测试。

---

**审计结论**: 工作流引擎核心逻辑正确，但存在配置与实现不一致、角色权限与业务需求不匹配等问题。建议按优先级逐步修复。