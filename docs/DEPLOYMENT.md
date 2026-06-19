# 带教管理系统 - 内网部署指南

## 📋 环境要求

### 硬件要求
- **CPU**: 2核以上
- **内存**: 4GB以上
- **磁盘**: 10GB可用空间
- **网络**: 公司内网环境

### 软件要求
- **操作系统**: Linux (推荐 CentOS 7+/Ubuntu 18.04+) 或 Windows Server
- **Node.js**: >= 18.0.0 (推荐 20.x LTS)
- **npm**: >= 9.0.0
- **浏览器**: Chrome 90+, Firefox 88+, Safari 14+, Edge 90+

---

## 🚀 部署步骤

### 方案A：纯静态部署（推荐，无需Node.js）

如果**不使用企业微信智能表格功能**，可以直接部署静态文件：

```bash
# 1. 上传项目文件到服务器
scp -r ~/hermes-projects/daijiao-admin/ user@server:/var/www/daijiao-admin/

# 2. 在服务器上安装Nginx
sudo apt update
sudo apt install nginx

# 3. 配置Nginx
sudo nano /etc/nginx/sites-available/daijiao-admin
```

**Nginx配置文件** (`/etc/nginx/sites-available/daijiao-admin`):
```nginx
server {
    listen 80;
    server_name daijiao.internal.company.com;  # 或使用IP地址
    
    root /var/www/daijiao-admin;
    index index.html;
    
    # 静态文件缓存
    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg)$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }
    
    # 禁止访问隐藏文件
    location ~ /\. {
        deny all;
    }
    
    # SPA路由支持
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

```bash
# 4. 启用站点
sudo ln -s /etc/nginx/sites-available/daijiao-admin /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx

# 5. 访问系统
# http://daijiao.internal.company.com
```

---

### 方案B：Node.js部署（支持企业微信功能）

```bash
# 1. 安装Node.js（如果未安装）
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# 2. 上传项目文件
scp -r ~/hermes-projects/daijiao-admin/ user@server:/opt/daijiao-admin/

# 3. 进入项目目录
cd /opt/daijiao-admin

# 4. 创建环境变量文件
cp .env.example .env
nano .env
```

**环境变量配置** (`.env`):
```bash
# 企业微信配置（如不使用企业微信功能，可留空）
WECOM_CORPID=
WECOM_SECRET=
WECOM_AGENTID=

# 服务器配置
PORT=3000
ALLOWED_ORIGIN=http://192.168.1.100:3000  # 替换为实际内网IP

# 安全配置（可选）
ADMIN_PASSWORD_HASH=  # 留空则使用前端默认密码
```

```bash
# 5. 启动服务
node server.js

# 6. 后台运行（使用PM2）
npm install -g pm2
pm2 start server.js --name daijiao-admin
pm2 startup
pm2 save

# 7. 访问系统
# http://192.168.1.100:3000
```

---

### 方案C：Docker部署（推荐生产环境）

```bash
# 1. 创建Dockerfile
cat > Dockerfile << 'EOF'
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
EXPOSE 3000
CMD ["node", "server.js"]
EOF

# 2. 构建镜像
docker build -t daijiao-admin .

# 3. 运行容器
docker run -d \
  --name daijiao-admin \
  -p 3000:3000 \
  -v $(pwd)/data:/app/data \
  --env-file .env \
  --restart unless-stopped \
  daijiao-admin

# 4. 查看日志
docker logs -f daijiao-admin
```

---

## 🔧 配置详解

### 1. 修改默认端口

**Node.js方式**:
```bash
# .env文件
PORT=8080
```

**Nginx方式**:
```nginx
listen 8080;
```

### 2. 配置域名访问

```bash
# 内网DNS配置（联系IT部门）
daijiao.internal.company.com → 192.168.1.100

# Nginx配置
server_name daijiao.internal.company.com;
```

### 3. 启用HTTPS（如需要）

```nginx
server {
    listen 443 ssl;
    server_name daijiao.internal.company.com;
    
    ssl_certificate /etc/ssl/certs/daijiao.crt;
    ssl_certificate_key /etc/ssl/private/daijiao.key;
    
    # ... 其他配置
}
```

### 4. 修改默认密码

1. 打开 `index.html`
2. 找到 `PASSWORD_SALT` 常量（约第2250行）
3. 修改盐值：`const PASSWORD_SALT = 'your-custom-salt-2026';`
4. 重新生成密码哈希（使用系统内的密码修改功能）

---

## 🔒 安全注意事项

### 1. 网络安全
- ✅ 仅在内网环境部署，不暴露到公网
- ✅ 配置防火墙，仅开放必要端口
- ✅ 使用内网IP访问，避免使用公网域名

### 2. 访问控制
- ✅ 修改默认管理员密码
- ✅ 定期更换密码（建议每3个月）
- ✅ 为不同角色设置不同权限
- ✅ 记录操作日志（系统已内置）

### 3. 数据安全
- ✅ 定期备份localStorage数据
- ✅ 备份文件加密存储
- ✅ 限制备份文件访问权限

### 4. 系统安全
```bash
# 限制文件权限
chmod 755 /opt/daijiao-admin
chmod 600 /opt/daijiao-admin/.env

# 禁止目录列表
# Nginx配置中已包含
```

---

## 💾 数据备份策略

### 自动备份脚本

创建备份脚本 `/opt/daijiao-admin/backup.sh`:
```bash
#!/bin/bash
# 带教管理系统 - 自动备份脚本

BACKUP_DIR="/opt/backups/daijiao-admin"
DATE=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="daijiao-backup-${DATE}.tar.gz"

# 创建备份目录
mkdir -p ${BACKUP_DIR}

# 备份项目文件
tar -czf ${BACKUP_DIR}/${BACKUP_FILE} \
  -C /opt/daijiao-admin \
  index.html \
  server.js \
  .env \
  package.json

# 保留最近30天的备份
find ${BACKUP_DIR} -name "*.tar.gz" -mtime +30 -delete

echo "✅ 备份完成: ${BACKUP_DIR}/${BACKUP_FILE}"
```

```bash
# 设置定时任务
chmod +x /opt/daijiao-admin/backup.sh

# 每天凌晨2点备份
crontab -e
0 2 * * * /opt/daijiao-admin/backup.sh >> /var/log/daijiao-backup.log 2>&1
```

### 浏览器数据导出

系统内置了数据导出功能：
1. 登录系统
2. 点击右上角"设置"
3. 选择"导出备份"
4. 下载JSON文件保存

---

## 📊 监控与维护

### 1. 服务状态检查

```bash
# PM2状态
pm2 status

# 查看日志
pm2 logs daijiao-admin

# 监控资源
pm2 monit
```

### 2. 健康检查脚本

创建 `/opt/daijiao-admin/health-check.sh`:
```bash
#!/bin/bash
# 健康检查脚本

URL="http://localhost:3000"
RESPONSE=$(curl -s -o /dev/null -w "%{http_code}" ${URL})

if [ ${RESPONSE} -eq 200 ]; then
    echo "✅ 服务正常"
else
    echo "❌ 服务异常，状态码: ${RESPONSE}"
    # 自动重启
    pm2 restart daijiao-admin
fi
```

```bash
# 每5分钟检查一次
*/5 * * * * /opt/daijiao-admin/health-check.sh >> /var/log/daijiao-health.log 2>&1
```

### 3. 日志管理

```bash
# PM2日志轮转
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 10M
pm2 set pm2-logrotate:retain 7
```

---

## 🔄 升级流程

### 1. 备份当前版本
```bash
# 备份
cp -r /opt/daijiao-admin /opt/daijiao-admin-backup-$(date +%Y%m%d)
```

### 2. 上传新版本
```bash
# 上传新文件
scp -r ~/hermes-projects/daijiao-admin/ user@server:/opt/daijiao-admin-new/

# 停止服务
pm2 stop daijiao-admin

# 替换文件（保留.env配置）
cp /opt/daijiao-admin/.env /opt/daijiao-admin-new/
mv /opt/daijiao-admin /opt/daijiao-admin-old
mv /opt/daijiao-admin-new /opt/daijiao-admin
```

### 3. 重启服务
```bash
cd /opt/daijiao-admin
pm2 restart daijiao-admin
```

### 4. 验证升级
```bash
# 检查服务状态
pm2 status

# 访问系统测试
curl http://localhost:3000
```

---

## 🐛 常见问题解决

### Q1: 页面无法加载
**检查项**:
```bash
# 1. 检查服务是否运行
pm2 status

# 2. 检查端口是否监听
netstat -tlnp | grep 3000

# 3. 检查防火墙
sudo ufw status

# 4. 检查Nginx配置
sudo nginx -t
```

### Q2: 样式错乱
**原因**: Tailwind CSS CDN无法访问
**解决**:
1. 确保服务器可以访问外网（CDN需要）
2. 或下载Tailwind CSS到本地：
```bash
curl -o /opt/daijiao-admin/tailwind.js https://cdn.tailwindcss.com
# 修改index.html中的引用
```

### Q3: 数据丢失
**原因**: 清除了浏览器缓存
**解决**:
1. 使用之前导出的备份文件恢复
2. 定期提醒用户导出备份

### Q4: 企业微信功能不可用
**检查项**:
```bash
# 1. 检查环境变量
cat /opt/daijiao-admin/.env

# 2. 检查网络连通性
curl https://qyapi.weixin.qq.com/cgi-bin/gettoken

# 3. 查看错误日志
pm2 logs daijiao-admin --err
```

---

## 📞 技术支持

### 部署检查清单

- [ ] Node.js版本 >= 18.0.0
- [ ] 端口未被占用
- [ ] 防火墙已开放端口
- [ ] .env配置正确
- [ ] 服务正常启动
- [ ] 浏览器可访问
- [ ] 登录功能正常
- [ ] 组织架构显示正确

### 联系方式

如遇到问题，请提供以下信息：
1. 操作系统版本
2. Node.js版本
3. 错误日志（`pm2 logs`）
4. 浏览器控制台错误信息

---

*最后更新：2026年6月15日*
