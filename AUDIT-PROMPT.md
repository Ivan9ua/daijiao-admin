# 带教系统全面审计提示词

## 项目背景

你正在审计**传发金融·标准带教管理系统**，这是一个用于管理新员工带教流程的企业内部系统。

### 技术架构
- **前端**: 单文件 HTML 应用 (`index.html`, ~13000 行)，纯 JavaScript + TailwindCSS CDN
- **后端**: Node.js Express (`server.js`, ~1100 行)，JWT 认证 + bcrypt 密码
- **数据库**: MySQL/MariaDB，6 张表 (users/trainees/records/sessions/role_config/audit_log)
- **部署**: 内网 HTTP（非 HTTPS），PM2 进程管理，Docker 容器化

### 业务背景
- **公司**: 传发金融，综合管理部·人才发展团队
- **用户规模**: 321 个真实用户（1 admin + 59 master + 234 manager + 25 trainer + 2 trainee）
- **覆盖范围**: 10 个城市（上海、南昌、南宁、太原、晋中、长沙、成都、武汉、郑州、沈阳）
- **核心功能**: 14 个表单 (F01-F14)、6 个角色、工作流审批、组织架构筛选

---

## 审计要求

请按以下维度进行全面审计，每个维度都需要**实际验证**（运行代码、查询数据库、测试 API），而非仅静态分析：

### 一、静态代码审计

1. **JS 语法验证**: 对 `index.html` 中的主脚本执行 `new Function(script)` 验证
2. **HTML 结构**: 检查 14 个模态框 (modal-F01~F14) 是否存在，div 嵌套是否平衡
3. **安全扫描**: 
   - 搜索 `eval()` 使用（应为 0）
   - 检查 `innerHTML` 赋值是否使用 `escHtml()` 转义
   - 检查硬编码密码
   - 检查 XSS 风险点
4. **代码质量**: 检查是否有未使用的变量、死代码、console.log 残留

### 二、后端 API 审计

逐个测试以下 25 个端点（使用 curl 或写测试脚本）：

| 端点 | 方法 | 权限 | 测试内容 |
|------|------|------|----------|
| /api/health | GET | 公开 | 响应格式、DB 连接状态 |
| /api/auth/login | POST | 公开 | 正确/错误密码、速率限制 |
| /api/auth/refresh | POST | JWT | Token 刷新 |
| /api/auth/verify | GET | JWT | Token 验证 |
| /api/users | GET | admin | 用户列表、字段映射 |
| /api/users | POST | admin | 创建用户、重复检测 |
| /api/users/:id | PUT | admin | 修改用户 |
| /api/users/:id/password | PUT | admin | 修改密码 |
| /api/users/:id | DELETE | admin | 删除用户 |
| /api/trainees | GET | 角色过滤 | 数据隔离 |
| /api/trainees | POST | admin/manager/trainer | 创建学员 |
| /api/trainees/:id | PUT | admin/manager/trainer | 修改学员 |
| /api/records | GET | 角色过滤 | 数据隔离 |
| /api/records | POST | JWT | 创建记录 |
| /api/records/:id | PUT | JWT | 修改记录 |
| /api/sessions | GET | 角色过滤 | 数据隔离 |
| /api/sessions | POST | admin/manager/trainer/trainee | 创建会话 |
| /api/sessions/:id | PUT | JWT | 修改会话 |
| /api/role-config | GET | JWT | 角色配置 |
| /api/role-config/:role | PUT | JWT | 更新角色配置 |
| /api/db | GET | 角色过滤 | 全量数据 |
| /api/db | POST | admin | 全量保存 |

**测试要点**:
- 每个端点都要测试**正常请求**和**异常请求**
- 验证**权限控制**（非授权用户访问应返回 401/403）
- 验证**数据隔离**（不同角色看到不同范围的数据）
- 验证**字段映射**（snake_case ↔ camelCase）

### 三、数据库审计

```sql
-- 表结构完整性
DESCRIBE users;
DESCRIBE trainees;
DESCRIBE records;
DESCRIBE sessions;
DESCRIBE role_config;
DESCRIBE audit_log;

-- 数据完整性
SELECT role, COUNT(*) FROM users GROUP BY role;
SELECT COUNT(*) FROM users WHERE status='active';
SELECT COUNT(*) FROM trainees;
SELECT COUNT(*) FROM records;
SELECT COUNT(*) FROM sessions;

-- 索引检查
SHOW INDEX FROM users;
SHOW INDEX FROM records;
SHOW INDEX FROM sessions;
```

### 四、前端功能审计

验证以下 6 个页面渲染函数是否正常工作：

1. **renderDashboard()** - 数据看板
   - 统计卡片是否显示
   - 图表是否渲染
   - 组织架构筛选是否生效

2. **renderUsers()** - 用户管理
   - 用户表格是否显示
   - 搜索/筛选是否工作
   - 角色统计是否正确

3. **renderTrainees()** - 带教对象
   - 学员列表是否显示
   - 状态筛选是否工作

4. **renderFormList()** - 表单中心
   - 表单列表是否显示
   - 状态/类型筛选是否工作
   - 分页是否正常

5. **renderProgressView()** - 进度追踪
   - 甘特图是否渲染
   - 进度卡片是否显示

6. **renderSettingsInfo()** - 系统设置
   - 角色矩阵容器是否显示

### 五、工作流审计

验证 14 个表单的工作流配置：

| 表单 | 步骤数 | 审批链 | 验证内容 |
|------|--------|--------|----------|
| F01 | 3步 | trainee→master→manager | 完成后创建 trainee |
| F02 | 4步 | master→trainee→manager→trainer | 评分计算逻辑 |
| F03 | 2步 | submitter→trainer | 循环 15 次 |
| F04 | 2步 | trainee→master | 循环 12 次 |
| F05 | 2步 | trainee→master | 循环 15 次 |
| F06 | 2步 | trainee→master | 循环 4 次 |
| F07 | 2步 | trainee→master | 循环 3 次 |
| F08 | 3步 | master+trainee→trainer | 评分计算 |
| F09 | 1步 | trainee(completed) | 徒弟评师傅 |
| F10 | 1步 | manager(completed) | 主管评师傅 |
| F11 | 1步 | candidate(completed) | 师傅资格认证 |
| F12 | 1步 | trainer(completed) | 激励核算 |
| F13 | 1步 | trainer(completed) | 60天对标 |
| F14 | 1步 | trainer(completed) | 汇总台账 |

**F02 评分计算验证**:
- 4 周 × 4 项 = 16 项评分
- 最终得分 = 师傅均分 × 60% + 主管均分 × 20% + 徒弟均分 × 20%
- 等级: ≥90 优秀, ≥70 达标, <70 待改进

### 六、组织架构审计

验证 `ORG_STRUCTURE` 配置：

```javascript
// 4 个中心
centers: ["太原中心", "南宁中心", "上海及全国分中心", "南昌中心"]

// 11 个城市
cityMap: {
  '太原中心': ["太原", "晋中"],
  '南宁中心': ["南宁", "沈阳"],
  '上海及全国分中心': ["上海", "成都", "武汉", "郑州", "长沙-芯城", "长沙-中电"],
  '南昌中心': ["南昌"],
}

// 4 个部门（三级架构）
deptMap: 每个城市下有 ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"]
```

**验证点**:
- 筛选器联动是否正常（中心→城市→部门→组别）
- 数据隔离是否按组织架构过滤

### 七、权限矩阵审计

验证 6 个角色的权限：

| 角色 | 用户管理 | 带教对象 | 表单中心 | 进度追踪 | 系统设置 | 数据范围 |
|------|----------|----------|----------|----------|----------|----------|
| admin | ✅ | ✅ | ✅ | ✅ | ✅ | 全局 |
| master | ❌ | ❌ | ✅(受限) | ✅ | ❌ | 本人+徒弟 |
| manager | ❌ | ❌ | ✅(受限) | ✅ | ❌ | 同中心+同城市 |
| trainer | ❌ | ❌ | ✅(受限) | ✅ | ❌ | 同中心 |
| trainee | ❌ | ❌ | ✅(本人) | ✅ | ❌ | 本人 |
| candidate | ❌ | ❌ | ✅(本人) | ❌ | ❌ | 本人 |

**测试方法**:
1. 用每个角色登录
2. 访问每个页面
3. 验证能看到的数据范围

### 八、TDZ 修复验证

验证以下 14 个变量已从 `const`/`let` 改为 `var`：

```javascript
var ROLE_CONFIG          // L5469
var _initAppCalled       // L5781
var DB                   // L5095
var _dataCache           // L3586
var _dataCacheTime       // L3587
var _indexCache          // L3659
var _indexCacheTime      // L3660
var _lastSyncedRecords   // L3236
var _lastSyncedTrainees  // L3237
var _lastSyncedSessions  // L3238
var _syncQueue           // L3239
var _syncRunning         // L3240
var currentCorrectId     // L5449
var originalBtnTexts     // L5450
```

**验证方法**: 搜索这些变量声明，确认使用 `var` 而非 `const`/`let`

### 九、数据同步审计

验证两个关键修复：

1. **登录后数据同步**:
   - `syncFromApi()` 完成后调用 `navTo(currentView)` 重渲染当前页面
   - 而非仅调用 `renderDashboard()`

2. **刷新页面数据同步**:
   - `restoreSession()` 中调用 `syncFromApi()` 从服务器加载数据
   - 同步完成后调用 `navTo()` 重渲染

### 十、E2E 流程审计

执行完整的端到端测试：

```
1. 管理员登录 (chuanfa/123456)
2. 创建培训学员
3. 创建带教会话
4. 提交 F01 带教协议书
5. 师傅审批 F01
6. 主管审批 F01
7. 验证 trainee 已自动创建
8. 提交 F02-F14 表单
9. 审批各表单
10. 验证出师流程
```

### 十一、安全审计

1. **认证安全**: JWT Token 过期时间、刷新机制
2. **密码安全**: bcrypt 哈希、SHA-256 兼容、防双重哈希
3. **输入验证**: SQL 注入防护、XSS 防护
4. **速率限制**: 登录限速 (200次/分钟)
5. **权限越权**: 非 admin 尝试创建用户应被拒绝

### 十二、性能审计

1. **数据库查询**: 检查是否有慢查询
2. **前端渲染**: 检查是否有内存泄漏
3. **API 响应时间**: 测量各端点响应时间

---

## 输出要求

审计完成后，请输出以下报告：

### 1. 审计结果总览表

| 维度 | 检查项数 | 通过 | 失败 | 状态 |
|------|----------|------|------|------|
| 静态分析 | ? | ? | ? | ✅/❌ |
| API 端点 | 25 | ? | ? | ✅/❌ |
| 数据库 | ? | ? | ? | ✅/❌ |
| 前端功能 | 6 | ? | ? | ✅/❌ |
| 工作流 | 14 | ? | ? | ✅/❌ |
| 权限控制 | 6 | ? | ? | ✅/❌ |
| 安全审计 | ? | ? | ? | ✅/❌ |
| E2E 流程 | ? | ? | ? | ✅/❌ |

### 2. 发现的问题清单

| 编号 | 问题 | 严重度 | 根因 | 修复建议 |
|------|------|--------|------|----------|
| ? | ? | 高/中/低 | ? | ? |

### 3. 修复验证清单

| 修复项 | 修复前 | 修复后 | 验证结果 |
|--------|--------|--------|----------|
| TDZ 修复 | ? | ? | ✅/❌ |
| 数据同步 | ? | ? | ✅/❌ |

### 4. 交付包验证

- [ ] index.html 语法通过
- [ ] server.js 语法通过
- [ ] schema.sql 完整
- [ ] seed-users.sql 用户数据正确
- [ ] 文档齐全

### 5. 最终结论

**审计结论**: ✅/❌ 系统可交付上线

---

## 审计命令参考

```bash
# 启动服务器
cd /Users/ivan/hermes-projects/daijiao-admin
node server.js &

# JS 语法验证
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const s=h.lastIndexOf('<script>');const e=h.lastIndexOf('</script>');try{new Function(h.substring(s+8,e));console.log('✅')}catch(err){console.error('❌',err.message)}"

# API 测试
curl -s http://localhost:3000/api/health
curl -s http://localhost:3000/api/auth/login -X POST -H "Content-Type: application/json" -d '{"username":"chuanfa","password":"123456"}'

# 数据库查询
mysql -u root -proot123 daijiao_admin -e "SELECT role, COUNT(*) FROM users GROUP BY role"

# 文件完整性检查
ls -la index.html server.js schema.sql seed-users.sql
```

---

## 注意事项

1. **实际运行**: 不要仅做静态分析，要实际运行代码验证
2. **测试数据**: 测试完成后清理测试数据，保持数据库干净
3. **文档同步**: 审计完成后更新审计报告文档
4. **Git 提交**: 重要修复需要提交到 GitHub
