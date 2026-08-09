/**
 * Mentoring Admin System — 后端服务
 * Express + MySQL + JWT + 安全加固
 *
 * 安全修复清单 (从 server.js.secure.bak 迁移):
 * 1.  认证: JWT + bcrypt (替代内存token + SHA-256)
 * 2.  限速: 10次/60秒 per IP
 * 3.  Body限制: 2MB
 * 4.  安全头: helmet (nosniff/DENY/no-store/CSP)
 * 5.  CORS: 白名单
 * 6.  docId正则校验
 * 7.  sheetPath正则校验
 * 8.  密码比较: bcrypt.compare (时序安全)
 * 9.  错误信息脱敏
 * 10. 进程退出清理定时器
 * 11. 请求日志
 * 12. SQL参数化 (mysql2自动防注入)
 * 13. JWT过期校验
 * 14. 数据范围过滤 (dataScope)
 * 15. 操作审计日志
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const { runMigrations } = require('./migrate');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const ExcelJS = require('exceljs');

// ── 密码验证（bcrypt 主力 + SHA-256 遗留兼容）──────────────
// 历史数据库中存在 sha256: 格式哈希，登录时兼容验证并自动升级为 bcrypt。
// 前端不再做任何哈希，明文传输由 HTTPS 保护。
const PASSWORD_SALT = process.env.PASSWORD_SALT || 'your-password-salt';
function sha256Verify(input, storedHash) {
  const inputHash = crypto
    .createHash('sha256')
    .update(PASSWORD_SALT + ':' + input)
    .digest('hex');
  const expected = 'sha256:' + inputHash;
  if (storedHash.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(storedHash), Buffer.from(expected));
}

// 验证密码：bcrypt 优先，SHA-256 遗留兼容
// 返回 { match: boolean, needsUpgrade: boolean }
async function verifyStoredPassword(input, storedHash) {
  if (typeof input !== 'string' || typeof storedHash !== 'string' || !storedHash) {
    return { match: false, needsUpgrade: false };
  }
  if (typeof storedHash === 'string' && storedHash.startsWith('sha256:')) {
    return { match: sha256Verify(input, storedHash), needsUpgrade: true };
  }
  try {
    return { match: await bcrypt.compare(input, storedHash), needsUpgrade: false };
  } catch {
    return { match: false, needsUpgrade: false };
  }
}

// ── 输入消毒：防XSS入库 ──────────────────────────────────
function sanitizeText(v) {
  if (typeof v !== 'string') return v;
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
// BUG-3修复: SQL参数安全兜底，undefined→null，防止 mysql2 报错
function safeParams(arr) {
  return arr.map((v) => (v === undefined ? null : v));
}
const app = express();

// ── Asia/Shanghai 时间辅助函数 ──
function nowShanghai() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(' ', 'T');
}
function dateShanghai() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}
function fmtShanghai(d, len=19) {
  if (!d) return '';
  const dt = d instanceof Date ? d : new Date(d);
  return dt.toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(' ', 'T').slice(0, len);
}
// 仅在明确部署于可信反向代理后面时信任 X-Forwarded-For。
// 默认不信任，避免直连部署时攻击者伪造 IP 绕过限流和审计。
const TRUST_PROXY = /^(1|true|yes)$/i.test(String(process.env.TRUST_PROXY || ''));
app.set('trust proxy', TRUST_PROXY ? 1 : false);
const PORT = process.env.PORT || 3000;

// ── CRITICAL: 拒绝默认 JWT_SECRET ──
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET === 'change-me-in-production' || JWT_SECRET.length < 32) {
  console.error('❌ 安全错误: 必须设置 JWT_SECRET 环境变量（不可使用默认值）');
  console.error('   生成方法: openssl rand -hex 32');
  process.exit(1);
}
const JWT_EXPIRES = process.env.JWT_EXPIRES || '24h';
const SALT_ROUNDS = 10;
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2MB

// ── 安全修复 #4: helmet 安全头（P2修复：启用基本CSP）──
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://cdn.tailwindcss.com',
          'https://cdn.jsdelivr.net',
        ],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        scriptSrcAttr: ["'unsafe-inline'"],
        upgradeInsecureRequests: null, // 禁用HTTP升级HTTPS
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: false, // 禁用HSTS，避免浏览器强制HTTPS
  })
);

// ── Gzip 压缩中间件 ──
app.use(compression());

// ── 安全修复 #5: CORS 白名单（严格模式）──
// 同源浏览器请求没有 Origin；跨域仅允许运维明确配置的前端地址，绝不接受通配符。
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter((origin) => origin && origin !== '*');
app.use(
  cors({
    origin: (origin, cb) => {
      // 允许无 origin 请求（同源、Postman、curl）
      if (!origin) return cb(null, true);
      // 严格白名单匹配
      if (allowedOrigins.includes(origin)) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// ── 安全修复 #3: Body 限制 ──
// P0修复：/api/db 全量导入需要更大 body 限制(20MB)，其他路由保持 2MB
const jsonParser = express.json({ limit: MAX_BODY_BYTES });
const jsonParserLarge = express.json({ limit: 20 * 1024 * 1024 });
const jsonParserForm = express.json({ limit: 5 * 1024 * 1024 }); // 5MB for form submissions
app.use((req, res, next) => {
  if (req.path === '/api/db' && req.method === 'POST') {
    jsonParserLarge(req, res, next);
  } else if (
    req.path.startsWith('/api/records') &&
    (req.method === 'POST' || req.method === 'PUT')
  ) {
    jsonParserForm(req, res, next);
  } else {
    jsonParser(req, res, next);
  }
});

// ── 安全修复 #11: 请求日志（脱敏）──
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    if (req.path !== '/api/health' && req.path !== '/favicon.ico') {
      console.log(
        `[${nowShanghai()}] ${req.method} ${req.path} ${res.statusCode} ${ms}ms`
      );
    }
  });
  next();
});

// ── 全局速率限制（内存 Map，每 IP 每分钟 500 次）──
const GLOBAL_RATE = new Map();
// P1修复：保存 setInterval ID 用于优雅停机时清理
let _ivGlobalRate, _ivHealthCheck, _ivLoginAttempts;
_ivGlobalRate = setInterval(() => {
  GLOBAL_RATE.clear();
}, 60000);
app.use((req, res, next) => {
  if (req.path === '/api/health') return next();
  if (process.env.DISABLE_RATE_LIMIT === '1') return next();
  const ip = req.ip || req.connection.remoteAddress;
  const rec = GLOBAL_RATE.get(ip) || { count: 0 };
  rec.count++;
  GLOBAL_RATE.set(ip, rec);
  if (rec.count > 500) {
    return res.status(429).json({ error: '请求过于频繁，请稍后再试' });
  }
  next();
});

// ── 静态文件（仅暴露前端页面，不暴露源码/配置/数据）──
app.get('/', (req, res) => {
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'index.html'));
});
app.get('/logo.png', (req, res) => {
  res.sendFile(path.join(__dirname, 'logo.png'));
});
app.get('/tailwind.js', (req, res) => {
  res.set('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(__dirname, 'tailwind.js'));
});
app.get('/styles.css', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(__dirname, 'styles.css'));
});
app.get('/app.js', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(__dirname, 'app.js'));
});

// ── MySQL 连接池 ──
let pool;
async function initDB() {
  pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_DATABASE || 'daijiao_admin',
    charset: 'utf8mb4',
    timezone: '+08:00',
    waitForConnections: true,
    connectionLimit: parseInt(process.env.DB_POOL_SIZE) || 20,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 30000,
    connectTimeout: 10000,
  });
  // 测试连接
  const conn = await pool.getConnection();
  console.log('✅ MySQL 已连接');
  conn.release();

  // 自动迁移（逻辑提取到 migrate.js）
  await runMigrations(pool);

  // 连接池健康检查
  _ivHealthCheck = setInterval(async () => {
    try {
      await pool.execute('SELECT 1');
    } catch (e) {
      console.error('[DB POOL ERROR]', e.message);
    }
  }, 30000);

  // 从 MySQL 恢复登录速率限制记录
  await loadRateLimits();
}

// ── 安全修复 #6: docId 正则校验 ──
const DOCID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
function validateDocId(docId) {
  if (!docId || !DOCID_REGEX.test(docId)) {
    throw new Error('无效的 docId');
  }
}

// ── 安全修复 #2: 限速（MySQL 持久化，重启不丢失）──
const LOGIN_ATTEMPTS = new Map();
const RATE_LIMIT = 10; // BUG-15: 从30降到10，防暴力破解
const RATE_WINDOW = 60 * 1000;

// 启动时从 MySQL 恢复活跃的速率限制记录
async function loadRateLimits() {
  if (!pool) return;
  try {
    await pool.execute(
      'CREATE TABLE IF NOT EXISTS rate_limits (ip VARCHAR(45) PRIMARY KEY, count INT DEFAULT 0, reset_at BIGINT NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, INDEX idx_reset (reset_at)) ENGINE=InnoDB'
    );
    const now = Date.now();
    const [rows] = await pool.execute('SELECT ip, count, reset_at FROM rate_limits WHERE reset_at > ?', [now]);
    for (const r of rows) {
      LOGIN_ATTEMPTS.set(r.ip, { count: r.count, resetAt: r.reset_at });
    }
    if (rows.length > 0) console.log(`  ✅ 已从 MySQL 恢复 ${rows.length} 条速率限制记录`);
  } catch (e) {
    console.warn('  ⚠️ 速率限制恢复失败，不影响启动:', e.message);
  }
}

// 定期清理过期记录（内存 + MySQL）
_ivLoginAttempts = setInterval(async () => {
  const now = Date.now();
  for (const [ip, rec] of LOGIN_ATTEMPTS) {
    if (now >= rec.resetAt) LOGIN_ATTEMPTS.delete(ip);
  }
  if (pool) {
    try { await pool.execute('DELETE FROM rate_limits WHERE reset_at <= ?', [now]); } catch { /* best effort cleanup */ }
  }
}, RATE_WINDOW);

function checkRateLimit(ip) {
  const rec = LOGIN_ATTEMPTS.get(ip);
  if (!rec) return true;
  if (Date.now() >= rec.resetAt) {
    LOGIN_ATTEMPTS.delete(ip);
    return true;
  }
  return rec.count < RATE_LIMIT;
}

async function recordAttempt(ip) {
  let rec = LOGIN_ATTEMPTS.get(ip);
  if (!rec || Date.now() >= rec.resetAt) {
    rec = { count: 0, resetAt: Date.now() + RATE_WINDOW };
    LOGIN_ATTEMPTS.set(ip, rec);
  }
  rec.count++;
  // 写穿透到 MySQL（fire-and-forget，不阻塞登录流程）
  if (pool) {
    pool.execute(
      'INSERT INTO rate_limits (ip, count, reset_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE count = VALUES(count), reset_at = VALUES(reset_at)',
      [ip, rec.count, rec.resetAt]
    ).catch(() => {});
  }
}

// ── JWT 工具 ──
function signToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

async function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: '未登录' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const [rows] = await pool.execute(
      'SELECT id, username, name, role, center, dept1, dept2, position, level, status, pwd_changed FROM users WHERE id=? LIMIT 1',
      [payload.id]
    );
    if (rows.length === 0 || rows[0].status !== 'active') {
      return res.status(401).json({ error: '用户不存在或已禁用' });
    }
    const isPasswordChangeRoute =
      (req.method === 'PUT' && /^\/api\/users\/[^/]+\/password$/.test(req.path)) ||
      req.path === '/api/auth/verify';
    // 管理员必须能进入后台完成其他账号的初始化；非管理员首次登录只能改密。
    if (!rows[0].pwd_changed && rows[0].role !== 'admin' && !isPasswordChangeRoute) {
      return res.status(403).json({
        error: '首次登录必须修改密码',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
    }
    // 所有 API 使用数据库中的实时角色/组织范围，避免旧 JWT 在角色变更后继续越权。
    req.user = rows[0];
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Token 已过期或无效' });
  }
}

// ── 审计日志 ──
let _auditFailCount = 0; // BUG-23: 审计日志失败计数
async function auditLog(user, action, targetType, targetId, detail, ip) {
  try {
    await pool.execute(
      'INSERT INTO audit_log (user_name, user_role, action, target_type, target_id, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [user.name, user.role, action, targetType, targetId, JSON.stringify(detail || {}), ip || '']
    );
  } catch (e) {
    // P1修复：审计日志DB写入失败时降级到文件日志，不静默吞错
    _auditFailCount++;
    if (_auditFailCount % 10 === 1) console.error(`[AUDIT] 审计日志写入失败 ${_auditFailCount} 次`);
    try {
      const logDir = path.join(__dirname, 'logs');
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      fs.appendFileSync(
        path.join(logDir, 'audit-fallback.log'),
        `[${nowShanghai()}] ${user?.name || '?'}(${user?.role || '?'}) ${action} ${targetType}:${targetId} ${JSON.stringify(detail || {})} ip=${ip || ''}\n`
      );
    } catch {
      /* noop */
    }
  }
}

// ── 从表单JSON数据中提取结构化分析字段 ──
function normalizeFormDate(value) {
  if (!value) return null;
  const s = String(value).trim();
  // F12 核算月份来自 <input type="month">，格式为 YYYY-MM；MySQL DATE 需要 YYYY-MM-DD
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return null;
}

function extractAnalysisFields(code, data) {
  if (!data || typeof data !== 'object') return {};
  const result = { score: null, grade: null, mentor_name: null, form_date: null };
  try {
    // 提取师傅/评分人姓名
    result.mentor_name = data.master || data.mentor || data.f01Mentor || data.supervisor || null;
    // 提取表单日期
    result.form_date = normalizeFormDate(
      data.date || data.startDate || data.f01Start || data.month
    );
    // 按表单类型提取评分
    if (code === 'F02') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) {
        result.score = total;
        result.grade = data.grade || null;
      }
    } else if (code === 'F03') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) result.score = total;
    } else if (code === 'F04') {
      const s = parseFloat(data.score);
      if (!isNaN(s)) result.score = s;
    } else if (code === 'F08') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) {
        result.score = total;
        result.grade = data.grade || null;
      }
    } else if (code === 'F09') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) {
        result.score = total;
        result.grade = data.grade || null;
      }
    } else if (code === 'F10') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) {
        result.score = total;
        result.grade = data.grade || null;
      }
    } else if (code === 'F12') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total)) result.score = total;
    }
  } catch (e) {
    /* 提取失败不阻塞业务 */
  }
  return result;
}

// ── 服务端工作流/权限不变量 ───────────────────────────────
// 前端 ROLE_CONFIG 只能决定 UI；真正的创建、审批、流转权限必须在 API 层再次校验。
const VALID_CODES = [
  'F01',
  'F02',
  'F03',
  'F04',
  'F05',
  'F06',
  'F07',
  'F08',
  'F09',
  'F10',
  'F11',
  'F12',
  'F13',
  'F14',
];
const FORM_CREATE_ROLES = {
  F01: ['trainee'],
  F02: ['master'],
  F03: ['master'],
  F04: ['master'],
  F05: ['master'],
  F06: ['trainee'],
  F07: ['trainee'],
  F08: ['trainer'],
  F09: ['trainee'],
  F10: ['manager'],
  F11: ['candidate'],
  F12: ['trainer'],
  F13: ['trainer'],
  F14: ['trainer'],
};
const WORKFLOW_STEPS = {
  F01: { trainee: 'trainee', master: 'master', manager: 'manager' },
  F02: { master: 'master', trainee: 'trainee', manager: 'manager', trainer: 'trainer' },
  F03: { submitter: 'master', trainer: 'trainer' },
  F04: { submitter: 'master', trainer: 'trainer' },
  F05: { master: 'master', trainer: 'trainer' },
  F06: { submitter: 'trainee' },
  F07: { submitter: 'trainee' },
  F08: { submitter: 'trainer' },
  F09: { trainee: 'trainee', reviewer: 'trainer' },
  F10: { manager: 'manager', reviewer: 'trainer' },
  F11: { submitter: 'candidate' },
  F12: { submitter: 'trainer', reviewer: 'trainer' },
  F13: { submitter: 'trainer', reviewer: 'trainer' },
  F14: { submitter: 'trainer', reviewer: 'trainer' },
};
const WORKFLOW_ORDER = {
  F01: ['trainee', 'master', 'manager'],
  F02: ['master', 'trainee', 'manager', 'trainer'],
  F03: ['submitter', 'trainer'],
  F04: ['submitter', 'trainer'],
  F05: ['master', 'trainer'],
  F06: ['submitter'],
  F07: ['submitter'],
  F08: ['submitter'],
  F09: ['trainee', 'reviewer'],
  F10: ['manager', 'reviewer'],
  F11: ['submitter'],
  F12: ['submitter', 'reviewer'],
  F13: ['submitter', 'reviewer'],
  F14: ['submitter', 'reviewer'],
};
const TERMINAL_STATUSES = new Set(['已完成', '已审核', '已换师傅']);
// 创建即应进入下一审批人的表单：提交动作本身不应停留在 submitter/trainee/manager 步骤。
const AUTO_ROUTE_ON_CREATE = new Set([
  'F01',
  'F02',
  'F03',
  'F04',
  'F05',
  'F09',
  'F10',
  'F12',
  'F13',
  'F14',
]);
const WORKFLOW_STEP_STATUS = {
  F01: { master: '待师傅审批', manager: '待主管审批' },
  F02: { master: '待师傅评分', trainee: '待学员自评', manager: '待主管评分', trainer: '待培训终审' },
  F03: { trainer: '待审核' },
  F04: { trainer: '待审核' },
  F05: { trainer: '待审核' },

  F09: { reviewer: '待审核' },
  F10: { reviewer: '待审核' },
  F12: { reviewer: '待审核' },
  F13: { reviewer: '待审核' },
  F14: { reviewer: '待审核' },
};
const WORKFLOW_STATUS_ALIASES = {
  '待徒弟自评': '待学员自评',
  '待专员汇总': '待培训终审',
};

function canonicalWorkflowStatus(status) {
  return WORKFLOW_STATUS_ALIASES[status] || status;
}

function parseJsonMaybe(value, fallback = {}) {
  if (!value) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function isTerminalState(status, wfStep) {
  return wfStep === 'completed' || TERMINAL_STATUSES.has(status || '');
}

// 备份导入不能绕过正常创建/审批时的工作流不变量；先全量预检，再开启写入事务。
function validateImportedRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return '记录必须是对象';
  if (typeof record.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(record.id)) {
    return '记录 ID 无效';
  }
  if (!VALID_CODES.includes(record.code)) return `表单编号无效: ${record.code || '(空)'}`;

  const step = record.wf_step || '';
  const validSteps = new Set([...(WORKFLOW_ORDER[record.code] || []), 'completed', '']);
  if (!validSteps.has(step)) return `工作流步骤无效: ${step}`;

  const status = canonicalWorkflowStatus(record.status || '待审核');
  record.status = status;
  if (step === 'completed' && !TERMINAL_STATUSES.has(status)) {
    return `完成记录必须使用完成状态: ${status}`;
  }
  if (step !== 'completed' && TERMINAL_STATUSES.has(status)) {
    return `非完成步骤不能使用完成状态: ${status}`;
  }
  const expectedStatus = WORKFLOW_STEP_STATUS[record.code]?.[step];
  if (expectedStatus && status !== expectedStatus) {
    return `步骤 ${step} 的状态应为 ${expectedStatus}`;
  }

  if (record.data !== undefined && record.data !== null) {
    if (typeof record.data === 'string') {
      try {
        const parsed = JSON.parse(record.data);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '表单数据必须是对象';
      } catch {
        return '表单数据不是合法 JSON';
      }
    } else if (typeof record.data !== 'object' || Array.isArray(record.data)) {
      return '表单数据必须是对象';
    }
  }
  if (record.review_logs !== undefined && !Array.isArray(record.review_logs)) {
    return '审核日志必须是数组';
  }
  return null;
}

async function getUserProfile(jwtUser) {
  const [rows] = await pool.execute(
    'SELECT id, username, name, role, center, dept1, dept2, position, level, status FROM users WHERE id=?',
    [jwtUser.id]
  );
  return rows[0] || jwtUser;
}

async function getTraineeByName(name) {
  if (!name) return null;
  const [rows] = await pool.execute('SELECT * FROM trainees WHERE name=? LIMIT 1', [name]);
  return rows[0] || null;
}

// 所有 records 读取接口复用同一数据范围，避免列表与启动同步返回不同数据。
async function getRecordDataScope(user) {
  if (user.role === 'admin') return null;
  const [userRows] = await pool.execute('SELECT center, dept1, role FROM users WHERE id=?', [user.id]);
  const u = userRows[0];
  if (!u) return { condition: '1=0', params: [] };

  if (u.role === 'manager') {
    if (u.center) {
      return {
        condition:
          '(submitter_name=? OR trainee_name IN (SELECT name FROM trainees WHERE supervisor=?) OR (wf_step IN ("manager","reviewer") AND code IN ("F01","F02","F10") AND (reviewer=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.supervisor"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.manager"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f01Supervisor"))=?)) OR (submitter_center=? AND submitter_dept1=?))',
        params: [user.name, user.name, user.name, user.name, user.name, user.name, u.center, u.dept1],
      };
    }
    return {
      condition:
        '(submitter_name=? OR trainee_name IN (SELECT name FROM trainees WHERE supervisor=?) OR (wf_step IN ("manager","reviewer") AND code IN ("F01","F02","F10") AND (reviewer=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.supervisor"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.manager"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f01Supervisor"))=?)))',
      params: [user.name, user.name, user.name, user.name, user.name, user.name],
    };
  }
  if (u.role === 'trainer') {
    return u.center
      ? { condition: 'submitter_center=?', params: [u.center] }
      : { condition: '1=0', params: [] };
  }
  if (u.role === 'trainee') {
    return { condition: '(submitter_name=? OR trainee_name=?)', params: [user.name, user.name] };
  }
  if (u.role === 'master') {
    return {
      condition:
        '(submitter_name=? OR trainee_name IN (SELECT name FROM trainees WHERE mentor=?) OR (wf_step IN ("master","submitter") AND code IN ("F01","F02","F03","F04","F05","F06","F07") AND (reviewer=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.master"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f01Mentor"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f02Mentor"))=?)))',
      params: [user.name, user.name, user.name, user.name, user.name, user.name],
    };
  }
  if (u.role === 'candidate') return { condition: 'submitter_name=?', params: [user.name] };
  return { condition: '1=0', params: [] };
}

function sameCenter(user, rec, trainee) {
  if (!user.center) return false;
  return rec.submitter_center === user.center || trainee?.center === user.center;
}

function hasTraineeWriteScope(user, trainee) {
  if (!user || !trainee) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'trainer') return !!user.center && trainee.center === user.center;
  if (user.role === 'manager') {
    // 主管既能维护本中心本部门学员，也必须能维护 F01 显式指定自己为 supervisor 的跨中心/跨部门学员。
    // 否则主管审批完成后 /api/trainees 同步会被 403 拦截，页面表现为流程完成但学员数据不同步。
    if (trainee.supervisor === user.name) return true;
    return !!user.center && trainee.center === user.center && trainee.dept1 === user.dept1;
  }
  if (user.role === 'trainee') return trainee.name === user.name;
  if (user.role === 'master') return trainee.mentor === user.name;
  return false;
}

async function hasSessionWriteScope(user, sessionLike) {
  if (!user || !sessionLike) return false;
  if (user.role === 'admin') return true;
  const trainee = await getTraineeByName(sessionLike.trainee_name || sessionLike.traineeName || '');
  if (trainee) return hasTraineeWriteScope(user, trainee);
  if (user.role === 'trainee')
    return (sessionLike.trainee_name || sessionLike.traineeName) === user.name;
  if (user.role === 'master')
    return (sessionLike.master_name || sessionLike.masterName) === user.name;
  // 培训专员：同中心可写
  if (user.role === 'trainer') {
    const trainee2 = await getTraineeByName(sessionLike.trainee_name || sessionLike.traineeName || '');
    if (trainee2 && user.center && trainee2.center === user.center) return true;
  }
  return false;
}

function allowedWorkflowTransition(code, fromStep, toStep, toStatus) {
  const order = WORKFLOW_ORDER[code];
  if (!order || !fromStep) return false;
  if (TERMINAL_STATUSES.has(toStatus || '') && toStep !== 'completed') return false;
  if (toStatus === '已驳回' && toStep === fromStep) return true;
  if (toStep === fromStep) return true; // F02 分周保存等同阶段更新，但不能写终态 status
  // F02 周循环：manager → master（开启下一周），必须允许
  if (code === 'F02' && fromStep === 'manager' && toStep === 'master') return true;
  const idx = order.indexOf(fromStep);
  if (idx < 0) return false;
  const next = order[idx + 1];
  if (next && toStep === next) return true;
  if (!next && toStep === 'completed') return true;
  return false;
}

async function resolveWorkflowReviewer(user, rec, targetStep) {
  const data = parseJsonMaybe(rec.data || {}, {});
  const traineeName = rec.trainee_name || data.trainee || data.name || user.name || '';
  const trainee = await getTraineeByName(traineeName);
  const targetRole = WORKFLOW_STEPS[rec.code]?.[targetStep];
  if (targetRole === 'master') {
    return data.master || data.f01Mentor || data.f02Mentor || data.mentor || trainee?.mentor || '';
  }
  if (targetRole === 'manager') {
    return data.supervisor || data.manager || data.f01Supervisor || trainee?.supervisor || '';
  }
  if (targetRole === 'trainee') return traineeName || '';
  if (targetRole === 'trainer') {
    const center = rec.submitter_center || user.center || trainee?.center || data.orgCenter || '';
    const params = center ? [center, user.name] : [user.name];
    const sql = center
      ? "SELECT name FROM users WHERE role='trainer' AND status='active' AND center=? AND name<>? ORDER BY id LIMIT 1"
      : "SELECT name FROM users WHERE role='trainer' AND status='active' AND name<>? ORDER BY id LIMIT 1";
    const [rows] = await pool.execute(sql, params);
    if (rows.length) return rows[0].name;
    // 没有第二个专员时不回填自己，避免 F12-F14 自审；同中心 trainer 仍可按 dataScope 看到，实际审批由后端再拦截自审。
    return '';
  }
  return '';
}

async function normalizeCreateWorkflowRoute(user, rec) {
  if (!AUTO_ROUTE_ON_CREATE.has(rec.code)) return;
  const order = WORKFLOW_ORDER[rec.code] || [];
  const firstStep = order[0];
  const nextStep = order[1];
  if (!firstStep || !nextStep) return;
  const creatorRole = WORKFLOW_STEPS[rec.code]?.[firstStep];
  if (user.role !== creatorRole) return;
  rec.wf_step = nextStep;
  rec.status = WORKFLOW_STEP_STATUS[rec.code]?.[nextStep] || rec.status || '待审核';
  const reviewer = await resolveWorkflowReviewer(user, rec, nextStep);
  if (reviewer) rec.reviewer = reviewer;
}

async function canOperateWorkflowStep(user, dbRec) {
  const code = dbRec.code;
  const step = dbRec.wf_step;
  // 'completed' 是终态，检查用户是否有权操作最后一步
  if (step === 'completed') {
    const order = WORKFLOW_ORDER[code] || [];
    const lastStep = order[order.length - 1];
    if (!lastStep) return false;
    const expectedRole = WORKFLOW_STEPS[code]?.[lastStep];
    if (!expectedRole) return false;
    if (user.role !== expectedRole) return false;
    // 对最后一步执行相同的人员/分中心检查
    const data = parseJsonMaybe(dbRec.data, {});
    const traineeName = dbRec.trainee_name || data.trainee || data.name || '';
    const trainee = await getTraineeByName(traineeName);
    if (expectedRole === 'trainee') return traineeName === user.name;
    if (expectedRole === 'master') {
      return (
        data.master === user.name ||
        data.f01Mentor === user.name ||
        data.f02Mentor === user.name ||
        trainee?.mentor === user.name
      );
    }
    if (expectedRole === 'manager') {
      return (
        data.supervisor === user.name ||
        data.f01Supervisor === user.name ||
        trainee?.supervisor === user.name
      );
    }
    if (expectedRole === 'trainer') return sameCenter(user, dbRec, trainee);
    return false;
  }
  // F08 的 submitter 是培训专员，不能仅凭同名绕过角色检查。
  if (
    code === 'F08' &&
    step === 'submitter' &&
    user.role === 'trainer' &&
    dbRec.submitter_name === user.name
  ) {
    return true;
  }

  const expectedRole = WORKFLOW_STEPS[code]?.[step];
  if (!expectedRole) return false;

  const data = parseJsonMaybe(dbRec.data, {});
  const traineeName = dbRec.trainee_name || data.trainee || data.name || '';
  const trainee = await getTraineeByName(traineeName);

  // F04 已改为两步审核

  // 第二步检查角色
  if (user.role !== expectedRole) return false;
  if (expectedRole === 'trainee') return traineeName === user.name;
  if (expectedRole === 'master') {
    return (
      data.master === user.name ||
      data.f01Mentor === user.name ||
      data.f02Mentor === user.name ||
      trainee?.mentor === user.name
    );
  }
  if (expectedRole === 'manager') {
    return (
      data.supervisor === user.name ||
      data.f01Supervisor === user.name ||
      trainee?.supervisor === user.name
    );
  }
  if (expectedRole === 'trainer') {
    // 培训/人才发展按分中心管理；本人提交的 F12-F14 也允许自审。
    // P0修复：F12/F13/F14 的 reviewer 步骤禁止提交人自审（submitter!==self）
    if (
      ['F12', 'F13', 'F14'].includes(code) &&
      step !== 'submitter' &&
      dbRec.submitter_name === user.name
    ) {
      return false;
    }
    // 指定审核人可以审批，即使分中心不同（学员可能没有 center 字段）
    if (dbRec.reviewer && dbRec.reviewer === user.name) return true;
    return sameCenter(user, dbRec, trainee);
  }
  return false;
}

// POST 重试只能做幂等确认，不能借“重复记录降级”绕过工作流写权限。
async function canReadExistingRecord(user, dbRec) {
  if (!user || !dbRec) return false;
  if (user.role === 'admin') return true;
  if (dbRec.submitter_name === user.name || dbRec.reviewer === user.name) return true;
  return canOperateWorkflowStep(user, dbRec);
}

async function validateRecordCreate(user, r) {
  if (user.role === 'admin') return null;
  const allowedRoles = FORM_CREATE_ROLES[r.code] || [];
  if (!allowedRoles.includes(user.role)) return `当前角色不可创建 ${r.code}`;
  if (r.submitter_name && r.submitter_name !== user.name) return '提交人必须是当前登录用户';

  const order = WORKFLOW_ORDER[r.code];
  if (order) {
    const firstStep = order[0];
    const nextStep = order[1];
    const creatorRole = WORKFLOW_STEPS[r.code]?.[firstStep];
    // 这些表单的“提交”动作业务上应立即流入下一审批节点，服务端会统一规范化。
    const allowSubmittedToNextStep =
      AUTO_ROUTE_ON_CREATE.has(r.code) && user.role === creatorRole && r.wf_step === nextStep;
    if (r.wf_step && r.wf_step !== firstStep && !allowSubmittedToNextStep) {
      return '新记录工作流步骤非法';
    }
    if (isTerminalState(r.status, r.wf_step)) return '新记录不可直接创建为完成态';
  } else if (r.code !== 'F11' && isTerminalState(r.status, r.wf_step)) {
    return '新记录不可直接创建为完成态';
  }

  if (user.role === 'trainee' && r.trainee_name && r.trainee_name !== user.name)
    return '徒弟只能提交本人记录';
  if (r.code !== 'F11' && (!r.trainee_name || typeof r.trainee_name !== 'string')) {
    return '学员姓名不能为空';
  }
  if (user.role === 'trainee') {
    return r.trainee_name === user.name || r.code === 'F01'
      ? null
      : '徒弟只能提交本人记录';
  }
  if (user.role === 'candidate') {
    return r.code === 'F11' ? null : '候选人只能提交本人认证记录';
  }
  const targetTrainee = await getTraineeByName(r.trainee_name);
  if (!targetTrainee || !hasTraineeWriteScope(user, targetTrainee)) {
    return '无权为该学员创建记录';
  }
  return null;
}

// ═══════════════════════════════════════════════════════
// API 路由
// ═══════════════════════════════════════════════════════

// ── 健康检查 (无需认证) ──
app.get('/api/health', async (req, res) => {
  try {
    await pool.execute('SELECT 1');
    // 公共探活只返回必要信息；连接池、内存和配置状态属于运维诊断数据。
    res.json({ status: 'ok', dbConnected: true });
  } catch (e) {
    console.error('[HEALTH CHECK ERROR]', e.message);
    res.status(503).json({ status: 'error', dbConnected: false });
  }
});

// ── 登录 ──
app.post('/api/auth/login', async (req, res) => {
  const ip = req.ip || req.connection.remoteAddress;
  if (!checkRateLimit(ip)) {
    return res.status(429).json({ error: '登录尝试过于频繁，请稍后再试' });
  }
  await recordAttempt(ip);

  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: '请输入账号和密码' });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT * FROM users WHERE username = ? AND status = "active" LIMIT 1',
      [username]
    );
    if (rows.length === 0) {
      return res.status(401).json({ error: '账号或密码错误' });
    }

    const user = rows[0];
    const { match, needsUpgrade } = await verifyStoredPassword(password, user.password);
    if (!match) {
      return res.status(401).json({ error: '账号或密码错误' });
    }

    // 自动升级 SHA-256 遗留哈希 → bcrypt
    if (needsUpgrade) {
      try {
        const newHash = await bcrypt.hash(password, SALT_ROUNDS);
        await pool.execute('UPDATE users SET password = ? WHERE id = ?', [newHash, user.id]);
      } catch (e) { /* 升级失败不影响登录 */ }
    }

    // 更新最后登录时间
    await pool.execute('UPDATE users SET last_login = NOW() WHERE id = ?', [user.id]);

    const token = signToken({
      id: user.id,
      username: user.username,
      role: user.role,
      name: user.name,
    });
    // BUG-22修复：expiresAt 与 JWT_EXPIRES 保持同步
    const _ms = require('ms');
    const expiresMs = _ms(JWT_EXPIRES) || 24 * 3600 * 1000;
    const expiresAt = Date.now() + expiresMs;

    auditLog({ name: user.name, role: user.role }, 'login', 'user', user.id, null, ip);

    res.json({
      success: true,
      token,
      expiresAt,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        center: user.center,
        dept1: user.dept1,
        dept2: user.dept2,
        position: user.position,
        level: user.level,
        pwdChanged: !!user.pwd_changed,
      },
    });
  } catch (e) {
    // 安全修复 #9: 错误脱敏
    console.error('[LOGIN ERROR]', e.message);
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── Token 刷新 ──
app.post('/api/auth/refresh', authMiddleware, async (req, res) => {
  // 检查用户是否仍为 active
  try {
    const [rows] = await pool.execute('SELECT status FROM users WHERE id=?', [req.user.id]);
    if (rows.length === 0 || rows[0].status !== 'active') {
      return res.status(401).json({ error: '用户已被禁用' });
    }
  } catch {
    /* noop */
  }
  const token = signToken({
    id: req.user.id,
    username: req.user.username,
    role: req.user.role,
    name: req.user.name,
  });
  const _ms = require('ms');
  const expiresMs = _ms(JWT_EXPIRES) || 24 * 3600 * 1000;
  res.json({ token, expiresAt: Date.now() + expiresMs });
});

// ── Token 验证 ──
app.get('/api/auth/verify', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, username, name, role, center, dept1, dept2, position, level, status, pwd_changed AS pwdChanged FROM users WHERE id = ?',
      [req.user.id]
    );
    if (rows.length === 0 || rows[0].status !== 'active') {
      return res.status(401).json({ error: '用户不存在或已禁用' });
    }
    res.json({ user: rows[0] });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 用户管理 (admin only) ──
app.get('/api/users', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  try {
    const [rows] = await pool.execute(
      'SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users ORDER BY role, name'
    );
    rows.forEach((u) => {
      u.lastLogin = u.last_login ? fmtShanghai(u.last_login) : '';
      u.masterId = u.master_id || '';
      u.managerId = u.manager_id || '';
    });
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.post('/api/users', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  const VALID_ROLES = ['admin', 'trainee', 'master', 'manager', 'trainer', 'candidate'];
  const {
    id,
    username,
    name,
    role,
    team,
    status,
    center,
    dept1,
    dept2,
    position,
    level,
    password,
  } = req.body;
  // BUG-05修复：必填字段校验
  if (!username || !username.trim()) return res.status(400).json({ error: '账号不能为空' });
  if (!name || !name.trim()) return res.status(400).json({ error: '姓名不能为空' });
  if (!VALID_ROLES.includes(role)) return res.status(400).json({ error: '无效的角色类型' });
  if (
    typeof password !== 'string' ||
    password.length < 6 ||
    Buffer.byteLength(password, 'utf8') > 72 ||
    password === '123456'
  ) {
    return res.status(400).json({ error: '密码必须为6-72字节且不能使用默认密码' });
  }
  if (/^(sha256:|\$2[aby]\$\d{2}\$)/.test(password)) {
    return res.status(400).json({ error: '请提供明文密码，服务端会统一使用 bcrypt 加密' });
  }
  // BUG-4修复：id 为空时自动生成
  const userId = id || 'u_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  try {
    const hash = await bcrypt.hash(password, SALT_ROUNDS);
    await pool.execute(
      'INSERT INTO users (id, username, password, name, role, team, status, center, dept1, dept2, position, level, pwd_changed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)',
      safeParams([
        userId,
        username.trim(),
        hash,
        sanitizeText(name.trim()),
        role,
        sanitizeText(team || ''),
        status || 'active',
        sanitizeText(center || ''),
        sanitizeText(dept1 || ''),
        sanitizeText(dept2 || ''),
        sanitizeText(position || ''),
        level || '',
      ])
    );
    auditLog(req.user, 'create', 'user', userId, { name, role }, req.ip);
    res.json({ success: true, id: userId });
  } catch (e) {
    const { password: _redactedPassword, ...safeBody } = req.body || {};
    console.error('[CREATE USER ERROR]', e.code, e.message, JSON.stringify(safeBody));
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: '账号已存在' });
    res.status(500).json({ error: '创建失败，请检查输入信息' });
  }
});

app.put('/api/users/:id', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  const VALID_ROLES = ['admin', 'trainee', 'master', 'manager', 'trainer', 'candidate'];
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (b.role !== undefined && b.role !== null && !VALID_ROLES.includes(b.role))
    return res.status(400).json({ error: '无效的角色类型' });
  if (b.status !== undefined && b.status !== null && !['active', 'disabled'].includes(b.status))
    return res.status(400).json({ error: '无效的用户状态' });
  if (b.name !== undefined && b.name !== null && (typeof b.name !== 'string' || !b.name.trim()))
    return res.status(400).json({ error: '姓名不能为空' });
  try {
    const [existing] = await pool.execute('SELECT * FROM users WHERE id=?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: '用户不存在' });
    const cur = existing[0];
    await pool.execute(
      'UPDATE users SET name=?, role=?, team=?, status=?, center=?, dept1=?, dept2=?, position=?, level=?, master_id=?, manager_id=? WHERE id=?',
      safeParams([
        b.name !== undefined ? sanitizeText(String(b.name).trim()) : cur.name,
        b.role ?? cur.role,
        b.team !== undefined ? sanitizeText(String(b.team ?? '')) : cur.team,
        b.status ?? cur.status,
        b.center !== undefined ? sanitizeText(String(b.center ?? '')) : cur.center,
        b.dept1 !== undefined ? sanitizeText(String(b.dept1 ?? '')) : cur.dept1,
        b.dept2 !== undefined ? sanitizeText(String(b.dept2 ?? '')) : cur.dept2,
        b.position !== undefined ? sanitizeText(String(b.position ?? '')) : cur.position,
        b.level !== undefined ? sanitizeText(String(b.level ?? '')) : cur.level,
        b.master_id !== undefined ? String(b.master_id ?? '') : cur.master_id || '',
        b.manager_id !== undefined ? String(b.manager_id ?? '') : cur.manager_id || '',
        req.params.id,
      ])
    );
    auditLog(req.user, 'update', 'user', req.params.id, { name: b.name, role: b.role }, req.ip);
    res.json({ success: true });
  } catch (e) {
    console.error('[UPDATE USER ERROR]', e.code, e.message);
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 密码修改（用户自己改密码）──
app.put('/api/users/:id/password', authMiddleware, async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (
    typeof newPassword !== 'string' ||
    newPassword.length < 6 ||
    Buffer.byteLength(newPassword, 'utf8') > 72 ||
    newPassword === '123456'
  ) {
    return res.status(400).json({ error: '新密码必须为6-72字节且不能使用默认密码' });
  }
  // 只能改自己的密码（admin 可改任何人）
  if (req.user.role !== 'admin' && req.user.id !== req.params.id) {
    return res.status(403).json({ error: '只能修改自己的密码' });
  }
  let wasFirstLogin = false;
  try {
    // 非 admin 需要验证旧密码
    if (req.user.role !== 'admin') {
      const [rows] = await pool.execute('SELECT password, pwd_changed FROM users WHERE id=?', [
        req.params.id,
      ]);
      if (rows.length === 0) return res.status(404).json({ error: '用户不存在' });
      // P1修复：服务端用 pwd_changed 字段判断是否首次登录，不信任客户端 firstLogin 参数
      wasFirstLogin = !rows[0].pwd_changed;
      // 首次登录已经通过当前密码完成认证；无需再让用户重复输入临时密码。
      // 后续改密必须校验旧密码。
      if (!wasFirstLogin) {
        const { match } = await verifyStoredPassword(oldPassword || '', rows[0].password);
        if (!match) return res.status(401).json({ error: '旧密码错误' });
      }
    }
    const hash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    await pool.execute('UPDATE users SET password=?, pwd_changed=TRUE WHERE id=?', [
      hash,
      req.params.id,
    ]);
    auditLog(
      req.user,
      wasFirstLogin ? 'first_password_change' : 'password_change',
      'user',
      req.params.id,
      null,
      req.ip
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.delete('/api/users/:id', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  try {
    await pool.execute("UPDATE users SET status='disabled' WHERE id=?", [req.params.id]);
    auditLog(req.user, 'delete', 'user', req.params.id, null, req.ip);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 学员管理 ──
app.get('/api/trainees', authMiddleware, async (req, res) => {
  try {
    let sql = 'SELECT * FROM trainees';
    const params = [];
    // dataScope 过滤
    if (req.user.role === 'trainee') {
      sql += ' WHERE name=?';
      params.push(req.user.name);
    } else if (req.user.role === 'master') {
      sql += ' WHERE name=? OR mentor=?';
      params.push(req.user.name, req.user.name);
    } else if (req.user.role === 'manager') {
      const [userRow] = await pool.execute('SELECT center, dept1 FROM users WHERE id=?', [
        req.user.id,
      ]);
      if (userRow.length > 0 && userRow[0].center) {
        // BUGFIX: 主管必须能查看 F01 显式指定自己为 supervisor 的跨部门学员
        sql += ' WHERE (center=? AND dept1=?) OR supervisor=?';
        params.push(userRow[0].center, userRow[0].dept1, req.user.name);
      } else {
        sql += ' WHERE 1=0';
      }
    } else if (req.user.role === 'trainer') {
      const [userRow] = await pool.execute('SELECT center FROM users WHERE id=?', [req.user.id]);
      if (userRow.length > 0 && userRow[0].center) {
        sql += ' WHERE center=?';
        params.push(userRow[0].center);
      } else {
        sql += ' WHERE 1=0';
      }
    } else if (req.user.role === 'candidate') {
      // 候选人只看与自己相关的学员（作为师傅或主管）
      sql += ' WHERE mentor=? OR supervisor=?';
      params.push(req.user.name, req.user.name);
    } else if (req.user.role !== 'admin') {
      // 未知角色: 拒绝访问
      sql += ' WHERE 1=0';
    }
    sql += ' ORDER BY created_at DESC';
    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 自动为带教学员创建登录账号 ─────────────────────────────
// 创建带教对象时，如果 users 表中没有对应的 trainee 账号，自动生成
async function ensureTraineeUser(traineeName, traineeId, center, dept1, dept2, position) {
  if (!traineeName) return;
  try {
    const [existing] = await pool.execute(
      "SELECT id FROM users WHERE name=? AND role='trainee' AND status='active' LIMIT 1",
      [traineeName]
    );
    if (existing.length > 0) return; // 已有账号，跳过
    const userId = traineeId || 'tu_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const username = userId; // 用 trainee ID 作为登录账号
    // 自动创建的账号不使用任何共享默认密码；管理员需通过用户管理为其设置临时密码。
    const temporaryPassword = crypto.randomBytes(24).toString('base64url');
    const temporaryHash = await bcrypt.hash(temporaryPassword, SALT_ROUNDS);
    await pool.execute(
      'INSERT INTO users (id, username, password, name, role, team, status, center, dept1, dept2, position, level, pwd_changed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,FALSE)',
      safeParams([userId, username, temporaryHash, sanitizeText(traineeName), 'trainee', '', 'active',
        sanitizeText(center || ''), sanitizeText(dept1 || ''), sanitizeText(dept2 || ''), sanitizeText(position || ''), ''])
    );
    console.log(`[auto] 已为学员「${traineeName}」自动创建登录账号 (id=${userId}，首次登录需改密)`);
  } catch (e) {
    // 账号创建失败不阻塞学员创建（如 username 重名等）
    console.warn(`[auto] 为学员「${traineeName}」创建账号失败:`, e.message);
  }
}

app.post('/api/trainees', authMiddleware, async (req, res) => {
  const t = req.body;
  if (!t || typeof t !== 'object' || Array.isArray(t)) {
    return res.status(400).json({ error: '学员数据无效' });
  }
  if (!['admin', 'manager', 'trainer', 'master'].includes(req.user.role)) {
    return res.status(403).json({ error: '权限不足' });
  }
  if (!t.name) return res.status(400).json({ error: '学员姓名不能为空' });
  if (t.status !== undefined && !['在训', '已出师', '已离职'].includes(t.status)) {
    return res.status(400).json({ error: '无效的学员状态' });
  }
  if (
    t.score !== undefined &&
    (!Number.isFinite(Number(t.score)) || Number(t.score) < 0 || Number(t.score) > 100)
  ) {
    return res.status(400).json({ error: '学员评分必须在0-100之间' });
  }
  // P1修复：ID格式校验，防止XSS注入
  if (!t.id || !DOCID_REGEX.test(t.id)) return res.status(400).json({ error: '无效的ID格式' });
  try {
    const user = await getUserProfile(req.user);
    if (!hasTraineeWriteScope(user, t)) {
      return res.status(403).json({ error: '无权写入该学员数据' });
    }
    const explicitManagedTrainee = user.role === 'manager' && t.supervisor === user.name;
    if (user.role !== 'admin' && !explicitManagedTrainee) {
      t.center = user.center || t.center || '';
      if (user.role === 'manager') t.dept1 = user.dept1 || t.dept1 || '';
    }
    const [existingRows] = await pool.execute(
      'SELECT score, status, week, f01_signed FROM trainees WHERE id=?',
      [t.id]
    );
    const existingTrainee = existingRows[0];
    if (t.status !== undefined && !['在训', '已出师', '已离职'].includes(t.status)) {
      return res.status(400).json({ error: '无效的学员状态' });
    }
    if (user.role !== 'admin') {
      // 出师、评分、周次和 F01 签署状态只能由服务端工作流产生，不能由普通角色同步包伪造。
      t.score = existingTrainee?.score ?? 0;
      t.status = existingTrainee?.status || '在训';
      t.week = existingTrainee?.week || 1;
      t.f01_signed = existingTrainee?.f01_signed ?? false;
    }
    await pool.execute(
      'INSERT INTO trainees (id, name, team, mentor, supervisor, join_date, score, status, week, center, dept1, dept2, position, level, f01_signed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name), team=VALUES(team), mentor=VALUES(mentor), supervisor=VALUES(supervisor), join_date=VALUES(join_date), score=VALUES(score), status=VALUES(status), week=VALUES(week), center=VALUES(center), dept1=VALUES(dept1), dept2=VALUES(dept2), position=VALUES(position), level=VALUES(level), f01_signed=VALUES(f01_signed)',
      [
        t.id,
        t.name,
        t.team || '',
        t.mentor || '',
        t.supervisor || '',
        (t.join_date || '').slice(0, 10) || null,
        t.score || 0,
        t.status || '在训',
        t.week || 1,
        t.center || '',
        t.dept1 || '',
        t.dept2 || '',
        t.position || '',
        t.level || '',
        t.f01_signed || false,
      ]
    );
    auditLog(req.user, 'create_or_update', 'trainee', t.id, { name: t.name }, req.ip);
    // 自动为学员创建登录账号（如尚未存在）
    ensureTraineeUser(t.name, t.id, t.center, t.dept1, t.dept2, t.position);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.put('/api/trainees/:id', authMiddleware, async (req, res) => {
  if (!['admin', 'manager', 'trainer', 'master'].includes(req.user.role)) {
    return res.status(403).json({ error: '权限不足' });
  }
  const t = req.body;
  if (!t || typeof t !== 'object' || Array.isArray(t)) {
    return res.status(400).json({ error: '学员数据无效' });
  }
  if (t.status !== undefined && !['在训', '已出师', '已离职'].includes(t.status)) {
    return res.status(400).json({ error: '无效的学员状态' });
  }
  if (
    t.score !== undefined &&
    (!Number.isFinite(Number(t.score)) || Number(t.score) < 0 || Number(t.score) > 100)
  ) {
    return res.status(400).json({ error: '学员评分必须在0-100之间' });
  }
  try {
    const [existing] = await pool.execute('SELECT * FROM trainees WHERE id=?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: '学员不存在' });
    const cur = existing[0];
    const user = await getUserProfile(req.user);
    if (!hasTraineeWriteScope(user, cur)) {
      return res.status(403).json({ error: '无权写入该学员数据' });
    }
    if (user.role !== 'admin') {
      t.center = cur.center;
      t.dept1 = cur.dept1;
      t.dept2 = cur.dept2;
      t.score = cur.score;
      t.status = cur.status;
      t.week = cur.week;
      t.f01_signed = cur.f01_signed;
    }
    await pool.execute(
      'UPDATE trainees SET name=?, team=?, mentor=?, supervisor=?, join_date=?, score=?, status=?, week=?, center=?, dept1=?, dept2=?, position=?, level=?, f01_signed=? WHERE id=?',
      [
        t.name || cur.name,
        t.team || cur.team,
        t.mentor || cur.mentor,
        t.supervisor || cur.supervisor,
        (() => { const jd = t.join_date || cur.join_date; if (!jd) return null; return fmtShanghai(jd, 10) || String(jd).slice(0, 10); })(),
        t.score ?? cur.score,
        t.status || cur.status,
        t.week ?? cur.week,
        t.center || cur.center,
        t.dept1 || cur.dept1,
        t.dept2 || cur.dept2,
        t.position || cur.position,
        t.level || cur.level,
        t.f01_signed ?? cur.f01_signed,
        req.params.id,
      ]
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});
app.delete('/api/trainees/:id', authMiddleware, async (req, res) => {
  if (!['admin', 'manager', 'trainer', 'master'].includes(req.user.role)) {
    return res.status(403).json({ error: '权限不足' });
  }
  try {
    const [existing] = await pool.execute('SELECT * FROM trainees WHERE id=?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: '学员不存在' });
    const user = await getUserProfile(req.user);
    if (!hasTraineeWriteScope(user, existing[0])) {
      return res.status(403).json({ error: '无权删除该学员' });
    }
    await pool.execute('DELETE FROM trainees WHERE id=?', [req.params.id]);
    auditLog(req.user, 'delete', 'trainee', req.params.id, { name: existing[0].name }, req.ip);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});
app.get('/api/records', authMiddleware, async (req, res) => {
  try {
    let sql = 'SELECT * FROM records';
    const params = [];
    const conditions = [];

    // dataScope 过滤：列表与 /api/db 复用同一个服务端规则。
    const recordScope = await getRecordDataScope(req.user);
    if (recordScope) {
      conditions.push(recordScope.condition);
      params.push(...recordScope.params);
    }

    // 可选筛选
    if (req.query.code) {
      conditions.push('code=?');
      params.push(req.query.code);
    }
    if (req.query.status) {
      conditions.push('status=?');
      params.push(req.query.status);
    }
    if (req.query.trainee_name) {
      conditions.push('trainee_name=?');
      params.push(req.query.trainee_name);
    }

    if (conditions.length > 0) sql += ' WHERE ' + conditions.join(' AND ');
    sql += ' ORDER BY submit_time DESC';

    const [rows] = await pool.execute(sql, params);
    // 解析 JSON 字段 + 字段名映射(snake_case → camelCase)
    rows.forEach((r) => {
      if (typeof r.data === 'string')
        try {
          r.data = JSON.parse(r.data);
        } catch {
          /* noop */
        }
      if (typeof r.review_logs === 'string')
        try {
          r.review_logs = JSON.parse(r.review_logs);
        } catch {
          /* noop */
        }
      // 字段名映射
      r.wfStep = r.wf_step;
      r.mentorName = r.mentor_name;
      r.formDate = r.form_date ? fmtShanghai(r.form_date, 10) : '';
      r.wfRejectStep = r.wf_reject_step;
      r.traineeName = r.trainee_name;
      r.traineeId = r.trainee_id;
      r.sessionId = r.session_id;
      r.submitTime = r.submit_time ? fmtShanghai(r.submit_time) : "";
      r.reviewTime = r.review_time ? fmtShanghai(r.review_time) : "";
      r.reviewComment = r.review_comment;
    });
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.post('/api/records', authMiddleware, async (req, res) => {
  // 权限校验：仅允许指定角色创建记录
  if (!['admin', 'manager', 'trainer', 'trainee', 'master', 'candidate'].includes(req.user.role)) {
    return res.status(403).json({ error: '权限不足' });
  }
  const r = req.body;
  if (!r || typeof r !== 'object' || Array.isArray(r)) {
    return res.status(400).json({ error: '请求数据无效' });
  }
  // P1修复：ID格式校验，防止XSS注入
  if (!r.id || !DOCID_REGEX.test(r.id)) return res.status(400).json({ error: '无效的ID格式' });
  if (!r.code || !VALID_CODES.includes(r.code)) {
    return res.status(400).json({ error: '无效的表单代码' });
  }
  try {
    const user = await getUserProfile(req.user);
    // 重复检查优先于工作流校验：前端缓存可能持有旧 wf_step 重试 POST，服务端只做幂等确认。
    const [dupCheck] = await pool.execute('SELECT * FROM records WHERE id=? LIMIT 1', [r.id]);
    if (dupCheck.length > 0) {
      const dbRec = dupCheck[0];
      if (dbRec.code !== r.code || !(await canReadExistingRecord(user, dbRec))) {
        return res.status(409).json({ error: '记录已存在，请使用更新接口' });
      }
      console.log(`[DOWNGRADE] POST→EXISTING ${r.code} id=${r.id} (wf=${dbRec.wf_step}, status=${dbRec.status})`);
      return res.json({ success: true, id: r.id, wf_step: dbRec.wf_step, status: dbRec.status, reviewer: dbRec.reviewer || '' });
    }
    const createError = await validateRecordCreate(user, r);
    if (createError) return res.status(403).json({ error: createError });
    // 非 admin 的提交人/组织字段由服务端写入，避免客户端伪造角色归属污染数据。
    if (user.role !== 'admin') {
      r.submitter_name = user.name;
      r.submitter_center = user.center || '';
      r.submitter_dept1 = user.dept1 || '';
      r.submitter_dept2 = user.dept2 || '';
      r.submitter_position = user.position || '';
      r.submitter_level = user.level || '';
      if (user.role === 'trainee' && ['F01', 'F04', 'F06', 'F07', 'F09'].includes(r.code)) {
        r.trainee_name = user.name;
      }
      if (user.role === 'candidate' && r.code === 'F11') {
        r.trainee_name = user.name;
      }
    }
    // F01 徒弟首次提交必须在服务端一次性归到所选师傅名下。
    // 前端历史路径会先 POST trainee 步骤、再 PUT 推进到 master；第二步可能被权限校验拒绝，导致师傅端看不到。
    if (r.code === 'F01' && user.role === 'trainee') {
      const data = parseJsonMaybe(r.data || {}, {});
      r.data = data;
      const selectedMaster = data.master || data.f01Mentor || data.mentor || '';
      const selectedSupervisor = data.supervisor || data.manager || data.f01Supervisor || '';
      r.trainee_name = user.name;
      r.wf_step = 'master';
      r.status = '待师傅审批';
      if (selectedMaster) r.reviewer = selectedMaster;
      if (!r.session_id) {
        const [sessRows] = await pool.execute(
          "SELECT id FROM sessions WHERE trainee_name=? AND status='active' ORDER BY created_at DESC LIMIT 1",
          [user.name]
        );
        if (sessRows.length) {
          r.session_id = sessRows[0].id;
          await pool.execute(
            'UPDATE sessions SET master_name=?, start_date=COALESCE(?, start_date), unlocked=COALESCE(unlocked, ?), cycle_counts=COALESCE(cycle_counts, ?) WHERE id=?',
            [
              selectedMaster,
              (data.startDate || data.joindate || '').slice(0, 10) || null,
              JSON.stringify(['F01']),
              JSON.stringify({ F03: 0, F04: 0, F05: 0, F06: 0, F07: 0 }),
              r.session_id,
            ]
          );
        } else {
          r.session_id = ('s_' + r.id).slice(0, 30);
          await pool.execute(
            'INSERT INTO sessions (id, trainee_name, master_name, start_date, status, unlocked, cycle_counts) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE master_name=VALUES(master_name), start_date=VALUES(start_date), status=VALUES(status), unlocked=VALUES(unlocked), cycle_counts=VALUES(cycle_counts)',
            safeParams([
              r.session_id,
              user.name,
              selectedMaster,
              (data.startDate || data.joindate || '').slice(0, 10) || null,
              'active',
              JSON.stringify(['F01']),
              JSON.stringify({ F03: 0, F04: 0, F05: 0, F06: 0, F07: 0 }),
            ])
          );
        }
      }
      // 新建角色还没有 trainees 绑定时，先建立“学员→师傅/主管”关系，保证 dataScope 和后续表单可见性一致。
      await pool.execute(
        'INSERT INTO trainees (id, name, mentor, supervisor, join_date, status, week, center, dept1, dept2, position, level) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE mentor=VALUES(mentor), supervisor=VALUES(supervisor), join_date=COALESCE(VALUES(join_date), join_date), status=VALUES(status), center=VALUES(center), dept1=VALUES(dept1), dept2=VALUES(dept2), position=VALUES(position), level=VALUES(level)',
        safeParams([
          't_' + user.id,
          user.name,
          selectedMaster,
          selectedSupervisor,
          (data.startDate || data.joindate || '').slice(0, 10) || null,
          '在训',
          1,
          user.center || data.orgCenter || '',
          user.dept1 || data.orgDept1 || '',
          user.dept2 || data.orgDept2 || '',
          user.position || data.orgPosition || '',
          user.level || data.orgLevel || '',
        ])
      );
    }
    // 自动初始化 wf_step：前端可能不传或使用 camelCase (wfStep)
    if (!r.wf_step && !r.wfStep && WORKFLOW_ORDER[r.code]) {
      r.wf_step = WORKFLOW_ORDER[r.code][0] || '';
    }
    if (r.wfStep && !r.wf_step) r.wf_step = r.wfStep;
    // 服务端统一路由：提交动作创建的记录必须直接进入下一审批人可见的步骤，不能依赖前端二次 PUT。
    await normalizeCreateWorkflowRoute(user, r);
    // 单步工作流自动完成：如果 WORKFLOW_ORDER 只有一步，创建即完成
    const wfOrder = WORKFLOW_ORDER[r.code];
    if (wfOrder && wfOrder.length === 1 && r.wf_step === wfOrder[0]) {
      r.wf_step = 'completed';
      if (!r.status || r.status === '待审核') r.status = '已完成';
    }
    const af = extractAnalysisFields(r.code, r.data || {});
    // ── F02 去重：同一学员只能有一条未完成的 F02 记录 ──
    if (r.code === 'F02' && r.trainee_name) {
      const [dupRows] = await pool.execute(
        "SELECT id FROM records WHERE code='F02' AND trainee_name=? AND wf_step != 'completed' AND status NOT IN ('已完成','已审核','已驳回') LIMIT 1",
        [r.trainee_name]
      );
      if (dupRows.length > 0) {
        return res.status(409).json({ error: '该学员已有一条进行中的F02评分表，请勿重复提交', existingId: dupRows[0].id });
      }
    }
    await pool.execute(
      `INSERT INTO records (id, code, name, trainee_id, trainee_name, submitter_name, submitter_center, submitter_dept1, submitter_dept2, submitter_position, submitter_level, session_id, status, data, wf_step, wf_reject_step, reviewer, review_time, review_comment, review_logs, submit_time, score, grade, mentor_name, form_date)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      safeParams([
        r.id,
        r.code,
        r.name || '',
        r.trainee_id || '',
        r.trainee_name || '',
        r.submitter_name || '',
        r.submitter_center || '',
        r.submitter_dept1 || '',
        r.submitter_dept2 || '',
        r.submitter_position || '',
        r.submitter_level || '',
        r.session_id || '',
        r.status || '待审核',
        JSON.stringify(r.data || {}),
        r.wf_step || '',
        r.wf_reject_step || '',
        r.reviewer || '',
        r.review_time ? r.review_time.replace('T', ' ').slice(0, 19) : null,
        r.review_comment || '',
        JSON.stringify(r.review_logs || []),
        (r.submit_time || nowShanghai()).replace('T', ' ').slice(0, 19),
        af.score,
        af.grade,
        af.mentor_name,
        af.form_date,
      ])
    );
    // 单步工作流自动完成：触发解锁链 + 循环计数
    if (r.wf_step === 'completed') {
      const UNLOCK_MAP = { F01: ['F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10'] };
      const unlocks = UNLOCK_MAP[r.code];
      if (unlocks && r.session_id) {
        const [sessRows] = await pool.execute('SELECT unlocked FROM sessions WHERE id=?', [
          r.session_id,
        ]);
        if (sessRows.length) {
          let existing = [];
          try {
            existing = JSON.parse(sessRows[0].unlocked || '[]');
          } catch {
            /* noop */
          }
          const merged = [...new Set([...existing, ...unlocks])];
          await pool.execute('UPDATE sessions SET unlocked=? WHERE id=?', [
            JSON.stringify(merged),
            r.session_id,
          ]);
        }
      }
      if (['F03', 'F04', 'F05', 'F06', 'F07'].includes(r.code) && r.session_id && (r.wf_step === 'completed' || r.status === '已完成')) {
        const [sessRows] = await pool.execute('SELECT cycle_counts FROM sessions WHERE id=?', [
          r.session_id,
        ]);
        if (sessRows.length) {
          let counts = {};
          try {
            counts = JSON.parse(sessRows[0].cycle_counts || '{}');
          } catch {
            /* noop */
          }
          counts[r.code] = Math.max(0, parseInt(counts[r.code] || 0, 10) || 0) + 1;
          await pool.execute('UPDATE sessions SET cycle_counts=? WHERE id=?', [
            JSON.stringify(counts),
            r.session_id,
          ]);
        }
      }
    }
    auditLog(req.user, 'create', 'record', r.id, { code: r.code, trainee: r.trainee_name }, req.ip);
    // 返回服务端最终的 wf_step/status，让前端同步（服务端可能已自动路由到下一步或标记完成）
    res.json({ success: true, id: r.id, wf_step: r.wf_step, status: r.status, reviewer: r.reviewer || '' });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') {
      // 记录已存在（可能服务端之前自动路由后前端缓存了旧 wf_step 重试 POST）→ 降级为更新
      try {
        const user = await getUserProfile(req.user);
        const [existing] = await pool.execute('SELECT * FROM records WHERE id=?', [r.id]);
        if (existing.length > 0) {
          const dbRec = existing[0];
          if (dbRec.code !== r.code || !(await canReadExistingRecord(user, dbRec))) {
            return res.status(409).json({ error: '记录已存在，请使用更新接口' });
          }
          console.log(`[DOWNGRADE] POST→UPDATE ${r.code} id=${r.id} (record already exists, wf=${dbRec.wf_step})`);
          return res.json({ success: true, id: r.id, wf_step: dbRec.wf_step, status: dbRec.status, reviewer: dbRec.reviewer || '' });
        }
      } catch (e2) {
        console.error('[DOWNGRADE ERROR]', e2.message);
      }
      return res.status(409).json({ error: '记录已存在，请使用更新接口' });
    }
    console.error('[RECORDS POST ERROR]', e.message, e.code);
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.put('/api/records/:id', authMiddleware, async (req, res) => {
  const r = req.body;
  if (!r || typeof r !== 'object' || Array.isArray(r)) {
    return res.status(400).json({ error: '请求数据无效' });
  }
  try {
    // 权限校验: 检查记录是否存在且当前用户有权操作
    const [existing] = await pool.execute('SELECT * FROM records WHERE id=?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: '记录不存在' });
    const dbRec = existing[0];
    {
      const user = await getUserProfile(req.user);
      const wfSteps = WORKFLOW_STEPS[dbRec.code];
      if (wfSteps && dbRec.wf_step && dbRec.wf_step !== 'completed') {
        // 审批操作自动推进工作流步骤
        if (r.action === 'approve' && !r.wf_step) {
          const order = WORKFLOW_ORDER[dbRec.code] || [];
          const idx = order.indexOf(dbRec.wf_step);
          const nextStep = idx >= 0 ? order[idx + 1] : null;
          r.wf_step = nextStep || 'completed';
          r.status = nextStep
            ? WORKFLOW_STEP_STATUS[dbRec.code]?.[r.wf_step] || '待审核'
            : '已完成';
        }
        // 驳回时保持当前 wf_step 不变（前端可能不传 wf_step）
        if (r.action === 'reject' && !r.wf_step) {
          r.wf_step = dbRec.wf_step;
        }
        // 审批/驳回时记录审核时间
        if ((r.action === 'approve' || r.action === 'reject') && !r.review_time) {
          r.review_time = nowShanghai();
        }
        // 工作流中：检查用户是否有权操作“当前步骤”，而不是目标步骤。
        // 例如 F01 master→manager 时，师傅操作当前 master 步；若按目标 manager 校验会误拒绝。
        const targetStep = r.wf_step || dbRec.wf_step;
        if (r.action === 'approve') {
          r.status =
            targetStep === 'completed'
              ? '已完成'
              : WORKFLOW_STEP_STATUS[dbRec.code]?.[targetStep] || dbRec.status || '待审核';
        } else if (r.action === 'reject') {
          r.status = '已驳回';
          r.wf_reject_step = dbRec.wf_step;
        } else if (targetStep !== 'completed') {
          // 工作流中的普通保存也必须使用该步骤的规范状态，客户端不能伪造下一节点。
          r.status = WORKFLOW_STEP_STATUS[dbRec.code]?.[targetStep] || dbRec.status || '待审核';
        }
        const isWorkflowApprover = await canOperateWorkflowStep(user, dbRec);
        const validTransition = allowedWorkflowTransition(
          dbRec.code,
          dbRec.wf_step,
          targetStep,
          r.status || ''
        );
        if (
          (!isWorkflowApprover && req.user.role !== 'admin') ||
          !validTransition ||
          (r.code && r.code !== dbRec.code)
        ) {
          return res.status(403).json({ error: '无权操作此记录' });
        }
        if (targetStep && targetStep !== 'completed' && targetStep !== dbRec.wf_step) {
          const routedReviewer = await resolveWorkflowReviewer(
            user,
            { ...dbRec, ...r, code: dbRec.code, wf_step: targetStep },
            targetStep
          );
          if (routedReviewer) r.reviewer = routedReviewer;
        }
        if (r.action === 'approve' || r.action === 'reject') {
          r.reviewer = r.reviewer || dbRec.reviewer || '';
        }
      } else {
        // 完成态不再走常规工作流。仅管理员可通过显式、更正原因必填的模式修正表单数据；
        // 审批结果、步骤、审核人和审核轨迹始终从原记录继承，避免借更正篡改审批历史。
        const isCompleted =
          dbRec.wf_step === 'completed' ||
          dbRec.status === '已完成' ||
          dbRec.status === '已审核';
        if (isCompleted) {
          if (req.user.role !== 'admin' || r.action !== 'admin_correct') {
            return res.status(403).json({ error: '该记录已完成，仅管理员可使用更正操作修改表单数据' });
          }
          if (typeof r.reason !== 'string' || !r.reason.trim()) {
            return res.status(400).json({ error: '管理员更正必须填写原因' });
          }
          if (r.code && r.code !== dbRec.code) {
            return res.status(400).json({ error: '管理员更正不能改变表单编号' });
          }
          r.code = dbRec.code;
          r.status = dbRec.status;
          r.wf_step = dbRec.wf_step;
          r.wf_reject_step = dbRec.wf_reject_step;
          r.reviewer = dbRec.reviewer;
          r.review_time = dbRec.review_time;
          r.review_comment = dbRec.review_comment;
          r.review_logs = parseJsonMaybe(dbRec.review_logs, []);
        } else {
          // 非工作流记录：只能更新自己提交的
          const isSubmitter = dbRec.submitter_name === req.user.name;
          if (!isSubmitter && req.user.role !== 'admin') {
            return res.status(403).json({ error: '无权操作此记录' });
          }
        }
      }
    }
    r.status = r.status ?? dbRec.status ?? '待审核';
    r.wf_step = r.wf_step ?? dbRec.wf_step ?? '';
    r.wf_reject_step = r.wf_reject_step ?? dbRec.wf_reject_step ?? '';
    // 审核轨迹由服务端追加，客户端不能替换、伪造或删除历史记录。
    const reviewLogsValue = parseJsonMaybe(dbRec.review_logs, []);
    const serverReviewLogs = Array.isArray(reviewLogsValue) ? reviewLogsValue : [];
    r.review_logs = serverReviewLogs;
    if (r.action === 'approve' || r.action === 'reject') {
      r.review_logs = [
        ...serverReviewLogs,
        {
          action: r.action,
          fromStep: dbRec.wf_step || '',
          toStep: r.wf_step || '',
          status: r.status,
          reviewer: req.user.name,
          reviewerRole: req.user.role,
          comment: typeof r.review_comment === 'string' ? r.review_comment.slice(0, 2000) : '',
          time: nowShanghai(),
        },
      ];
    }
    // 合并数据：审批操作不发送 data 时保留原始数据
    const existingData = parseJsonMaybe(dbRec.data, {});
    if (!r.data || (typeof r.data === 'object' && Object.keys(r.data).length === 0)) {
      r.data = existingData;
    }
    if (dbRec.code === 'F02' && dbRec.wf_step === 'manager' && r.wf_step === 'master') {
      const incomingData = r.data && typeof r.data === 'object' ? r.data : {};
      const currentWeek = Math.max(
        Number(existingData.f02Week || 0) || 0,
        Number(incomingData.f02Week || 0) || 0,
        1
      );
      if (currentWeek >= 4) {
        return res.status(409).json({ error: 'F02 已完成4周评分，不能重新开启评分循环' });
      }
      r.data = { ...existingData, ...incomingData, f02Week: currentWeek + 1 };
    }
    const af = extractAnalysisFields(r.code || dbRec.code, r.data || {});
    // P0修复：主记录更新 + 工作流副作用用事务包裹，防止崩溃致数据不一致
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      // 权限校验与写入之间锁定同一行，避免两个审核请求同时通过并覆盖工作流结果。
      const [lockedRows] = await conn.execute('SELECT * FROM records WHERE id=? FOR UPDATE', [
        req.params.id,
      ]);
      if (
        lockedRows.length === 0 ||
        lockedRows[0].wf_step !== dbRec.wf_step ||
        lockedRows[0].status !== dbRec.status
      ) {
        await conn.rollback();
        return res.status(409).json({ error: '记录已被其他操作更新，请刷新后重试' });
      }
      await conn.execute(
        `UPDATE records SET status=?, data=?, wf_step=?, wf_reject_step=?, reviewer=?, review_time=?, review_comment=?, review_logs=?, score=?, grade=?, mentor_name=?, form_date=?, session_id=IFNULL(NULLIF(?,''),session_id) WHERE id=?`,
        safeParams([
          r.status,
          JSON.stringify(r.data || {}),
          r.wf_step || '',
          r.wf_reject_step || '',
          r.reviewer || '',
          r.review_time
            ? (r.review_time instanceof Date
                ? fmtShanghai(r.review_time)
                : String(r.review_time).replace('T', ' ').slice(0, 19))
            : null,
          r.review_comment || '',
          JSON.stringify(r.review_logs || []),
          af.score,
          af.grade,
          af.mentor_name,
          af.form_date,
          r.session_id || '',
          req.params.id,
        ])
      );

      // ── 服务端解锁链 + F01学员创建：工作流完成后自动处理 ──
      if (r.wf_step === 'completed') {
        const UNLOCK_MAP = { F01: ['F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10'] };
        const [recRow] = await conn.execute(
          'SELECT session_id, code, trainee_name, submitter_center, submitter_dept1, submitter_dept2 FROM records WHERE id=?',
          [req.params.id]
        );
        const wfRec = recRow[0] || {};
        const code = r.code || wfRec.code;

        if (code === 'F02' && af.score !== null && wfRec.trainee_name) {
          await conn.execute('UPDATE trainees SET score=? WHERE name=?', [
            af.score,
            wfRec.trainee_name,
          ]);
        }

        // 解锁链
        const unlocks = UNLOCK_MAP[code];
        if (unlocks && wfRec.session_id) {
          const [sessRows] = await conn.execute('SELECT unlocked FROM sessions WHERE id=?', [
            wfRec.session_id,
          ]);
          if (sessRows.length) {
            let existing = [];
            try {
              existing = JSON.parse(sessRows[0].unlocked || '[]');
            } catch {
              /* noop */
            }
            const merged = [...new Set([...existing, ...unlocks])];
            await conn.execute('UPDATE sessions SET unlocked=? WHERE id=?', [
              JSON.stringify(merged),
              wfRec.session_id,
            ]);
          }
        }

        // 循环表单次数只在服务端确认 completed 后计入，防止待审核/伪造 cycle_counts 刷满进度。
        if (['F03', 'F04', 'F05', 'F06', 'F07'].includes(code) && wfRec.session_id) {
          const [sessRows] = await conn.execute('SELECT cycle_counts FROM sessions WHERE id=?', [
            wfRec.session_id,
          ]);
          if (sessRows.length) {
            let counts = {};
            try {
              counts = JSON.parse(sessRows[0].cycle_counts || '{}');
            } catch {
              /* noop */
            }
            counts[code] = Math.max(0, parseInt(counts[code] || 0, 10) || 0) + 1;
            await conn.execute('UPDATE sessions SET cycle_counts=? WHERE id=?', [
              JSON.stringify(counts),
              wfRec.session_id,
            ]);
          }
        }

        // F01完成后自动创建学员记录
        if (code === 'F01') {
          const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data || {};
          const traineeName = wfRec.trainee_name || data.trainee || data.master || '';
          const mentorName = data.master || data.f01Mentor || '';
          const supervisorName = data.supervisor || data.f01Supervisor || '';
          if (traineeName) {
            const [existing] = await conn.execute('SELECT id FROM trainees WHERE name=?', [
              traineeName,
            ]);
            if (!existing.length) {
              await conn.execute(
                'INSERT INTO trainees (id, name, mentor, supervisor, join_date, status, week, f01_signed, center, dept1, dept2) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                safeParams([
                  't' + Date.now(),
                  traineeName,
                  mentorName,
                  supervisorName,
                  data.startDate || data.f01Start || null,
                  '在训',
                  1,
                  true,
                  wfRec.submitter_center || '',
                  wfRec.submitter_dept1 || '',
                  wfRec.submitter_dept2 || '',
                ])
              );
            } else {
              await conn.execute(
                "UPDATE trainees SET f01_signed=true, mentor=IFNULL(NULLIF(?,''),mentor), supervisor=IFNULL(NULLIF(?,''),supervisor) WHERE name=?",
                [mentorName, supervisorName, traineeName]
              );
            }
            if (wfRec.session_id && mentorName) {
              await conn.execute(
                "UPDATE sessions SET master_name=IFNULL(NULLIF(?,''),master_name), trainee_name=IFNULL(NULLIF(?,''),trainee_name) WHERE id=?",
                [mentorName, traineeName, wfRec.session_id]
              );
            }
          }
        }
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      console.error('[RECORDS PUT TX ERROR]', e.message);
      return res.status(500).json({ error: '服务内部错误' });
    } finally {
      conn.release();
    }

    const auditAction = r.action === 'admin_correct' ? 'admin_correct' : 'update';
    auditLog(
      req.user,
      auditAction,
      'record',
      req.params.id,
      { status: r.status, reason: r.action === 'admin_correct' ? r.reason.trim() : undefined },
      req.ip
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 删除表单记录（仅管理员） ──
app.delete('/api/records/:id', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  try {
    const [existing] = await pool.execute('SELECT * FROM records WHERE id=?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: '记录不存在' });
    const rec = existing[0];
    // 已完成/审批中的 F01 禁止删除——会影响带教绑定和进度
    if (rec.code === 'F01' && ['已完成', '已审核', '待师傅审批', '待主管审批'].includes(rec.status)) {
      return res.status(400).json({ error: '已审批的带教协议不可删除，请使用「更换师傅」功能' });
    }
    // 删除记录
    await pool.execute('DELETE FROM records WHERE id=?', [req.params.id]);
    // 如果是未完成的 F01，清理关联的 trainees/session 残留
    if (rec.code === 'F01' && rec.trainee_name) {
      // 检查该学员是否还有其他已完成的 F01
      const [otherF01] = await pool.execute(
        "SELECT id FROM records WHERE code='F01' AND trainee_name=? AND status IN ('已完成','已审核') AND id!=?",
        [rec.trainee_name, req.params.id]
      );
      if (otherF01.length === 0) {
        // 没有其他生效的 F01，清理 f01_signed 标记
        await pool.execute('UPDATE trainees SET f01_signed=false WHERE name=? AND f01_signed=true', [rec.trainee_name]);
      }
    }
    auditLog(req.user, 'delete', 'record', req.params.id, { code: rec.code, name: rec.name, trainee: rec.trainee_name, status: rec.status }, req.ip);
    res.json({ success: true });
  } catch (e) {
    console.error('[RECORDS DELETE ERROR]', e.message);
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 更换师傅（仅管理员）──
// 联动更新 trainees.mentor、sessions.master_name、pending records.reviewer
// cycle_counts / unlocked / 历史记录全部保留，新师傅接续剩余带教动作
app.post('/api/records/:id/transfer', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  const { newMaster, newSupervisor, requireResign, reason } = req.body;
  if (!newMaster) return res.status(400).json({ error: '请选择新师傅' });
  try {
    // 1. 查原 F01 记录
    const [existing] = await pool.execute('SELECT * FROM records WHERE id=? AND code="F01"', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: 'F01记录不存在' });
    const oldRec = existing[0];
    if (!['已完成', '已审核'].includes(oldRec.status)) {
      return res.status(400).json({ error: '只能更换已完成的带教协议对应的师傅' });
    }
    const traineeName = oldRec.trainee_name;
    const oldData = typeof oldRec.data === 'string' ? JSON.parse(oldRec.data) : oldRec.data || {};
    const oldMaster = oldData.master || oldData.f01Mentor || oldRec.mentor_name || '';

    if (oldMaster === newMaster) {
      return res.status(400).json({ error: '新师傅不能与原师傅相同' });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      // 2. 更新 trainees 表
      const supUpdate = newSupervisor !== undefined ? newSupervisor : undefined;
      if (supUpdate !== undefined) {
        await conn.execute('UPDATE trainees SET mentor=?, supervisor=? WHERE name=?', [newMaster, supUpdate, traineeName]);
      } else {
        await conn.execute('UPDATE trainees SET mentor=? WHERE name=?', [newMaster, traineeName]);
      }

      // 3. 更新 sessions 表（仅改 master_name，保留 cycle_counts / unlocked / status）
      const [sessRows] = await conn.execute(
        "SELECT id FROM sessions WHERE trainee_name=? AND status='active'",
        [traineeName]
      );
      for (const sess of sessRows) {
        await conn.execute('UPDATE sessions SET master_name=? WHERE id=?', [newMaster, sess.id]);
      }

      // 4. 更新 pending records 的 reviewer（待师傅审批的记录路由给新师傅）
      const [pendingRecs] = await conn.execute(
        "SELECT id, code, data FROM records WHERE trainee_name=? AND wf_step='master' AND status='待师傅审批'",
        [traineeName]
      );
      for (const pr of pendingRecs) {
        const prData = typeof pr.data === 'string' ? JSON.parse(pr.data) : pr.data || {};
        // 更新 JSON 内的 master/f01Mentor 字段
        if (prData.master === oldMaster || prData.f01Mentor === oldMaster) {
          if (prData.master) prData.master = newMaster;
          if (prData.f01Mentor) prData.f01Mentor = newMaster;
        }
        await conn.execute(
          'UPDATE records SET reviewer=?, data=? WHERE id=?',
          [newMaster, JSON.stringify(prData), pr.id]
        );
      }

      // 5. 在旧 F01 上标记已换师傅
      const oldStatus = oldRec.status;
      await conn.execute(
        "UPDATE records SET status='已换师傅', review_comment=CONCAT(IFNULL(review_comment,''), ?) WHERE id=?",
        [`\n[换师傅] ${oldMaster} → ${newMaster}，原因：${reason || '未说明'}，操作人：${req.user.name}，时间：${nowShanghai().slice(0,19)}`, req.params.id]
      );

      // 6. 如果需要重签，创建新 F01 记录
      let newF01Id = null;
      if (requireResign) {
        newF01Id = 'F01_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        const newData = { ...oldData, master: newMaster, f01Mentor: newMaster };
        if (newSupervisor !== undefined) {
          newData.supervisor = newSupervisor;
          newData.f01Supervisor = newSupervisor;
        }
        newData.transferFrom = req.params.id;
        newData.transferReason = reason || '';
        await conn.execute(
          `INSERT INTO records (id, code, name, trainee_id, trainee_name, submitter_name, submitter_center, submitter_dept1, submitter_dept2, submitter_position, submitter_level, session_id, status, data, wf_step, reviewer) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            newF01Id, 'F01', oldRec.name || '带教协议书', oldRec.trainee_id, traineeName,
            oldRec.submitter_name, oldRec.submitter_center, oldRec.submitter_dept1, oldRec.submitter_dept2,
            oldRec.submitter_position, oldRec.submitter_level, oldRec.session_id,
            '待师傅审批', JSON.stringify(newData), 'master', newMaster,
          ]
        );
        // 锁定后续表单，等新师傅签完再解锁
        if (sessRows.length) {
          await conn.execute('UPDATE sessions SET unlocked=? WHERE id=?', [JSON.stringify(['F01']), sessRows[0].id]);
          await conn.execute('UPDATE trainees SET f01_signed=false WHERE name=?', [traineeName]);
        }
      }

      await conn.commit();

      auditLog(req.user, 'transfer', 'record', req.params.id, {
        trainee: traineeName, oldMaster, newMaster, newSupervisor, requireResign: !!requireResign, reason: reason || '', newF01Id
      }, req.ip);

      res.json({ success: true, newF01Id, oldMaster, newMaster });
    } catch (e) {
      await conn.rollback();
      console.error('[TRANSFER TX ERROR]', e.message);
      res.status(500).json({ error: '服务内部错误' });
    } finally {
      conn.release();
    }
  } catch (e) {
    console.error('[TRANSFER ERROR]', e.message);
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 带教任务 ──
app.get('/api/sessions', authMiddleware, async (req, res) => {
  try {
    let sql = 'SELECT s.* FROM sessions s';
    const params = [];
    const conditions = [];
    if (req.user.role !== 'admin') {
      const [userRow] = await pool.execute(
        'SELECT center, dept1, role, name FROM users WHERE id=?',
        [req.user.id]
      );
      const u = userRow[0];
      if (u) {
        if (u.role === 'manager') {
          sql += ' JOIN trainees t ON s.trainee_name = t.name';
          if (u.center) {
            // BUGFIX: 主管必须能看到 F01 显式指定自己为 supervisor 的跨部门学员的 session
            conditions.push('((t.center=? AND t.dept1=?) OR t.supervisor=?)');
            params.push(u.center, u.dept1, u.name);
          } else {
            conditions.push('1=0');
          }
        } else if (u.role === 'trainer') {
          sql += ' JOIN trainees t ON s.trainee_name = t.name';
          if (u.center) {
            conditions.push('t.center=?');
            params.push(u.center);
          } else {
            conditions.push('1=0');
          }
        } else if (u.role === 'trainee') {
          conditions.push('s.trainee_name=?');
          params.push(u.name);
        } else if (u.role === 'master') {
          conditions.push('s.master_name=?');
          params.push(u.name);
        } else if (u.role === 'candidate') {
          // 候选人不看带教任务
          conditions.push('1=0');
        } else {
          // 未知角色: 拒绝访问
          conditions.push('1=0');
        }
      }
    }
    if (conditions.length > 0) sql += ' WHERE ' + conditions.join(' AND ');
    sql += ' ORDER BY s.created_at DESC';
    const [rows] = await pool.execute(sql, params);
    rows.forEach((s) => {
      if (typeof s.unlocked === 'string')
        try {
          s.unlocked = JSON.parse(s.unlocked);
        } catch {
          /* noop */
        }
      if (typeof s.cycle_counts === 'string')
        try {
          s.cycle_counts = JSON.parse(s.cycle_counts);
        } catch {
          /* noop */
        }
      // camelCase映射
      s.traineeName = s.trainee_name;
      s.masterName = s.master_name;
      s.startDate = s.start_date ? fmtShanghai(s.start_date, 10) : '';
      s.cycleCounts = s.cycle_counts;
    });
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.post('/api/sessions', authMiddleware, async (req, res) => {
  const s = req.body;
  if (
    !s ||
    typeof s !== 'object' ||
    Array.isArray(s) ||
    typeof s.id !== 'string' ||
    !DOCID_REGEX.test(s.id) ||
    typeof (s.trainee_name || s.traineeName) !== 'string' ||
    !(s.trainee_name || s.traineeName).trim()
  ) {
    return res.status(400).json({ error: '带教任务数据无效' });
  }
  if (!['admin', 'manager', 'trainer', 'trainee', 'master'].includes(req.user.role)) {
    return res.status(403).json({ error: '权限不足' });
  }
  try {
    const user = await getUserProfile(req.user);
    const [existing] = await pool.execute('SELECT * FROM sessions WHERE id=?', [s.id]);
    const scopeTarget = existing[0] || s;
    if (!(await hasSessionWriteScope(user, scopeTarget))) {
      return res.status(403).json({ error: '无权写入该带教任务' });
    }
    const existingSession = existing[0] || null;
    let traineeName = existingSession?.trainee_name || s.trainee_name || s.traineeName;
    let masterName = existingSession?.master_name || s.master_name || s.masterName || '';
    let startDate = existingSession?.start_date || (s.start_date || s.startDate || '');
    let unlocked = ['F01'];
    let cycleCounts = { F03: 0, F04: 0, F05: 0, F06: 0, F07: 0 };
    let status = 'active';
    if (existing.length) {
      if (user.role === 'admin') {
        traineeName = s.trainee_name || s.traineeName || traineeName;
        masterName = s.master_name || s.masterName || masterName;
        startDate = s.start_date || s.startDate || startDate;
      }
      try {
        unlocked = JSON.parse(existing[0].unlocked || JSON.stringify(unlocked));
      } catch {
        /* noop */
      }
      try {
        const dbCounts = JSON.parse(existing[0].cycle_counts || '{}');
        // 只有管理员可以直接维护服务端计数；普通用户提交的 cycle_counts 不可信。
        // 计数的业务递增由服务端工作流完成，避免客户端伪造次数或污染其他表单。
        if (user.role === 'admin') {
          const clientCounts = (s.cycle_counts && typeof s.cycle_counts === 'object') ? s.cycle_counts : {};
          const merged = { ...dbCounts };
          for (const k of Object.keys(clientCounts)) {
            const value = Number(clientCounts[k]);
            if (Number.isInteger(value) && value >= 0) {
              merged[k] = Math.max(Number(merged[k]) || 0, value);
            }
          }
          cycleCounts = merged;
        } else {
          cycleCounts = dbCounts;
        }
      } catch {
        /* noop */
      }
      status = existing[0].status || 'active';
    } else if (user.role === 'admin') {
      traineeName = s.trainee_name || s.traineeName;
      masterName = s.master_name || s.masterName || '';
      startDate = s.start_date || s.startDate || '';
      unlocked = Array.isArray(s.unlocked) ? s.unlocked : unlocked;
      cycleCounts =
        s.cycle_counts && typeof s.cycle_counts === 'object' ? s.cycle_counts : cycleCounts;
      status = s.status || status;
    } else if (user.role === 'trainee') {
      traineeName = user.name;
    } else if (user.role === 'master') {
      masterName = user.name;
    }
    await pool.execute(
      'INSERT INTO sessions (id, trainee_name, master_name, start_date, status, unlocked, cycle_counts) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE trainee_name=VALUES(trainee_name), master_name=VALUES(master_name), start_date=VALUES(start_date), status=VALUES(status), unlocked=VALUES(unlocked), cycle_counts=VALUES(cycle_counts)',
      [
        s.id,
        traineeName,
        masterName,
        startDate instanceof Date
          ? fmtShanghai(startDate, 10)
          : String(startDate || '').slice(0, 10) || null,
        status,
        JSON.stringify(unlocked),
        JSON.stringify(cycleCounts),
      ]
    );
    res.json({ success: true });
  } catch (e) {
    console.error('[SESSIONS POST ERROR]', e.message, e.code);
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.put('/api/sessions/:id', authMiddleware, async (req, res) => {
  const s = req.body;
  if (!s || typeof s !== 'object' || Array.isArray(s)) {
    return res.status(400).json({ error: '带教任务数据无效' });
  }
  try {
    /* 先获取现有记录，合并字段避免NOT NULL约束失败 */
    const [existing] = await pool.execute('SELECT * FROM sessions WHERE id=?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: '会话不存在' });
    const cur = existing[0];
    const user = await getUserProfile(req.user);
    if (!(await hasSessionWriteScope(user, cur))) {
      return res.status(403).json({ error: '无权写入该带教任务' });
    }
    let unlocked = parseJsonMaybe(cur.unlocked, []);
    let cycleCounts = parseJsonMaybe(cur.cycle_counts, {});
    let status = cur.status;
    let traineeName = cur.trainee_name;
    let masterName = cur.master_name;
    let startDate = cur.start_date;
    if (user.role === 'admin') {
      unlocked = s.unlocked ?? unlocked;
      cycleCounts = s.cycle_counts ?? cycleCounts;
      status = s.status ?? status;
      traineeName = s.trainee_name || s.traineeName || traineeName;
      masterName = s.master_name || s.masterName || masterName;
      startDate = s.start_date || s.startDate || startDate;
    }
    await pool.execute(
      'UPDATE sessions SET trainee_name=?, master_name=?, start_date=?, status=?, unlocked=?, cycle_counts=? WHERE id=?',
      [
        traineeName,
        masterName,
        startDate instanceof Date
          ? fmtShanghai(startDate, 10)
          : String(startDate || '').slice(0, 10) || null,
        status,
        JSON.stringify(unlocked),
        JSON.stringify(cycleCounts),
        req.params.id,
      ]
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 权限配置 ──
app.get('/api/role-config', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  try {
    const [rows] = await pool.execute('SELECT * FROM role_config');
    const config = {};
    rows.forEach((r) => {
      config[r.role] = {
        canReview: typeof r.can_review === 'string' ? JSON.parse(r.can_review) : r.can_review,
        canViewForms:
          typeof r.can_view_forms === 'string' ? JSON.parse(r.can_view_forms) : r.can_view_forms,
        dataScope: r.data_scope,
      };
    });
    res.json(config);
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.put('/api/role-config/:role', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  const { canReview, canViewForms, dataScope } = req.body;
  try {
    await pool.execute(
      'INSERT INTO role_config (role, can_review, can_view_forms, data_scope) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE can_review=VALUES(can_review), can_view_forms=VALUES(can_view_forms), data_scope=VALUES(data_scope)',
      safeParams([
        req.params.role,
        JSON.stringify(canReview || []),
        JSON.stringify(canViewForms || []),
        dataScope || 'self',
      ])
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 全量数据导出 (兼容前端 localStorage 模式) ──
app.get('/api/db', authMiddleware, async (req, res) => {
  try {
    // 用户列表：仅 admin 可查看全部，其他角色只看同中心
    let users;
    if (req.user.role === 'admin') {
      [users] = await pool.execute(
        'SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users'
      );
    } else if (req.user.role === 'candidate') {
      // 候选人仅用于 F11 申请，不需要同步同中心用户通讯录；按最小权限只返回本人
      [users] = await pool.execute(
        'SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users WHERE id=?',
        [req.user.id]
      );
    } else if (req.user.role === 'trainee') {
      // BUG-06修复：学员只看自己（不暴露同中心其他用户）
      [users] = await pool.execute(
        'SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users WHERE id=?',
        [req.user.id]
      );
    } else {
      const [uRow] = await pool.execute('SELECT center FROM users WHERE id=?', [req.user.id]);
      const myCenter = uRow[0]?.center || '';
      if (myCenter) {
        [users] = await pool.execute(
          'SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users WHERE center=?',
          [myCenter]
        );
      } else {
        [users] = await pool.execute(
          'SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users WHERE id=?',
          [req.user.id]
        );
      }
    }

    // 学员：复用 /api/trainees 的权限逻辑
    let traineesSql = 'SELECT * FROM trainees';
    let traineesParams = [];
    if (req.user.role === 'trainee') {
      traineesSql += ' WHERE name=?';
      traineesParams = [req.user.name];
    } else if (req.user.role === 'master') {
      traineesSql += ' WHERE name=? OR mentor=?';
      traineesParams = [req.user.name, req.user.name];
    } else if (req.user.role === 'manager') {
      const [uRow] = await pool.execute('SELECT center, dept1 FROM users WHERE id=?', [
        req.user.id,
      ]);
      if (uRow[0]?.center) {
        // BUGFIX: 主管必须能查看 F01 显式指定自己为 supervisor 的跨部门学员
        traineesSql += ' WHERE (center=? AND dept1=?) OR supervisor=?';
        traineesParams = [uRow[0].center, uRow[0].dept1, req.user.name];
      } else {
        traineesSql += ' WHERE 1=0';
      }
    } else if (req.user.role === 'trainer') {
      const [uRow] = await pool.execute('SELECT center FROM users WHERE id=?', [req.user.id]);
      if (uRow[0]?.center) {
        traineesSql += ' WHERE center=?';
        traineesParams = [uRow[0].center];
      } else {
        traineesSql += ' WHERE 1=0';
      }
    } else if (req.user.role === 'candidate') {
      traineesSql += ' WHERE mentor=? OR supervisor=?';
      traineesParams = [req.user.name, req.user.name];
    } else if (req.user.role !== 'admin') {
      traineesSql += ' WHERE 1=0';
    }
    const [trainees] = await pool.execute(traineesSql, traineesParams);

    // 记录：复用 /api/records 的权限逻辑
    let recordsSql = 'SELECT * FROM records';
    const recordsParams = [];
    const recordScope = await getRecordDataScope(req.user);
    if (recordScope) {
      recordsSql += ' WHERE ' + recordScope.condition;
      recordsParams.push(...recordScope.params);
    }
    recordsSql += ' ORDER BY submit_time DESC';
    const [records] = await pool.execute(recordsSql, recordsParams);

    // 带教任务：复用 /api/sessions 的权限逻辑
    let sessSql = 'SELECT s.* FROM sessions s';
    const sessParams = [];
    const sessConds = [];
    if (req.user.role !== 'admin') {
      const [uRow] = await pool.execute('SELECT center, dept1, role, name FROM users WHERE id=?', [
        req.user.id,
      ]);
      const u = uRow[0];
      if (u) {
        if (u.role === 'manager') {
          sessSql += ' JOIN trainees t ON s.trainee_name = t.name';
          if (u.center) {
            // BUGFIX: 主管必须能看到 F01 显式指定自己为 supervisor 的跨部门学员的 session
            sessConds.push('((t.center=? AND t.dept1=?) OR t.supervisor=?)');
            sessParams.push(u.center, u.dept1, u.name);
          } else {
            sessConds.push('1=0');
          }
        } else if (u.role === 'trainer') {
          sessSql += ' JOIN trainees t ON s.trainee_name = t.name';
          if (u.center) {
            sessConds.push('t.center=?');
            sessParams.push(u.center);
          } else {
            sessConds.push('1=0');
          }
        } else if (u.role === 'trainee') {
          sessConds.push('s.trainee_name=?');
          sessParams.push(u.name);
        } else if (u.role === 'master') {
          sessConds.push('s.master_name=?');
          sessParams.push(u.name);
        } else {
          sessConds.push('1=0');
        }
      }
    }
    if (sessConds.length > 0) sessSql += ' WHERE ' + sessConds.join(' AND ');
    sessSql += ' ORDER BY s.created_at DESC';
    const [sessions] = await pool.execute(sessSql, sessParams);
    // 用户 camelCase映射
    users.forEach((u) => {
      u.lastLogin = u.last_login ? fmtShanghai(u.last_login) : '';
      u.masterId = u.master_id || '';
      u.managerId = u.manager_id || '';
    });
    records.forEach((r) => {
      if (typeof r.data === 'string')
        try {
          r.data = JSON.parse(r.data);
        } catch {
          /* noop */
        }
      if (typeof r.review_logs === 'string')
        try {
          r.review_logs = JSON.parse(r.review_logs);
        } catch {
          /* noop */
        }
      // camelCase映射
      r.wfStep = r.wf_step;
      r.mentorName = r.mentor_name;
      r.formDate = r.form_date ? fmtShanghai(r.form_date, 10) : '';
      r.wfRejectStep = r.wf_reject_step;
      r.traineeName = r.trainee_name;
      r.traineeId = r.trainee_id;
      r.sessionId = r.session_id;
      r.submitTime = r.submit_time ? fmtShanghai(r.submit_time) : "";
      r.reviewTime = r.review_time ? fmtShanghai(r.review_time) : "";
      r.reviewComment = r.review_comment;
    });
    sessions.forEach((s) => {
      if (typeof s.unlocked === 'string')
        try {
          s.unlocked = JSON.parse(s.unlocked);
        } catch {
          /* noop */
        }
      if (typeof s.cycle_counts === 'string')
        try {
          s.cycle_counts = JSON.parse(s.cycle_counts);
        } catch {
          /* noop */
        }
      // camelCase映射
      s.traineeName = s.trainee_name;
      s.masterName = s.master_name;
      s.startDate = s.start_date ? fmtShanghai(s.start_date, 10) : '';
      s.cycleCounts = s.cycle_counts;
    });
    res.json({ version: 'v3.3.5', users, trainees, records, sessions });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 全量数据导入 ──
app.post('/api/db', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  // 生产环境默认禁用全量导入，需显式 ENABLE_DB_IMPORT=1 开启
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DB_IMPORT !== '1') {
    return res.status(403).json({ error: '生产环境已禁用全量导入功能' });
  }
  const data = req.body;
  if (!data || typeof data !== 'object') return res.status(400).json({ error: '无效数据' });

  if (Array.isArray(data.records)) {
    const errors = data.records
      .map((record, index) => {
        const error = validateImportedRecord(record);
        return error ? { index, id: record?.id || '', error } : null;
      })
      .filter(Boolean);
    if (errors.length) {
      return res.status(400).json({ error: '导入记录校验失败', details: errors.slice(0, 20) });
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (Array.isArray(data.users)) {
      const VALID_ROLES_IMPORT = ['admin', 'trainee', 'master', 'manager', 'trainer', 'candidate'];
      for (const u of data.users) {
        if (!u || typeof u !== 'object' || !u.id || !u.username || !u.name) {
          await conn.rollback();
          return res.status(400).json({ error: '导入用户缺少 id、username 或 name' });
        }
        // P2修复：校验role字段
        if (!VALID_ROLES_IMPORT.includes(u.role)) {
          await conn.rollback();
          return res.status(400).json({ error: `用户 ${u.username || u.id} 角色无效: ${u.role}` });
        }
        // /api/db 导出不携带密码：已有账号保留当前密码，新账号必须显式提供密码。
        const hasImportedPassword = typeof u.password === 'string' && u.password.length > 0;
        let hash = null;
        if (!hasImportedPassword) {
          const [existingUsers] = await conn.execute(
            'SELECT password FROM users WHERE id=? OR username=? LIMIT 1',
            [u.id, u.username]
          );
          if (!existingUsers.length) {
            await conn.rollback();
            return res.status(400).json({ error: `新用户 ${u.username} 必须提供密码` });
          }
          hash = existingUsers[0].password;
        } else {
          // 处理密码：仅兼容严格格式的历史哈希；新明文密码统一 bcrypt 哈希。
          const isSha256Hash = /^sha256:[0-9a-f]{64}$/.test(u.password);
          const isBcryptHash = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(u.password);
          if (isSha256Hash || isBcryptHash) {
            hash = u.password; // 严格格式的历史哈希，直接存储
          } else {
            if (u.password === '123456' || Buffer.byteLength(u.password, 'utf8') < 6 || Buffer.byteLength(u.password, 'utf8') > 72) {
              await conn.rollback();
              return res.status(400).json({ error: `用户 ${u.username || u.id} 明文密码不符合安全要求` });
            }
            hash = await bcrypt.hash(u.password, SALT_ROUNDS); // 明文，bcrypt哈希
          }
        }
        await conn.execute(
          'INSERT INTO users (id,username,password,name,role,team,status,center,dept1,dept2,position,level) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),role=VALUES(role),team=VALUES(team),status=VALUES(status),center=VALUES(center),dept1=VALUES(dept1),dept2=VALUES(dept2),position=VALUES(position),level=VALUES(level)',
          safeParams([
            u.id,
            u.username,
            hash,
            u.name,
            u.role,
            u.team || '',
            u.status || 'active',
            u.center || '',
            u.dept1 || '',
            u.dept2 || '',
            u.position || '',
            u.level || '',
          ])
        );
      }
    }

    if (Array.isArray(data.trainees)) {
      for (const t of data.trainees) {
        await conn.execute(
          'INSERT INTO trainees (id,name,team,mentor,supervisor,join_date,score,status,week,center,dept1,dept2,position,level,f01_signed,f01_sign_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),team=VALUES(team),mentor=VALUES(mentor),supervisor=VALUES(supervisor),join_date=VALUES(join_date),score=VALUES(score),status=VALUES(status),week=VALUES(week),center=VALUES(center),dept1=VALUES(dept1),dept2=VALUES(dept2),position=VALUES(position),level=VALUES(level),f01_signed=VALUES(f01_signed),f01_sign_date=VALUES(f01_sign_date)',
          [
            t.id,
            t.name,
            t.team || '',
            t.mentor || '',
            t.supervisor || '',
            (t.join_date || '').slice(0, 10) || null,
            t.score || 0,
            t.status || '在训',
            t.week || 1,
            t.center || '',
            t.dept1 || '',
            t.dept2 || '',
            t.position || '',
            t.level || '',
            t.f01_signed || false,
            (t.f01_sign_date || '').slice(0, 10) || null,
          ]
        );
      }
    }

    if (Array.isArray(data.records)) {
      for (const r of data.records) {
        const af = extractAnalysisFields(r.code, r.data || {});
        await conn.execute(
          "INSERT INTO records (id,code,name,trainee_id,trainee_name,submitter_name,submitter_center,submitter_dept1,submitter_dept2,submitter_position,submitter_level,session_id,status,data,wf_step,wf_reject_step,reviewer,review_time,review_comment,review_logs,submit_time,score,grade,mentor_name,form_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE code=VALUES(code),name=VALUES(name),trainee_id=VALUES(trainee_id),trainee_name=VALUES(trainee_name),submitter_name=VALUES(submitter_name),submitter_center=VALUES(submitter_center),submitter_dept1=VALUES(submitter_dept1),submitter_dept2=VALUES(submitter_dept2),submitter_position=VALUES(submitter_position),submitter_level=VALUES(submitter_level),session_id=VALUES(session_id),status=IF(wf_step='completed' OR status IN ('已完成','已审核'),status,VALUES(status)),data=VALUES(data),wf_step=IF(wf_step='completed' OR status IN ('已完成','已审核'),wf_step,VALUES(wf_step)),wf_reject_step=VALUES(wf_reject_step),reviewer=VALUES(reviewer),review_time=VALUES(review_time),review_comment=VALUES(review_comment),review_logs=VALUES(review_logs),submit_time=VALUES(submit_time),score=VALUES(score),grade=VALUES(grade),mentor_name=VALUES(mentor_name),form_date=VALUES(form_date)",
          safeParams([
            r.id,
            r.code,
            r.name || '',
            r.trainee_id || '',
            r.trainee_name || '',
            r.submitter_name || '',
            r.submitter_center || '',
            r.submitter_dept1 || '',
            r.submitter_dept2 || '',
            r.submitter_position || '',
            r.submitter_level || '',
            r.session_id || '',
            r.status || '待审核',
            JSON.stringify(r.data || {}),
            r.wf_step || '',
            r.wf_reject_step || '',
            r.reviewer || '',
            r.review_time
            ? (r.review_time instanceof Date
                ? fmtShanghai(r.review_time)
                : String(r.review_time).replace('T', ' ').slice(0, 19))
            : null,
            r.review_comment || '',
            JSON.stringify(r.review_logs || []),
            (r.submit_time || nowShanghai()).replace('T', ' ').slice(0, 19),
            af.score,
            af.grade,
            af.mentor_name,
            af.form_date,
          ])
        );
      }
    }

    if (Array.isArray(data.sessions)) {
      for (const s of data.sessions) {
        await conn.execute(
          'INSERT INTO sessions (id,trainee_name,master_name,start_date,status,unlocked,cycle_counts) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE trainee_name=VALUES(trainee_name),master_name=VALUES(master_name),start_date=VALUES(start_date),status=VALUES(status),unlocked=VALUES(unlocked),cycle_counts=VALUES(cycle_counts)',
          [
            s.id,
            s.trainee_name,
            s.master_name || '',
            (s.start_date || '').slice(0, 10) || null,
            s.status || 'active',
            JSON.stringify(s.unlocked || []),
            JSON.stringify(s.cycle_counts || {}),
          ]
        );
      }
    }

    await conn.commit();
    // 为导入的学员自动创建登录账号（事务外执行，不阻塞导入）
    if (Array.isArray(data.trainees)) {
      for (const t of data.trainees) {
        ensureTraineeUser(t.name, t.id, t.center, t.dept1, t.dept2, t.position);
      }
    }
    auditLog(
      req.user,
      'import',
      'db',
      'all',
      { users: data.users?.length, records: data.records?.length },
      req.ip
    );
    res.json({ success: true });
  } catch (e) {
    try {
      await conn.rollback();
    } catch {
      /* noop */
    }
    console.error('[DB IMPORT ERROR]', e.message);
    res.status(500).json({ error: '数据导入失败' });
  } finally {
    conn.release();
  }
});

// ── 数据导出 API ──────────────────────────────────────────
app.get('/api/export', authMiddleware, async (req, res) => {
  try {
    const user = req.user;
    const role = user.role;

    // Part C: Permission control - candidate cannot export
    if (role === 'candidate') {
      return res.status(403).json({ error: '当前角色无导出权限' });
    }

    // ── Helper: style header row ──
    function styleHeader(sheet) {
      const headerRow = sheet.getRow(1);
      headerRow.eachCell((cell) => {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FF1E40AF' },
        };
        cell.font = { color: { argb: 'FFFFFFFF' }, bold: true, size: 11 };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = {
          top: { style: 'thin' },
          bottom: { style: 'thin' },
          left: { style: 'thin' },
          right: { style: 'thin' },
        };
      });
      headerRow.height = 22;
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      // auto-width
      const colWidths = {};
      sheet.eachRow({ includeEmpty: false }, (row) => {
        row.eachCell({ includeEmpty: false }, (cell, colNum) => {
          const len = String(cell.value || '').length;
          colWidths[colNum] = Math.max(colWidths[colNum] || 10, len);
        });
      });
      sheet.columns.forEach((col, i) => {
        col.width = Math.min((colWidths[i + 1] || 10) + 4, 40);
      });
    }

    // ── Chinese header mapping ──
    const HEADER_CN = {
      id:'记录ID', code:'表单编号', submitTime:'提交时间', submitterCenter:'提交人分中心',
      submitterDept1:'提交人一级部门', submitterDept2:'提交人二级部门', wfStep:'审批步骤',
      traineeName:'学员姓名', trainee:'学员姓名', mentor:'师傅', supervisor:'主管',
      startDate:'开始日期', endDate:'结束日期', joindate:'入职日期', joinDate:'入职日期',
      mentorLevel:'师傅级别', sign1:'师傅签字', sign2:'徒弟签字', sign3:'主管签字',
      orgCenter:'所属分中心', orgDept1:'一级部门', orgDept2:'二级部门', orgGroup:'队列组别',
      status:'状态', reviewer:'审核人', reviewTime:'审核时间', reviewComment:'审核意见',
      f02Week:'评分周次', total:'总分', grade:'等级',
      f02MentorScores:'师傅评分', f02TraineeScores:'徒弟自评', f02ManagerScores:'主管评分',
      date:'日期', d1:'维度一评分', d2:'维度二评分', d3:'维度三评分',
      d1Total:'维度一合计', d2Total:'维度二合计', d3Total:'维度三合计',
      comment:'评语', comment2:'补充评语',
      round:'第几轮', scene:'演练场景', score:'评分', feedback:'反馈',
      week:'周次', c1actual:'案例一实际', c1standard:'案例一达标', c1reason:'案例一原因',
      c1form:'案例一形态', c1check:'案例一核查', c1remark:'案例一备注',
      c2actual:'案例二实际', c2standard:'案例二达标', c2reason:'案例二原因',
      c2form:'案例二形态', c2check:'案例二核查', c2remark:'案例二备注',
      c3actual:'案例三实际', c3standard:'案例三达标', c3reason:'案例三原因',
      c3form:'案例三形态', c3check:'案例三核查', c3remark:'案例三备注',
      progress:'本周进展', improvement:'改进措施', nextPlan:'下周计划',
      abnormal:'异常情况', abnormalContent:'异常内容',
      mentorSign:'师傅签字', supervisorSign:'主管签字', signDate:'签字日期',
      gain:'收获', trouble:'困惑', goal:'目标',
      audio:'录音文件', good:'优点', improve:'改进点', practice:'练习计划',
      s1:'评分项1', s2:'评分项2', s3:'评分项3', s4:'评分项4', s5:'评分项5',
      s6:'评分项6', s7:'评分项7', s8:'评分项8', s9:'评分项9', s10:'评分项10',
      note:'备注', team:'队列组别',
      months:'工龄月数', mentorCount:'带教人数', level:'等级', self:'自我评价', autoLevel:'自动评级',
      masterTarget:'师傅目标', month:'月份',
      p1:'绩效系数1', p2:'绩效系数2', p3:'绩效系数3',
      r1:'奖励1', r2:'奖励2', deduct:'扣减', deductNote:'扣减说明',
      m1:'激励1', m2:'激励2', m3:'激励3', m4:'激励4',
      perf:'绩效表现', compare:'对标分析', result:'结论',
      period:'统计周期', batch:'批次', author:'制表人', traineeCount:'人数',
      graduate:'出师人数', avg:'平均分',
      name:'姓名', center:'分中心', dept1:'一级部门', dept2:'二级部门',
      traineeScore:'综合评分', f01Signed:'协议签署', totalRecords:'总表单数',
      completedRecords:'已完成数', avgScore:'平均分', daysInTraining:'在训天数',
      currentTrainees:'当前带教学员', totalTraineesEver:'累计带教学员',
      completedTrainees:'已出师学员', avgTraineeScore:'学员平均分',
      formsReviewed:'已审核表单数', avgReviewDays:'平均审核天数',
      formCode:'表单编号', firstReviewTime:'首次审核时间', completedTime:'完成时间',
      totalDays:'总天数', reviewDays:'审核天数', currentStep:'当前步骤',
      activeTrainees:'在训人数', graduatedTrainees:'已出师人数',
      totalForms:'总表单数', completionRate:'完成率', avgWeek:'平均周次',
      userName:'操作人', userRole:'操作人角色', action:'操作', targetType:'对象类型',
      targetId:'对象ID', detail:'详情', ip:'IP地址', createdAt:'操作时间',
    };
    function localizeHeaders(sheet) {
      const headerRow = sheet.getRow(1);
      headerRow.eachCell((cell, colNum) => {
        const eng = String(cell.value || '');
        if (HEADER_CN[eng]) cell.value = HEADER_CN[eng];
      });
    }

    // ── Parse filter query params ──
    const filterStart = req.query.startDate || '';
    const filterEnd = req.query.endDate || '';
    const filterCenter = req.query.center || '';
    const filterForms = req.query.forms || ''; // comma-separated: F01,F02,...

    // ── Helper: add common record columns ──
    function addCommonCols(sheet) {
      const existing = sheet.columns.map(c => ({ header: c.header, key: c.key, width: c.width }));
      sheet.columns = [
        ...existing,
        { header: 'id', key: 'id', width: 20 },
        { header: 'code', key: 'code', width: 8 },
        { header: 'submitTime', key: 'submitTime', width: 20 },
        { header: 'submitterCenter', key: 'submitterCenter', width: 15 },
        { header: 'submitterDept1', key: 'submitterDept1', width: 15 },
        { header: 'submitterDept2', key: 'submitterDept2', width: 15 },
        { header: 'wfStep', key: 'wfStep', width: 15 }
      ];
    }

    // ── Helper: add common record row data ──
    function commonRowData(rec) {
      return {
        id: rec.id,
        code: rec.code,
        submitTime: rec.submit_time || '',
        submitterCenter: rec.submitter_center || '',
        submitterDept1: rec.submitter_dept1 || '',
        submitterDept2: rec.submitter_dept2 || '',
        wfStep: rec.wf_step || '',
      };
    }

    // ── Helper: safe JSON parse ──
    function parseData(val) {
      if (!val) return {};
      if (typeof val === 'object') return val;
      try { return JSON.parse(val); } catch { return {}; }
    }

    // ── Helper: get flat value (handles nested object dot-notation) ──
    function flat(obj, key) {
      const v = obj?.[key];
      if (v === undefined || v === null) return '';
      if (typeof v === 'object') return JSON.stringify(v);
      return v;
    }

    function formatAverage(value) {
      if (value === null || value === undefined || value === '') return '';
      const number = Number(value);
      return Number.isFinite(number) ? number.toFixed(1) : '';
    }

    // ── Helper: stringify array values ──
    function arrStr(obj, key) {
      const v = obj?.[key];
      if (!v) return '';
      if (Array.isArray(v)) return v.map(i => typeof i === 'object' ? JSON.stringify(i) : i).join('; ');
      return String(v);
    }

    // ── Part C: Build permission WHERE clause ──
    let traineeFilter = null; // { where, params } or null for no filter
    if (role === 'trainee') {
      traineeFilter = { where: "r.trainee_name = ?", params: [user.name] };
    } else if (role === 'master') {
      // Master: their assigned trainees
      const [assigned] = await pool.execute("SELECT name FROM trainees WHERE mentor = ?", [user.name]);
      if (assigned.length === 0) {
        traineeFilter = { where: "1=0", params: [] };
      } else {
        const names = assigned.map(a => a.name);
        const placeholders = names.map(() => '?').join(',');
        traineeFilter = { where: `r.trainee_name IN (${placeholders})`, params: names };
      }
    } else if (role === 'trainer') {
      traineeFilter = { where: "r.submitter_center = ?", params: [user.center || ''] };
    } else if (role === 'manager') {
      traineeFilter = { where: "r.submitter_center = ? AND r.submitter_dept1 = ?", params: [user.center || '', user.dept1 || ''] };
    }
    // admin: no filter

    // ── Fetch all records ──
    let recordSql = 'SELECT * FROM records r';
    let recordParams = [];
    const conditions = [];
    if (traineeFilter) {
      conditions.push(traineeFilter.where);
      recordParams.push(...traineeFilter.params);
    }
    if (filterStart) { conditions.push('r.submit_time >= ?'); recordParams.push(filterStart); }
    if (filterEnd) { conditions.push('r.submit_time <= ?'); recordParams.push(filterEnd + ' 23:59:59'); }
    if (filterCenter) { conditions.push('r.submitter_center = ?'); recordParams.push(filterCenter); }
    if (filterForms) {
      const formList = filterForms.split(',').map(f => f.trim()).filter(Boolean);
      if (formList.length) {
        conditions.push(`r.code IN (${formList.map(() => '?').join(',')})`);
        recordParams.push(...formList);
      }
    }
    if (conditions.length) recordSql += ' WHERE ' + conditions.join(' AND ');
    recordSql += ' ORDER BY r.submit_time DESC';
    const [allRecords] = await pool.execute(recordSql, recordParams);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = '带教管理系统';
    workbook.created = new Date();

    // ═══════════════════════════════════════════════════════
    // PART A: Form Detail Sheets (F01-F14)
    // ═══════════════════════════════════════════════════════

    // --- F01 带教协议 ---
    {
      const sheet = workbook.addWorksheet('F01 带教协议');
      sheet.columns = [
        { header: 'traineeName', key: 'traineeName', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'supervisor', key: 'supervisor', width: 12 },
        { header: 'startDate', key: 'startDate', width: 14 },
        { header: 'endDate', key: 'endDate', width: 14 },
        { header: 'joindate', key: 'joindate', width: 14 },
        { header: 'mentorLevel', key: 'mentorLevel', width: 12 },
        { header: 'sign1', key: 'sign1', width: 12 },
        { header: 'sign2', key: 'sign2', width: 12 },
        { header: 'sign3', key: 'sign3', width: 12 },
        { header: 'orgCenter', key: 'orgCenter', width: 15 },
        { header: 'orgDept1', key: 'orgDept1', width: 15 },
        { header: 'orgDept2', key: 'orgDept2', width: 15 },
        { header: 'orgGroup', key: 'orgGroup', width: 15 },
        { header: 'status', key: 'status', width: 10 },
        { header: 'reviewer', key: 'reviewer', width: 12 },
        { header: 'reviewTime', key: 'reviewTime', width: 20 },
        { header: 'reviewComment', key: 'reviewComment', width: 30 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F01')) {
        const d = parseData(rec.data);
        sheet.addRow({
          traineeName: flat(d, 'traineeName') || rec.trainee_name || '',
          mentor: flat(d, 'mentor'),
          supervisor: flat(d, 'supervisor'),
          startDate: flat(d, 'startDate'),
          endDate: flat(d, 'endDate'),
          joindate: flat(d, 'joindate'),
          mentorLevel: flat(d, 'mentorLevel'),
          sign1: d.sign1 === true || d.sign1 === 'true' ? '是' : d.sign1 === false || d.sign1 === 'false' ? '否' : flat(d, 'sign1'),
          sign2: d.sign2 === true || d.sign2 === 'true' ? '是' : d.sign2 === false || d.sign2 === 'false' ? '否' : flat(d, 'sign2'),
          sign3: d.sign3 === true || d.sign3 === 'true' ? '是' : d.sign3 === false || d.sign3 === 'false' ? '否' : flat(d, 'sign3'),
          orgCenter: flat(d, 'orgCenter'),
          orgDept1: flat(d, 'orgDept1'),
          orgDept2: flat(d, 'orgDept2'),
          orgGroup: flat(d, 'orgGroup'),
          status: rec.status || '',
          reviewer: rec.reviewer || flat(d, 'reviewer') || '',
          reviewTime: rec.review_time || '',
          reviewComment: rec.review_comment || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F02 评分表 ---
    {
      const sheet = workbook.addWorksheet('F02 评分表');
      sheet.columns = [
        { header: 'traineeName', key: 'traineeName', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'joindate', key: 'joindate', width: 14 },
        { header: 'f02Week', key: 'f02Week', width: 10 },
        { header: 'total', key: 'total', width: 10 },
        { header: 'grade', key: 'grade', width: 10 },
        { header: 'f02MentorScores', key: 'f02MentorScores', width: 40 },
        { header: 'f02TraineeScores', key: 'f02TraineeScores', width: 40 },
        { header: 'f02ManagerScores', key: 'f02ManagerScores', width: 40 },
        { header: 'status', key: 'status', width: 10 },
        { header: 'reviewer', key: 'reviewer', width: 12 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F02')) {
        const d = parseData(rec.data);
        sheet.addRow({
          traineeName: flat(d, 'traineeName') || rec.trainee_name || '',
          mentor: flat(d, 'mentor'),
          joindate: flat(d, 'joindate'),
          f02Week: flat(d, 'f02Week'),
          total: flat(d, 'total'),
          grade: flat(d, 'grade'),
          f02MentorScores: arrStr(d, 'f02MentorScores'),
          f02TraineeScores: arrStr(d, 'f02TraineeScores'),
          f02ManagerScores: arrStr(d, 'f02ManagerScores'),
          status: rec.status || '',
          reviewer: rec.reviewer || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F03 过程评估 ---
    {
      const sheet = workbook.addWorksheet('F03 过程评估');
      sheet.columns = [
        { header: 'traineeName', key: 'traineeName', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'date', key: 'date', width: 14 },
        { header: 'd1', key: 'd1', width: 40 },
        { header: 'd2', key: 'd2', width: 40 },
        { header: 'd3', key: 'd3', width: 40 },
        { header: 'd1Total', key: 'd1Total', width: 10 },
        { header: 'd2Total', key: 'd2Total', width: 10 },
        { header: 'd3Total', key: 'd3Total', width: 10 },
        { header: 'total', key: 'total', width: 10 },
        { header: 'grade', key: 'grade', width: 10 },
        { header: 'comment', key: 'comment', width: 30 },
        { header: 'comment2', key: 'comment2', width: 30 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F03')) {
        const d = parseData(rec.data);
        sheet.addRow({
          traineeName: flat(d, 'traineeName') || rec.trainee_name || '',
          mentor: flat(d, 'mentor'),
          date: flat(d, 'date'),
          d1: arrStr(d, 'd1'),
          d2: arrStr(d, 'd2'),
          d3: arrStr(d, 'd3'),
          d1Total: flat(d, 'd1Total'),
          d2Total: flat(d, 'd2Total'),
          d3Total: flat(d, 'd3Total'),
          total: flat(d, 'total'),
          grade: flat(d, 'grade'),
          comment: flat(d, 'comment'),
          comment2: flat(d, 'comment2'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F04 话术演练 ---
    {
      const sheet = workbook.addWorksheet('F04 话术演练');
      sheet.columns = [
        { header: 'traineeName', key: 'traineeName', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'date', key: 'date', width: 14 },
        { header: 'round', key: 'round', width: 8 },
        { header: 'scene', key: 'scene', width: 30 },
        { header: 'score', key: 'score', width: 10 },
        { header: 'feedback', key: 'feedback', width: 30 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F04')) {
        const d = parseData(rec.data);
        sheet.addRow({
          traineeName: flat(d, 'traineeName') || rec.trainee_name || '',
          mentor: flat(d, 'mentor'),
          date: flat(d, 'date'),
          round: flat(d, 'round'),
          scene: flat(d, 'scene'),
          score: flat(d, 'score'),
          feedback: flat(d, 'feedback'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F05 周复盘 ---
    {
      const sheet = workbook.addWorksheet('F05 周复盘');
      sheet.columns = [
        { header: 'trainee', key: 'trainee', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'week', key: 'week', width: 8 },
        { header: 'date', key: 'date', width: 14 },
        { header: 'c1', key: 'c1', width: 40 },
        { header: 'c2', key: 'c2', width: 40 },
        { header: 'c3', key: 'c3', width: 40 },
        { header: 'progress', key: 'progress', width: 20 },
        { header: 'improvement', key: 'improvement', width: 20 },
        { header: 'nextPlan', key: 'nextPlan', width: 20 },
        { header: 'abnormal', key: 'abnormal', width: 15 },
        { header: 'abnormalContent', key: 'abnormalContent', width: 20 },
        { header: 'mentorSign', key: 'mentorSign', width: 15 },
        { header: 'supervisorSign', key: 'supervisorSign', width: 15 },
        { header: 'signDate', key: 'signDate', width: 14 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F05')) {
        const d = parseData(rec.data);
        // c1-c3 can have sub-fields: actual/standard/reason/form/check/remark
        function formatC(obj, key) {
          if (!obj || !obj[key]) return '';
          const v = obj[key];
          if (typeof v === 'object') {
            return Object.entries(v).map(([k, val]) => `${k}:${val}`).join('; ');
          }
          return String(v);
        }
        sheet.addRow({
          trainee: flat(d, 'trainee') || rec.trainee_name || '',
          mentor: flat(d, 'mentor'),
          week: flat(d, 'week'),
          date: flat(d, 'date'),
          c1: formatC(d, 'c1'),
          c2: formatC(d, 'c2'),
          c3: formatC(d, 'c3'),
          progress: flat(d, 'progress'),
          improvement: flat(d, 'improvement'),
          nextPlan: flat(d, 'nextPlan'),
          abnormal: flat(d, 'abnormal'),
          abnormalContent: flat(d, 'abnormalContent'),
          mentorSign: flat(d, 'mentorSign'),
          supervisorSign: flat(d, 'supervisorSign'),
          signDate: flat(d, 'signDate'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F06 新人心得 ---
    {
      const sheet = workbook.addWorksheet('F06 新人心得');
      sheet.columns = [
        { header: 'trainee', key: 'trainee', width: 12 },
        { header: 'week', key: 'week', width: 8 },
        { header: 'date', key: 'date', width: 14 },
        { header: 'gain', key: 'gain', width: 30 },
        { header: 'trouble', key: 'trouble', width: 30 },
        { header: 'goal', key: 'goal', width: 30 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F06')) {
        const d = parseData(rec.data);
        sheet.addRow({
          trainee: flat(d, 'trainee') || rec.trainee_name || '',
          week: flat(d, 'week'),
          date: flat(d, 'date'),
          gain: flat(d, 'gain'),
          trouble: flat(d, 'trouble'),
          goal: flat(d, 'goal'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F07 录音心得 ---
    {
      const sheet = workbook.addWorksheet('F07 录音心得');
      sheet.columns = [
        { header: 'trainee', key: 'trainee', width: 12 },
        { header: 'audio', key: 'audio', width: 30 },
        { header: 'date', key: 'date', width: 14 },
        { header: 'good', key: 'good', width: 30 },
        { header: 'improve', key: 'improve', width: 30 },
        { header: 'practice', key: 'practice', width: 30 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F07')) {
        const d = parseData(rec.data);
        sheet.addRow({
          trainee: flat(d, 'trainee') || rec.trainee_name || '',
          audio: flat(d, 'audio'),
          date: flat(d, 'date'),
          good: flat(d, 'good'),
          improve: flat(d, 'improve'),
          practice: flat(d, 'practice'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F08 录音评分 ---
    {
      const sheet = workbook.addWorksheet('F08 录音评分');
      sheet.columns = [
        { header: 'trainee', key: 'trainee', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'date', key: 'date', width: 14 },
        { header: 's1', key: 's1', width: 10 },
        { header: 's2', key: 's2', width: 10 },
        { header: 's3', key: 's3', width: 10 },
        { header: 's4', key: 's4', width: 10 },
        { header: 's5', key: 's5', width: 10 },
        { header: 's6', key: 's6', width: 10 },
        { header: 'total', key: 'total', width: 10 },
        { header: 'grade', key: 'grade', width: 10 },
        { header: 'note', key: 'note', width: 30 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F08')) {
        const d = parseData(rec.data);
        sheet.addRow({
          trainee: flat(d, 'trainee') || rec.trainee_name || '',
          mentor: flat(d, 'mentor'),
          date: flat(d, 'date'),
          s1: flat(d, 's1'),
          s2: flat(d, 's2'),
          s3: flat(d, 's3'),
          s4: flat(d, 's4'),
          s5: flat(d, 's5'),
          s6: flat(d, 's6'),
          total: flat(d, 'total'),
          grade: flat(d, 'grade'),
          note: flat(d, 'note'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F09 徒弟评师傅 ---
    {
      const sheet = workbook.addWorksheet('F09 徒弟评师傅');
      sheet.columns = [
        { header: 'trainee', key: 'trainee', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'date', key: 'date', width: 14 },
        { header: 's1', key: 's1', width: 10 },
        { header: 's2', key: 's2', width: 10 },
        { header: 's3', key: 's3', width: 10 },
        { header: 's4', key: 's4', width: 10 },
        { header: 's5', key: 's5', width: 10 },
        { header: 's6', key: 's6', width: 10 },
        { header: 's7', key: 's7', width: 10 },
        { header: 's8', key: 's8', width: 10 },
        { header: 's9', key: 's9', width: 10 },
        { header: 's10', key: 's10', width: 10 },
        { header: 'total', key: 'total', width: 10 },
        { header: 'comment', key: 'comment', width: 30 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F09')) {
        const d = parseData(rec.data);
        sheet.addRow({
          trainee: flat(d, 'trainee') || rec.trainee_name || '',
          mentor: flat(d, 'mentor'),
          date: flat(d, 'date'),
          s1: flat(d, 's1'), s2: flat(d, 's2'), s3: flat(d, 's3'),
          s4: flat(d, 's4'), s5: flat(d, 's5'), s6: flat(d, 's6'),
          s7: flat(d, 's7'), s8: flat(d, 's8'), s9: flat(d, 's9'),
          s10: flat(d, 's10'),
          total: flat(d, 'total'),
          comment: flat(d, 'comment'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F10 主管评师傅 ---
    {
      const sheet = workbook.addWorksheet('F10 主管评师傅');
      sheet.columns = [
        { header: 'supervisor', key: 'supervisor', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'date', key: 'date', width: 14 },
        { header: 's1', key: 's1', width: 10 },
        { header: 's2', key: 's2', width: 10 },
        { header: 's3', key: 's3', width: 10 },
        { header: 's4', key: 's4', width: 10 },
        { header: 's5', key: 's5', width: 10 },
        { header: 's6', key: 's6', width: 10 },
        { header: 's7', key: 's7', width: 10 },
        { header: 'total', key: 'total', width: 10 },
        { header: 'comment', key: 'comment', width: 30 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F10')) {
        const d = parseData(rec.data);
        sheet.addRow({
          supervisor: flat(d, 'supervisor') || rec.submitter_name || '',
          mentor: flat(d, 'mentor'),
          date: flat(d, 'date'),
          s1: flat(d, 's1'), s2: flat(d, 's2'), s3: flat(d, 's3'),
          s4: flat(d, 's4'), s5: flat(d, 's5'), s6: flat(d, 's6'),
          s7: flat(d, 's7'),
          total: flat(d, 'total'),
          comment: flat(d, 'comment'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F11 师傅认证 ---
    {
      const sheet = workbook.addWorksheet('F11 师傅认证');
      sheet.columns = [
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'team', key: 'team', width: 15 },
        { header: 'date', key: 'date', width: 14 },
        { header: 'months', key: 'months', width: 10 },
        { header: 'mentorCount', key: 'mentorCount', width: 10 },
        { header: 'level', key: 'level', width: 12 },
        { header: 'self', key: 'self', width: 20 },
        { header: 'autoLevel', key: 'autoLevel', width: 12 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F11')) {
        const d = parseData(rec.data);
        sheet.addRow({
          mentor: flat(d, 'mentor') || rec.submitter_name || '',
          team: flat(d, 'team'),
          date: flat(d, 'date'),
          months: flat(d, 'months'),
          mentorCount: flat(d, 'count'),
          level: flat(d, 'level'),
          self: flat(d, 'self'),
          autoLevel: flat(d, 'autoLevel'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F12 激励核算 ---
    {
      const sheet = workbook.addWorksheet('F12 激励核算');
      sheet.columns = [
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'masterTarget', key: 'masterTarget', width: 15 },
        { header: 'month', key: 'month', width: 12 },
        { header: 'p1', key: 'p1', width: 10 },
        { header: 'p2', key: 'p2', width: 10 },
        { header: 'p3', key: 'p3', width: 10 },
        { header: 'r1', key: 'r1', width: 10 },
        { header: 'r2', key: 'r2', width: 10 },
        { header: 'deduct', key: 'deduct', width: 10 },
        { header: 'deductNote', key: 'deductNote', width: 20 },
        { header: 'm1', key: 'm1', width: 10 },
        { header: 'm2', key: 'm2', width: 10 },
        { header: 'm3', key: 'm3', width: 10 },
        { header: 'm4', key: 'm4', width: 10 },
        { header: 'total', key: 'total', width: 10 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F12')) {
        const d = parseData(rec.data);
        sheet.addRow({
          mentor: flat(d, 'mentor') || rec.submitter_name || '',
          masterTarget: flat(d, 'masterTarget'),
          month: flat(d, 'month'),
          p1: flat(d, 'p1'), p2: flat(d, 'p2'), p3: flat(d, 'p3'),
          r1: flat(d, 'r1'), r2: flat(d, 'r2'),
          deduct: flat(d, 'deduct'),
          deductNote: flat(d, 'deductNote'),
          m1: flat(d, 'm1'), m2: flat(d, 'm2'), m3: flat(d, 'm3'), m4: flat(d, 'm4'),
          total: flat(d, 'total'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F13 60天对标 ---
    {
      const sheet = workbook.addWorksheet('F13 60天对标');
      sheet.columns = [
        { header: 'trainee', key: 'trainee', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'joindate', key: 'joindate', width: 14 },
        { header: 'date', key: 'date', width: 14 },
        { header: 'perf', key: 'perf', width: 20 },
        { header: 'compare', key: 'compare', width: 20 },
        { header: 'result', key: 'result', width: 15 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F13')) {
        const d = parseData(rec.data);
        sheet.addRow({
          trainee: flat(d, 'trainee') || rec.trainee_name || '',
          mentor: flat(d, 'mentor'),
          joindate: flat(d, 'joindate'),
          date: flat(d, 'date'),
          perf: flat(d, 'perf'),
          compare: flat(d, 'compare'),
          result: flat(d, 'result'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- F14 汇总台账 ---
    {
      const sheet = workbook.addWorksheet('F14 汇总台账');
      sheet.columns = [
        { header: 'period', key: 'period', width: 15 },
        { header: 'batch', key: 'batch', width: 10 },
        { header: 'author', key: 'author', width: 12 },
        { header: 'traineeCount', key: 'traineeCount', width: 10 },
        { header: 'graduate', key: 'graduate', width: 10 },
        { header: 'avg', key: 'avg', width: 10 },
        { header: 'note', key: 'note', width: 30 },
        { header: 'status', key: 'status', width: 10 },
      ];
      addCommonCols(sheet);
      for (const rec of allRecords.filter(r => r.code === 'F14')) {
        const d = parseData(rec.data);
        sheet.addRow({
          period: flat(d, 'period'),
          batch: flat(d, 'batch'),
          author: flat(d, 'author') || rec.submitter_name || '',
          traineeCount: flat(d, 'count'),
          graduate: flat(d, 'graduate'),
          avg: flat(d, 'avg'),
          note: flat(d, 'note'),
          status: rec.status || '',
          ...commonRowData(rec),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // ═══════════════════════════════════════════════════════
    // PART B: Analysis Sheets
    // ═══════════════════════════════════════════════════════

    // Build a record lookup by trainee_name for analysis
    const recordsByTrainee = {};
    for (const rec of allRecords) {
      const tn = rec.trainee_name || '';
      if (!tn) continue;
      if (!recordsByTrainee[tn]) recordsByTrainee[tn] = [];
      recordsByTrainee[tn].push(rec);
    }

    // --- 学员汇总 ---
    {
      const sheet = workbook.addWorksheet('学员汇总');
      sheet.columns = [
        { header: 'name', key: 'name', width: 12 },
        { header: 'center', key: 'center', width: 15 },
        { header: 'dept1', key: 'dept1', width: 15 },
        { header: 'dept2', key: 'dept2', width: 15 },
        { header: 'team', key: 'team', width: 12 },
        { header: 'mentor', key: 'mentor', width: 12 },
        { header: 'supervisor', key: 'supervisor', width: 12 },
        { header: 'joinDate', key: 'joinDate', width: 14 },
        { header: 'status', key: 'status', width: 10 },
        { header: 'week', key: 'week', width: 8 },
        { header: 'traineeScore', key: 'traineeScore', width: 10 },
        { header: 'f01Signed', key: 'f01Signed', width: 12 },
        { header: 'totalRecords', key: 'totalRecords', width: 12 },
        { header: 'completedRecords', key: 'completedRecords', width: 16 },
        { header: 'avgScore', key: 'avgScore', width: 10 },
        { header: 'daysInTraining', key: 'daysInTraining', width: 16 },
      ];

      // Fetch trainees based on permission
      let traineeSql = 'SELECT * FROM trainees';
      let traineeParams = [];
      if (role === 'trainee') {
        traineeSql += ' WHERE name = ?';
        traineeParams = [user.name];
      } else if (role === 'master') {
        traineeSql += ' WHERE mentor = ?';
        traineeParams = [user.name];
      } else if (role === 'trainer') {
        traineeSql += ' WHERE center = ?';
        traineeParams = [user.center || ''];
      } else if (role === 'manager') {
        traineeSql += ' WHERE center = ? AND dept1 = ?';
        traineeParams = [user.center || '', user.dept1 || ''];
      }
      const [trainees] = await pool.execute(traineeSql, traineeParams);

      for (const t of trainees) {
        const recs = recordsByTrainee[t.name] || [];
        const totalRecs = recs.length;
        const completedRecs = recs.filter(r => r.wf_step === 'completed' || ['已完成', '已审核'].includes(r.status)).length;
        const scores = recs.map(r => parseFloat(r.score)).filter(s => !isNaN(s) && s > 0);
        const avgScore = scores.length > 0 ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : '';
        const daysInTraining = t.join_date ? Math.floor((Date.now() - new Date(t.join_date).getTime()) / 86400000) : '';

        sheet.addRow({
          name: t.name,
          center: t.center || '',
          dept1: t.dept1 || '',
          dept2: t.dept2 || '',
          team: t.team || '',
          mentor: t.mentor || '',
          supervisor: t.supervisor || '',
          joinDate: t.join_date ? fmtShanghai(t.join_date, 10) : '',
          status: t.status || '',
          week: t.week || '',
          traineeScore: t.score || 0,
          f01Signed: t.f01_signed ? '是' : '否',
          totalRecords: totalRecs,
          completedRecords: completedRecs,
          avgScore,
          daysInTraining,
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- 师傅工作量 ---
    {
      const sheet = workbook.addWorksheet('师傅工作量');
      sheet.columns = [
        { header: 'name', key: 'name', width: 12 },
        { header: 'currentTrainees', key: 'currentTrainees', width: 16 },
        { header: 'totalTraineesEver', key: 'totalTraineesEver', width: 18 },
        { header: 'completedTrainees', key: 'completedTrainees', width: 18 },
        { header: 'avgTraineeScore', key: 'avgTraineeScore', width: 16 },
        { header: 'formsReviewed', key: 'formsReviewed', width: 14 },
        { header: 'avgReviewDays', key: 'avgReviewDays', width: 14 },
      ];

      // Get all masters (users with role master)
      let masterSql = "SELECT * FROM users WHERE role = 'master'";
      let masterParams = [];
      if (role === 'trainer') {
        masterSql += ' AND center = ?';
        masterParams = [user.center || ''];
      } else if (role === 'manager') {
        masterSql += ' AND center = ? AND dept1 = ?';
        masterParams = [user.center || '', user.dept1 || ''];
      }
      const [masters] = await pool.execute(masterSql, masterParams);

      for (const m of masters) {
        // Current trainees
        const [curTrainees] = await pool.execute(
          "SELECT COUNT(*) as cnt FROM trainees WHERE mentor = ? AND status = '在训'",
          [m.name]
        );
        // Total trainees ever
        const [totalT] = await pool.execute(
          'SELECT COUNT(*) as cnt FROM trainees WHERE mentor = ?',
          [m.name]
        );
        // Completed trainees
        const [compT] = await pool.execute(
          "SELECT COUNT(*) as cnt FROM trainees WHERE mentor = ? AND status = '已出师'",
          [m.name]
        );
        // Average trainee score
        const [avgScore] = await pool.execute(
          'SELECT AVG(score) as avgScore FROM trainees WHERE mentor = ?',
          [m.name]
        );
        // Forms reviewed (records where this master was reviewer)
        const [reviewed] = await pool.execute(
          "SELECT COUNT(*) as cnt FROM records WHERE reviewer = ? AND wf_step = 'completed'",
          [m.name]
        );
        // Average review days: from submit_time to review_time for completed records
        const [avgDays] = await pool.execute(
          "SELECT AVG(DATEDIFF(review_time, submit_time)) as avgDays FROM records WHERE reviewer = ? AND review_time IS NOT NULL AND submit_time IS NOT NULL",
          [m.name]
        );

        sheet.addRow({
          name: m.name,
          currentTrainees: curTrainees[0]?.cnt || 0,
          totalTraineesEver: totalT[0]?.cnt || 0,
          completedTrainees: compT[0]?.cnt || 0,
          avgTraineeScore: formatAverage(avgScore[0]?.avgScore),
          formsReviewed: reviewed[0]?.cnt || 0,
          avgReviewDays: formatAverage(avgDays[0]?.avgDays),
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- 审批效率 ---
    {
      const sheet = workbook.addWorksheet('审批效率');
      sheet.columns = [
        { header: 'formCode', key: 'formCode', width: 10 },
        { header: 'traineeName', key: 'traineeName', width: 12 },
        { header: 'submitTime', key: 'submitTime', width: 20 },
        { header: 'firstReviewTime', key: 'firstReviewTime', width: 20 },
        { header: 'completedTime', key: 'completedTime', width: 20 },
        { header: 'totalDays', key: 'totalDays', width: 12 },
        { header: 'reviewDays', key: 'reviewDays', width: 12 },
        { header: 'currentStep', key: 'currentStep', width: 12 },
        { header: 'status', key: 'status', width: 10 },
      ];

      for (const rec of allRecords) {
        const submitTime = rec.submit_time ? new Date(rec.submit_time) : null;
        const reviewTime = rec.review_time ? new Date(rec.review_time) : null;
        const isCompleted = rec.wf_step === 'completed' || ['已完成', '已审核'].includes(rec.status);

        // firstReviewTime from review_logs
        let firstReviewTime = null;
        const logs = parseData(rec.review_logs);
        if (Array.isArray(logs) && logs.length > 0) {
          const firstLog = logs[0];
          if (firstLog?.reviewTime) firstReviewTime = new Date(firstLog.reviewTime);
          else if (firstLog?.time) firstReviewTime = new Date(firstLog.time);
          else if (firstLog?.review_time) firstReviewTime = new Date(firstLog.review_time);
        }
        if (!firstReviewTime && reviewTime) firstReviewTime = reviewTime;

        const totalDays = (isCompleted && submitTime && reviewTime)
          ? ((reviewTime - submitTime) / 86400000).toFixed(1)
          : (submitTime ? ((Date.now() - submitTime.getTime()) / 86400000).toFixed(1) : '');
        const reviewDays = (firstReviewTime && submitTime)
          ? ((firstReviewTime - submitTime) / 86400000).toFixed(1)
          : '';

        sheet.addRow({
          formCode: rec.code,
          traineeName: rec.trainee_name || '',
          submitTime: rec.submit_time || '',
          firstReviewTime: firstReviewTime ? fmtShanghai(firstReviewTime) : '',
          completedTime: (isCompleted && reviewTime) ? fmtShanghai(reviewTime) : '',
          totalDays,
          reviewDays,
          currentStep: rec.wf_step || '',
          status: rec.status || '',
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- 分中心统计 ---
    {
      const sheet = workbook.addWorksheet('分中心统计');
      sheet.columns = [
        { header: 'center', key: 'center', width: 15 },
        { header: 'totalTrainees', key: 'totalTrainees', width: 14 },
        { header: 'activeTrainees', key: 'activeTrainees', width: 14 },
        { header: 'graduatedTrainees', key: 'graduatedTrainees', width: 18 },
        { header: 'avgScore', key: 'avgScore', width: 10 },
        { header: 'avgWeek', key: 'avgWeek', width: 12 },
        { header: 'totalForms', key: 'totalForms', width: 12 },
        { header: 'completionRate', key: 'completionRate', width: 14 },
      ];

      // Fetch centers based on permission
      let centerSql = "SELECT DISTINCT center FROM trainees WHERE center != ''";
      let centerParams = [];
      if (role === 'trainer') {
        centerSql = "SELECT DISTINCT center FROM trainees WHERE center = ?";
        centerParams = [user.center || ''];
      } else if (role === 'manager') {
        centerSql = "SELECT DISTINCT center FROM trainees WHERE center = ? AND dept1 = ?";
        centerParams = [user.center || '', user.dept1 || ''];
      }
      const [centers] = await pool.execute(centerSql, centerParams);

      for (const c of centers) {
        const centerName = c.center;
        if (!centerName) continue;

        const [totalT] = await pool.execute(
          'SELECT COUNT(*) as cnt FROM trainees WHERE center = ?', [centerName]
        );
        const [activeT] = await pool.execute(
          "SELECT COUNT(*) as cnt FROM trainees WHERE center = ? AND status = '在训'", [centerName]
        );
        const [gradT] = await pool.execute(
          "SELECT COUNT(*) as cnt FROM trainees WHERE center = ? AND status = '已出师'", [centerName]
        );
        const [avgScoreRes] = await pool.execute(
          'SELECT AVG(score) as avgScore FROM trainees WHERE center = ?', [centerName]
        );
        const [avgWeekRes] = await pool.execute(
          'SELECT AVG(week) as avgWeek FROM trainees WHERE center = ?', [centerName]
        );

        // Forms for this center's records
        const [totalForms] = await pool.execute(
          "SELECT COUNT(*) as cnt FROM records WHERE submitter_center = ?", [centerName]
        );
        const [completedForms] = await pool.execute(
          "SELECT COUNT(*) as cnt FROM records WHERE submitter_center = ? AND (wf_step = 'completed' OR status IN ('已完成','已审核'))", [centerName]
        );

        const total = totalForms[0]?.cnt || 0;
        const completed = completedForms[0]?.cnt || 0;

        sheet.addRow({
          center: centerName,
          totalTrainees: totalT[0]?.cnt || 0,
          activeTrainees: activeT[0]?.cnt || 0,
          graduatedTrainees: gradT[0]?.cnt || 0,
          avgScore: formatAverage(avgScoreRes[0]?.avgScore),
          avgWeek: formatAverage(avgWeekRes[0]?.avgWeek),
          totalForms: total,
          completionRate: total > 0 ? ((completed / total) * 100).toFixed(1) + '%' : '',
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // --- 审计日志 ---
    {
      const sheet = workbook.addWorksheet('审计日志');
      sheet.columns = [
        { header: 'id', key: 'id', width: 10 },
        { header: 'userName', key: 'userName', width: 12 },
        { header: 'userRole', key: 'userRole', width: 12 },
        { header: 'action', key: 'action', width: 12 },
        { header: 'targetType', key: 'targetType', width: 12 },
        { header: 'targetId', key: 'targetId', width: 15 },
        { header: 'detail', key: 'detail', width: 40 },
        { header: 'ip', key: 'ip', width: 15 },
        { header: 'createdAt', key: 'createdAt', width: 20 },
      ];

      let auditSql = 'SELECT * FROM audit_log';
      let auditParams = [];
      // Non-admin only see their own audit logs
      if (role !== 'admin') {
        auditSql += ' WHERE user_name = ?';
        auditParams = [user.name];
      }
      auditSql += ' ORDER BY created_at DESC LIMIT 5000';
      const [auditRows] = await pool.execute(auditSql, auditParams);

      for (const row of auditRows) {
        sheet.addRow({
          id: row.id,
          userName: row.user_name,
          userRole: row.user_role,
          action: row.action,
          targetType: row.target_type || '',
          targetId: row.target_id || '',
          detail: row.detail ? (typeof row.detail === 'string' ? row.detail : JSON.stringify(row.detail)) : '',
          ip: row.ip || '',
          createdAt: row.created_at || '',
        });
      }
      styleHeader(sheet); localizeHeaders(sheet);
    }

    // ── Generate and send Excel file ──
    const dateStr = dateShanghai();
    const hasFilter = filterStart || filterEnd || filterCenter || filterForms;
    const fileName = hasFilter ? `带教系统_筛选导出_${dateStr}.xlsx` : `带教系统_全量导出_${dateStr}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"`);

    await workbook.xlsx.write(res);
    res.end();

    // Audit log the export
    auditLog(user, 'export', 'data', 'all', { role, recordCount: allRecords.length }, req.ip);
  } catch (e) {
    console.error('[EXPORT ERROR]', e.message, e.stack);
    res.status(500).json({ error: '导出失败，请稍后重试' });
  }
});

// ── API 404 处理 ──
app.use('/api/*', (req, res) => {
  res.status(404).json({ error: '接口不存在' });
});

// ── 全局错误处理 ──
app.use((err, req, res, next) => {
  // 安全修复 #9: 错误脱敏
  console.error(`[ERROR] ${req.method} ${req.path}:`, err.message);
  // BUG-2修复: body解析错误返回明确提示
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: '提交数据过大，请精简内容后重试' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: '请求格式错误，请刷新页面后重试' });
  }
  res.status(500).json({ error: '服务内部错误' });
});

// ── P0修复：进程级错误处理，防止 unhandledRejection 导致 PM2 崩溃重启 ──
process.on('unhandledRejection', (reason, promise) => {
  console.error('[UNHANDLED REJECTION]', reason instanceof Error ? reason.message : reason);
});
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err.message, err.stack);
});

// ── 启动 ──
async function start() {
  try {
    await initDB();
    // BUG-19修复: 启动时清理90天前的审计日志
    try {
      const [result] = await pool.execute(
        'DELETE FROM audit_log WHERE created_at < DATE_SUB(NOW(), INTERVAL 90 DAY)'
      );
      if (result.affectedRows > 0)
        console.log(`   审计日志已清理 ${result.affectedRows} 条过期记录`);
    } catch (e) {
      console.error('[AUDIT CLEANUP]', e.message);
    }
    const server = app.listen(PORT, () => {
      console.log(`\n🚀 带教管理系统后端已启动`);
      console.log(`   端口: ${PORT}`);
      console.log(`   环境: ${process.env.NODE_ENV || 'development'}`);
      console.log(`   健康检查: http://localhost:${PORT}/api/health`);
      console.log(`   认证: JWT (${JWT_EXPIRES})`);
      console.log(`   数据库: MySQL\n`);
    });

    // 优雅停机
    async function shutdown(signal) {
      console.log(`\n⏹️  收到 ${signal}，正在优雅关闭...`);
      // P1修复：清理定时器，防止停机过程中触发 unhandledRejection
      clearInterval(_ivGlobalRate);
      clearInterval(_ivHealthCheck);
      clearInterval(_ivLoginAttempts);
      server.close(async () => {
        console.log('   HTTP 服务器已关闭');
        if (pool) {
          await pool.end().catch(() => {});
          console.log('   MySQL 连接池已关闭');
        }
        process.exit(0);
      });
      // 10秒后强制退出
      setTimeout(() => {
        process.exit(1);
      }, 10000);
    }
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (e) {
    console.error('❌ 启动失败:', e.message);
    process.exit(1);
  }
}

start();
