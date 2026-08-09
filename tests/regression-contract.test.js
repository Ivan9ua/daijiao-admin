const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const serverPath = path.join(__dirname, '..', 'server.js');
const source = fs.readFileSync(serverPath, 'utf8');
const migrationSource = fs.readFileSync(path.join(__dirname, '..', 'migrate.js'), 'utf8');
const frontendSource = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function routeBlock(routePrefix, nextRoutePrefix) {
  const start = source.indexOf(routePrefix);
  const end = source.indexOf(nextRoutePrefix, start + routePrefix.length);
  assert.notEqual(start, -1, `missing route ${routePrefix}`);
  assert.notEqual(end, -1, `missing route boundary ${nextRoutePrefix}`);
  return source.slice(start, end);
}

test('trainee record scope is own-record only and shared by list and database snapshot', () => {
  assert.match(source, /async function getRecordDataScope\(user\)/);
  assert.match(source, /\(submitter_name=\? OR trainee_name=\?\)/);
  assert.doesNotMatch(source, /wf_step="trainee" AND code IN \("F02"\)/);

  const recordList = routeBlock("app.get('/api/records'", "app.post('/api/records'");
  const databaseSnapshot = routeBlock("app.get('/api/db'", "app.post('/api/db'");
  assert.match(recordList, /getRecordDataScope\(req\.user\)/);
  assert.match(databaseSnapshot, /getRecordDataScope\(req\.user\)/);
});

test('password verification supports bcrypt and historical sha256 stored hashes', () => {
  assert.match(source, /async function verifyStoredPassword\(input, storedHash\)/);
  assert.match(source, /storedHash\.startsWith\('sha256:'\)/);
  assert.match(source, /sha256Verify\(input, storedHash\)/);

  const passwordRoute = routeBlock(
    "app.put('/api/users/:id/password'",
    "app.delete('/api/users/:id'"
  );
  assert.doesNotMatch(passwordRoute, /bcrypt\.compare\(/);
  assert.match(passwordRoute, /wasFirstLogin = !rows\[0\]\.pwd_changed/);
  assert.doesNotMatch(passwordRoute, /DEFAULT_PWD/);
  assert.match(passwordRoute, /verifyStoredPassword\(oldPassword \|\| '', rows\[0\]\.password\)/);
  assert.match(passwordRoute, /wasFirstLogin \? 'first_password_change' : 'password_change'/);
});

test('production surface does not expose deployment documents or a missing adapter, and does not allow wildcard CORS', () => {
  assert.doesNotMatch(source, /app\.use\('\/docs', express\.static/);
  assert.doesNotMatch(source, /app\.get\('\/api-adapter\.js'/);
  assert.doesNotMatch(source, /process\.env\.CORS_ORIGINS \|\| '\*'/);
  assert.doesNotMatch(source, /allowedOrigins\.includes\('\*'\)/);
  assert.match(source, /app\.set\('trust proxy', TRUST_PROXY \? 1 : false\)/);
});

test('first-login accounts are blocked from business APIs until the server records a password change', () => {
  assert.match(source, /PASSWORD_CHANGE_REQUIRED/);
  assert.match(source, /!rows\[0\]\.pwd_changed/);
  assert.match(source, /isPasswordChangeRoute/);
  assert.match(source, /pwd_changed=TRUE/);
});

test('session verification restores the server-owned first-login state', () => {
  const verifyRoute = routeBlock("app.get('/api/auth/verify'", "app.get('/api/users'");
  assert.match(verifyRoute, /pwd_changed AS pwdChanged/);
  assert.match(frontendSource, /parsed\.pwdChanged = !!apiUser\.pwdChanged/);
});

test('API write failures cannot fall through to local success paths', () => {
  assert.match(frontendSource, /网络连接失败，密码未修改/);
  assert.match(frontendSource, /\[pushWorkflowToServer\] PUT failed/);
  assert.match(frontendSource, /throw e/);
  assert.match(frontendSource, /审批结果未能同步到服务器，请重试/);
  assert.match(frontendSource, /批量审批未能同步到服务器，请重试/);
});

test('non-admin session writes preserve server-owned cycle counters', () => {
  const sessionCreateRoute = routeBlock("app.post('/api/sessions'", "app.put('/api/sessions/:id'");
  assert.match(sessionCreateRoute, /if \(user\.role === 'admin'\)/);
  assert.match(sessionCreateRoute, /cycleCounts = dbCounts/);
  assert.match(sessionCreateRoute, /Number\.isInteger\(value\) && value >= 0/);
});

test('backup writes normalize frontend field names and retain full entity fields', () => {
  assert.match(frontendSource, /users: \(db\.users \|\| \[\]\)\.map\(objectCamelToSnake\)/);
  assert.match(source, /join_date=VALUES\(join_date\)/);
  assert.match(source, /f01_sign_date=VALUES\(f01_sign_date\)/);
  assert.match(source, /trainee_name=VALUES\(trainee_name\)/);
  assert.match(source, /start_date=VALUES\(start_date\)/);
});

test('critical schema migrations fail closed instead of starting with partial columns', () => {
  assert.match(migrationSource, /users 自动迁移失败，停止启动/);
  assert.match(migrationSource, /records 自动迁移失败，停止启动/);
  assert.match(migrationSource, /throw e/);
});

test('database import validates record code and workflow state before writing', () => {
  const importRoute = routeBlock("app.post('/api/db'", "app.get('/api/export'");
  assert.match(importRoute, /validateImportedRecord\(record\)/);
  assert.match(source, /function validateImportedRecord\(record\)/);
  assert.match(importRoute, /isBcryptHash/);
  assert.match(importRoute, /已有账号保留当前密码/);
  assert.match(importRoute, /新用户 .*必须提供密码/);
  assert.match(importRoute, /明文密码不符合安全要求/);
});

test('completed records require explicit audited admin correction rather than an implicit workflow bypass', () => {
  const updateRoute = routeBlock("app.put('/api/records/:id'", "app.delete('/api/records/:id'");
  assert.doesNotMatch(updateRoute, /req\.user\.role === 'admin' \|\| req\.user\.role !== 'admin'/);
  assert.match(updateRoute, /r\.action === 'admin_correct'/);
  assert.match(updateRoute, /管理员更正必须填写原因/);
  assert.match(updateRoute, /admin_correct/);
});

test('frontend escapes audited dynamic values and submits completed-record corrections through the audited API action', () => {
  assert.match(frontendSource, /function escJsAttr\(v\)/);
  assert.match(frontendSource, /\$\{escHtml\(u\.lastLogin \|\| '—'\)\}/);
  assert.match(frontendSource, /\$\{escHtml\(r\.submitTime \|\| '—'\)\}/);
  assert.match(frontendSource, /\$\{escHtml\(t\.status \|\| '—'\)\}/);
  assert.match(frontendSource, /currentAdminCorrectionReason/);
  assert.match(frontendSource, /action: 'admin_correct'/);
  assert.match(frontendSource, /仅系统管理员可更正已完成记录/);
  assert.match(frontendSource, /服务器拒绝此次修改，已恢复到服务器版本/);
});
