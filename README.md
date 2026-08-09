# Mentoring Admin System v3.3.5

A web-based mentoring management system for onboarding and training new employees. Built with Node.js/Express + MySQL backend and a single-page vanilla JS frontend.

## Features

- **14 Form Types**: Onboarding registration (F01) through miscellaneous (F14), each with multi-level approval workflows
- **6 Roles**: Admin, Trainee, Master (mentor), Manager, Trainer, Candidate
- **Workflow Engine**: Configurable multi-step approval chains per form type
- **Audit Trail**: Complete operation logging with composite indexes
- **Offline Support**: DataAdapter pattern with localStorage fallback and offline queue
- **Security**: JWT auth, bcrypt passwords, rate limiting (MySQL-persisted), XSS protection
- **Docker Ready**: One-command deployment with Docker Compose

## Quick Start

```bash
# 1. Configure environment
cp .env.example .env && vim .env
# Required: DB_HOST, DB_USER, DB_PASSWORD, DB_DATABASE, JWT_SECRET, ADMIN_PASSWORD

# 2. Initialize database
mysql -u root -p < schema.sql
mysql -u root -p daijiao_admin < seed-users.sql
ADMIN_PASSWORD='<替换为至少12位随机密码>' node init-admin.js

# 3. Install and start
npm install --production
pm2 start ecosystem.config.js

# 4. Verify
curl http://localhost:3000/api/health
```

Docker Compose 同样必须在 `.env` 中设置 `DB_PASSWORD`、`JWT_SECRET` 和 `ADMIN_PASSWORD`；容器首次启动会初始化管理员，后续重启不会覆盖已修改的管理员密码。

## Requirements

| Component | Version |
|-----------|---------|
| Node.js | >= 22.x |
| MySQL | >= 8.0 |
| PM2 | >= 5.x |
| Memory | >= 512MB |

## Administrator bootstrap

生产环境不提供默认管理员密码。初始化数据库后执行 `node init-admin.js`，
密码至少12位且不能使用 `123456`。
## Project Structure

```
├── index.html          # HTML structure (2,215 lines)
├── app.js              # Frontend logic (9,987 lines)
├── styles.css          # Styles (2,168 lines)
├── server.js           # Node.js/Express backend
├── migrate.js          # Database migration module
├── schema.sql          # Database schema
├── seed-users.sql      # Demo user data (sanitized)
├── docker-compose.yml  # Docker deployment
├── Dockerfile          # Container build
└── tests/              # Test suite
```

## Tech Stack

- **Frontend**: Vanilla JavaScript, Tailwind CSS (CDN), no framework
- **Backend**: Node.js, Express, MySQL/MariaDB
- **Auth**: JWT + bcrypt
- **Deploy**: Docker, PM2

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | /api/auth/login | User login |
| GET | /api/auth/verify | Verify JWT token |
| GET | /api/records | List records |
| POST | /api/records | Create/update record |
| GET | /api/users | List users |
| POST | /api/users | Create user |
| GET | /api/trainees | List trainees |
| GET | /api/health | Health check |

## License

MIT
