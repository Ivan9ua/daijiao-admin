# daijiao-admin F03-F07 循环表单审计报告

---

## F03 带教过程评估表

### 维度1: 工作流步骤定义 (L7935-7941)
```
steps:
  { id:'submitter', label:'提交', status:'待审核', role:'trainee', action:'submit', next:'master' }
  { id:'master',    label:'师傅审核', status:'待审核', role:'master', action:'approve', next:null }
onComplete: 'unlockNext'
```
**✅ 正确**: 2步流程，徒弟提交→师傅审核
**⚠ 问题13**: 两步的status都是"待审核"，无法区分是徒弟提交阶段还是师傅审核阶段。建议step1.status='待提交'。

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9111-9113): ✅ 重置f03-trainee/mentor/date/comment1/comment2及radio
- **correctRecord()** (L9330-9339): ✅ 回填trainee/mentor/date/comment1/comment2/d1/d2/d3，调用calcF03()
- **submitForm()**: F03走通用新建记录路径(L10071-10109)，wfStep初始化为'submitter'
- **collectFormData()** (L9477-9481): 收集trainee/master/date/d1/d2/d3，但代码截断了，需检查完整逻辑

### 维度3: 分值计算逻辑
- **calcF03()** (L11018-11071):
  - 3个维度(d1/d2/d3)，每个维度累加radio值
  - grand总分 = sum(d1+d2+d3)
  - 等级判定: ≥90优秀/≥70达标/≥60预警/<60暂停 ✅
- **⚠ 问题14**: F03总分(grand)未同步到trainee.score。F03作为过程评估表单，分数应该有贡献或独立存储。

### 维度4: 数据同步完整性
- **cycleCounts递增** (L10111-10124): ✅ FORM_CYCLE_CONFIG中F03 type='cycle' total=15，正确递增session.cycleCounts['F03']
- **_syncIncrementalToApi**: F03的d1/d2/d3数组在data中，✅ 应该能同步
- **⚠ 问题15**: collectFormData中d1/d2/d3收集逻辑截断(L9481)，需确认是否完整收集所有选项

### 维度5: 权限与身份绑定
- **canUserApproveStep()**: F03未在canUserApproveStep中有专门处理，走通用校验
- **⚠ 问题16**: F03 master步骤未绑定师傅身份！任何人只要role=master就能审核F03，没有校验是否是该学员的指定师傅。
- **建议**: 在canUserApproveStep中增加F03的master身份绑定：
  ```js
  if(code === 'F03' && stepId === 'master') {
    const trainee = DB.trainees.find(t => t.name === rec.traineeName);
    return trainee?.mentor === myName || currentUser?.role === 'admin';
  }
  ```

---

## F04 话术演练记录表

### 维度1: 工作流步骤定义 (L7942-7948)
```
steps:
  { id:'submitter', label:'提交', status:'待师傅审批', role:'trainee', action:'submit', next:'master' }
  { id:'master',    label:'师傅审核', status:'待师傅审批', role:'master', action:'approve', next:null }
onComplete: 'unlockNext'
```
**✅ 正确**: 原注释"话术演练应由师傅审核"已修正，2步流程正确
**⚠ 问题17**: 同样status重复问题，两步都是"待师傅审批"

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9115): ✅ 重置字段
- **collectFormData()** (L9418): ✅ COLLECT_FIELD_MAP.F04包含trainee/mentor/date/round/scene/score/feedback
- **validateForm()** (L9683-9689): ✅ 校验trainee/mentor/date/score(0-100)/scene

### 维度3: 分值计算逻辑
- **无独立calc函数**: F04的score是表单输入字段(0-100)，直接保存
- **⚠ 问题18**: F04的score未汇总到任何总分。话术演练12次评分应该有平均分或累计贡献。
- **建议**: 在trainee对象中增加f04Scores数组或计算平均分

### 维度4: 数据同步完整性
- **cycleCounts**: ✅ F04 type='cycle' total=12
- **COLLECT_FIELD_MAP**: ✅ 所有字段都有映射

### 维度5: 权限与身份绑定
- **⚠ 问题19**: F04 master步骤未绑定师傅身份！ROLE_CONFIG.master.canReview包含F04(L5218)，但canUserApproveStep没有F04的专门校验。

---

## F05 周带教工作复盘

### 维度1: 工作流步骤定义 (L7949-7955)
```
steps:
  { id:'submitter', label:'提交', status:'待师傅审批', role:'trainee', action:'submit', next:'master' }
  { id:'master',    label:'师傅审核', status:'待师傅审批', role:'master', action:'approve', next:null }
onComplete: 'unlockNext'
```
**✅ 正确**: 2步流程

### 维度2: 前端界面与工作流匹配
- **correctRecord()** (L9340-9360): ✅ 完整回填所有字段(mentor/trainee/week/date/c1-c3/progress/improvement/nextPlan/abnormal/mentorSign/supervisorSign/signDate)
- **openFormModal()** (L9116-9117): ✅ 重置字段和radios
- **validateForm()** (L9690-9694): ✅ 校验mentor/trainee/week

### 维度3: 分值计算逻辑
- F05无评分字段，是工作复盘表单
- **✅ 无问题**

### 维度4: 数据同步完整性
- **cycleCounts**: ✅ F05 type='cycle' total=15
- **COLLECT_FIELD_MAP**: ⚠️ F05不在COLLECT_FIELD_MAP中！correctRecord中有专门的回填逻辑，但collectFormData走通用路径时可能遗漏字段
- **⚠ 问题20**: F05的collectFormData走通用COLLECT_FIELD_MAP，但MAP中没有F05条目(L9418-9426)，导致字段可能未正确收集

### 维度5: 权限与身份绑定
- **⚠ 问题21**: F05 master步骤未绑定师傅身份

---

## F06 新人周工作心得

### 维度1: 工作流步骤定义 (L7956-7962)
```
steps:
  { id:'submitter', label:'提交', status:'待师傅审批', role:'trainee', action:'submit', next:'master' }
  { id:'master',    label:'师傅审核', status:'待师傅审批', role:'master', action:'approve', next:null }
onComplete: 'unlockNext'
```
**✅ 正确**: 2步流程

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9118): ✅ 重置字段
- **collectFormData()** (L9419): ✅ COLLECT_FIELD_MAP.F06包含trainee/week/date/gain/trouble/goal
- **validateForm()** (L9695-9698): ✅ 校验name和三项内容≥10字

### 维度3: 分值计算逻辑
- F06无评分，是心得体会
- **✅ 无问题**

### 维度4: 数据同步完整性
- **cycleCounts**: ✅ F06 type='cycle' total=4
- **COLLECT_FIELD_MAP**: ✅ 完整

### 维度5: 权限与身份绑定
- **⚠ 问题22**: F06 master步骤未绑定师傅身份
- **额外发现**: F06的审核角色是master，但ROLE_CONFIG.master.canReview不包含F06(L5218)！这是配置不一致。
- **⚠ 问题23**: WORKFLOW_CONFIG.F06.role='master'，但ROLE_CONFIG.master.canReview=['F01','F04','F05','F09']不包含F06，导致master无法审核F06！

---

## F07 录音学习心得

### 维度1: 工作流步骤定义 (L7963-7969)
```
steps:
  { id:'submitter', label:'提交', status:'待师傅审批', role:'trainee', action:'submit', next:'master' }
  { id:'master',    label:'师傅审核', status:'待师傅审批', role:'master', action:'approve', next:null }
onComplete: 'unlockNext'
```
**✅ 正确**: 2步流程

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9119): ✅ 重置字段
- **collectFormData()** (L9420): ✅ COLLECT_FIELD_MAP.F07包含trainee/audio/date/good/improve/practice
- **validateForm()** (L9699-9701): ✅ 校验三项内容总字数≥100

### 维度3: 分值计算逻辑
- F07无评分
- **✅ 无问题**

### 维度4: 数据同步完整性
- **cycleCounts**: ✅ F07 type='cycle' total=3
- **COLLECT_FIELD_MAP**: ✅ 完整

### 维度5: 权限与身份绑定
- **⚠ 问题24**: F07 master步骤未绑定师傅身份
- **⚠ 问题25**: 同样的ROLE_CONFIG.master.canReview不包含F07，导致master无法审核F07！
