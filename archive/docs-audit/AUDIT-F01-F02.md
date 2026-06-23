# daijiao-admin 14表单5维度深度审计报告
> 审计时间: 2026-06-20 | 文件: index.html (12136行)

---

## F01 带教协议书

### 维度1: 工作流步骤定义 (L7917-7924)
```
steps:
  { id:'trainee', label:'徒弟填写', status:'待师傅审批', role:'trainee', action:'submit', next:'master' }
  { id:'master',  label:'师傅审批', status:'待师傅审批', role:'master',  action:'approve', next:'manager' }
  { id:'manager', label:'主管审批', status:'待主管审批', role:'manager', action:'approve', next:null }
onComplete: 'createTraineeAndUnlock'
```
**✅ 正确**: 3步流程(trainee→master→manager)符合业务逻辑，onComplete正确创建学员并解锁后续表单。
**⚠ 问题1**: step1(trainee)的status为"待师傅审批"而非"待提交"，从徒弟角度看语义不够准确。建议改为"待提交"。
**⚠ 问题2**: step1的next='master'，但step1的id是'trainee'，next指向'master'——正确，但step1和step2的status都写"待师傅审批"，导致徒弟提交后状态和师傅审批阶段状态相同，无法区分。建议step1.status='待提交'。

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L8957-9014): ✅ 正确检测pendingF01记录并调用loadF01ForReview()
- **签字框控制** (L8986-9002): ✅ 按角色禁用不同签字框(trainee→sign2, master→sign1, 其他全禁用)
- **审批按钮** (L9009-9013): ✅ 新表单显示"提交协议"按钮
- **loadF01ForReview()**: 需检查此函数
- **submitForm()** (L9734-9774): ✅ F01审批走advanceWorkflow路径，保存签字状态
- **collectFormData()** (L9438-9456): ✅ 收集trainee/master/joindate/mentorLevel/supervisor/startDate/endDate/sign1/sign2/sign3及组织架构

**⚠ 问题3**: openFormModal中manager角色审批时签字框被禁用(L8998-9001)，但sign3(主管签字)在master分支也被禁用，只有else分支(含manager)全禁用。**manager审批时应该能勾选sign3**。当前逻辑manager无法签字。

### 维度3: 分值计算逻辑
F01无分值计算。✅ 无问题。

### 维度4: 数据同步完整性
- **_syncIncrementalToApi** (L3053-3064): ✅ 同步id/code/name/trainee_id/trainee_name/submitter信息/session_id/status/data/wf_step/wf_reject_step/reviewer/review_time/review_comment/review_logs/submit_time
- **⚠ 问题4**: _syncIncrementalToApi POST body缺少 `f01Step/f01MentorApproval/f01ManagerApproval` 等F01特有字段(L10103-10107创建时设置了这些字段)。虽然这些字段在data中可能也有副本，但作为顶层字段未同步到API。
- **reviewLogs**: ✅ 通过advanceWorkflow正确记录(L8107-8115)

### 维度5: 权限与身份绑定
- **canUserApproveStep()** (L8045-8055): 
  - F01 master步骤: ✅ 校验 `rec.data.master === myName`
  - F01 manager步骤: ✅ 校验 `rec.data.supervisor === myName || admin`
- **⚠ 问题5**: canUserApproveStep中F01的master步骤读取`rec.data?.master`，但collectFormData中字段名是`master`(L9440)，创建记录时也存为`rec.data.master`——字段名一致。✅ 正确。

---

## F02 学习考核评分表

### 维度1: 工作流步骤定义 (L7925-7933)
```
steps:
  { id:'master',   label:'待师傅评分', status:'待师傅评分', role:'master',   action:'score', next:'trainee' }
  { id:'trainee',  label:'待徒弟自评', status:'待徒弟自评', role:'trainee',  action:'score', next:'manager' }
  { id:'manager',  label:'待主管评分', status:'待主管评分', role:'manager',  action:'score', next:'trainer' }
  { id:'trainer',  label:'待专员汇总', status:'待专员汇总', role:'trainer',  action:'score', next:null }
onComplete: 'calculateF02Score'
```
**✅ 正确**: 4步评分流程，符合业务逻辑。
**⚠ 问题6**: handleWorkflowComplete中calculateF02Score分支(L8181-8183)只有注释"综合分数已在submitForm中计算"，空实现。如果有人直接调用advanceWorkflow到completed，F02分数不会被计算。submitForm中确实在wfStep==='completed'时调了calcF02Score(L9921-9927)，但handleWorkflowComplete的空实现是个潜在风险。

### 维度2: 前端界面与工作流匹配
- **openFormModal()** (L9015-9107): ✅ 检测pendingF02Record，加载续填，初始化评分表格
- **initF02ScoreTable()**: 根据wfStep控制列显示(师傅/徒弟/主管列)
- **submitForm()** (L9818-9968): ✅ F02有完整的4阶段处理逻辑
- **collectFormData()** (L9457-9476): ✅ 收集trainee/master/joindate/f02Week/scores/total/grade
- **collectF02Scores()** (L10997-11013): ✅ 独立收集.f02-mentor/.f02-self/.f02-super

**⚠ 问题7**: submitForm中F02的师傅阶段逻辑(L9832-9875)手动推进wfStep，没有通过advanceWorkflow统一引擎。这导致：
- 师傅阶段的reviewLogs是手动push的(L9842-9852)，格式与advanceWorkflow不一致(多了reviewerRole字段)
- 师傅阶段完成后不经过handleWorkflowComplete回调
- 如果后续WORKFLOW_CONFIG修改，此段硬编码不会同步

**⚠ 问题8**: F02现有记录续填路径(L9968-10031)也有独立的工作流推进逻辑，与advanceWorkflow引擎不一致，存在重复代码和维护风险。

### 维度3: 分值计算逻辑
- **calcF02Score()** (L10895-10993):
  - completed/manager阶段: `avgM*0.6 + avgU*0.2 + avgS*0.2` ✅ 符合60%+20%+20%
  - trainee阶段: 只显示师傅均分 ✅
  - mentor/new阶段: 只显示师傅均分 ✅
  - 等级判定: ≥90优秀/≥70达标/≥60预警/<60暂停 ✅
- **⚠ 问题9**: calcF02Score中completed阶段使用storedMentor/storedSelf/storedSuper数据(L10908-10912)，但这些数据来自`currentF02Record`，而currentF02Record可能已过时（如果其他角色刚提交了评分但currentF02Record未刷新）。建议从DB.records实时读取。
- **⚠ 问题10**: F02分数汇总到trainee.score(L9925-9926, L10019-10020)时直接覆盖`found.score = s.finalScore`，但其他表单(F03/F08等)也可能影响总分。F02最终分直接覆盖会导致其他表单的分数贡献丢失。

### 维度4: 数据同步完整性
- **f02MentorScores/f02TraineeScores/f02ManagerScores**: ✅ 创建记录时初始化为空数组(L10050-10051)，各阶段分别填充
- **_syncIncrementalToApi**: ⚠️ 同步时只传了`data`字段，F02的顶层字段`f02MentorScores/f02TraineeScores/f02ManagerScores/f02Step/f02Week`未在POST body中同步(L3053-3064)
- **⚠ 问题11**: F02特有顶层字段(f02MentorScores等)在_syncIncrementalToApi中完全缺失，API端无法获取这些关键评分数据

### 维度5: 权限与身份绑定
- **canUserApproveStep()** (L8057-8069):
  - F02 master: `rec.data?.f02Mentor === myName` ✅
  - F02 trainee: `rec.traineeName === myName` ✅
  - F02 manager: 查DB.trainees匹配supervisor ✅
- **⚠ 问题12**: F02 trainer步骤无身份绑定检查！任何人只要role=trainer就能汇总，没有校验是否是该学员所属的培训专员。建议增加trainer身份绑定。
