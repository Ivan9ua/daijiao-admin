# Changelog

## v3.3.5 (Current)

- Fix F01 session duplicate creation causing duplicate trainee entries in progress tracking
- Adjust API sync order to `sessions → records → trainees`
- Fix `cycle_counts` not incrementing on approval completion
- Fix F10 supervisor-review records missing `session_id` association

## v3.3.4

- Fix database password not passed to mysqldump (use MYSQL_PWD env var)
- Fix restore script password handling and pipe errors
- Clean garbage characters from script file endings

## v3.3.1

- Rate limit increased from 200 to 500/min/IP
- Add Gzip compression middleware (713KB → 165KB)
- Health endpoint adds MySQL connection pool metrics
- JWT expiry adjusted to 8h
- Add pm2-logrotate log rotation
- Add daily 2:00 AM automatic database backup
- New ESLint 9 + Prettier code standards
- Fix 19 empty catch blocks in server.js
- Add F05 approval chain tests (12/12 pass)
- Add E2E UI tests (5/5 pass)

## v3.0.0

- Initial public release
- 14 form types with multi-level approval workflows
- 6 role types with RBAC
- Docker containerization support
- JWT + bcrypt authentication
- Audit logging
