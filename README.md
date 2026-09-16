# 标准带教管理系统 v3.3.5

面向企业新人带教全过程的轻量管理系统，覆盖协议签订、过程记录、阶段评价、述职复盘与激励核算。后端采用 Node.js/Express + MySQL，前端为原生 JavaScript 单页应用。

![标准带教管理系统登录页](docs/login-screen.png)

## 适用对象

- 需要统一新人带教流程的人才发展、培训与组织发展团队
- 参与带教的学员、师傅、业务主管和培训管理人员
- 希望私有化部署、保留数据控制权的中小型组织

## 问题定义

新人带教常分散在表格、聊天记录和人工提醒中，容易出现责任不清、节点遗漏、审批口径不一致和过程证据难追溯。本项目把 14 类业务表单、6 类角色和多级审批链集中到一个系统中，让每项任务都有明确的提交人、审核人、状态和审计记录。

## 核心能力

- **14 类表单**：覆盖 F01 带教协议至 F14 带教总结
- **6 类角色**：管理员、学员、师傅、主管、培训人员、候选师傅
- **工作流引擎**：按表单配置多级审批链和角色权限
- **过程追踪**：记录操作日志、带教进度与周期数据
- **离线支持**：通过 DataAdapter 和 localStorage 提供有限的离线降级能力
- **安全基础**：JWT 认证、bcrypt 密码哈希、请求限流、输入清理和安全响应头
- **部署方式**：支持 Docker Compose 和 PM2

## 快速开始

### 环境要求

| 组件                  | 版本      |
| --------------------- | --------- |
| Node.js               | >= 22.x   |
| MySQL                 | >= 8.0    |
| PM2（非 Docker 部署） | >= 5.x    |
| 内存                  | >= 512 MB |

```bash
# 1. 配置环境变量
cp .env.example .env
# 设置 DB_HOST、DB_USER、DB_PASSWORD、DB_DATABASE、JWT_SECRET、ADMIN_PASSWORD

# 2. 初始化数据库
mysql -u root -p < schema.sql
mysql -u root -p daijiao_admin < seed-users.sql
ADMIN_PASSWORD='<替换为至少12位随机密码>' node init-admin.js

# 3. 安装并启动
npm ci --omit=dev
pm2 start ecosystem.config.js

# 4. 验证
curl http://localhost:3000/api/health
```

Docker Compose 同样要求在 `.env` 中设置 `DB_PASSWORD`、`JWT_SECRET` 和 `ADMIN_PASSWORD`。容器首次启动会初始化管理员，后续重启不会覆盖已修改的管理员密码。

## 隐私与安全边界

- 本项目是自托管软件，不提供托管服务，也不会主动把业务数据上传到第三方平台。
- 表单、人员和审批数据保存在部署方控制的 MySQL 数据库中；离线降级时，部分数据和待同步队列可能暂存在浏览器 localStorage。
- 仓库中的演示账号和数据仅用于开发测试，不应替代生产数据治理。请勿提交真实员工信息、数据库备份、`.env`、密钥或日志。
- 生产环境必须使用独立强密码和随机 `JWT_SECRET`，启用 HTTPS，并按组织制度配置访问控制、备份、留存与删除策略。
- 系统提供基础权限与安全控制，但部署方仍需负责主机、网络、数据库和合规审查。

## 项目结构

```text
├── index.html          # 页面结构
├── app.js              # 前端逻辑
├── styles.css          # 样式
├── server.js           # Express 后端
├── migrate.js          # 数据库迁移
├── schema.sql          # 数据库结构
├── seed-users.sql      # 脱敏演示数据
├── docker-compose.yml  # Docker 部署
├── Dockerfile
└── tests/              # 契约、工作流、端到端和安全测试
```

## 本地质量检查

```bash
npm run lint
npm run test:contract
npx playwright test tests/security.test.js --config=tests/playwright.config.js
```

安全测试需要已初始化的测试数据库和正在运行的应用。GitHub Actions 会在每次 push 和 pull request 时自动执行以上检查。

## 贡献方式

1. 先在 Issue 中说明问题、使用场景和预期结果；安全漏洞请避免公开披露敏感细节。
2. Fork 仓库并从 `main` 创建功能分支。
3. 保持改动聚焦，补充与改动风险匹配的测试，并确保本地质量检查通过。
4. 提交 Pull Request，写清变更原因、验证结果和兼容性影响。

## 许可证

本项目采用 [MIT License](LICENSE)。
