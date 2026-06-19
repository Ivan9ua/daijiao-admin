/**
 * 企业微信智能表格后端代理服务器（Node.js 版本）
 * daijiao-admin 的企业微信 HTTP 代理模式
 *
 * 功能：
 * - 获取/刷新企业微信 access_token
 * - 代理智能表格 CRUD 操作
 * - Token 鉴权 + 密码验证
 * - 环境变量：WECOM_CORPID, WECOM_SECRET, WECOM_AGENTID
 *
 * 启动：node server.js
 */

const http = require('http');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

// ── docId 校验 ────────────────────────────────────────────
const DOCID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
function validateDocId(docId) {
  if (typeof docId !== 'string' || !DOCID_REGEX.test(docId)) {
    throw new Error('无效的 docId: 仅允许字母、数字、下划线、连字符，长度 1-128');
  }
}

// ── 加载 .env 文件（如果存在）────────────────────────────────
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx > 0) {
        const key = trimmed.slice(0, eqIdx).trim();
        const val = trimmed.slice(eqIdx + 1).trim();
        if (!process.env[key]) process.env[key] = val;
      }
    }
  }
}
loadEnv();

// ── 环境变量（无硬编码回退）────────────────────────────────
const WECOM_CORPID = process.env.WECOM_CORPID;
const WECOM_SECRET = process.env.WECOM_SECRET;
const WECOM_AGENTID = process.env.WECOM_AGENTID || '';
const PORT = parseInt(process.env.PORT || '3000', 10);
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || 'http://localhost:3000';
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || ''; // SHA-256 哈希，留空则跳过验证

// 启动时检查必要配置
if (!WECOM_CORPID || !WECOM_SECRET) {
  console.warn('⚠️  警告: WECOM_CORPID 或 WECOM_SECRET 未配置，企业微信功能将不可用');
}
if (ADMIN_PASSWORD_HASH && !process.env.PASSWORD_SALT) {
  const env = process.env.NODE_ENV || 'development';
  if (env === 'production') {
    console.error('❌ 致命错误: 生产环境必须设置 PASSWORD_SALT 环境变量');
    process.exit(1);
  } else {
    console.warn('⚠️  警告: PASSWORD_SALT 未配置，密码验证将不可用');
  }
}

// ── 密码验证辅助 ─────────────────────────────────────────────
function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

// ── 角色分配 ─────────────────────────────────────────────
const ADMIN_USERS = (process.env.ADMIN_USERS || '').split(',').map(s => s.trim()).filter(Boolean);

const _timers = [];
// ── 登录速率限制 ───────────────────────────────────────────
const LOGIN_ATTEMPTS = new Map(); // ip -> { count, resetAt }
const LOGIN_RATE_LIMIT = 10;
const LOGIN_RATE_WINDOW_MS = 60 * 1000; // 60秒
_timers.push(setInterval(() => {
  const now = Date.now();
  for (const [ip, record] of LOGIN_ATTEMPTS) {
    if (now >= record.resetAt) {
      LOGIN_ATTEMPTS.delete(ip);
    }
  }
}, LOGIN_RATE_WINDOW_MS));

// ── Token 鉴权存储 ─────────────────────────────────────────
const AUTH_TOKENS = new Map();
const TOKEN_TTL_MS = 24 * 3600 * 1000; // 24小时

// 定期清理过期 token（每小时）
_timers.push(setInterval(() => {
  const now = Date.now();
  for (const [token, record] of AUTH_TOKENS) {
    if (now > record.expiresAt) {
      AUTH_TOKENS.delete(token);
    }
  }
}, 3600 * 1000));

function tokenAuth(req) {
  const token = req.headers['x-auth-token'];
  if (!token) return { ok: false, error: '缺少 x-auth-token' };
  const record = AUTH_TOKENS.get(token);
  if (!record) return { ok: false, error: 'token 无效' };
  if (Date.now() > record.expiresAt) {
    AUTH_TOKENS.delete(token);
    return { ok: false, error: 'token 已过期' };
  }
  return { ok: true, user: record };
}

function requireAuth(req) {
  const auth = tokenAuth(req);
  if (!auth.ok) {
    return { error: auth.error, status: 401 };
  }
  return null;
}

// ── CORS 头 ──────────────────────────────────────────────
function getCorsHeaders(origin) {
  const allowedOrigins = [
    ALLOWED_ORIGIN,
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ];
  const isAllowed = allowedOrigins.includes(origin);

  return {
    'Access-Control-Allow-Origin': isAllowed ? origin : 'null',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Wecom-DocId, x-auth-token',
    'Access-Control-Expose-Headers': 'x-auth-token',
    'Access-Control-Allow-Credentials': 'true',
  };
}

// ── JSON 响应辅助 ────────────────────────────────────────
function jsonResponse(res, data, status = 200, reqOrigin) {
  const body = JSON.stringify(data);
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    ...getCorsHeaders(reqOrigin || ''),
  };
  res.writeHead(status, headers);
  res.end(body);
}

// ── 读取请求体 ──────────────────────────────────────────
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2MB
function readBody(req) {
  return new Promise((resolve, reject) => {
    const contentLength = parseInt(req.headers['content-length'], 10);
    if (!isNaN(contentLength) && contentLength > MAX_BODY_BYTES) {
      reject({ status: 413, message: '请求体过大' });
      return;
    }
    // 无 Content-Length 时也限制最大接收量
    const maxBytes = !isNaN(contentLength) ? MAX_BODY_BYTES : MAX_BODY_BYTES;
    const chunks = [];
    let receivedBytes = 0;
    req.on('data', chunk => {
      receivedBytes += chunk.length;
      if (receivedBytes > MAX_BODY_BYTES) {
        req.destroy();
        reject({ status: 413, message: '请求体过大' });
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      resolve(body);
    });
    req.on('error', reject);
  });
}

// ── access_token 缓存 ──────────────────────────────────────
let tokenCache = {
  token: '',
  expiresAt: 0,
};

async function getAccessToken() {
  if (tokenCache.token && Date.now() < tokenCache.expiresAt) {
    return tokenCache.token;
  }
  if (!WECOM_CORPID || !WECOM_SECRET) {
    throw new Error('未配置 WECOM_CORPID 或 WECOM_SECRET 环境变量');
  }
  const url = `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${WECOM_CORPID}&corpsecret=${WECOM_SECRET}`;
  const resp = await fetch(url);
  const data = await resp.json();
  if (data.errcode !== 0) {
    throw new Error(`获取access_token失败: ${data.errmsg} (errcode: ${data.errcode})`);
  }
  tokenCache.token = data.access_token;
  tokenCache.expiresAt = Date.now() + (data.expires_in - 120) * 1000; // 提前2分钟过期
  return tokenCache.token;
}

// ── 企业微信API调用封装 ────────────────────────────────────
async function wecomApi(method, apiPath, body) {
  const token = await getAccessToken();
  const separator = apiPath.includes('?') ? '&' : '?';
  const url = `https://qyapi.weixin.qq.com${apiPath}${separator}access_token=${token}`;
  const opts = {
    method: method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);
  const resp = await fetch(url, opts);
  const data = await resp.json();
  if (data.errcode !== 0 && data.errcode !== 60011) {
    console.error(`[WeComAPI] ${method} ${apiPath} 失败:`, data);
  }
  return data;
}

// ── 智能表格操作 ──────────────────────────────────────────
async function getSheetInfo(docId) {
  validateDocId(docId);
  return await wecomApi('POST', `/cgi-bin/wedoc/smartsheet/get_sheet?docid=${docId}`, { docid: docId });
}

async function getFields(docId, sheetId) {
  validateDocId(docId);
  return await wecomApi('POST', `/cgi-bin/wedoc/smartsheet/get_fields?docid=${docId}`, {
    docid: docId, sheet_id: sheetId,
  });
}

async function addFields(docId, sheetId, fields) {
  validateDocId(docId);
  return await wecomApi('POST', `/cgi-bin/wedoc/smartsheet/add_fields?docid=${docId}`, {
    docid: docId, sheet_id: sheetId, fields: fields,
  });
}

async function getRecords(docId, sheetId) {
  validateDocId(docId);
  return await wecomApi('POST', `/cgi-bin/wedoc/smartsheet/get_records?docid=${docId}`, {
    docid: docId, sheet_id: sheetId,
  });
}

async function addRecords(docId, sheetId, records) {
  validateDocId(docId);
  // 分批添加，每批最多100条
  const chunkSize = 100;
  const results = [];
  for (let i = 0; i < records.length; i += chunkSize) {
    const chunk = records.slice(i, i + chunkSize);
    const resp = await wecomApi('POST', `/cgi-bin/wedoc/smartsheet/add_records?docid=${docId}`, {
      docid: docId, sheet_id: sheetId, records: chunk,
    });
    results.push(resp);
  }
  return results.length === 1 ? results[0] : { batches: results.length, results };
}

async function updateRecords(docId, sheetId, records) {
  validateDocId(docId);
  return await wecomApi('POST', `/cgi-bin/wedoc/smartsheet/update_records?docid=${docId}`, {
    docid: docId, sheet_id: sheetId, records: records,
  });
}

async function deleteRecords(docId, sheetId, recordIds) {
  validateDocId(docId);
  return await wecomApi('POST', `/cgi-bin/wedoc/smartsheet/delete_records?docid=${docId}`, {
    docid: docId, sheet_id: sheetId, record_ids: recordIds,
  });
}

// ── Sheet ID 缓存 ──────────────────────────────────────────
let sheetIdCache = new Map();
const SHEET_ID_CACHE_TTL = 5 * 60 * 1000; // 5分钟

// 定期清理过期 sheetId 缓存（每5分钟）
_timers.push(setInterval(() => {
  const now = Date.now();
  for (const [key, cached] of sheetIdCache) {
    if (now - cached.timestamp >= SHEET_ID_CACHE_TTL) {
      sheetIdCache.delete(key);
    }
  }
}, SHEET_ID_CACHE_TTL));

async function resolveSheetId(docId, sheetPath) {
  const cacheKey = `${docId}:${sheetPath}`;
  const cached = sheetIdCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < SHEET_ID_CACHE_TTL) {
    return cached.sheetId;
  }
  const info = await getSheetInfo(docId);
  if (info.errcode !== 0) {
    throw new Error(`获取表格信息失败: ${info.errmsg}`);
  }
  // 根据 sheetPath 匹配子表
  const sheets = info.sheet_info || [];
  const matched = sheets.find(s => s.name === sheetPath || s.sheet_id === sheetPath);
  if (!matched) {
    throw new Error(`未找到子表: ${sheetPath}`);
  }
  sheetIdCache.set(cacheKey, { sheetId: matched.sheet_id, timestamp: Date.now() });
  return matched.sheet_id;
}

// ── HTTP 服务器 (Node.js) ────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const origin = req.headers['origin'] || '';
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const reqPath = url.pathname;

  // CORS 预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204, getCorsHeaders(origin));
    res.end();
    return;
  }

  try {
    // 健康检查（无需鉴权）
    if (reqPath === '/api/health') {
      jsonResponse(res, {
        status: 'ok',
        uptime: Math.floor(process.uptime()),
        wecomConfigured: !!(process.env.WECOM_CORPID && process.env.WECOM_SECRET),
        authConfigured: !!(process.env.ADMIN_PASSWORD_HASH && process.env.PASSWORD_SALT),
      }, 200, origin);
      return;
    }

    // 获取企微 access_token（需鉴权）
    if (reqPath === '/api/auth/token') {
      const authErr = requireAuth(req);
      if (authErr) {
        jsonResponse(res, { error: authErr.error }, authErr.status, origin);
        return;
      }
      const token = await getAccessToken();
      jsonResponse(res, { token: token.slice(0, 10) + '...', expiresAt: tokenCache.expiresAt }, 200, origin);
      return;
    }

    // ── 认证端点 ──────────────────────────────────────────
    // POST /api/auth/login — 登录
    if (reqPath === '/api/auth/login' && req.method === 'POST') {
      // 速率限制
      const clientIp = req.socket.remoteAddress || req.headers['x-forwarded-for'] || 'unknown';
      const now = Date.now();
      const attempt = LOGIN_ATTEMPTS.get(clientIp);
      if (attempt && now < attempt.resetAt) {
        if (attempt.count >= LOGIN_RATE_LIMIT) {
          jsonResponse(res, { error: '登录尝试过于频繁，请稍后再试' }, 429, origin);
          return;
        }
        attempt.count++;
      } else {
        LOGIN_ATTEMPTS.set(clientIp, { count: 1, resetAt: now + LOGIN_RATE_WINDOW_MS });
      }

      const body = await readBody(req);
      let parsed;
      try { parsed = JSON.parse(body); } catch (e) {
        jsonResponse(res, { error: '无效的 JSON' }, 400, origin);
        return;
      }
      const { username, password } = parsed;
      if (!username || !password) {
        jsonResponse(res, { error: '缺少 username 或 password' }, 400, origin);
        return;
      }

      // 服务端密码验证（当 ADMIN_PASSWORD_HASH 配置时启用）
      if (ADMIN_PASSWORD_HASH) {
        const pwdSalt = process.env.PASSWORD_SALT;
        if (!pwdSalt) {
          jsonResponse(res, { error: '服务未配置密码盐，请设置 PASSWORD_SALT 环境变量' }, 503, origin);
          return;
        }
        const inputHash = sha256(pwdSalt + ':' + password);
        const inputBuf = Buffer.from(inputHash, 'utf8');
        const storedBuf = Buffer.from(ADMIN_PASSWORD_HASH, 'utf8');
        if (inputBuf.length !== storedBuf.length || !crypto.timingSafeEqual(inputBuf, storedBuf)) {
          jsonResponse(res, { error: '密码错误' }, 401, origin);
          return;
        }
      } else {
        jsonResponse(res, { error: '服务未配置管理员密码，请设置 ADMIN_PASSWORD_HASH 环境变量' }, 503, origin);
        return;
      }

      const role = ADMIN_USERS.includes(username) ? 'admin' : 'user';
      const token = crypto.randomUUID();
      const expiresAt = Date.now() + TOKEN_TTL_MS;
      AUTH_TOKENS.set(token, { username, role, expiresAt });
      jsonResponse(res, { token, expiresAt, role }, 200, origin);
      return;
    }

    // POST /api/auth/refresh — 刷新 token
    if (reqPath === '/api/auth/refresh' && req.method === 'POST') {
      const auth = tokenAuth(req);
      if (!auth.ok) {
        jsonResponse(res, { error: auth.error }, 401, origin);
        return;
      }
      const oldToken = req.headers['x-auth-token'];
      AUTH_TOKENS.delete(oldToken);
      const newToken = crypto.randomUUID();
      const expiresAt = Date.now() + TOKEN_TTL_MS;
      AUTH_TOKENS.set(newToken, { ...auth.user, expiresAt });
      jsonResponse(res, { token: newToken, expiresAt }, 200, origin);
      return;
    }

    // GET /api/auth/verify — 验证 token
    if (reqPath === '/api/auth/verify' && req.method === 'GET') {
      const auth = tokenAuth(req);
      if (!auth.ok) {
        jsonResponse(res, { error: auth.error }, 401, origin);
        return;
      }
      jsonResponse(res, { ok: true, username: auth.user.username, role: auth.user.role }, 200, origin);
      return;
    }

    // ── 智能表格代理（所有操作需鉴权）────────────────────
    if (reqPath.startsWith('/api/sheet/')) {
      const authErr = requireAuth(req);
      if (authErr) {
        jsonResponse(res, { error: authErr.error }, authErr.status, origin);
        return;
      }

      const docId = req.headers['x-wecom-docid'] || url.searchParams.get('docid') || '';
      if (!docId) {
        jsonResponse(res, { error: '缺少 docId' }, 400, origin);
        return;
      }
      try {
        validateDocId(docId);
      } catch (e) {
        jsonResponse(res, { error: e.message }, 400, origin);
        return;
      }

      const sheetPath = reqPath.replace('/api/sheet/', '');
      // 校验 sheetPath 防止路径注入
      if (sheetPath && !/^[a-zA-Z0-9_\-\/]+$/.test(sheetPath)) {
        jsonResponse(res, { error: '无效的 sheetPath' }, 400, origin);
        return;
      }

      // GET /api/sheet/:name — 读取记录
      if (req.method === 'GET') {
        const sheetId = await resolveSheetId(docId, sheetPath);
        const resp = await getRecords(docId, sheetId);
        jsonResponse(res, resp, 200, origin);
        return;
      }

      // POST /api/sheet/:name — 添加记录
      if (req.method === 'POST') {
        const body = await readBody(req);
        let parsed;
        try { parsed = JSON.parse(body); } catch (e) {
          jsonResponse(res, { error: '无效的 JSON' }, 400, origin);
          return;
        }
        const sheetId = await resolveSheetId(docId, sheetPath);
        const resp = await addRecords(docId, sheetId, [parsed]);
        jsonResponse(res, resp, 200, origin);
        return;
      }

      // PUT /api/sheet/:name — 批量更新
      if (req.method === 'PUT') {
        const body = await readBody(req);
        let parsed;
        try { parsed = JSON.parse(body); } catch (e) {
          jsonResponse(res, { error: '无效的 JSON' }, 400, origin);
          return;
        }
        const sheetId = await resolveSheetId(docId, sheetPath);
        const resp = await updateRecords(docId, sheetId, parsed.records || [parsed]);
        jsonResponse(res, resp, 200, origin);
        return;
      }

      // DELETE /api/sheet/:name — 删除记录
      if (req.method === 'DELETE') {
        const recordIds = (url.searchParams.get('record_ids') || '').split(',').filter(Boolean);
        if (recordIds.length === 0) {
          jsonResponse(res, { error: '缺少 record_ids 参数' }, 400, origin);
          return;
        }
        const sheetId = await resolveSheetId(docId, sheetPath);
        const resp = await deleteRecords(docId, sheetId, recordIds);
        jsonResponse(res, resp, 200, origin);
        return;
      }

      jsonResponse(res, { error: '不支持的操作' }, 405, origin);
      return;
    }

    jsonResponse(res, { error: 'Not Found' }, 404, origin);
  } catch (e) {
    if (e && e.status) {
      jsonResponse(res, { error: e.message }, e.status, origin);
    } else {
      const isDev = (process.env.NODE_ENV || 'development') !== 'production';
      if (isDev) {
        console.error('[Server] 请求处理错误:', e);
      } else {
        console.error('[Server] 请求处理错误:', e instanceof Error ? e.message : e);
      }
      jsonResponse(res, { error: '服务器内部错误' }, 500, origin);
    }
  }
});

// ── 启动服务器 ──────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`\n🚀 带教管理系统 - API 服务器已启动`);
  console.log(`   运行环境: Node.js ${process.version}`);
  console.log(`   端口: ${PORT}`);
  console.log(`   CorpID: ${WECOM_CORPID ? '已配置' : '❌ 未配置'}`);
  console.log(`   Secret: ${WECOM_SECRET ? '***已配置***' : '❌ 未配置'}`);
  console.log(`   CORS: ${ALLOWED_ORIGIN}`);
  console.log(`   健康检查: http://localhost:${PORT}/api/health`);
  console.log(`   鉴权: POST /api/auth/login, /api/auth/refresh, GET /api/auth/verify\n`);
});

// 优雅关闭
process.on('SIGTERM', () => {
  console.log('收到 SIGTERM 信号，正在关闭服务器...');
  _timers.forEach(t => clearInterval(t));
  server.close(() => {
    console.log('服务器已关闭');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('收到 SIGINT 信号，正在关闭服务器...');
  _timers.forEach(t => clearInterval(t));
  server.close(() => {
    console.log('服务器已关闭');
    process.exit(0);
  });
});
