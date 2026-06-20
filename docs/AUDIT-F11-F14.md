# daijiao-admin F11-F14 其他表单审计报告

---

## F11 师傅资格认证申请

### 维度1: 工作流步骤定义 (L7993-7995)
```
onComplete: 'autoApprove'
// 无steps定义
```
**✅ 正确**: F11是自动审核表单，无工作流步骤
**⚠ 问题41**: WORKFLOW_CONFIG.F11只有onComplete没有steps，getWorkflowConfig返回的wf.steps为undefined。submitForm中wfStep初始化逻辑(L10098-10101)会取`wf.steps[0]?.id`，此时为undefined，wfStep将为空字符串。虽然autoReviewCodes包含F11(L10073)会跳过工作流，但wfStep为空可能在其他地方引起问题。

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9126): ✅ 重置字段
- **submitForm()**: ✅ F11走autoReview路径，status='已审核'，reviewer='系统自动审核'
- **validateForm()** (L9706-9710): ✅ 校验mentor/months/count

### 维度3: 分值计算逻辑
- F11无评分逻辑
- **✅ 无问题**

### 维度4: 数据同步完整性
- **autoReview逻辑**: ✅ 直接标记已审核
- **⚠ 问题42**: F11的wfStep为空字符串，在_syncIncrementalToApi中同步时wf_step=''，可能导致API端无法正确识别记录状态

### 维度5: 权限与身份绑定
- **F11是candidate角色提交**: ROLE_CONFIG.candidate.forms=['F11'] ✅
- **autoApprove**: ✅ 无需审批，自动通过
- **⚠ 问题43**: 任何角色都能提交F11，没有限制只有candidate角色才能提交。虽然candidate.forms只包含F11，但master等角色也能打开F11表单(因为master.forms不包含F11，但admin可以看到)

---

## F12 带教激励核算

### 维度1: 工作流步骤定义 (L7996-8002)
```
steps:
  { id:'submitter', label:'提交', status:'待审核', role:'trainer', action:'submit', next:'reviewer' }
  { id:'reviewer',  label:'专员审核', status:'待审核', role:'trainer', action:'approve', next:null }
onComplete: 'unlockNext'
```
**⚠ 问题44**: 提交和审核都是trainer角色！这意味着同一个培训专员可以自己提交、自己审核，缺乏监督机制。建议审核角色改为admin或manager。

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9127-9133): ✅ 重置字段，调用calcF12()
- **correctRecord()** (L9361-9371): ✅ 完整回填所有字段
- **collectFormData()** (L9417-9426): F12不在COLLECT_FIELD_MAP中！
- **⚠ 问题45**: F12有专用收集逻辑(correctRecord中有)，但collectFormData走通用路径时没有F12的映射。检查collectFormData中F12的收集...

实际检查：F12的collectFormData需要确认。L9482截断了，需要看完整逻辑。F12的表单字段有mentor/masterTarget/month/p1-p3/r1-r2/deduct/m1-m4等，这些都在correctRecord中有回填，但通用COLLECT_FIELD_MAP中没有F12。

**⚠ 问题46**: 如果F12走collectFormData通用路径，可能遗漏大量字段。需确认是否有专用收集逻辑。

### 维度3: 分值计算逻辑
- **calcF12()** (L11076-11139):
  - 过程激励: p1×60 + p2×20 + p3×20，上限¥100/人
  - 结果激励: r1×50 + r2×100，上限¥100/人
  - 里程碑: m1=勋章 + m2×10 + m3×30 + m4×50
  - 师傅总上限: p1×200/人
  - 最终: mentorTotal = clamp(processSub+resultSub-deduct, 0, cap)
  - 总计 = mentorTotal + milestoneSub
- **✅ 正确**: 计算公式清晰，上限逻辑正确
- **⚠ 问题47**: m1s = 0(首通有效=勋章无现金)，这是硬编码，如果业务规则变化需要改代码

### 维度4: 数据同步完整性
- **组织架构**: ✅ F12有orgCenter/orgDept1/orgDept2收集(L9565-9571)
- **calcF12字段**: p1/p2/p3/r1/r2/deduct/m1/m2/m3/m4等数值字段在data中
- **⚠ 问题48**: F12的计算结果(processSub/resultSub/mentorTotal/total)未自动存入data，只显示在页面上。需要确认collectFormData是否收集这些计算结果

### 维度5: 权限与身份绑定
- **canUserApproveStep()**: F12未专门处理
- **⚠ 问题49**: F12的reviewer步骤(role='trainer')没有身份绑定，且提交和审核都是trainer角色，缺乏监督

---

## F13 60天对标报告

### 维度1: 工作流步骤定义 (L8003-8009)
```
steps:
  { id:'submitter', label:'提交', status:'待审核', role:'trainer', action:'submit', next:'reviewer' }
  { id:'reviewer',  label:'专员审核', status:'待审核', role:'trainer', action:'approve', next:null }
onComplete: 'unlockNext'
```
**⚠ 问题50**: 同F12，提交和审核都是trainer角色，自己提交自己审核

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9134): ✅ 重置字段
- **collectFormData()** (L9424): ✅ COLLECT_FIELD_MAP.F13包含trainee/mentor/joindate/date/perf/compare/result
- **correctRecord()** (L9387-9393): ✅ 兼容sf-前缀
- **validateForm()** (L9712): ✅ 校验trainee/mentor

### 维度3: 分值计算逻辑
- F13无评分逻辑
- **✅ 无问题**

### 维度4: 数据同步完整性
- **COLLECT_FIELD_MAP**: ✅ 完整
- **sf-前缀兼容**: ✅ correctRecord中处理了sf-前缀的旧数据

### 维度5: 权限与身份绑定
- **⚠ 问题51**: 同F12，trainer自提自审，缺乏监督
- **F13的提交角色**: WORKFLOW_CONFIG说是trainer提交，但ROLE_CONFIG.trainer.forms包含F13 ✅

---

## F14 汇总台账

### 维度1: 工作流步骤定义 (L8010-8016)
```
steps:
  { id:'submitter', label:'提交', status:'待审核', role:'trainer', action:'submit', next:'reviewer' }
  { id:'reviewer',  label:'专员审核', status:'待审核', role:'trainer', action:'approve', next:null }
onComplete: 'unlockNext'
```
**⚠ 问题52**: 同F12/F13，trainer自提自审

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9135-9138): ✅ 重置字段，自动填充当前年月
- **collectFormData()** (L9425): ✅ COLLECT_FIELD_MAP.F14包含period/batch/author/count/graduate/avg/note
- **correctRecord()** (L9372-9377): ✅ 完整回填含sf-前缀兼容
- **autoFillF14()**: ✅ 自动汇总逻辑
- **validateForm()** (L9713): ✅ 校验period/author

### 维度3: 分值计算逻辑
- F14是汇总台账，展示汇总数据
- **✅ 无问题**

### 维度4: 数据同步完整性
- **COLLECT_FIELD_MAP**: ✅ 完整
- **组织架构**: ✅ F14有orgCenter/orgDept1/orgDept2

### 维度5: 权限与身份绑定
- **⚠ 问题53**: 同F12/F13，trainer自提自审
- **ROLE_CONFIG.trainer.canReview**: 包含F12/F13/F14 ✅ 配置一致
