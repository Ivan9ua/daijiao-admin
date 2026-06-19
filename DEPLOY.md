# 传发金融·标准带教管理系统 — 部署指南

> 版本: v2.0.0 | 2026-06-20

---

## 一、架构

```
浏览器 (index.html)
    ↓ HTTP
Express 后端 (server.js, PM2 管理)
    ↓
MySQL/MariaDB (6表)
```

### 技术栈

| 组件 | 版本 | 说明 |
|------|------|------|
| Node.js | ≥ 18.0 | 运行时 |
| Express | 4.x | Web 框架 |
| MySQL/MariaDB | 8.0+ / 10.5+ | 数据库 |
| PM2 | 7.x | 进程管理 |
| JWT | — | 无状态认证 |
| bcrypt | — | 密码哈希 |

---

## 二、服务器部署（推荐）

### 2.1 环境准备

```bash
# CentOS/RHEL
yum install -y nodejs npm mariadb-server
systemctl start mariadb
systemctl enable mariadb

# Ubuntu/Debian
apt install -y nodejs npm mariadb-server
systemctl start mariadb
systemctl enable mariadb
```

### 2.2 上传并解压

```bash
# 从开发机打包
./package.sh 2.0.0

# 传输到服务器
scp dist/daijiao-admin-v2.0.0.tar.gz user@server:/opt/

# 服务器上解压
cd /opt && tar -xzf daijiao-admin-v2.0.0.tar.gz
cd daijiao-admin-v2.0.0
```

### 2.3 配置

```bash
cp .env.example .env
vi .env
```

```ini
NODE_ENV=production
PORT=3000

DB_HOST=localhost
DB_PORT=3306
DB_USER=daijiao
DB_PASSWORD=<设置强密码>
DB_DATABASE=daijiao_admin

JWT_SECRET=<用 openssl rand -hex 32 生成>
ADMIN_USERS=admin
CORS_ORIGINS=http://<内网域名或IP>:3000
```

### 2.4 一键部署

```bash
chmod +x manage.sh
./manage.sh deploy
```

自动执行：安装依赖 → 建库 → 初始化管理员 → PM2 启动 → 健康检查

### 2.5 访问

```
http://<服务器IP>:3000
默认账号: admin / 123456（首次登录后请修改）
```

---

## 三、Docker 部署（可选）

```bash
# 创建 .env 文件（同上）
cp .env.example .env && vi .env

# 启动
docker-compose up -d

# 查看状态
docker-compose ps
docker-compose logs -f app
```

---

## 四、管理命令

```bash
./manage.sh start     # 启动
./manage.sh stop      # 停止
./manage.sh restart   # 重启
./manage.sh status    # 状态 + 健康检查
./manage.sh logs      # 查看日志
./manage.sh logs 100  # 查看最后100行
./manage.sh deploy    # 一键部署
```

---

## 五、数据迁移

从现有 localStorage 数据迁移到 MySQL：

```bash
# 1. 从浏览器导出数据
# 浏览器控制台运行:
# copy(JSON.stringify(JSON.parse(localStorage.getItem('zf_data')), null, 2))
# 粘贴保存为 data-export.json

# 2. 传输到服务器
scp data-export.json user@server:/opt/daijiao-admin-v2.0.0/

# 3. 执行迁移
node migrate.js data-export.json
```

---

## 六、备份

```bash
# 数据库备份
mysqldump -u daijiao -p daijiao_admin > backup_$(date +%Y%m%d).sql

# 自动备份 (crontab)
0 2 * * * mysqldump -u daijiao -p<password> daijiao_admin | gzip > /backup/daijiao_$(date +\%Y\%m\%d).sql.gz
```

---

## 七、内网访问配置

### 7.1 防火墙

```bash
# 开放端口
firewall-cmd --permanent --add-port=3000/tcp
firewall-cmd --reload
```

### 7.2 内网域名（可选）

在内网 DNS 或各中心 hosts 文件中添加：

```
192.168.1.100  daijiao.internal
```

### 7.3 各中心访问

| 中心 | 访问方式 |
|------|---------|
| 太原 | http://daijiao.internal:3000 |
| 晋中 | http://daijiao.internal:3000 |
| 长沙 | http://daijiao.internal:3000 |
| 南宁 | http://daijiao.internal:3000 |
| 沈阳 | http://daijiao.internal:3000 |

---

## 八、安全检查清单

- [ ] .env 中 JWT_SECRET 已更换为随机值
- [ ] .env 中 DB_PASSWORD 已设置强密码
- [ ] admin 默认密码已修改
- [ ] 防火墙只开放 3000 端口
- [ ] CORS_ORIGINS 配置为内网域名
- [ ] MySQL 只监听 localhost
- [ ] 日志定期清理 (logrotate)

---

## 九、API 端点

| 方法 | 路径 | 说明 | 权限 |
|------|------|------|------|
| GET | /api/health | 健康检查 | 公开 |
| POST | /api/auth/login | 登录 | 公开 |
| POST | /api/auth/refresh | 刷新 Token | JWT |
| GET | /api/auth/verify | 验证 Token | JWT |
| GET | /api/users | 用户列表 | admin |
| POST | /api/users | 创建用户 | admin |
| PUT | /api/users/:id | 更新用户 | admin |
| GET | /api/trainees | 学员列表 | JWT+dataScope |
| POST | /api/trainees | 创建学员 | JWT |
| GET | /api/records | 记录列表 | JWT+dataScope |
| POST | /api/records | 提交记录 | JWT |
| PUT | /api/records/:id | 更新记录 | JWT |
| GET | /api/sessions | 会话列表 | JWT+dataScope |
| GET | /api/db | 导出全量数据 | admin |
| POST | /api/db | 导入全量数据 | admin |
| GET/PUT | /api/role-config | 权限配置 | admin/JWT |
