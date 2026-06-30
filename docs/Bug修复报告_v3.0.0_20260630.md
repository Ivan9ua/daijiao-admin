# 传发金融·标准带教管理系统 — Bug修复报告

**版本**: v3.0.0 → v3.0.0（修复版）  
**日期**: 2026年6月30日  
**编写**: 综合管理部·人才发展团队  

---

## 一、测试发现的问题总览

| 编号 | 问题 | 严重程度 | 根因 | 修复状态 |
|------|------|----------|------|----------|
| BUG-01 | 用户管理界面「最后登录时间」显示无效 | 中 | API缺少字段+字段名不匹配 | ✅ 已修复 |
| BUG-02 | 带教跟教/对练次数显示互换 | 中 | 前端F04/F05简称映射反转 | ✅ 已修复 |
| BUG-03 | 管理员新建账号后无法登录 | **高** | 密码被前端SHA-256+后端bcrypt双重哈希 | ✅ 已修复 |
| BUG-04 | 多地管理员创建账号后不同步 | **高** | 全量同步覆盖+本地未刷新 | ✅ 已修复 |
| BUG-05 | deleteUser不调用API，跨地删除不同步 | **高** | 前端仅本地删除，未调用DELETE API | ✅ 已修复 |
| BUG-06 | 非管理员无法修改密码 | 中 | changePwd不传oldPassword | ✅ 已修复 |
| BUG-07 | 徒弟创建session不同步 | **高** | POST /api/sessions拒绝trainee角色 | ✅ 已修复 |
| BUG-08 | 首次登录密码弹窗生产环境无效 | 中 | submitFirstLoginPwd仅本地存储 | ✅ 已修复 |

---

## 二、各问题详细分析与修复

### BUG-01：用户管理「最后登录时间」显示无效

**现象**: 管理员在「用户管理」页面看到所有用户的「最后登录」列显示为 `—`，即使用户已登录过。

**根因分析**:
1. `/api/db` GET 接口的 SQL 查询**未包含 `last_login` 字段**
2. MySQL 返回字段为 snake_case（`last_login`），前端读取 camelCase（`lastLogin`），**无映射**

**修复内容** (`server.js`):
- 3处 SQL SELECT 语句增加 `last_login` 字段
- `/api/db` 响应处理增加 users 的 camelCase 映射：`last_login → lastLogin`

---

### BUG-02：带教跟教/对练次数显示互换

**现象**: 登录后顶部角色表单统计栏显示「跟教 12次」「对练 15次」，实际应为「跟教 15次」「对练 12次」。

**根因分析**:
- `index.html` 第5380行 `roleFormNames` 对象中 F04 和 F05 的简称**互换了**
- F04 = 话术对练（12次），F05 = 周带教复盘/跟教（15次）

**修复内容** (`index.html`):
```
修复前: F04:'跟教', F05:'对练'
修复后: F04:'对练', F05:'跟教'
```

---

### BUG-03：管理员新建账号后无法登录（**高危**）

**现象**: 管理员通过系统UI新建用户，设置密码后，该用户无法通过登录页面登录，提示「账号或密码错误」。

**根因分析**:

密码在存储过程中被**双重哈希**，导致登录验证永远失败：

| 步骤 | 操作 | 密码格式 |
|------|------|----------|
| ① 前端 `saveUser()` | `encodePassword(pwd)` | → SHA-256 哈希 (`sha256:xxxx`) |
| ② `persistDB()` → `/api/db` | `bcrypt.hash(sha256_hash)` | → bcrypt(SHA-256) (`$2b$10$xxxx`) |
| ③ 登录 `bcrypt.compare(明文, 双重哈希)` | SHA-256 ≠ 明文 | → ❌ 永远不匹配 |

**修复内容**:

| 文件 | 修复点 | 说明 |
|------|--------|------|
| `server.js` `/api/auth/login` | 新增 SHA-256 验证 | 登录端兼容 `sha256:` 和 bcrypt 两种格式 |
| `server.js` `/api/db` POST | 防双重哈希 | 已哈希密码（`sha256:`/`$2b$`/`$2a$`）直接存储，不再二次 bcrypt |
| `server.js` `/api/users` POST/PUT | 防双重哈希 | 同上保护 |
| `index.html` `saveUser()` | 改用 `/api/users` 端点 | 管理员新建用户直接调用后端API，明文密码由后端 bcrypt 哈希 |

**⚠️ 已有受影响账号处理**: 见下方运维部署章节

---

### BUG-04：多地管理员创建账号后不同步

**现象**: 太原管理员创建的用户，上海管理员登录后在用户管理界面看不到。

**根因分析**:

1. admin 用户的 `persistDB()` 使用**全量同步**（`saveDB(DB)` → `POST /api/db`）
2. 上海 admin 登录时，本地 `DB.users` 加载的是**上次同步的快照**，不含太原新建的用户
3. 上海 admin 执行任何操作触发 `persistDB()` 时，发送的本地 `DB` 不会删除太原用户（`ON DUPLICATE KEY UPDATE` 只更新不删除）
4. **但本地 `DB` 未从服务器刷新**，UI 始终显示旧数据

**修复内容** (`index.html`):

| 函数 | 修复前 | 修复后 |
|------|--------|--------|
| `saveUser()` | 推入本地DB → 全量syncDB | 调用 `/api/users` API → 本地DB → `syncFromApi()` 刷新 |
| `toggleUserStatus()` | 修改本地DB → 全量syncDB | 调用 `/api/users/:id` API → `syncFromApi()` 刷新 |
| 保存后 | 无刷新 | 自动调用 `syncFromApi()` 从服务器拉取最新数据 |

---

## 三、修复文件清单

| 文件 | 修改类型 | 说明 |
|------|----------|------|
| `server.js` | 功能修复 | 登录SHA-256兼容、`/api/db`防双重哈希、`/api/users`防双重哈希、`last_login`字段+映射 |
| `index.html` | 功能修复 | F04/F05标签修正、`saveUser()`改用API端点、保存后刷新、`toggleUserStatus()`改用API |
| `fix-double-hash.js` | 新增工具 | 修复已有双重哈希账号的脚本 |
| `seed-users.sql` | 新增数据 | 317个真实用户数据导入脚本 |
| `schema.sql` | 数据修正 | 管理员账号从 `admin` 改为 `chuanfa` |

---

## 四、运维部署注意点

### 4.1 部署前准备

```bash
# 1. 备份当前数据库
mysqldump -u root -p daijiao_admin > backup_20260630_before_fix.sql

# 2. 解压新交付包
tar -xzf daijiao-admin-v3.0.0_20260630.tar.gz
cd daijiao-admin-v3.0.0
```

### 4.2 部署步骤

```bash
# 第一步：更新代码文件
cp index.html /path/to/deployment/
cp server.js /path/to/deployment/
cp fix-double-hash.js /path/to/deployment/

# 第二步：安装依赖（如有新增）
cd /path/to/deployment
npm install --production

# 第三步：修复已有的双重哈希账号（必须！）
node fix-double-hash.js
# 输出示例：已重置 N 个账号密码为 123456
# 这些账号需要通知用户登录后修改密码

# 第四步：重启服务
npx pm2 restart daijiao-admin
# 或
npx pm2 start ecosystem.config.js

# 第五步：验证
curl http://localhost:3000/api/health
```

### 4.3 部署后验证清单

| 验证项 | 操作 | 预期结果 |
|--------|------|----------|
| 服务启动 | `curl /api/health` | `"status":"ok"` |
| 管理员登录 | 用 `chuanfa` / `123456` 登录 | 登录成功 |
| 新建用户 | 管理员新建一个测试用户 | 创建成功 |
| 新用户登录 | 用新用户账号密码登录 | 登录成功 |
| 最后登录时间 | 用户登录后查看用户管理页面 | 显示正确的登录时间 |
| 跟教/对练次数 | 查看角色表单统计栏 | 跟教15次、对练12次 |
| 跨中心同步 | 太原创建用户后，上海刷新页面 | 能看到太原创建的用户 |

### 4.4 ⚠️ 重要提醒

1. **必须执行 `fix-double-hash.js`**：通过管理界面创建的所有账号密码已被双重哈希，无法登录。执行脚本后密码重置为 `123456`，需通知相关用户登录后立即修改。

2. **`seed-users.sql` 仅首次部署时执行**：如果数据库中已有317个用户（通过API导入的），不要重复执行 `seed-users.sql`，否则会因 `INSERT IGNORE` 跳过已有用户（无害但无意义）。

3. **默认管理员账号**：`chuanfa` / `123456`（已从 `admin` 修正为 `chuanfa`）

4. **登录地址**：
   - 非上海、南昌：`http://59.49.19.43:38443`
   - 上海、南昌：`http://59.49.19.43:38443`（通用）或 `http://172.29.128.124:3000`（内网）

---

## 五、后续建议

1. **定期备份数据库**：建议配置每日自动备份
2. **密码策略**：建议强制用户首次登录后修改密码
3. **操作审计**：系统已内置审计日志，可定期查看异常登录
4. **版本管理**：后续更新建议通过 `git pull` + `npm install` + `pm2 restart` 流程

---

**文档编写**: 综合管理部·人才发展团队  
**日期**: 2026年6月30日
