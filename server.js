/**
 * 传发金融·标准带教管理系统 — 后端服务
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
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');


// ── 前端SHA-256密码兼容 ──────────────────────────────────
const PASSWORD_SALT = process.env.PASSWORD_SALT || 'daijiao-2025';
function sha256Verify(input, storedHash) {
  const inputHash = crypto.createHash('sha256').update(PASSWORD_SALT + ':' + input).digest('hex');
  const expected = 'sha256:' + inputHash;
  // P2修复：使用恒定时间比较防止时序侧信道
  if (storedHash.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(storedHash), Buffer.from(expected));
}

const app = express();
// P2修复：信任反向代理，使 req.ip 正确解析 X-Forwarded-For
app.set('trust proxy', 1);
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
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.tailwindcss.com", "https://cdn.jsdelivr.net"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'"],
      scriptSrcAttr: ["'unsafe-inline'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

// ── 安全修复 #5: CORS 白名单（严格模式）──
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000').split(',').map(s => s.trim());
app.use(cors({
  origin: (origin, cb) => {
    // 允许无 origin 请求（同源、Postman、IP直接访问）
    if (!origin) return cb(null, true);
    // 严格白名单：仅允许配置的来源
    if (allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
      cb(null, true);
    } else {
      cb(null, false);
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// ── 安全修复 #3: Body 限制 ──
// P0修复：/api/db 全量导入需要更大 body 限制(20MB)，其他路由保持 2MB
const jsonParser = express.json({ limit: MAX_BODY_BYTES });
const jsonParserLarge = express.json({ limit: 20 * 1024 * 1024 });
app.use((req, res, next) => {
  if (req.path === '/api/db' && req.method === 'POST') {
    jsonParserLarge(req, res, next);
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
      console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
    }
  });
  next();
});

// ── 全局速率限制（内存 Map，每 IP 每分钟 200 次）──
const GLOBAL_RATE = new Map();
// P1修复：保存 setInterval ID 用于优雅停机时清理
let _ivGlobalRate, _ivHealthCheck, _ivLoginAttempts;
_ivGlobalRate = setInterval(() => { GLOBAL_RATE.clear(); }, 60000);
app.use((req, res, next) => {
  if (req.path === '/api/health') return next();
  const ip = req.ip || req.connection.remoteAddress;
  const rec = GLOBAL_RATE.get(ip) || { count: 0 };
  rec.count++;
  GLOBAL_RATE.set(ip, rec);
  if (rec.count > 200) {
    return res.status(429).json({ error: '请求过于频繁，请稍后再试' });
  }
  next();
});

// ── 静态文件（仅暴露前端页面，不暴露源码/配置/数据）──
app.get('/', (req, res) => {
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'index.html'));
});
// 前端依赖的 JS 文件
app.get('/api-adapter.js', (req, res) => {
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'api-adapter.js'));
});
app.get('/logo.png', (req, res) => {
  res.sendFile(path.join(__dirname, 'logo.png'));
});
app.use('/docs', express.static(path.join(__dirname, 'docs')));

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

  // 自动迁移：补齐缺失字段（MySQL 5.7 兼容，INFORMATION_SCHEMA）
  try {
    const [userCols] = await pool.execute(
      "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'"
    );
    const userColsSet = new Set(userCols.map(r => r.COLUMN_NAME));
    if (!userColsSet.has('pwd_changed')) {
      await pool.execute("ALTER TABLE users ADD COLUMN pwd_changed BOOLEAN DEFAULT FALSE COMMENT '是否已修改过密码' AFTER level");
      console.log('  ✅ 已自动添加 users.pwd_changed 字段');
    }
  } catch(e) {
    console.warn('  ⚠️ users 自动迁移失败，不影响启动');
  }

  // 自动迁移：records 表补齐缺失字段（修复旧部署 POST 500）
  // INSERT 语句需要 26 列（含 id 到 submit_time），旧 schema 可能少了 review_comment/review_logs/wf_step 等列
  try {
    const [recCols] = await pool.execute(
      "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'records'"
    );
    const recColsSet = new Set(recCols.map(r => r.COLUMN_NAME));
    const EXPECTED_COLS = {
      'wf_step': 'VARCHAR(20) DEFAULT ""',
      'wf_reject_step': 'VARCHAR(20) DEFAULT ""',
      'reviewer': 'VARCHAR(50) DEFAULT ""',
      'review_time': 'DATETIME DEFAULT NULL',
      'review_comment': 'TEXT DEFAULT NULL',
      'review_logs': 'JSON DEFAULT NULL',
      'submit_time': 'DATETIME DEFAULT CURRENT_TIMESTAMP',
      'score': 'DECIMAL(5,1) DEFAULT NULL',
      'grade': 'VARCHAR(20) DEFAULT NULL',
      'mentor_name': 'VARCHAR(50) DEFAULT NULL',
      'form_date': 'DATE DEFAULT NULL',
    };
    // P0修复：检查 trainee_id 列宽，旧 schema 是 VARCHAR(20) 不足以存储 UUID 格式 ID
    if (recColsSet.has('trainee_id')) {
      try {
        await pool.execute("ALTER TABLE records MODIFY COLUMN trainee_id VARCHAR(64) NOT NULL DEFAULT ''");
      } catch {}
    }
    let migratedCount = 0;
    for (const [colName, colDef] of Object.entries(EXPECTED_COLS)) {
      if (!recColsSet.has(colName)) {
        await pool.execute(`ALTER TABLE records ADD COLUMN \`${colName}\` ${colDef}`);
        migratedCount++;
      }
    }
    if (migratedCount > 0) {
      console.log(`  ✅ 已自动添加 records 表 ${migratedCount} 个缺失字段`);
      // 补齐缺失字段后重建索引
      const INDEXES_TO_ADD = {
        idx_wf_step: 'wf_step', idx_reviewer: 'reviewer',
        idx_submit_time: 'submit_time', idx_score: 'score',
        idx_mentor_name: 'mentor_name', idx_form_date: 'form_date',
      };
      for (const [idxName, idxCol] of Object.entries(INDEXES_TO_ADD)) {
        try {
          await pool.execute(`ALTER TABLE records ADD INDEX ${idxName} (${idxCol})`);
        } catch {}
      }
    }
  } catch(e) {
    console.warn('  ⚠️ records 自动迁移失败，不影响启动');
  }
  // 连接池健康检查
  _ivHealthCheck = setInterval(async () => {
    try { await pool.execute('SELECT 1'); } 
    catch (e) { console.error('[DB POOL ERROR]', e.message); }
  }, 30000);
}

// ── 安全修复 #6: docId 正则校验 ──
const DOCID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
function validateDocId(docId) {
  if (!docId || !DOCID_REGEX.test(docId)) {
    throw new Error('无效的 docId');
  }
}

// ── 安全修复 #2: 限速 ──
const LOGIN_ATTEMPTS = new Map();
const RATE_LIMIT = 30;
const RATE_WINDOW = 60 * 1000;

_ivLoginAttempts = setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of LOGIN_ATTEMPTS) {
    if (now >= rec.resetAt) LOGIN_ATTEMPTS.delete(ip);
  }
}, RATE_WINDOW);

function checkRateLimit(ip) {
  const rec = LOGIN_ATTEMPTS.get(ip);
  if (!rec) return true;
  if (Date.now() >= rec.resetAt) { LOGIN_ATTEMPTS.delete(ip); return true; }
  return rec.count < RATE_LIMIT;
}

function recordAttempt(ip) {
  let rec = LOGIN_ATTEMPTS.get(ip);
  if (!rec || Date.now() >= rec.resetAt) {
    rec = { count: 0, resetAt: Date.now() + RATE_WINDOW };
    LOGIN_ATTEMPTS.set(ip, rec);
  }
  rec.count++;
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
      'SELECT id, username, name, role, center, dept1, dept2, position, level, status FROM users WHERE id=? LIMIT 1',
      [payload.id]
    );
    if (rows.length === 0 || rows[0].status !== 'active') {
      return res.status(401).json({ error: '用户不存在或已禁用' });
    }
    // 所有 API 使用数据库中的实时角色/组织范围，避免旧 JWT 在角色变更后继续越权。
    req.user = rows[0];
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Token 已过期或无效' });
  }
}

// ── 审计日志 ──
async function auditLog(user, action, targetType, targetId, detail, ip) {
  try {
    await pool.execute(
      'INSERT INTO audit_log (user_name, user_role, action, target_type, target_id, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [user.name, user.role, action, targetType, targetId, JSON.stringify(detail || {}), ip || '']
    );
  } catch (e) {
    // P1修复：审计日志DB写入失败时降级到文件日志，不静默吞错
    try {
      const logDir = path.join(__dirname, 'logs');
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      fs.appendFileSync(path.join(logDir, 'audit-fallback.log'),
        `[${new Date().toISOString()}] ${user?.name||'?'}(${user?.role||'?'}) ${action} ${targetType}:${targetId} ${JSON.stringify(detail||{})} ip=${ip||''}\n`);
    } catch {}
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
    result.form_date = normalizeFormDate(data.date || data.startDate || data.f01Start || data.month);
    // 按表单类型提取评分
    if (code === 'F02') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) { result.score = total; result.grade = data.grade || null; }
    } else if (code === 'F03') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) result.score = total;
    } else if (code === 'F04') {
      const s = parseFloat(data.score);
      if (!isNaN(s)) result.score = s;
    } else if (code === 'F08') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) { result.score = total; result.grade = data.grade || null; }
    } else if (code === 'F09') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) { result.score = total; result.grade = data.grade || null; }
    } else if (code === 'F10') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total) && total > 0) { result.score = total; result.grade = data.grade || null; }
    } else if (code === 'F12') {
      const total = parseFloat(String(data.total || '').replace(/[^\d.]/g, ''));
      if (!isNaN(total)) result.score = total;
    }
  } catch (e) { /* 提取失败不阻塞业务 */ }
  return result;
}

// ── 服务端工作流/权限不变量 ───────────────────────────────
// 前端 ROLE_CONFIG 只能决定 UI；真正的创建、审批、流转权限必须在 API 层再次校验。
const VALID_CODES = ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10','F11','F12','F13','F14'];
const FORM_CREATE_ROLES = {
  F01: ['trainee'], F02: ['master'], F03: ['master'], F04: ['master'], F05: ['master'],
  F06: ['trainee'], F07: ['trainee'], F08: ['trainer'], F09: ['trainee'], F10: ['manager'],
  F11: ['candidate'], F12: ['trainer'], F13: ['trainer'], F14: ['trainer'],
};
const WORKFLOW_STEPS = {
  F01: { trainee:'trainee', master:'master', manager:'manager' },
  F02: { master:'master', trainee:'trainee', manager:'manager', trainer:'trainer' },
  F03: { submitter:'master', trainer:'trainer' },
  F04: { submitter:'master' },
  F05: { master:'master', trainer:'trainer' },
  F06: { submitter:'trainee', master:'master' },
  F07: { submitter:'trainee', master:'master' },
  F08: { submitter:'trainer' },
  F09: { trainee:'trainee', reviewer:'trainer' },
  F10: { manager:'manager', reviewer:'trainer' },
  F11: { submitter:'candidate' },
  F12: { submitter:'trainer', reviewer:'trainer' },
  F13: { submitter:'trainer', reviewer:'trainer' },
  F14: { submitter:'trainer', reviewer:'trainer' },
};
const WORKFLOW_ORDER = {
  F01: ['trainee','master','manager'],
  F02: ['master','trainee','manager','trainer'],
  F03: ['submitter','trainer'], F04: ['submitter'], F05: ['master','trainer'],
  F06: ['submitter','master'], F07: ['submitter','master'],
  F08: ['submitter'], F09: ['trainee','reviewer'], F10: ['manager','reviewer'],
  F11: ['submitter'],
  F12: ['submitter','reviewer'], F13: ['submitter','reviewer'], F14: ['submitter','reviewer'],
};
const TERMINAL_STATUSES = new Set(['已完成', '已审核']);
// 创建即应进入下一审批人的表单：提交动作本身不应停留在 submitter/trainee/manager 步骤。
const AUTO_ROUTE_ON_CREATE = new Set(['F01','F03','F05','F06','F07','F09','F10','F12','F13','F14']);
const WORKFLOW_STEP_STATUS = {
  F01: { master: '待师傅审批', manager: '待主管审批' },
  F03: { trainer: '待审核' },
  F05: { trainer: '待审核' },
  F06: { master: '待师傅审批' },
  F07: { master: '待师傅审批' },
  F09: { reviewer: '待审核' },
  F10: { reviewer: '待审核' },
  F12: { reviewer: '待审核' },
  F13: { reviewer: '待审核' },
  F14: { reviewer: '待审核' },
};

function parseJsonMaybe(value, fallback = {}) {
  if (!value) return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

function isTerminalState(status, wfStep) {
  return wfStep === 'completed' || TERMINAL_STATUSES.has(status || '');
}

async function getUserProfile(jwtUser) {
  const [rows] = await pool.execute('SELECT id, username, name, role, center, dept1, dept2, position, level, status FROM users WHERE id=?', [jwtUser.id]);
  return rows[0] || jwtUser;
}

async function getTraineeByName(name) {
  if (!name) return null;
  const [rows] = await pool.execute('SELECT * FROM trainees WHERE name=? LIMIT 1', [name]);
  return rows[0] || null;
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
  if (user.role === 'trainee') return (sessionLike.trainee_name || sessionLike.traineeName) === user.name;
  if (user.role === 'master') return (sessionLike.master_name || sessionLike.masterName) === user.name;
  return false;
}

function allowedWorkflowTransition(code, fromStep, toStep, toStatus) {
  const order = WORKFLOW_ORDER[code];
  if (!order || !fromStep) return false;
  if (TERMINAL_STATUSES.has(toStatus || '') && toStep !== 'completed') return false;
  if (toStatus === '已驳回' && toStep === fromStep) return true;
  if (toStep === fromStep) return true; // F02 分周保存等同阶段更新，但不能写终态 status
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
      return data.master === user.name || data.f01Mentor === user.name || data.f02Mentor === user.name || trainee?.mentor === user.name;
    }
    if (expectedRole === 'manager') {
      return data.supervisor === user.name || data.f01Supervisor === user.name || trainee?.supervisor === user.name;
    }
    if (expectedRole === 'trainer') return sameCenter(user, dbRec, trainee);
    return false;
  }
  // 仅 F04/F08 submitter 步可绕过角色校验
  // NOTE: WORKFLOW_STEPS.F04=['submitter'] 和 WORKFLOW_STEPS.F08=['submitter'] 中的 'submitter' 不是角色名，
  // 所以 expectedRole 为 undefined。必须将 bypass 移到 expectedRole 检查之前。
  if ((code === 'F04' || code === 'F08') && step === 'submitter' && dbRec.submitter_name === user.name) return true;

  const expectedRole = WORKFLOW_STEPS[code]?.[step];
  if (!expectedRole) return false;

  const data = parseJsonMaybe(dbRec.data, {});
  const traineeName = dbRec.trainee_name || data.trainee || data.name || '';
  const trainee = await getTraineeByName(traineeName);

  if (code === 'F04' && step === 'submitter' && dbRec.submitter_name === user.name) return true;

  // 第二步检查角色
  if (user.role !== expectedRole) return false;
  if (expectedRole === 'trainee') return traineeName === user.name;
  if (expectedRole === 'master') {
    return data.master === user.name || data.f01Mentor === user.name || data.f02Mentor === user.name || trainee?.mentor === user.name;
  }
  if (expectedRole === 'manager') {
    return data.supervisor === user.name || data.f01Supervisor === user.name || trainee?.supervisor === user.name;
  }
  if (expectedRole === 'trainer') {
    // 培训/人才发展按分中心管理；本人提交的 F12-F14 也允许自审。
    // P0修复：F12/F13/F14 的 reviewer 步骤禁止提交人自审（submitter!==self）
    if (['F12','F13','F14'].includes(code) && step !== 'submitter' && dbRec.submitter_name === user.name) {
      return false;
    }
    return sameCenter(user, dbRec, trainee);
  }
  return false;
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
    const allowSubmittedToNextStep = AUTO_ROUTE_ON_CREATE.has(r.code) && user.role === creatorRole && r.wf_step === nextStep;
    if (r.wf_step && r.wf_step !== firstStep && !allowSubmittedToNextStep) return '新记录工作流步骤非法';
    if (isTerminalState(r.status, r.wf_step)) return '新记录不可直接创建为完成态';
  } else if (r.code !== 'F11' && isTerminalState(r.status, r.wf_step)) {
    return '新记录不可直接创建为完成态';
  }

  if (user.role === 'trainee' && r.trainee_name && r.trainee_name !== user.name) return '徒弟只能提交本人记录';
  return null;
}

// ═══════════════════════════════════════════════════════
// API 路由
// ═══════════════════════════════════════════════════════

// ── 健康检查 (无需认证) ──
app.get('/api/health', async (req, res) => {
  try {
    await pool.execute('SELECT 1');
    res.json({
      status: 'ok',
      uptime: Math.floor(process.uptime()),
      dbConnected: true,
      authConfigured: !!process.env.JWT_SECRET,
      memRSS: Math.round(process.memoryUsage().rss / 1024 / 1024) + 'MB',
    });
  } catch (e) {
    res.status(503).json({ status: 'error', dbConnected: false });
  }
});

// ── 登录 ──
app.post('/api/auth/login', async (req, res) => {
  const ip = req.ip || req.connection.remoteAddress;
  if (!checkRateLimit(ip)) {
    return res.status(429).json({ error: '登录尝试过于频繁，请稍后再试' });
  }
  recordAttempt(ip);

  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: '请输入账号和密码' });
  }

  try {
    const [rows] = await pool.execute('SELECT * FROM users WHERE username = ? AND status = "active" LIMIT 1', [username]);
    if (rows.length === 0) {
      return res.status(401).json({ error: '账号或密码错误' });
    }

    const user = rows[0];
    // 安全修复 #8: bcrypt 时序安全比较
    // 兼容前端SHA-256密码和后端bcrypt密码
    let match = false;
    if (user.password && user.password.startsWith('sha256:')) {
      match = sha256Verify(password, user.password);
    } else {
      match = await bcrypt.compare(password, user.password);
    }
    if (!match) {
      return res.status(401).json({ error: '账号或密码错误' });
    }

    // 更新最后登录时间
    await pool.execute('UPDATE users SET last_login = NOW() WHERE id = ?', [user.id]);

    const token = signToken({ id: user.id, username: user.username, role: user.role, name: user.name });
    const expiresAt = Date.now() + 24 * 3600 * 1000;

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
  } catch {}
  const token = signToken({ id: req.user.id, username: req.user.username, role: req.user.role, name: req.user.name });
  res.json({ token, expiresAt: Date.now() + 24 * 3600 * 1000 });
});

// ── Token 验证 ──
app.get('/api/auth/verify', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT id, username, name, role, center, dept1, dept2, position, level, status FROM users WHERE id = ?', [req.user.id]);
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
    const [rows] = await pool.execute('SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users ORDER BY role, name');
    rows.forEach(u => {
      u.lastLogin = u.last_login || '';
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
  const VALID_ROLES = ['admin','trainee','master','manager','trainer','candidate'];
  const { id, username, name, role, team, status, center, dept1, dept2, position, level, password } = req.body;
  if (!VALID_ROLES.includes(role)) return res.status(400).json({ error: '无效的角色类型' });
  if (!password || password.length < 6) return res.status(400).json({ error: '密码不能为空且不少于6位' });
  try {
    // 防止双重哈希：已哈希密码直接存储，明文则bcrypt
    const isAlreadyHashed = password.startsWith('sha256:') || password.startsWith('$2b$') || password.startsWith('$2a$');
    const hash = isAlreadyHashed ? password : await bcrypt.hash(password, SALT_ROUNDS);
    await pool.execute(
      'INSERT INTO users (id, username, password, name, role, team, status, center, dept1, dept2, position, level, pwd_changed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)',
      [id, username, hash, name, role, team || '', status || 'active', center || '', dept1 || '', dept2 || '', position || '', level || '']
    );
    auditLog(req.user, 'create', 'user', id, { name, role }, req.ip);
    res.json({ success: true });
  } catch (e) {
    console.error('[CREATE USER ERROR]', e.code, e.message, JSON.stringify(req.body));
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: '账号已存在' });
    res.status(500).json({ error: '服务内部错误: ' + e.message });
  }
});

app.put('/api/users/:id', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  const VALID_ROLES = ['admin','trainee','master','manager','trainer','candidate'];
  const b = req.body;
  if (b.role && !VALID_ROLES.includes(b.role)) return res.status(400).json({ error: '无效的角色类型' });
  try {
    const [existing] = await pool.execute('SELECT * FROM users WHERE id=?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: '用户不存在' });
    const cur = existing[0];
    await pool.execute(
      'UPDATE users SET name=?, role=?, team=?, status=?, center=?, dept1=?, dept2=?, position=?, level=?, master_id=?, manager_id=? WHERE id=?',
      [b.name||cur.name, b.role||cur.role, b.team||cur.team, b.status||cur.status, b.center||cur.center,
       b.dept1||cur.dept1, b.dept2||cur.dept2, b.position||cur.position, b.level||cur.level,
       b.master_id||cur.master_id||'', b.manager_id||cur.manager_id||'', req.params.id]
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
  const { oldPassword, newPassword, firstLogin } = req.body;
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: '新密码不能为空且不少于6位' });
  }
  // 只能改自己的密码（admin 可改任何人）
  if (req.user.role !== 'admin' && req.user.id !== req.params.id) {
    return res.status(403).json({ error: '只能修改自己的密码' });
  }
  try {
    // 非 admin 需要验证旧密码
    if (req.user.role !== 'admin') {
      const [rows] = await pool.execute('SELECT password, pwd_changed FROM users WHERE id=?', [req.params.id]);
      if (rows.length === 0) return res.status(404).json({ error: '用户不存在' });
      // P1修复：服务端用 pwd_changed 字段判断是否首次登录，不信任客户端 firstLogin 参数
      const isFirstLogin = !rows[0].pwd_changed;
      if (isFirstLogin) {
        const DEFAULT_PWD = '123456';
        const isDefault = await bcrypt.compare(DEFAULT_PWD, rows[0].password);
        if (!isDefault) {
          // 已非默认密码，要求输入旧密码
          const match = await bcrypt.compare(oldPassword || '', rows[0].password);
          if (!match) return res.status(401).json({ error: '旧密码错误' });
        }
      } else {
        const match = await bcrypt.compare(oldPassword || '', rows[0].password);
        if (!match) return res.status(401).json({ error: '旧密码错误' });
      }
    }
    const hash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    await pool.execute('UPDATE users SET password=?, pwd_changed=TRUE WHERE id=?', [hash, req.params.id]);
    auditLog(req.user, firstLogin ? 'first_password_change' : 'password_change', 'user', req.params.id, null, req.ip);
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
      const [userRow] = await pool.execute('SELECT center, dept1 FROM users WHERE id=?', [req.user.id]);
      if (userRow.length > 0 && userRow[0].center) {
        sql += " WHERE center=? AND dept1=?";
        params.push(userRow[0].center, userRow[0].dept1);
      }
    } else if (req.user.role === "trainer") {
      const [userRow] = await pool.execute("SELECT center FROM users WHERE id=?", [req.user.id]);
      if (userRow.length > 0 && userRow[0].center) {
        sql += " WHERE center=?";
        params.push(userRow[0].center);
      } else {
        sql += " WHERE 1=0";
      }
    } else if (req.user.role === "candidate") {
      // 候选人只看与自己相关的学员（作为师傅或主管）
      sql += ' WHERE mentor=? OR supervisor=?';
      params.push(req.user.name, req.user.name);
    } else if (req.user.role !== 'admin') {
      // 未知角色: 拒绝访问
      sql += " WHERE 1=0";
    }
    sql += " ORDER BY created_at DESC";
    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.post('/api/trainees', authMiddleware, async (req, res) => {
  const t = req.body;
  if (!["admin","manager","trainer"].includes(req.user.role)) {
    return res.status(403).json({ error: "权限不足" });
  }
  if (!t.name) return res.status(400).json({ error: '学员姓名不能为空' });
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
    await pool.execute(
      'INSERT INTO trainees (id, name, team, mentor, supervisor, join_date, score, status, week, center, dept1, dept2, position, level, f01_signed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name), team=VALUES(team), mentor=VALUES(mentor), supervisor=VALUES(supervisor), join_date=VALUES(join_date), score=VALUES(score), status=VALUES(status), week=VALUES(week), center=VALUES(center), dept1=VALUES(dept1), dept2=VALUES(dept2), position=VALUES(position), level=VALUES(level), f01_signed=VALUES(f01_signed)',
      [t.id, t.name, t.team||'', t.mentor||'', t.supervisor||'', (t.join_date||'').slice(0,10)||null, t.score||0, t.status||'在训', t.week||1, t.center||'', t.dept1||'', t.dept2||'', t.position||'', t.level||'', t.f01_signed||false]
    );
    auditLog(req.user, 'create_or_update', 'trainee', t.id, { name: t.name }, req.ip);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.put('/api/trainees/:id', authMiddleware, async (req, res) => {
  if (!['admin','manager','trainer'].includes(req.user.role)) {
    return res.status(403).json({ error: '权限不足' });
  }
  const t = req.body;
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
    }
    await pool.execute(
      'UPDATE trainees SET name=?, team=?, mentor=?, supervisor=?, join_date=?, score=?, status=?, week=?, center=?, dept1=?, dept2=?, position=?, level=?, f01_signed=? WHERE id=?',
      [t.name||cur.name, t.team||cur.team, t.mentor||cur.mentor, t.supervisor||cur.supervisor,
       (t.join_date||cur.join_date||'').toString().slice(0,10)||null, t.score??cur.score, t.status||cur.status,
       t.week??cur.week, t.center||cur.center, t.dept1||cur.dept1, t.dept2||cur.dept2,
       t.position||cur.position, t.level||cur.level, t.f01_signed??cur.f01_signed, req.params.id]
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});
app.delete('/api/trainees/:id', authMiddleware, async (req, res) => {
  if (!['admin','manager','trainer'].includes(req.user.role)) {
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

    // dataScope 过滤
    if (req.user.role !== 'admin') {
      const [userRow] = await pool.execute('SELECT center, dept1, role FROM users WHERE id=?', [req.user.id]);
      const u = userRow[0];
      if (u && u.role === 'manager') {
        // manager 能看到：自己提交的 + 自己负责/被显式分配的学员/记录 + 同中心同部门记录。
        // 不能只按中心+部门过滤，否则 F01 里显式选择的跨部门主管看不到待审协议。
        if (u.center) {
          conditions.push('(submitter_name=? OR trainee_name IN (SELECT name FROM trainees WHERE supervisor=?) OR (wf_step IN ("manager","reviewer") AND code IN ("F01","F02","F10") AND (reviewer=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.supervisor"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.manager"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f01Supervisor"))=?)) OR (submitter_center=? AND submitter_dept1=?))');
          params.push(req.user.name, req.user.name, req.user.name, req.user.name, req.user.name, req.user.name, u.center, u.dept1);
        } else {
          conditions.push('(submitter_name=? OR trainee_name IN (SELECT name FROM trainees WHERE supervisor=?) OR (wf_step IN ("manager","reviewer") AND code IN ("F01","F02","F10") AND (reviewer=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.supervisor"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.manager"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f01Supervisor"))=?)))');
          params.push(req.user.name, req.user.name, req.user.name, req.user.name, req.user.name, req.user.name);
        }
      } else if (u && u.role === "trainer") {
        // trainer 培训专员按中心过滤
        if (u.center) {
          conditions.push("submitter_center=?");
          params.push(u.center);
        } else {
          conditions.push("1=0");
        }
      } else if (u && u.role === 'trainee') {
        conditions.push('(submitter_name=? OR trainee_name=? OR (wf_step="trainee" AND code IN ("F02")))');
        params.push(req.user.name, req.user.name);
      } else if (u && u.role === 'master') {
        // 师傅能看到：自己提交的 + 自己带教学员 + 明确分配给自己的待审记录；禁止按 wf_step 全局泄露其他师傅记录。
        conditions.push('(submitter_name=? OR trainee_name IN (SELECT name FROM trainees WHERE mentor=?) OR (wf_step IN ("master","submitter") AND code IN ("F01","F02","F03","F04","F05","F06","F07") AND (reviewer=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.master"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f01Mentor"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f02Mentor"))=?)))');
        params.push(req.user.name, req.user.name, req.user.name, req.user.name, req.user.name, req.user.name);
      } else if (u && u.role === 'candidate') {
        // 候选人只能看自己提交的记录
        conditions.push('submitter_name=?');
        params.push(req.user.name);
      } else {
        // 未知角色: 拒绝访问
        conditions.push('1=0');
      }
    }

    // 可选筛选
    if (req.query.code) { conditions.push('code=?'); params.push(req.query.code); }
    if (req.query.status) { conditions.push('status=?'); params.push(req.query.status); }
    if (req.query.trainee_name) { conditions.push('trainee_name=?'); params.push(req.query.trainee_name); }

    if (conditions.length > 0) sql += ' WHERE ' + conditions.join(' AND ');
    sql += ' ORDER BY submit_time DESC';

    const [rows] = await pool.execute(sql, params);
    // 解析 JSON 字段 + 字段名映射(snake_case → camelCase)
    rows.forEach(r => {
      if (typeof r.data === 'string') try { r.data = JSON.parse(r.data); } catch {}
      if (typeof r.review_logs === 'string') try { r.review_logs = JSON.parse(r.review_logs); } catch {}
      // 字段名映射
      r.wfStep = r.wf_step;
      r.mentorName = r.mentor_name; r.formDate = r.form_date;
      r.wfRejectStep = r.wf_reject_step;
      r.traineeName = r.trainee_name;
      r.traineeId = r.trainee_id;
      r.sessionId = r.session_id;
      r.submitTime = r.submit_time;
      r.reviewTime = r.review_time;
      r.reviewComment = r.review_comment;
    });
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.post('/api/records', authMiddleware, async (req, res) => {
  // 权限校验：仅允许指定角色创建记录
  if (!['admin','manager','trainer','trainee','master','candidate'].includes(req.user.role)) {
    return res.status(403).json({ error: '权限不足' });
  }
  const r = req.body;
  // P1修复：ID格式校验，防止XSS注入
  if (!r.id || !DOCID_REGEX.test(r.id)) return res.status(400).json({ error: '无效的ID格式' });
  if (!r.code || !VALID_CODES.includes(r.code)) {
    return res.status(400).json({ error: '无效的表单代码' });
  }
  try {
    const user = await getUserProfile(req.user);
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
      if (user.role === 'trainee' && ['F01','F04','F06','F07','F09'].includes(r.code)) {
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
          'SELECT id FROM sessions WHERE trainee_name=? AND status=\'active\' ORDER BY created_at DESC LIMIT 1',
          [user.name]
        );
        if (sessRows.length) {
          r.session_id = sessRows[0].id;
          await pool.execute('UPDATE sessions SET master_name=?, start_date=COALESCE(?, start_date), unlocked=COALESCE(unlocked, ?), cycle_counts=COALESCE(cycle_counts, ?) WHERE id=?',
            [selectedMaster, (data.startDate || data.joindate || '').slice(0,10) || null, JSON.stringify(['F01']), JSON.stringify({ F04:0, F05:0, F06:0, F07:0 }), r.session_id]
          );
        } else {
          r.session_id = ('s_' + r.id).slice(0, 30);
          await pool.execute(
            'INSERT INTO sessions (id, trainee_name, master_name, start_date, status, unlocked, cycle_counts) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE master_name=VALUES(master_name), start_date=VALUES(start_date), status=VALUES(status), unlocked=VALUES(unlocked), cycle_counts=VALUES(cycle_counts)',
            [r.session_id, user.name, selectedMaster, (data.startDate || data.joindate || '').slice(0,10) || null, 'active', JSON.stringify(['F01']), JSON.stringify({ F04:0, F05:0, F06:0, F07:0 })]
          );
        }
      }
      // 新建角色还没有 trainees 绑定时，先建立“学员→师傅/主管”关系，保证 dataScope 和后续表单可见性一致。
      await pool.execute(
        'INSERT INTO trainees (id, name, mentor, supervisor, join_date, status, week, center, dept1, dept2, position, level) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE mentor=VALUES(mentor), supervisor=VALUES(supervisor), join_date=COALESCE(VALUES(join_date), join_date), status=VALUES(status), center=VALUES(center), dept1=VALUES(dept1), dept2=VALUES(dept2), position=VALUES(position), level=VALUES(level)',
        ['t_' + user.id, user.name, selectedMaster, selectedSupervisor, (data.startDate || data.joindate || '').slice(0,10) || null, '在训', 1, user.center || data.orgCenter || '', user.dept1 || data.orgDept1 || '', user.dept2 || data.orgDept2 || '', user.position || data.orgPosition || '', user.level || data.orgLevel || '']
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
    await pool.execute(
      `INSERT INTO records (id, code, name, trainee_id, trainee_name, submitter_name, submitter_center, submitter_dept1, submitter_dept2, submitter_position, submitter_level, session_id, status, data, wf_step, wf_reject_step, reviewer, review_time, review_comment, review_logs, submit_time, score, grade, mentor_name, form_date)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [r.id, r.code, r.name||'', r.trainee_id||'', r.trainee_name||'', r.submitter_name||'',
       r.submitter_center||'', r.submitter_dept1||'', r.submitter_dept2||'', r.submitter_position||'', r.submitter_level||'',
       r.session_id||'', r.status||'待审核', JSON.stringify(r.data||{}),
       r.wf_step||'', r.wf_reject_step||'', r.reviewer||'',
       r.review_time ? r.review_time.replace('T',' ').slice(0,19) : null,
       r.review_comment||'',
       JSON.stringify(r.review_logs||[]), (r.submit_time||new Date().toISOString()).replace('T',' ').slice(0,19), af.score, af.grade, af.mentor_name, af.form_date]
    );
    // 单步工作流自动完成：触发解锁链 + 循环计数
    if (r.wf_step === 'completed') {
      const UNLOCK_MAP = { 'F01': ['F02','F03','F04','F05','F06','F07','F08','F09','F10'] };
      const unlocks = UNLOCK_MAP[r.code];
      if (unlocks && r.session_id) {
        const [sessRows] = await pool.execute('SELECT unlocked FROM sessions WHERE id=?', [r.session_id]);
        if (sessRows.length) {
          let existing = [];
          try { existing = JSON.parse(sessRows[0].unlocked || '[]'); } catch {}
          const merged = [...new Set([...existing, ...unlocks])];
          await pool.execute('UPDATE sessions SET unlocked=? WHERE id=?', [JSON.stringify(merged), r.session_id]);
        }
      }
      if (['F03','F04','F05','F06','F07'].includes(r.code) && r.session_id) {
        const [sessRows] = await pool.execute('SELECT cycle_counts FROM sessions WHERE id=?', [r.session_id]);
        if (sessRows.length) {
          let counts = {};
          try { counts = JSON.parse(sessRows[0].cycle_counts || '{}'); } catch {}
          counts[r.code] = Math.max(0, parseInt(counts[r.code] || 0, 10) || 0) + 1;
          await pool.execute('UPDATE sessions SET cycle_counts=? WHERE id=?', [JSON.stringify(counts), r.session_id]);
        }
      }
    }
    auditLog(req.user, 'create', 'record', r.id, { code: r.code, trainee: r.trainee_name }, req.ip);
    res.json({ success: true, id: r.id });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: '记录已存在，请使用更新接口' });
    console.error('[RECORDS POST ERROR]', e.message, e.code);
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.put('/api/records/:id', authMiddleware, async (req, res) => {
  const r = req.body;
  try {
    // 权限校验: 检查记录是否存在且当前用户有权操作
    const [existing] = await pool.execute('SELECT * FROM records WHERE id=?', [req.params.id]);
    if (existing.length === 0) return res.status(404).json({ error: '记录不存在' });
    const dbRec = existing[0];
    // admin 可更新任何记录
    if (req.user.role !== 'admin') {
      const user = await getUserProfile(req.user);
      const wfSteps = WORKFLOW_STEPS[dbRec.code];
      if (wfSteps && dbRec.wf_step && dbRec.wf_step !== 'completed') {
        // 审批操作自动推进工作流步骤
        if (r.action === 'approve' && !r.wf_step) {
          const order = WORKFLOW_ORDER[dbRec.code] || [];
          const idx = order.indexOf(dbRec.wf_step);
          const nextStep = idx >= 0 ? order[idx + 1] : null;
          r.wf_step = nextStep || 'completed';
          if (!nextStep) {
            r.status = r.status || '已完成';
          } else {
            r.status = r.status || dbRec.status || '待审核';
          }
        }
        // 工作流中：检查用户是否有权操作“当前步骤”，而不是目标步骤。
        // 例如 F01 master→manager 时，师傅操作当前 master 步；若按目标 manager 校验会误拒绝。
        const targetStep = r.wf_step || dbRec.wf_step;
        const isWorkflowApprover = await canOperateWorkflowStep(user, dbRec);
        const validTransition = allowedWorkflowTransition(dbRec.code, dbRec.wf_step, targetStep, r.status || '');
        if (!isWorkflowApprover || !validTransition || (r.code && r.code !== dbRec.code)) {
          return res.status(403).json({ error: '无权操作此记录' });
        }
        if (targetStep && targetStep !== 'completed' && targetStep !== dbRec.wf_step) {
          const routedReviewer = await resolveWorkflowReviewer(user, { ...dbRec, ...r, code: dbRec.code, wf_step: targetStep }, targetStep);
          if (routedReviewer) r.reviewer = routedReviewer;
        }
      } else {
        // 已完成的记录不可编辑
        if (dbRec.wf_step === 'completed' || dbRec.status === '已完成' || dbRec.status === '已审核') {
          return res.status(403).json({ error: '该记录已完成，不可修改' });
        }
        // 非工作流记录：只能更新自己提交的
        const isSubmitter = dbRec.submitter_name === req.user.name;
        if (!isSubmitter) {
          return res.status(403).json({ error: '无权操作此记录' });
        }
      }
    }
    // 合并数据：审批操作不发送 data 时保留原始数据
    const existingData = parseJsonMaybe(dbRec.data, {});
    if (!r.data || (typeof r.data === 'object' && Object.keys(r.data).length === 0)) {
      r.data = existingData;
    }
    const af = extractAnalysisFields(r.code || dbRec.code, r.data || {});
    // P0修复：主记录更新 + 工作流副作用用事务包裹，防止崩溃致数据不一致
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(
        `UPDATE records SET status=?, data=?, wf_step=?, wf_reject_step=?, reviewer=?, review_time=?, review_comment=?, review_logs=?, score=?, grade=?, mentor_name=?, form_date=?, session_id=IFNULL(NULLIF(?,\'\'),session_id) WHERE id=?`,
        [r.status, JSON.stringify(r.data||{}), r.wf_step||'', r.wf_reject_step||'',
         r.reviewer||'', r.review_time ? r.review_time.replace('T',' ').slice(0,19) : null, r.review_comment||'',
         JSON.stringify(r.review_logs||[]), af.score, af.grade, af.mentor_name, af.form_date, r.session_id||'', req.params.id]
      );

      // ── 服务端解锁链 + F01学员创建：工作流完成后自动处理 ──
      if (r.wf_step === 'completed') {
        const UNLOCK_MAP = { 'F01': ['F02','F03','F04','F05','F06','F07','F08','F09','F10'] };
        const [recRow] = await conn.execute('SELECT session_id, code, trainee_name, submitter_center, submitter_dept1, submitter_dept2 FROM records WHERE id=?', [req.params.id]);
        const wfRec = recRow[0] || {};
        const code = r.code || wfRec.code;

        // 解锁链
        const unlocks = UNLOCK_MAP[code];
        if (unlocks && wfRec.session_id) {
          const [sessRows] = await conn.execute('SELECT unlocked FROM sessions WHERE id=?', [wfRec.session_id]);
          if (sessRows.length) {
            let existing = [];
            try { existing = JSON.parse(sessRows[0].unlocked || '[]'); } catch {}
            const merged = [...new Set([...existing, ...unlocks])];
            await conn.execute('UPDATE sessions SET unlocked=? WHERE id=?', [JSON.stringify(merged), wfRec.session_id]);
          }
        }

        // 循环表单次数只在服务端确认 completed 后计入，防止待审核/伪造 cycle_counts 刷满进度。
        if (['F03','F04','F05','F06','F07'].includes(code) && wfRec.session_id) {
          const [sessRows] = await conn.execute('SELECT cycle_counts FROM sessions WHERE id=?', [wfRec.session_id]);
          if (sessRows.length) {
            let counts = {};
            try { counts = JSON.parse(sessRows[0].cycle_counts || '{}'); } catch {}
            counts[code] = Math.max(0, parseInt(counts[code] || 0, 10) || 0) + 1;
            await conn.execute('UPDATE sessions SET cycle_counts=? WHERE id=?', [JSON.stringify(counts), wfRec.session_id]);
          }
        }

        // F01完成后自动创建学员记录
        if (code === 'F01') {
          const data = typeof r.data === 'string' ? JSON.parse(r.data) : (r.data || {});
          const traineeName = wfRec.trainee_name || data.trainee || data.master || '';
          const mentorName = data.master || data.f01Mentor || '';
          const supervisorName = data.supervisor || data.f01Supervisor || '';
          if (traineeName) {
            const [existing] = await conn.execute('SELECT id FROM trainees WHERE name=?', [traineeName]);
            if (!existing.length) {
              await conn.execute(
                'INSERT INTO trainees (id, name, mentor, supervisor, join_date, status, week, f01_signed, center, dept1, dept2) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                ['t' + Date.now(), traineeName, mentorName, supervisorName, data.startDate || data.f01Start || null,
                 '在训', 1, true, wfRec.submitter_center || '', wfRec.submitter_dept1 || '', wfRec.submitter_dept2 || '']
              );
            } else {
              await conn.execute('UPDATE trainees SET f01_signed=true, mentor=IFNULL(NULLIF(?,\'\'),mentor), supervisor=IFNULL(NULLIF(?,\'\'),supervisor) WHERE name=?',
                [mentorName, supervisorName, traineeName]);
            }
            if (wfRec.session_id && mentorName) {
              await conn.execute('UPDATE sessions SET master_name=IFNULL(NULLIF(?,\'\'),master_name), trainee_name=IFNULL(NULLIF(?,\'\'),trainee_name) WHERE id=?',
                [mentorName, traineeName, wfRec.session_id]);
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

    auditLog(req.user, 'update', 'record', req.params.id, { status: r.status }, req.ip);
    res.json({ success: true });
  } catch (e) {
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
      const [userRow] = await pool.execute('SELECT center, dept1, role, name FROM users WHERE id=?', [req.user.id]);
      const u = userRow[0];
      if (u) {
        if (u.role === 'manager') {
          sql += ' JOIN trainees t ON s.trainee_name = t.name';
          if (u.center) { conditions.push('t.center=?', 't.dept1=?'); params.push(u.center, u.dept1); }
          } else if (u.role === "trainer") {
            sql += " JOIN trainees t ON s.trainee_name = t.name";
            if (u.center) { conditions.push("t.center=?"); params.push(u.center); }
        } else if (u.role === 'trainee') {
          conditions.push('s.trainee_name=?'); params.push(u.name);
        } else if (u.role === 'master') {
          conditions.push('s.master_name=?'); params.push(u.name);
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
    rows.forEach(s => {
      if (typeof s.unlocked === 'string') try { s.unlocked = JSON.parse(s.unlocked); } catch {}
      if (typeof s.cycle_counts === 'string') try { s.cycle_counts = JSON.parse(s.cycle_counts); } catch {}
      // camelCase映射
      s.traineeName = s.trainee_name;
      s.masterName = s.master_name;
      s.startDate = s.start_date;
      s.cycleCounts = s.cycle_counts;
    });
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

app.post('/api/sessions', authMiddleware, async (req, res) => {
  const s = req.body;
  if (!["admin","manager","trainer","trainee","master"].includes(req.user.role)) {
    return res.status(403).json({ error: "权限不足" });
  }
  try {
    const user = await getUserProfile(req.user);
    if (!await hasSessionWriteScope(user, s)) {
      return res.status(403).json({ error: '无权写入该带教任务' });
    }
    const [existing] = await pool.execute('SELECT * FROM sessions WHERE id=?', [s.id]);
    let unlocked = ['F01'];
    let cycleCounts = { F03: 0, F04: 0, F05: 0, F06: 0, F07: 0 };
    let status = 'active';
    if (existing.length) {
      try { unlocked = JSON.parse(existing[0].unlocked || JSON.stringify(unlocked)); } catch {}
      try { cycleCounts = JSON.parse(existing[0].cycle_counts || JSON.stringify(cycleCounts)); } catch {}
      status = existing[0].status || 'active';
    } else if (user.role === 'admin') {
      unlocked = Array.isArray(s.unlocked) ? s.unlocked : unlocked;
      cycleCounts = s.cycle_counts && typeof s.cycle_counts === 'object' ? s.cycle_counts : cycleCounts;
      status = s.status || status;
    }
    await pool.execute(
      'INSERT INTO sessions (id, trainee_name, master_name, start_date, status, unlocked, cycle_counts) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE trainee_name=VALUES(trainee_name), master_name=VALUES(master_name), start_date=VALUES(start_date), status=VALUES(status), unlocked=VALUES(unlocked), cycle_counts=VALUES(cycle_counts)',
      [s.id, s.trainee_name, s.master_name||'', (s.start_date||'').slice(0,10)||null, status,
       JSON.stringify(unlocked), JSON.stringify(cycleCounts)]
    );
    res.json({ success: true });
  } catch (e) {
    console.error('[SESSIONS POST ERROR]', e.message, e.code); res.status(500).json({ error: '服务内部错误' });
  }
});


app.put('/api/sessions/:id', authMiddleware, async (req, res) => {
  const s = req.body;
  try {
    /* 先获取现有记录，合并字段避免NOT NULL约束失败 */
    const [existing] = await pool.execute("SELECT * FROM sessions WHERE id=?", [req.params.id]);
    if (existing.length === 0) return res.status(404).json({error:"会话不存在"});
    const cur = existing[0];
    const user = await getUserProfile(req.user);
    if (!await hasSessionWriteScope(user, cur)) {
      return res.status(403).json({ error: '无权写入该带教任务' });
    }
    let unlocked = parseJsonMaybe(cur.unlocked, []);
    let cycleCounts = parseJsonMaybe(cur.cycle_counts, {});
    let status = cur.status;
    if (user.role === 'admin') {
      unlocked = s.unlocked || unlocked;
      cycleCounts = s.cycle_counts || cycleCounts;
      status = s.status || status;
    }
    await pool.execute(
      "UPDATE sessions SET trainee_name=?, master_name=?, start_date=?, status=?, unlocked=?, cycle_counts=? WHERE id=?",
      [s.trainee_name||cur.trainee_name, s.master_name||cur.master_name, (s.start_date||cur.start_date||"").toString().slice(0,10)||null, status,
       JSON.stringify(unlocked), JSON.stringify(cycleCounts), req.params.id]
    );
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: "服务内部错误" });
  }
});

// ── 权限配置 ──
app.get('/api/role-config', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  try {
    const [rows] = await pool.execute('SELECT * FROM role_config');
    const config = {};
    rows.forEach(r => {
      config[r.role] = {
        canReview: typeof r.can_review === 'string' ? JSON.parse(r.can_review) : r.can_review,
        canViewForms: typeof r.can_view_forms === 'string' ? JSON.parse(r.can_view_forms) : r.can_view_forms,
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
      [req.params.role, JSON.stringify(canReview||[]), JSON.stringify(canViewForms||[]), dataScope||'self']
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
      [users] = await pool.execute('SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users');
    } else if (req.user.role === 'candidate') {
      // 候选人仅用于 F11 申请，不需要同步同中心用户通讯录；按最小权限只返回本人
      [users] = await pool.execute('SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users WHERE id=?', [req.user.id]);
    } else {
      const [uRow] = await pool.execute('SELECT center FROM users WHERE id=?', [req.user.id]);
      const myCenter = uRow[0]?.center || '';
      if (myCenter) {
        [users] = await pool.execute('SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users WHERE center=?', [myCenter]);
      } else {
        [users] = await pool.execute('SELECT id, username, name, role, team, status, center, dept1, dept2, position, level, master_id, manager_id, last_login FROM users WHERE id=?', [req.user.id]);
      }
    }

    // 学员：复用 /api/trainees 的权限逻辑
    let traineesSql = 'SELECT * FROM trainees';
    let traineesParams = [];
    if (req.user.role === 'trainee') {
      traineesSql += ' WHERE name=?'; traineesParams = [req.user.name];
    } else if (req.user.role === 'master') {
      traineesSql += ' WHERE name=? OR mentor=?'; traineesParams = [req.user.name, req.user.name];
    } else if (req.user.role === 'manager') {
      const [uRow] = await pool.execute('SELECT center, dept1 FROM users WHERE id=?', [req.user.id]);
      if (uRow[0]?.center) { traineesSql += ' WHERE center=? AND dept1=?'; traineesParams = [uRow[0].center, uRow[0].dept1]; }
    } else if (req.user.role === 'trainer') {
      const [uRow] = await pool.execute('SELECT center FROM users WHERE id=?', [req.user.id]);
      if (uRow[0]?.center) { traineesSql += ' WHERE center=?'; traineesParams = [uRow[0].center]; } else { traineesSql += ' WHERE 1=0'; }
    } else if (req.user.role === 'candidate') {
      traineesSql += ' WHERE mentor=? OR supervisor=?'; traineesParams = [req.user.name, req.user.name];
    } else if (req.user.role !== 'admin') {
      traineesSql += ' WHERE 1=0';
    }
    const [trainees] = await pool.execute(traineesSql, traineesParams);

    // 记录：复用 /api/records 的权限逻辑
    let recordsSql = 'SELECT * FROM records';
    let recordsParams = [];
    const conditions = [];
    if (req.user.role !== 'admin') {
      const [uRow] = await pool.execute('SELECT center, dept1, role FROM users WHERE id=?', [req.user.id]);
      const u = uRow[0];
      if (u && u.role === 'manager') {
        // 与 /api/records 保持一致：主管既能看同中心同部门，也必须能看显式分配给自己的待审记录。
        if (u.center) {
          conditions.push('(submitter_name=? OR trainee_name IN (SELECT name FROM trainees WHERE supervisor=?) OR (wf_step IN ("manager","reviewer") AND code IN ("F01","F02","F10") AND (reviewer=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.supervisor"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.manager"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f01Supervisor"))=?)) OR (submitter_center=? AND submitter_dept1=?))');
          recordsParams.push(req.user.name, req.user.name, req.user.name, req.user.name, req.user.name, req.user.name, u.center, u.dept1);
        } else {
          conditions.push('(submitter_name=? OR trainee_name IN (SELECT name FROM trainees WHERE supervisor=?) OR (wf_step IN ("manager","reviewer") AND code IN ("F01","F02","F10") AND (reviewer=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.supervisor"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.manager"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f01Supervisor"))=?)))');
          recordsParams.push(req.user.name, req.user.name, req.user.name, req.user.name, req.user.name, req.user.name);
        }
      } else if (u && u.role === 'trainer') {
        if (u.center) { conditions.push('submitter_center=?'); recordsParams.push(u.center); }
        else { conditions.push('1=0'); }
      } else if (u && u.role === 'trainee') {
        conditions.push('submitter_name=? OR trainee_name=?'); recordsParams.push(req.user.name, req.user.name);
      } else if (u && u.role === 'master') {
        conditions.push('(submitter_name=? OR trainee_name IN (SELECT name FROM trainees WHERE mentor=?) OR (wf_step IN ("master","submitter") AND code IN ("F01","F02","F03","F04","F05","F06","F07") AND (reviewer=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.master"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f01Mentor"))=? OR JSON_UNQUOTE(JSON_EXTRACT(data,"$.f02Mentor"))=?)))'); recordsParams.push(req.user.name, req.user.name, req.user.name, req.user.name, req.user.name, req.user.name);
      } else if (u && u.role === 'candidate') {
        conditions.push('submitter_name=?'); recordsParams.push(req.user.name);
      } else {
        conditions.push('1=0');
      }
    }
    if (conditions.length > 0) recordsSql += ' WHERE ' + conditions.join(' AND ');
    recordsSql += ' ORDER BY submit_time DESC';
    const [records] = await pool.execute(recordsSql, recordsParams);

    // 带教任务：复用 /api/sessions 的权限逻辑
    let sessSql = 'SELECT s.* FROM sessions s';
    let sessParams = [];
    const sessConds = [];
    if (req.user.role !== 'admin') {
      const [uRow] = await pool.execute('SELECT center, dept1, role, name FROM users WHERE id=?', [req.user.id]);
      const u = uRow[0];
      if (u) {
        if (u.role === 'manager') {
          sessSql += ' JOIN trainees t ON s.trainee_name = t.name';
          if (u.center) { sessConds.push('t.center=?', 't.dept1=?'); sessParams.push(u.center, u.dept1); }
        } else if (u.role === 'trainer') {
          sessSql += ' JOIN trainees t ON s.trainee_name = t.name';
          if (u.center) { sessConds.push('t.center=?'); sessParams.push(u.center); }
        } else if (u.role === 'trainee') {
          sessConds.push('s.trainee_name=?'); sessParams.push(u.name);
        } else if (u.role === 'master') {
          sessConds.push('s.master_name=?'); sessParams.push(u.name);
        } else {
          sessConds.push('1=0');
        }
      }
    }
    if (sessConds.length > 0) sessSql += ' WHERE ' + sessConds.join(' AND ');
    sessSql += ' ORDER BY s.created_at DESC';
    const [sessions] = await pool.execute(sessSql, sessParams);
    // 用户 camelCase映射
    users.forEach(u => {
      u.lastLogin = u.last_login || '';
      u.masterId = u.master_id || '';
      u.managerId = u.manager_id || '';
    });
    records.forEach(r => {
      if (typeof r.data === 'string') try { r.data = JSON.parse(r.data); } catch {}
      if (typeof r.review_logs === 'string') try { r.review_logs = JSON.parse(r.review_logs); } catch {}
      // camelCase映射
      r.wfStep = r.wf_step;
      r.mentorName = r.mentor_name; r.formDate = r.form_date;
      r.wfRejectStep = r.wf_reject_step;
      r.traineeName = r.trainee_name;
      r.traineeId = r.trainee_id;
      r.sessionId = r.session_id;
      r.submitTime = r.submit_time;
      r.reviewTime = r.review_time;
      r.reviewComment = r.review_comment;
    });
    sessions.forEach(s => {
      if (typeof s.unlocked === 'string') try { s.unlocked = JSON.parse(s.unlocked); } catch {}
      if (typeof s.cycle_counts === 'string') try { s.cycle_counts = JSON.parse(s.cycle_counts); } catch {}
      // camelCase映射
      s.traineeName = s.trainee_name;
      s.masterName = s.master_name;
      s.startDate = s.start_date;
      s.cycleCounts = s.cycle_counts;
    });
    res.json({ version: 'v3.0.4', users, trainees, records, sessions });
  } catch (e) {
    res.status(500).json({ error: '服务内部错误' });
  }
});

// ── 全量数据导入 ──
app.post('/api/db', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '权限不足' });
  const data = req.body;
  if (!data || typeof data !== 'object') return res.status(400).json({ error: '无效数据' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (Array.isArray(data.users)) {
      const VALID_ROLES_IMPORT = ['admin','trainee','master','manager','trainer','candidate'];
      for (const u of data.users) {
        // P2修复：校验role字段
        if (!VALID_ROLES_IMPORT.includes(u.role)) {
          await conn.rollback();
          return res.status(400).json({ error: `用户 ${u.username || u.id} 角色无效: ${u.role}` });
        }
        // 处理密码：前端SHA-256格式直接存储，明文则bcrypt哈希
        let hash;
        if (!u.password) {
          // P1修复：无密码时不默认123456，拒绝导入
          await conn.rollback();
          return res.status(400).json({ error: `用户 ${u.username || u.id} 缺少密码字段，请补全后重新导入` });
        } else if (u.password.startsWith('sha256:') || u.password.startsWith('$2b$') || u.password.startsWith('$2a$')) {
          hash = u.password;  // 已哈希，直接存储
        } else {
          hash = await bcrypt.hash(u.password, SALT_ROUNDS);  // 明文，bcrypt哈希
        }
        await conn.execute(
          'INSERT INTO users (id,username,password,name,role,team,status,center,dept1,dept2,position,level) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),role=VALUES(role),team=VALUES(team),status=VALUES(status),center=VALUES(center),dept1=VALUES(dept1),dept2=VALUES(dept2),position=VALUES(position),level=VALUES(level)',
          [u.id, u.username, hash, u.name, u.role, u.team||'', u.status||'active', u.center||'', u.dept1||'', u.dept2||'', u.position||'', u.level||'']
        );
      }
    }

    if (Array.isArray(data.trainees)) {
      for (const t of data.trainees) {
        await conn.execute(
          'INSERT INTO trainees (id,name,team,mentor,supervisor,join_date,score,status,week,center,dept1,dept2,position,level,f01_signed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),team=VALUES(team),mentor=VALUES(mentor),supervisor=VALUES(supervisor),score=VALUES(score),status=VALUES(status),week=VALUES(week)',
          [t.id, t.name, t.team||'', t.mentor||'', t.supervisor||'', (t.join_date||'').slice(0,10)||null, t.score||0, t.status||'在训', t.week||1, t.center||'', t.dept1||'', t.dept2||'', t.position||'', t.level||'', t.f01_signed||false]
        );
      }
    }

    if (Array.isArray(data.records)) {
      for (const r of data.records) {
        const af = extractAnalysisFields(r.code, r.data || {});
        await conn.execute(
          'INSERT INTO records (id,code,name,trainee_id,trainee_name,submitter_name,submitter_center,submitter_dept1,submitter_dept2,submitter_position,submitter_level,session_id,status,data,wf_step,wf_reject_step,reviewer,review_time,review_comment,review_logs,submit_time,score,grade,mentor_name,form_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE status=IF(wf_step=\'completed\' OR status IN (\'已完成\',\'已审核\'),status,VALUES(status)),data=VALUES(data),wf_step=IF(wf_step=\'completed\' OR status IN (\'已完成\',\'已审核\'),wf_step,VALUES(wf_step)),reviewer=VALUES(reviewer),review_time=VALUES(review_time),review_comment=VALUES(review_comment),review_logs=VALUES(review_logs),score=VALUES(score),grade=VALUES(grade),mentor_name=VALUES(mentor_name),form_date=VALUES(form_date)',
          [r.id, r.code, r.name||'', r.trainee_id||'', r.trainee_name||'', r.submitter_name||'',
           r.submitter_center||'', r.submitter_dept1||'', r.submitter_dept2||'', r.submitter_position||'', r.submitter_level||'',
           r.session_id||'', r.status||'待审核', JSON.stringify(r.data||{}),
           r.wf_step||'', r.wf_reject_step||'', r.reviewer||'', r.review_time ? r.review_time.replace('T',' ').slice(0,19) : null, r.review_comment||'',
           JSON.stringify(r.review_logs||[]), (r.submit_time||new Date().toISOString()).replace('T',' ').slice(0,19), af.score, af.grade, af.mentor_name, af.form_date]
        );
      }
    }

    if (Array.isArray(data.sessions)) {
      for (const s of data.sessions) {
        await conn.execute(
          'INSERT INTO sessions (id,trainee_name,master_name,start_date,status,unlocked,cycle_counts) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status),unlocked=VALUES(unlocked),cycle_counts=VALUES(cycle_counts)',
          [s.id, s.trainee_name, s.master_name||'', (s.start_date||'').slice(0,10)||null, s.status||'active',
           JSON.stringify(s.unlocked||[]), JSON.stringify(s.cycle_counts||{})]
        );
      }
    }

    await conn.commit();
    auditLog(req.user, 'import', 'db', 'all', { users: data.users?.length, records: data.records?.length }, req.ip);
    res.json({ success: true });
  } catch (e) {
    try { await conn.rollback(); } catch {}
    console.error('[DB IMPORT ERROR]', e.message);
    res.status(500).json({ error: '数据导入失败' });
  } finally {
    conn.release();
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
      setTimeout(() => { process.exit(1); }, 10000);
    }
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

  } catch (e) {
    console.error('❌ 启动失败:', e.message);
    process.exit(1);
  }
}

start();
