# daijiao-admin F08-F10 评分表单审计报告

---

## F08 话术评分卡

### 维度1: 工作流步骤定义 (L7970-7978)
```
steps:
  { id:'master',   label:'师傅自评', status:'待审核', role:'master',   action:'submit', next:'reviewer' }
  { id:'trainee',  label:'徒弟自评', status:'待审核', role:'trainee',  action:'submit', next:'reviewer' }
  { id:'reviewer', label:'专员审核', status:'待师傅评分', role:'trainer', action:'approve', next:null }
onComplete: 'unlockNext'
onUnlockTarget: ['F09', 'F10']
```
**⚠ 问题26**: 步骤设计有逻辑问题！
- master和trainee都是next:'reviewer'，意味着师傅和徒弟可以同时(或任一)提交后进入审核
- 但业务逻辑应该是：师傅先自评→徒弟自评→专员审核？或者两者独立？
- step2和step3的status都写着"待师傅评分"，这是错误的，应该是"待专员审核"
- **建议**: 明确是并行提交还是串行，并修正status值

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9120-9121): ✅ 重置字段，resets显示total=0/grade='--'
- **collectFormData()** (L9421): ✅ COLLECT_FIELD_MAP.F08包含trainee/mentor/date/s1-s6/note
- **COLLECT_TEXT_MAP** (L9429): ✅ total和grade从textContent读取
- **calcF08Score()** (L11142-11158): 
  - s1-s6范围: 20/20/20/15/15/10 = 100分 ✅
  - total = clamp(s1,0,20)+clamp(s2,0,20)+... ✅
  - 等级: ≥85优秀/≥60达标/<60不达标 ✅
- **validateForm()** (L9703): ✅ 校验trainee和各维度范围

### 维度3: 分值计算逻辑
- **calcF08Score()**: ✅ 6维度满分100，正确累加
- **⚠ 问题27**: F08总分未汇总到trainee.score。F08作为话术评分卡，应该是重要评分项，但分数只存record不更新trainee
- **等级阈值差异**: F08的等级判定(85/60)与F02/F03的等级判定(90/70/60)不同，F08阈值更低
  - 这是设计选择，可能有意为之，但需确认业务需求

### 维度4: 数据同步完整性
- **COLLECT_FIELD_MAP**: ✅ 包含s1-s6
- **COLLECT_TEXT_MAP**: ✅ 包含total/grade
- **_syncIncrementalToApi**: ✅ data中应包含所有评分字段
- **⚠ 问题28**: F08没有顶层特有字段需要同步，但onUnlockTarget=['F09','F10']的逻辑需要验证：F08审核通过后是否正确解锁F09/F10？

### 维度5: 权限与身份绑定
- **canUserApproveStep()**: F08未在canUserApproveStep中有专门处理
- **⚠ 问题29**: F08的reviewer步骤(role='trainer')未绑定培训专员身份，任何trainer都能审核
- **F08 master/trainee步骤**: 
  - master自评步骤：没有校验该师傅是否是该学员的指定师傅 ⚠️
  - trainee自评步骤：没有校验该徒弟是否是表单中的trainee ⚠️

---

## F09 徒弟评师傅

### 维度1: 工作流步骤定义 (L7979-7985)
```
steps:
  { id:'master',   label:'师傅评分', status:'待师傅评分', role:'master', action:'submit', next:'reviewer' }
  { id:'reviewer', label:'专员审核', status:'待师傅评分', role:'trainer', action:'approve', next:null }
onComplete: 'calculateF02Score'
```
**⚠ 问题30**: step1的label是"师傅评分"但role是'master'，这是"徒弟评师傅"表单，应该是徒弟评分而非师傅评分！
- 业务逻辑：徒弟对师傅进行评分→专员审核
- 但WORKFLOW_CONFIG写的是master角色submit，这是错误的
- **严重错误**: F09应该是徒弟(trainee)评分，但配置成了师傅(master)评分
- **建议**: step1的role应改为'trainee'

**⚠ 问题31**: 两步的status都是"待师傅评分"，语义错误。step1应该是"待徒弟评分"或"待提交"

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9122-9123): ✅ 重置字段，resets显示total=0
- **collectFormData()** (L9422): ✅ COLLECT_FIELD_MAP.F09包含trainee/mentor/date/s1/s2/s3/comment
- **COLLECT_TEXT_MAP** (L9430): ✅ total从textContent读取
- **calcF09Score()**: 需检查实现
- **validateForm()** (L9704): ⚠️ 校验"徒弟评师傅第${i}维度须在0-10之间"，10个维度

### 维度3: 分值计算逻辑
- **设计**: F09应该是徒弟对师傅的评分，10个维度×10分=100分
- **onComplete: 'calculateF02Score'**: F09审核完成后要同步到F02分数？
- **⚠ 问题32**: F09的分数如何传递给F02？calcF02Score只使用f02MentorScores/f02TraineeScores/f02ManagerScores，F09的分数似乎没有传递机制
- **审计发现**: 根据FORM_CYCLE_CONFIG(L3242)，F09是milestone表单。F09作为"徒弟评师傅"，其评分应该贡献到F02的徒弟自评部分(20%权重)，但代码中没有这个传递逻辑

### 维度4: 数据同步完整性
- **COLLECT_FIELD_MAP**: ✅ 包含s1/s2/s3(只有3个维度？但验证说10个维度)
- **⚠ 问题33**: COLLECT_FIELD_MAP.F09只有s1/s2/s3，但validateForm说10个维度(L9704)！这是字段收集遗漏
- **严重不一致**: 表单设计、字段映射、验证逻辑三者不一致

### 维度5: 权限与身份绑定
- **canUserApproveStep()**: F09未专门处理
- **ROLE_CONFIG.master.canReview**: 包含F09(L5218)，但F09的审核角色是trainer而非master
- **⚠ 问题34**: F09的master步骤(role='master')没有身份绑定，且业务逻辑应该是徒弟评分而非师傅评分

---

## F10 主管评师傅

### 维度1: 工作流步骤定义 (L7986-7992)
```
steps:
  { id:'manager',  label:'主管评分', status:'待主管评分', role:'manager', action:'submit', next:'reviewer' }
  { id:'reviewer', label:'专员审核', status:'待师傅评分', role:'trainer', action:'approve', next:null }
onComplete: 'calculateF02Score'
```
**⚠ 问题35**: step2(reviewer)的status写的是"待师傅评分"，语义错误，应该是"待专员审核"

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9124-9125): ✅ 重置字段
- **collectFormData()** (L9423): ✅ COLLECT_FIELD_MAP.F10包含supervisor/mentor/date/s1/s2/s3/comment
- **validateForm()** (L9705): ⚠️ 校验说7个维度(s1-s7)，各维度满分不同(20/15/15/10/10/10/20)=100分
- **COLLECT_TEXT_MAP** (L9431): ✅ total从textContent读取

### 维度3: 分值计算逻辑
- **设计**: F10主管评师傅，7维度满分100
- **onComplete: 'calculateF02Score'**: F10审核后同步到F02主管评分部分(20%权重)
- **⚠ 问题36**: 同样的问题，F10分数如何传递给F02？代码中没有传递机制
- **calcF10Score()**: 需检查实现，看是否有传递逻辑

### 维度4: 数据同步完整性
- **COLLECT_FIELD_MAP**: ⚠️ 只有s1/s2/s3，但验证说7个维度！
- **⚠ 问题37**: 同样的字段收集遗漏问题，s4-s7没有在COLLECT_FIELD_MAP中

### 维度5: 权限与身份绑定
- **canUserApproveStep()**: F10未专门处理
- **F10 manager步骤**: 没有绑定主管身份，应该校验该主管是否是该学员的指定supervisor ⚠️
- **ROLE_CONFIG.manager.canReview**: 包含F10(L5230)，✅ 配置一致

---

## F09/F10 共性问题汇总

### ⚠ 问题38: 分值传递逻辑缺失
F09(徒弟评师傅)和F10(主管评师傅)的onComplete都是'calculateF02Score'，但：
- handleWorkflowComplete(L8176-8188)中calculateF02Score分支是空实现
- F02的calcF02Score只从f02TraineeScores/f02ManagerScores读取数据
- F09/F10的评分没有写入到f02TraineeScores/f02ManagerScores的逻辑

**结论**: F09/F10的分数完全无法传递到F02综合评分！这是一个严重的数据流断裂。

### ⚠ 问题39: 评分维度设计不一致
| 表单 | 验证维度数 | COLLECT_FIELD_MAP维度数 | 业务说明 |
|------|-----------|------------------------|---------|
| F09  | 10维度×10分=100分 | s1/s2/s3(3维度) | 徒弟评师傅 |
| F10  | 7维度满分100      | s1/s2/s3(3维度) | 主管评师傅 |

COLLECT_FIELD_MAP只收集s1/s2/s3，会导致s4以后的评分丢失。

### ⚠ 问题40: 审核角色配置不一致
- F09: WORKFLOW_CONFIG reviewer.role='trainer'，但ROLE_CONFIG.master.canReview包含F09
- 这导致master以为自己能审核F09，但实际上走工作流引擎时只能trainer审核