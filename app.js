/* ============================================================
   Mentoring Admin System · 核心逻辑
   ============================================================ */

// ════════════════════════════════════════════════════════════
// 安全基础设施 v1.4.0（增量优化 T01）
// ════════════════════════════════════════════════════════════

// ── 密码验证（前端仅用于 localStorage 开发模式，生产环境由后端 bcrypt 处理）──
const PASSWORD_LEGACY = 'enc:';

function isLegacyEncoded(val) {
  return typeof val === 'string' && val.startsWith(PASSWORD_LEGACY);
}

// localStorage 开发模式密码比对（明文或旧Base64格式）
function verifyLocalPassword(input, stored) {
  if (!stored) return false;
  if (isLegacyEncoded(stored)) {
    try { return decodeURIComponent(escape(atob(stored.slice(PASSWORD_LEGACY.length)))) === input; } catch(e) { return false; }
  }
  return input === stored;
}

// ── Token 管理（简易 UUID，24h 有效期）───────────────────────
const TOKEN_KEY = 'zf_token';
const TOKEN_EXPIRES_KEY = 'zf_token_expires';

function getValidToken() {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const expires = sessionStorage.getItem(TOKEN_EXPIRES_KEY);
  if (!token || !expires || Date.now() > new Date(expires).getTime()) {
    clearToken();
    return null;
  }
  return token;
}

function setToken(token, expiresAt) {
  sessionStorage.setItem(TOKEN_KEY, token);
  sessionStorage.setItem(TOKEN_EXPIRES_KEY, new Date(expiresAt).toISOString());
}

function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_EXPIRES_KEY);
}

function getAuthHeaders() {
  return { 'x-auth-token': getValidToken() || '' };
}

// ── XSS防护：HTML实体转义 ──────────────────────────────────────
function escHtml(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('`', '&#96;');
}

// 将动态值同时安全地放入 HTML 属性和单引号 JavaScript 字符串。
// HTML entity 转义本身不能防止 onclick 属性中的 JavaScript 字符串逃逸。
function escJsAttr(v) {
  return escHtml(String(v ?? '')
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replaceAll('"', '\\"')
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n'));
}

// ── 生产环境日志控制 ──────────────────────────────────────────
const IS_PROD = location.hostname !== 'localhost' && location.hostname !== '127.0.0.1';
const _origConsole = { log: console.log, warn: console.warn, error: console.error };
if (IS_PROD) {
  // 使用空函数替代，保持 console 对象结构不变（防止某些代码检查 console 类型）
  console.log = function() {};
  console.warn = function() {};
  console.info = function() {};
  console.debug = function() {};
  // 保留 error 用于关键错误
}

// ── 安全数值工具 ──────────────────────────────────────────
function safeNum(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function clamp(n, min, max) {
  n = safeNum(n, min);
  return Math.min(max, Math.max(min, n));
}

function genId(prefix) {
  return prefix + Date.now() + '_' + Math.random().toString(36).slice(2,8);
}
function toInt(v, def = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}

// ── 安全数据加载/保存 ──────────────────────────────────────
function loadDataSafe() {
  try {
    return loadData();
  } catch (e) {
    toast('数据读取失败，已切换为空数据', 'error');
    return { users: [], trainees: [], records: [], sessions: [] };
  }
}

// ── camelCase ↔ snake_case 通用转换 ─────────────────────────
function camelToSnake(str) {
  return str.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase());
}
function snakeToCamel(str) {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}
function objectCamelToSnake(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    result[camelToSnake(key)] = value;
  }
  return result;
}
function objectSnakeToCamel(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    result[snakeToCamel(key)] = value;
  }
  return result;
}

function persistDB(DB) {
  try {
    // 优先: API 适配器（支持多人协作）— 仅登录后同步
    if (window.apiAdapter && window.apiAdapter.isAvailable && currentUser) {
      // camelCase → snake_case 转换后发送到 API
      const apiDB = {
        users: (DB.users || []).map(objectCamelToSnake),
        trainees: (DB.trainees || []).map(objectCamelToSnake),
        records: (DB.records || []).map(objectCamelToSnake),
        sessions: (DB.sessions || []).map(objectCamelToSnake),
      };
      // 非admin用户：使用增量同步（单独的records/users/trainees API）
      if (currentUser.role !== 'admin') {
        _syncIncrementalToApi(DB);
      } else {
        // admin用户：使用全量同步
        window.apiAdapter.saveDB(apiDB).catch(e => {
          _syncIncrementalToApi(DB);
        });
      }
    }
    // 始终写入 localStorage 作为离线缓存
    // BUG-16修复: 写入版本戳，防止多标签页覆盖
    DB._version = Date.now();
    _persistToLocal(DB);
    _dataCache = null; // 清缓存，确保下次 loadData 拿最新数据
    return true;
  } catch (e) {
    // API模式下localStorage失败不影响数据保存
    if (window.apiAdapter && window.apiAdapter.isAvailable) {
      console.warn('[persist] localStorage 失败，数据已同步到服务器');
      return true;
    }
    toast('保存失败：本地存储空间可能已满，请先导出备份', 'error');
    return false;
  }
}

// ── 增量同步到 API（非admin用户使用）──────────────────
var _lastSyncedRecords = [];
var _lastSyncedTrainees = [];
var _lastSyncedSessions = [];
var _syncQueue = [];
var _syncRunning = false;
var _lastSyncError = null;

var _lastSyncToast = 0;

async function _processSyncQueue() {
  if (_syncRunning) return;
  _syncRunning = true;
  while (_syncQueue.length > 0) {
    _syncQueue.shift();
    try {
      await _doSyncToApi(DB);
    } catch(e) {
      _lastSyncError = e;
      console.error('[sync] API同步失败:', e);
      toast('服务器同步失败：' + (e?.message || '请稍后重试或联系管理员'), 'error');
    }
  }
  _syncRunning = false;
}

function _syncIncrementalToApi(DB) {
  // 标记需要同步（不快照，_processSyncQueue 使用全局 DB 最新数据）
  _lastSyncError = null;
  _syncQueue.push(true);
  _processSyncQueue();
}

function canCurrentUserSyncExistingRecord(rec, prev) {
  if (!currentUser || !rec) return false;
  // 终态记录从 API 拉回后通常只是只读可见；不要在后续同步中反复 PUT，避免控制台 403。
  // admin 也需要跳过终态记录：服务端 PUT /api/records/:id 对已完成记录要求 admin_correct 普通同步会被 403。
  const prevTerminal = prev && (prev.wfStep === 'completed' || ['已完成','已审核'].includes(prev.status));
  const recTerminal = rec.wfStep === 'completed' || ['已完成','已审核'].includes(rec.status);
  if (prevTerminal && recTerminal) return false;
  if (!prev && recTerminal) return false; // 首次同步的终态记录也不需要 PUT
  if (currentUser.role === 'admin') return true;
  const myName = currentUser.displayName || currentUser.name || '';
  // 提交人/审核人：仅当用户有权操作当前工作流步骤时才同步（避免对已流转到其他角色的记录PUT→403）
  if (rec.submitterName === myName && rec.wfStep && canUserApproveStep(rec.code, rec.wfStep, rec)) return true;
  if (rec.reviewer === myName) return true;
  // 同角色可操作当前步骤（如：同中心多个trainer，reviewer可能被解析为其他人）
  if (rec.wfStep && canUserApproveStep(rec.code, rec.wfStep, rec)) return true;
  if (prev?.wfStep && prev.wfStep !== 'completed' && canUserApproveStep(prev.code, prev.wfStep, prev)) return true;
  return false;
}

// 等待同步队列排空（供测试使用）
function waitForSync(timeout) {
  timeout = timeout || 30000;
  return new Promise(function(resolve) {
    var start = Date.now();
    function check() {
      if (!_syncRunning && _syncQueue.length === 0) { resolve(!_lastSyncError); return; }
      if (Date.now() - start > timeout) { resolve(false); return; }
      setTimeout(check, 200);
    }
    check();
  });
}

async function _doSyncToApi(DB) {
    // 同步 sessions（必须在 records 之前，确保服务端已有 session 再收到 record）
    for (const sess of (DB.sessions || [])) {
      const prevS = _lastSyncedSessions.find(s => s.id === sess.id);
      if (!prevS || JSON.stringify(prevS) !== JSON.stringify(sess)) {
        try {
          const _sessionResp = await fetch(API_BASE + '/api/sessions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
            body: JSON.stringify(objectCamelToSnake(sess)),
          });
          if (!_sessionResp.ok) {
            const _errText = await _sessionResp.text().catch(() => '');
            throw new Error('sessions同步失败: HTTP ' + _sessionResp.status + ' ' + _errText.slice(0, 120));
          }
        } catch(e) { _lastSyncError = e; console.error('[sync] sessions同步失败:', e); throw e; }
      }
    }
    _lastSyncedSessions = JSON.parse(JSON.stringify(DB.sessions || []));

    // 同步新增/修改的记录
    const currentRecordIds = DB.records.map(r => r.id);
    const _justPosted = new Set(); // 本轮已成功 POST 的记录 ID，避免同轮后续 PUT
    for (const rec of DB.records) {
      const prev = _lastSyncedRecords.find(r => r.id === rec.id);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(rec)) {
        // 本轮已 POST 成功的记录跳过（避免服务端自动路由后本地数据过期导致 PUT 403）
        if (_justPosted.has(rec.id)) continue;
        try {
          // 已存在记录只同步当前用户有权处理的项；避免把 API 拉回来的只读记录
          // 再次 PUT 到服务器，造成正常用户控制台出现大量 403。
          if (prev && !canCurrentUserSyncExistingRecord(rec, prev)) {
            continue;
          }
          // 终态记录且无同步基准 → 跳过，避免 POST→DOWNGRADE 无效循环
          if (!prev && (rec.wfStep === 'completed' || ['已完成','已审核'].includes(rec.status))) {
            continue;
          }
          // POST 新记录时：重置 wf_step 为工作流初始值（防止本地缓存的 completed 状态被拒）
          const _postBody = !prev ? (() => {
            const wf = typeof getWorkflowConfig === 'function' ? getWorkflowConfig(rec.code) : null;
            const firstStep = wf?.steps?.[0]?.id || rec.wfStep || rec.wf_step || '';
            return { ...rec, wfStep: firstStep, wf_step: firstStep, status: rec.status === '已完成' ? '待审核' : rec.status };
          })() : rec;
          const _body = JSON.stringify(objectCamelToSnake({
            ..._postBody,
            name: rec.name || FORM_NAMES[rec.code] || rec.code,
            data: rec.data || {},
            submitTime: rec.submitTime || fmtNow(),
          }));
          const _headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token };
          const _resp = prev
            ? await fetch(API_BASE + '/api/records/' + rec.id, { method: 'PUT', headers: _headers, body: _body })
            : await fetch(API_BASE + '/api/records', { method: 'POST', headers: _headers, body: _body });
          if (!_resp.ok) {
            const _errText = await _resp.text().catch(() => '');
            // 新建记录 POST 403 → 移除本地幽灵记录，防止表单中心显示不存在的数据
            if (!prev && _resp.status === 403) {
              const _rmIdx = DB.records.findIndex(r => r.id === rec.id);
              if (_rmIdx >= 0) DB.records.splice(_rmIdx, 1);
              toast(`记录 ${rec.code} 创建被拒绝：${_errText.slice(0,80)}`, 'error');
              continue;
            }
            // 已存在且无权更新的可见记录，不阻断本人新提交；其他失败必须阻断提示
            if (!prev || _resp.status !== 403) {
              throw new Error('records ' + (prev ? 'PUT' : 'POST') + ' ' + rec.code + ' 失败: HTTP ' + _resp.status + ' ' + _errText.slice(0, 120));
            }
            // P1修复：403时回退本地记录到上次同步版本，防止UI持续显示错误工作流状态
            const syncedRec = _lastSyncedRecords.find(r => r.id === rec.id);
            if (syncedRec) {
              const idx = DB.records.findIndex(r => r.id === rec.id);
              if (idx >= 0) DB.records[idx] = JSON.parse(JSON.stringify(syncedRec));
            }
            toast(`记录 ${rec.code} 未保存：服务器拒绝此次修改，已恢复到服务器版本`, 'error');
          }
          // POST 成功后：用服务端返回的 wf_step/status 更新本地记录（服务端可能已自动路由）
          if (!prev && _resp.ok) {
            try {
              const _srvResult = await _resp.clone().json().catch(() => null);
              if (_srvResult && _srvResult.wf_step) {
                rec.wfStep = _srvResult.wf_step;
                rec.wf_step = _srvResult.wf_step;
                if (_srvResult.status) rec.status = _srvResult.status;
                if (_srvResult.reviewer !== undefined) rec.reviewer = _srvResult.reviewer;
              }
            } catch(_je) { /* ignore parse errors */ }
            _lastSyncedRecords.push(JSON.parse(JSON.stringify(rec)));
            _justPosted.add(rec.id); // 标记已 POST，防止同轮后续 PUT
          }
        } catch (e) {
          console.error('[sync] record同步失败:', e);
          throw e;
        }
      }
    }
    _lastSyncedRecords = JSON.parse(JSON.stringify(DB.records));
    
    // 同步 trainees
    for (const t of (DB.trainees || [])) {
      const prevT = _lastSyncedTrainees.find(x => x.id === t.id);
      if (!prevT || JSON.stringify(prevT) !== JSON.stringify(t)) {
        try {
          const _traineeResp = await fetch(API_BASE + '/api/trainees', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
            body: JSON.stringify(objectCamelToSnake(t)),
          });
          if (!_traineeResp.ok) {
            const _errText = await _traineeResp.text().catch(() => '');
            throw new Error('trainees同步失败: HTTP ' + _traineeResp.status + ' ' + _errText.slice(0, 120));
          }
        } catch(e) { _lastSyncError = e; console.error('[sync] trainees同步失败:', e); throw e; }
      }
    }
    _lastSyncedTrainees = JSON.parse(JSON.stringify(DB.trainees || []));
    
}

function _persistToLocal(DB) {
  try {
    localStorage.setItem("zf_users",    JSON.stringify(DB.users));
    localStorage.setItem("zf_trainees", JSON.stringify(DB.trainees));
    localStorage.setItem("zf_records",  JSON.stringify(DB.records));
    localStorage.setItem("zf_sessions", JSON.stringify(DB.sessions || DEFAULT_SESSIONS));
  } catch(e) {
    if (e.name === "QuotaExceededError" || e.code === 22 || e.code === 1014) {
      console.warn("[persist] localStorage 已满，清理旧缓存");
      try {
        localStorage.removeItem("zf_data_version");
        localStorage.removeItem("zf_offline_queue");
        localStorage.setItem("zf_sessions", JSON.stringify(DB.sessions || DEFAULT_SESSIONS));
      } catch(e2) { console.error("[persist] localStorage 不可用"); }
    } else { throw e; }
  }
}

// ── API → localStorage 同步（启动时调用）──────────────────
async function syncFromApi() {
  if (!window.apiAdapter || !window.apiAdapter.isAvailable) return false;
  // 未登录时不同步
  if (!currentUser) return false;
  try {
    const apiData = await window.apiAdapter.loadDB();
    if (apiData && apiData.users) {
      // snake_case → camelCase 统一转换
      apiData.users = (apiData.users || []).map(objectSnakeToCamel);
      apiData.records = (apiData.records || []).map(objectSnakeToCamel);
      apiData.trainees = (apiData.trainees || []).map(objectSnakeToCamel);
      apiData.sessions = (apiData.sessions || []).map(objectSnakeToCamel);
      // 合并 records：保留本地已修改的记录，用 API 数据补充新记录
      // 但如果服务端为空（数据被清空），直接使用空数组，不保留本地残留
      const apiRecords = apiData.records || [];
      const localRecords = (apiRecords.length === 0) ? [] : (DB.records || []);
      const _lastSyncedMap = {};
      _lastSyncedRecords.forEach(r => { _lastSyncedMap[r.id] = r; });
      // P1修复：用Map替代find，将O(n²)合并降为O(n)
      const apiRecordMap = {};
      apiRecords.forEach(ar => { apiRecordMap[ar.id] = ar; });
      const mergedRecords = [];
      const seenIds = new Set();
      // 本地记录：脏检测但服从服务端完成态（其他用户已完成的记录不容本地覆盖）
      localRecords.forEach(lr => {
        const prev = _lastSyncedMap[lr.id];
        const apiRec = apiRecordMap[lr.id];
        const isDirty = !prev || JSON.stringify(prev) !== JSON.stringify(lr);
        const apiIsTerminal = apiRec && (apiRec.wfStep === 'completed' || ['已完成','已审核'].includes(apiRec.status));
        if (isDirty) {
          if (apiIsTerminal) {
            mergedRecords.push(apiRec); // API 已完成，本地 dirty 不可覆盖完成态
          } else {
            mergedRecords.push(lr); // 本地已修改但非终态，保留
          }
        } else {
          mergedRecords.push(apiRec || lr); // 与上次同步一致，用 API 版本
        }
        seenIds.add(lr.id);
      });
      // API 中的新记录（本地没有的）
      apiRecords.forEach(ar => {
        if (!seenIds.has(ar.id)) mergedRecords.push(ar);
      });

      // P0修复：合并 trainees，保留本地已修改的记录（如 F02 评分写入的 score）
      // 但如果服务端为空，直接使用空数组
      const apiTrainees = apiData.trainees || [];
      const localTrainees = (apiTrainees.length === 0) ? [] : (DB.trainees || []);
      const _lastTraineeMap = {};
      (_lastSyncedTrainees || []).forEach(t => { _lastTraineeMap[t.id] = t; });
      const mergedTrainees = [];
      const seenTraineeIds = new Set();
      localTrainees.forEach(lt => {
        const prev = _lastTraineeMap[lt.id];
        const apiT = apiTrainees.find(at => at.id === lt.id);
        const isDirty = !prev || JSON.stringify(prev) !== JSON.stringify(lt);
        if (isDirty) {
          mergedTrainees.push(lt);
        } else {
          mergedTrainees.push(apiT || lt);
        }
        seenTraineeIds.add(lt.id);
      });
      apiTrainees.forEach(at => {
        if (!seenTraineeIds.has(at.id)) mergedTrainees.push(at);
      });

      // 写入 localStorage（过滤 disabled 用户，防止删除后"复活"）
      const activeUsers = (apiData.users || []).filter(u => u.status !== 'disabled');
      let mergedSessions = [];
      try {
        localStorage.setItem('zf_users', JSON.stringify(activeUsers));
        localStorage.setItem('zf_trainees', JSON.stringify(mergedTrainees));
        localStorage.setItem('zf_records', JSON.stringify(mergedRecords));
        // 合并 sessions：保留本地 cycleCounts（防 syncFromApi 覆盖未同步的计数）
        const apiSessions = apiData.sessions || [];
        const localSessions = DB.sessions || [];
        mergedSessions = apiSessions.map(as => {
          const ls = localSessions.find(s => s.id === as.id);
          if(ls) {
            // 取 cycleCounts 每项的较大值（本地可能有未同步的新提交）
            const lc = ls.cycleCounts || {};
            const ac = as.cycleCounts || {};
            const mergedCounts = {};
            for(const k of new Set([...Object.keys(lc), ...Object.keys(ac)])) {
              mergedCounts[k] = Math.max(Number(lc[k])||0, Number(ac[k])||0);
            }
            return { ...as, cycleCounts: mergedCounts };
          }
          return as;
        });
        // 本地有但服务端没有的 session 也要保留
        const apiSessionIds = new Set(apiSessions.map(s => s.id));
        localSessions.forEach(ls => { if(!apiSessionIds.has(ls.id)) mergedSessions.push(ls); });
        localStorage.setItem('zf_sessions', JSON.stringify(mergedSessions));
      } catch(e) { if(e.name==='QuotaExceededError'||e.code===22||e.code===1014){console.warn('[sync] localStorage 满，跳过本地缓存');}else{throw e;} }
      // 更新内存 DB
      DB = {
        version: DATA_VERSION,
        users: activeUsers,
        trainees: mergedTrainees,
        records: mergedRecords,
        sessions: mergedSessions,
      };
      _dataCache = DB;
      _dataCacheTime = Date.now();
      _persistToLocal(DB);
      // 同步后更新增量同步基准
      _lastSyncedRecords = JSON.parse(JSON.stringify(DB.records));
      _lastSyncedTrainees = JSON.parse(JSON.stringify(DB.trainees));
      _lastSyncedSessions = JSON.parse(JSON.stringify(DB.sessions || []));
      return true;
    }
  } catch (e) {
    _lastSyncError = e;
    console.error('[sync] 从服务器加载失败:', e);
    if (Date.now() - _lastSyncToast > 60000) {
      _lastSyncToast = Date.now();
      toast('服务器同步失败，请稍后重试', 'error');
    }
  }
  return false;
}

// ── Chart.js 懒加载 ─────────────────────────────────────────
let _chartJsLoaded = false;
let _chartJsLoading = null;

function loadChartJs() {
  if (_chartJsLoaded) return Promise.resolve();
  if (_chartJsLoading) return _chartJsLoading;
  
  _chartJsLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const cdn = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js';
    const local = 'chart.umd.min.js';
    script.src = cdn;
    script.onload = () => { _chartJsLoaded = true; _chartJsLoading = null; resolve(); };
    script.onerror = () => { script.src = local; script.onerror = () => { _chartJsLoading = null; reject(new Error('Chart.js 加载失败')); }; };
    document.head.appendChild(script);
  });
  return _chartJsLoading;
}

// ── SheetJS (xlsx) 动态加载 ───────────────────────────────
let _xlsxLoaded = false, _xlsxLoading = null;
function loadXlsxLib() {
  if (_xlsxLoaded) return Promise.resolve();
  if (_xlsxLoading) return _xlsxLoading;
  _xlsxLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const cdn = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    const local = 'xlsx.full.min.js';
    script.src = cdn;
    script.onload = () => { _xlsxLoaded = true; _xlsxLoading = null; resolve(); };
    script.onerror = () => { script.src = local; script.onerror = () => { _xlsxLoading = null; reject(new Error('SheetJS 加载失败')); }; };
    document.head.appendChild(script);
  });
  return _xlsxLoading;
}

// ── 图表清理 ──────────────────────────────────────────────
function destroyCharts() {
  if (chartTrend) { chartTrend.destroy(); chartTrend = null; }
  if (chartPie)   { chartPie.destroy();   chartPie = null; }
  if (chartBar)   { chartBar.destroy();   chartBar = null; }
}

// ── 常量 ─────────────────────────────────────────────────────
const FORM_NAMES = {
  F01:'带教协议书', F02:'学习考核评分表', F03:'带教过程评估表',
  F04:'话术演练记录表', F05:'周带教工作复盘', F06:'新人周工作心得',
  F07:'录音学习心得', F08:'录音评分卡', F09:'徒弟评师傅',
  F10:'主管评师傅', F11:'师傅资格认证申请', F12:'带教激励核算',
  F13:'60天对标报告', F14:'汇总台账'
};
// 各表单工作流参与者（含创建+审批+审核所有环节的角色）
// 前端创建权限：与服务端 FORM_CREATE_ROLES 对齐，只有首步角色能创建表单
const FORM_CREATE_ROLES = {
  F01:['trainee'], F02:['master'], F03:['master'], F04:['master'], F05:['master'],
  F06:['trainee'], F07:['trainee'], F08:['trainer'], F09:['trainee'],
  F10:['manager'], F11:['candidate'], F12:['trainer'], F13:['trainer'], F14:['trainer'],
};
const FORM_WORKFLOW_ROLES = {
  F01:['trainee','master','manager'],
  F02:['master','trainee','manager','trainer'],
  F03:['master','trainer'],
  F04:['master','trainer'],
  F05:['master','trainer'],
  F06:['trainee'],
  F07:['trainee'],
  F08:['trainer'],
  F09:['trainee','trainer'],
  F10:['manager','trainer'],
  F11:['candidate'],
  F12:['trainer'],
  F13:['trainer'],
  F14:['trainer'],
};

// ── 默认 Mock 用户数据 ─────────────────────────────────────
const DEFAULT_USERS = [];  // BUG-11修复: 已移除硬编码管理员，系统使用数据库数据

// ── 默认 Mock 数据 ─────────────────────────────────────────
const DEFAULT_TRAINEES = [];

const TODAY = new Date();
const fmtDate = d => {
  // 使用本地日期，避免 toISOString() 转 UTC 导致东八区日期提前一天
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
// Asia/Shanghai 时间格式化（替代 toISOString 的 UTC 转换）
const fmtNow = () => {
  const d = new Date();
  return d.toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(' ', 'T');
};
const fmtToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

const DEFAULT_FORM_RECORDS = [];

// ── 表单周期配置 ──────────────────────────────────────────
// 循环表单：在一次带教周期内需重复执行的表单
// milestone: 一次性里程碑表单（每个 session 只提交一次）
// cycle:     循环表单（每个 session 可多次提交）
const FORM_CYCLE_CONFIG = {
  // 循环表单
  'F04': { type: 'cycle', label: '话术演练',  total: 12, unit: '次', desc: '每周≥3次，共12次话术对练' },
  'F05': { type: 'cycle', label: '周带教复盘',  total: 4, unit: '次', desc: '每周1次，共4次周带教复盘' },
  'F07': { type: 'cycle', label: '录音学习心得',  total:  3, unit: '次', desc: '对关键录音进行拆解分析，提交学习心得' },
  // 里程碑表单（F-01 必须先签）
  'F01': { type: 'milestone', label: '带教协议书', total: 1 },
  'F02': { type: 'milestone', label: '学习考核评分', total: 1 },
  'F03': { type: 'cycle', label: '带教过程评估', total: 15, unit: '次', desc: '每次带教过程评估表' },
  'F08': { type: 'milestone', label: '录音评分卡', total: 1 },
  'F09': { type: 'milestone', label: '徒弟评师傅', total: 1 },
  'F10': { type: 'milestone', label: '主管评师傅', total: 1 },
  'F11': { type: 'milestone', label: '师傅资格认证', total: 1 },
  'F12': { type: 'milestone', label: '带教激励核算', total: 1 },
  'F13': { type: 'milestone', label: '60天对标报告', total: 1 },
  'F14': { type: 'milestone', label: '汇总台账', total: 1 },
  // 特殊：F06 新人周心得（每周提交一次，共4次，视为循环）
  'F06': { type: 'cycle', label: '新人周心得', total: 4, unit: '次', desc: '每周提交工作心得' },
};

// ── 组织架构常量 ──────────────────────────────────────────
const ORG_STRUCTURE = {
  centers: ["太原中心", "南宁中心", "上海及全国分中心", "南昌中心"],
  cityMap: {
    '太原中心': ["太原", "晋中"],
    '南宁中心': ["南宁", "沈阳"],
    '上海及全国分中心': ["上海", "成都", "武汉", "郑州", "长沙芯城", "长沙中电"],
    '南昌中心': ["南昌"],
  },
  deptMap: {
    '太原': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
    '晋中': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
    '南宁': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
    '沈阳': ["客服管理", "电销管理", "资产保全管理", "组织人才发展"],
    '上海': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
    '成都': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
    '武汉': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
    '郑州': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
    '长沙芯城': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
    '长沙中电': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
    '南昌': ["客服管理", "电销管理", "资产保全管理", "组织人才发展", "调解管理"],
  },
  groupMap: {
    '上海|客服管理': ["投诉支持组", "消保处理组"],
    '上海|电销管理': ["AI电销", "电销外包", "电销管理"],
    '上海|资产保全管理': ["小嬴科技-二手M5-E", "小嬴科技-二手M5-F", "小嬴科技-二手M5-G", "小嬴科技-二手M5-H", "小嬴科技-单户S2-A", "小嬴科技-单户S2-B", "长假不考核分组"],
    '南宁|客服管理': ["客服异议-客户关怀一组", "投诉处理一组", "投诉处理一组&投诉处理二组", "投诉处理二组", "服务一组", "服务三组", "服务二组", "服务五组", "服务六组", "服务四组", "综合受理一组", "综合受理二组", "质培组", "逾期服务组"],
    '南宁|电销管理': ["离线-电销六组", "续借-电销一组", "自营电销", "要款提现-电销七组", "要款提现-电销三组", "要款提现-电销二组"],
    '南宁|组织人才发展': ["培训"],
    '南宁|资产保全管理': ["南宁小赢-单户S1（X）A", "南宁小赢-单户S1（X）B", "南宁小赢-单户S1（Y）A", "南宁小赢-单户S1（Y）D", "南宁小赢-混合S1A", "南宁小赢-混合S1E", "南宁小赢-混合S2A", "南宁小赢-混合S2B", "南宁小赢-独立S1A", "南宁小赢-独立S1B", "南宁小赢-独立S1F", "南宁小赢-独立S1I", "南宁小赢-独立S1J", "南宁小赢-独立S2A", "南宁小赢-独立S2D", "南宁小赢-独立S2E", "南宁小赢-独立S2G", "后端-交行信用卡-三手A组", "后端-交行消费贷-一手A组", "后端-交行消费贷-一手B组", "后端-交行消费贷-一手C组", "后端-交行消费贷-一手D组", "后端-交行消费贷-一手E组", "后端-交行消费贷-一手F组", "后端-交行消费贷-三手A组", "后端-交行消费贷-三手B组", "后端-交行消费贷-三手C组", "后端-交行消费贷-三手D组", "后端-交行消费贷-三手E组", "后端-交行消费贷-三手F组", "后端-交行消费贷-四手+A组", "后端-交行消费贷-四手+B组", "后端-交行消费贷-四手+C组", "后端-交行消费贷-四手+D组", "后端-交行消费贷-四手+E组", "后端-交行消费贷-四手+F组", "后端-交行消费贷-四手A组", "后端-交行消费贷-四手B组", "后端-交行消费贷-四手C组", "后端-交行消费贷-四手D组", "后端-交行消费贷-四手E组", "后端-交行消费贷-四手F组", "后端-交行消费贷-新人待分组", "资产保全BPO后端", "资产保全自营前端"],
    '南昌|客服管理': ["培训组", "外派", "多元客户服务", "客户关怀一组", "客服异议处理", "投诉处理一组", "投诉处理三组", "投诉处理二组", "投诉处理五组", "投诉处理六组", "投诉处理四组", "投诉支持一组", "投诉支持二组", "数据组", "服务一组", "消保热线组", "综合受理一组", "综合受理二组", "质培组", "逾期客户关怀一组", "逾期客户关怀二组", "逾期投诉处理组", "逾期服务一组"],
    '南昌|电销管理': ["培训组", "数据组", "现金分期", "现金分期08组", "现金分期09组", "现金分期10组", "电销BPO", "电销一组", "电销三组", "电销二组", "电销八组", "电销六组", "自营电销", "账单分期01组", "账单分期06组", "账单分期13组", "账单分期15组", "质检组"],
    '南昌|组织人才发展': ["人才发展", "企宣", "培训"],
    '南昌|资产保全管理': ["一手B", "一手D", "一手E", "一手G", "一手H", "一手I", "三手A", "二手A", "二手B", "二手C", "二手D", "二手E", "交行M3A", "交行M3B", "交行M3C", "交行M3培训组", "交行M3数据组", "交行M3质检组", "交行三手A", "传扬M1阶段1-10", "传扬M1阶段11-30", "传扬M2-M3阶段1组", "传扬M4-M7阶段1组", "传扬M4-M7阶段2组", "传扬M8-M26+阶段", "单户S1(X)A", "单户S1(X)B", "单户S2-2A", "单户S2-2B", "单户S2-2D", "单户S2-2E", "单户S2-2G", "单户S2-2K", "南昌交行M3", "南昌江西秒贷", "南昌江西银行", "外派", "客户IB组", "小赢混合M1", "小赢混合M1A", "小赢混合M1B", "小赢混合M1C", "小赢混合M1D", "小赢混合M1E", "小赢混合M1G", "小赢混合M1K", "小赢混合M2B", "小赢混合M2C", "小赢混合M2F", "小赢混合S1-1A", "小赢混合S1-1B", "小赢混合S1-1D", "小赢混合S1-1G", "小赢混合S2A", "小赢混合S2B", "小赢混合S2C", "小赢混合S2H", "小赢混合S2J", "小赢混合S2M", "小赢混合S2O", "小赢混合S2Q", "小赢独立M2B", "小赢独立S2A", "小赢独立S2B", "小赢独立S2C", "小赢独立S2D", "小赢独立一手B", "小赢独立三手B", "小赢独立二手A", "小赢独立二手B", "小赢独立二手C", "工商银行", "广州中邮消金", "招商银行", "支持岗", "数据支持", "海尔消金", "百信M1", "苏银凯基", "资产保全自营前端", "资产保全自营后端", "邮储银行A", "邮储银行B"],
    '太原|客服管理': ["服务一组", "服务三组", "服务二组", "服务四组", "质培组"],
    '太原|电销管理': ["太原电销管理", "易贷再借离线-电销一组", "易贷续借-电销三组", "易贷续借-电销二组"],
    '太原|调解管理': ["卡贷三手调解三组", "卡贷三手调解二组", "卡贷三手调解五组", "卡贷三手调解四组", "调解1组", "调解2组", "资产重组调解一组"],
    '太原|资产保全管理': ["交通银行三手", "太原小赢单户S2A", "太原小赢单户S2B", "太原小赢混合S1A", "太原小赢混合S1B", "太原小赢混合S1C", "太原小赢混合S2B", "太原小赢混合S2C", "太原小赢混合S2D", "太原小赢防诉M1A", "太原资产保全管理", "百信银行S2"],
    '成都|组织人才发展': ["人才发展"],
    '成都|资产保全管理': ["混合S1-A", "独立M2-A", "独立S1-A", "独立S1-B", "独立S1-C", "独立S2-A"],
    '晋中|资产保全管理': ["晋中小赢单户S1(X)D", "晋中小赢混合M1A", "晋中小赢混合M1B", "晋中小赢混合M1D", "晋中小赢混合M2A", "晋中小赢混合M2B", "晋中小赢混合M2E", "晋中小赢混合S1A", "晋中小赢混合S1C", "资产保全自营前端"],
    '武汉|资产保全管理': ["太平金服", "小赢M2C", "邮储银行A", "邮储银行B", "邮储银行C", "邮储银行D", "邮储银行E", "邮储银行F", "邮储银行G", "邮储银行H", "邮储银行I"],
    '郑州|组织人才发展': ["培训"],
    '郑州|资产保全管理': ["中原银行信用卡M6+", "中原银行原E贷", "小赢一手A", "小赢一手B", "小赢一手C", "小赢一手D", "小赢一手E", "小赢二手A", "小赢二手B", "小赢二手D"],
    '长沙中电|资产保全管理': ["南昌传扬武汉一组", "南昌传扬沈阳三组", "外派", "字节跳动M6-M8G", "字节跳动M6-M8J", "小赢二手A组", "小赢二手B组", "美团1组", "资产保全BPO后端"],
    '长沙芯城|组织人才发展': ["组织人才发展"],
    '长沙芯城|资产保全管理': ["外派长沙", "小赢M2-2A", "小赢M2-2B", "小赢M2-2C", "小赢一手2A", "小赢一手2B", "小赢一手2C", "小赢一手2D"],
  },
  positions: ["客服专员", "客服主管", "客服经理", "电销专员", "电销主管", "电销经理", "资产保全专员", "资产保全主管", "资产保全经理", "培训专员", "培训主管", "培训经理", "调解专员", "调解主管", "调解经理"],
  levels: ["专员", "主管", "经理"],
};


// 五级架构辅助函数：根据城市+部门获取组别列表
// 如果提供了city，精确匹配 city|dept；否则返回所有匹配dept的组别
function getGroupsForDept(city, dept) {
  if (!dept) return [];
  if (city) {
    const key = city + '|' + dept;
    return ORG_STRUCTURE.groupMap?.[key] || [];
  }
  // 无city时，聚合所有城市下该部门的组别
  const result = [];
  for (const [key, groups] of Object.entries(ORG_STRUCTURE.groupMap || {})) {
    if (key.endsWith('|' + dept)) {
      result.push(...groups);
    }
  }
  return [...new Set(result)];
}

// 带教任务（session）定义：一次完整的带教匹配周期
// 每个徒弟入职后创建一个 session，跟踪整个带教过程
const DEFAULT_SESSIONS = [];

// ── 数据层（localStorage 持久化 + 缓存）────────────────────
var _dataCache = null;
var _dataCacheTime = 0;
const DATA_CACHE_TTL = 100; // 100ms 缓存，同一渲染周期内复用

// 数据版本号：每次修改默认数据时递增，自动清理旧 localStorage
const DATA_VERSION = 'v3.3.5';

function loadData() {
  // 版本检查：版本变更时清理旧数据
  try {
    const savedVer = localStorage.getItem('zf_data_version');
    if (savedVer !== DATA_VERSION) {
      // 只清理数据缓存，不清理登录状态
      ['zf_users','zf_trainees','zf_records','zf_sessions','zf_role_config'].forEach(k => localStorage.removeItem(k));
      try { localStorage.setItem('zf_data_version', DATA_VERSION); } catch(e) { /* storage is optional */ }
      _dataCache = null;
    }
  } catch(e) { /* storage is optional */ }

  // 缓存命中
  const now = Date.now();
  if (_dataCache && (now - _dataCacheTime) < DATA_CACHE_TTL) {
    return _dataCache;
  }
  
  // 组织架构字段：根据 team 字段推断默认值（已弃用，保留兼容性）
  const ORG_DEFAULTS_BY_TEAM = {
    '培训':   {center:'', dept1:'', dept2:'', position:'', level:''},
    '系统管理': {center:'', dept1:'', dept2:'', position:'', level:''},
  };
  function migrateOrg(arr) {
    if (!Array.isArray(arr)) return arr;
    arr.forEach(item => {
      if (item.center === undefined) {
        const defaults = ORG_DEFAULTS_BY_TEAM[item.team] || ORG_DEFAULTS_BY_TEAM['培训'] || {center:'',dept1:'',dept2:'',position:'',level:''};
        item.center = defaults.center;
        item.dept1 = defaults.dept1;
        item.dept2 = defaults.dept2;
        item.position = defaults.position;
        item.level = defaults.level;
      }
    });
    return arr;
  }
  function readArray(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const value = JSON.parse(raw);
      return Array.isArray(value) ? value : fallback;
    } catch (e) {
      console.warn('[loadData] 已忽略损坏的本地数据:', key);
      return fallback;
    }
  }
  const users    = readArray('zf_users', DEFAULT_USERS);
  const trainees = readArray('zf_trainees', DEFAULT_TRAINEES);
  migrateOrg(users);
  migrateOrg(trainees);
  let records = readArray('zf_records', DEFAULT_FORM_RECORDS);
  // 数据迁移：为旧记录补全新字段
  records = migrateRecords(records);
  _dataCache = {
    users,
    trainees,
    records,
    sessions:  readArray('zf_sessions', DEFAULT_SESSIONS),
  };
  _dataCacheTime = Date.now();
  return _dataCache;
}
function saveData(data) {
  try {
  localStorage.setItem('zf_users',    JSON.stringify(data.users));
  localStorage.setItem('zf_trainees', JSON.stringify(data.trainees));
  localStorage.setItem('zf_records',  JSON.stringify(data.records));
  localStorage.setItem('zf_sessions', JSON.stringify(data.sessions || DEFAULT_SESSIONS));
  } catch(e) {
    if (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014) {
      console.warn('[saveData] localStorage 已满，跳过本地缓存');
    } else { throw e; }
  }
  // 写入后清除缓存
  _dataCache = null;
  // 清除索引缓存
  _indexCache = null;
}

// ── 索引缓存（O(1) 查找优化）──────────────────────────────
var _indexCache = null;
var _indexCacheTime = 0;
const INDEX_CACHE_TTL = 100; // 与数据缓存同步

function getIndex() {
  const now = Date.now();
  if (_indexCache && (now - _indexCacheTime) < INDEX_CACHE_TTL) {
    return _indexCache;
  }
  
  const db = DB;
  const usersById = new Map();
  const usersByUsername = new Map();
  const usersByName = new Map();
  const usersByRole = new Map();
  
  for (const u of db.users) {
    if (u.id) usersById.set(u.id, u);
    if (u.username) usersByUsername.set(u.username, u);
    if (u.name) usersByName.set(u.name, u);
    if (u.role) {
      if (!usersByRole.has(u.role)) usersByRole.set(u.role, []);
      usersByRole.get(u.role).push(u);
    }
  }
  
  const traineesById = new Map();
  const traineesByName = new Map();
  
  for (const t of db.trainees) {
    if (t.id) traineesById.set(t.id, t);
    if (t.name) traineesByName.set(t.name, t);
  }
  
  const recordsById = new Map();
  
  for (const r of db.records) {
    if (r.id) recordsById.set(r.id, r);
  }
  
  _indexCache = {
    usersById,
    usersByUsername,
    usersByName,
    usersByRole,
    traineesById,
    traineesByName,
    recordsById,
  };
  _indexCacheTime = now;
  return _indexCache;
}

// 快捷查找函数（O(1) 复杂度）
function findUserById(id) {
  return getIndex().usersById.get(id);
}

function findUserByUsername(username) {
  return getIndex().usersByUsername.get(username);
}

function findUserByName(name) {
  return getIndex().usersByName.get(name);
}

function findUsersByRole(role) {
  return getIndex().usersByRole.get(role) || [];
}

function findTraineeById(id) {
  return getIndex().traineesById.get(id);
}

function findTraineeByName(name) {
  return getIndex().traineesByName.get(name);
}

function findRecordById(id) {
  return getIndex().recordsById.get(id);
}

// 数据迁移：为旧记录补全新字段
function migrateRecords(records) {
  return records.map(r => {
    const migrated = {
      ...r,
      reviewer: r.reviewer || '',
      reviewTime: r.reviewTime || '',
      reviewComment: r.reviewComment || '',
      reviewLogs: r.reviewLogs || [],
    };

    // 迁移旧的 f01Step/f02Step 到统一的 wfStep
    if (!migrated.wfStep) {
      if (r.code === 'F01' && r.f01Step) {
        const f01ToWf = { new: 'trainee', mentor: 'master', manager: 'manager', completed: 'completed' };
        migrated.wfStep = f01ToWf[r.f01Step] || 'trainee';
      } else if (r.code === 'F02' && r.f02Step) {
        const f02ToWf = { new: 'master', mentor: 'trainee', trainee: 'manager', manager: 'trainer', completed: 'completed' };
        migrated.wfStep = f02ToWf[r.f02Step] || 'master';
      }
    }

    return migrated;
  });
}

// ════════════════════════════════════════════════════════════
// ── API 适配器（Express+MySQL+JWT 后端）────────────────────
// ════════════════════════════════════════════════════════════

const API_BASE = location.origin;
const API_TOKEN_KEY = 'zf_api_token';
const API_USER_KEY = 'zf_api_user';

class ApiAdapter {
  constructor() {
    this.mode = 'api';
    this._token = sessionStorage.getItem(API_TOKEN_KEY) || null;
    this._user = null;
    try {
      const saved = localStorage.getItem(API_USER_KEY);
      if (saved) this._user = JSON.parse(saved);
    } catch { /* malformed cached user data is ignored */ }
  }

  get isAvailable() { return !!this._token; }
  get user() { return this._user; }

  _headers() {
    const h = { 'Content-Type': 'application/json' };
    if (this._token) h['Authorization'] = 'Bearer ' + this._token;
    return h;
  }

  async _fetch(url, opts = {}) {
    opts.headers = { ...this._headers(), ...opts.headers };
    const resp = await fetch(API_BASE + url, opts);
    if (resp.status === 401) {
      // Token 过期，尝试刷新
      const refreshed = await this.refreshToken();
      if (refreshed) {
        opts.headers['Authorization'] = 'Bearer ' + this._token;
        return fetch(API_BASE + url, opts);
      }
    }
    return resp;
  }

  async _readResponse(resp, label) {
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `${label}失败（HTTP ${resp.status}）`);
    }
    return data;
  }

  async login(username, password) {
    try {
      const resp = await fetch(API_BASE + '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await resp.json();
      if (!resp.ok) return { error: data.error || '登录失败' };
      this._token = data.token;
      this._user = data.user;
      sessionStorage.setItem(API_TOKEN_KEY, data.token);
      try { localStorage.setItem(API_USER_KEY, JSON.stringify(data.user)); } catch(e) { /* QuotaExceededError */ }
      return { success: true, user: data.user };
    } catch (e) {
      return { error: '网络连接失败' };
    }
  }

  async refreshToken() {
    try {
      const resp = await fetch(API_BASE + '/api/auth/refresh', {
        method: 'POST',
        headers: this._headers(),
      });
      if (!resp.ok) { this.logout(); return false; }
      const data = await resp.json();
      this._token = data.token;
      sessionStorage.setItem(API_TOKEN_KEY, data.token);
      return true;
    } catch { return false; }
  }

  async verifyToken() {
    try {
      const resp = await this._fetch('/api/auth/verify');
      if (!resp.ok) return null;
      const data = await resp.json();
      return data.user;
    } catch { return null; }
  }

  logout() {
    this._token = null;
    this._user = null;
    sessionStorage.removeItem(API_TOKEN_KEY);
    localStorage.removeItem(API_USER_KEY);
  }

  async loadDB() {
    const resp = await this._fetch('/api/db');
    if (!resp.ok) throw new Error('加载失败');
    return resp.json();
  }

  async saveDB(db) {
    const apiDB = {
      users: (db.users || []).map(objectCamelToSnake),
      trainees: (db.trainees || []).map(objectCamelToSnake),
      records: (db.records || []).map(objectCamelToSnake),
      sessions: (db.sessions || []).map(objectCamelToSnake),
    };
    const resp = await this._fetch('/api/db', {
      method: 'POST',
      body: JSON.stringify(apiDB),
    });
    if (!resp.ok) throw new Error('保存失败');
    return resp.json();
  }

  async getUsers() {
    const resp = await this._fetch('/api/users');
    if (!resp.ok) return null;
    return resp.json();
  }

  async saveUser(user) {
    const resp = await this._fetch('/api/users', {
      method: 'POST',
      body: JSON.stringify(user),
    });
    return this._readResponse(resp, '创建用户');
  }

  async updateUser(id, user) {
    const resp = await this._fetch('/api/users/' + id, {
      method: 'PUT',
      body: JSON.stringify(user),
    });
    return this._readResponse(resp, '更新用户');
  }

  async getTrainees() {
    const resp = await this._fetch('/api/trainees');
    if (!resp.ok) return null;
    return resp.json();
  }

  async getRecords(params) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    const resp = await this._fetch('/api/records' + qs);
    if (!resp.ok) return null;
    return resp.json();
  }

  async saveRecord(record) {
    const resp = await this._fetch('/api/records', {
      method: 'POST',
      body: JSON.stringify(record),
    });
    return this._readResponse(resp, '创建表单记录');
  }

  async updateRecord(id, record) {
    const resp = await this._fetch('/api/records/' + id, {
      method: 'PUT',
      body: JSON.stringify(record),
    });
    return this._readResponse(resp, '更新表单记录');
  }

  async deleteRecord(id) {
    const resp = await this._fetch('/api/records/' + id, {
      method: 'DELETE',
    });
    return this._readResponse(resp, '删除表单记录');
  }

  async getSessions() {
    const resp = await this._fetch('/api/sessions');
    if (!resp.ok) return null;
    return resp.json();
  }
}

// 全局 API 适配器实例
window.apiAdapter = new ApiAdapter();

// ════════════════════════════════════════════════════════════
// ── DataAdapter 适配器 + 策略模式────
// ════════════════════════════════════════════════════════════

// ── 环境检测 ──────────────────────────────────────────────
function detectEnvironment() {
  return 'local';
}

// ── (已移除) 配置管理 ──────────────────────────────────────


// ── IStrategy 策略接口（通用 CRUD 基类）────────────────────
class IStrategy {
  async init(config) { throw new Error('未实现 init'); }
  async loadDB() { throw new Error('未实现 loadDB'); }
  async saveDB(db) { throw new Error('未实现 saveDB'); }

  // 通用 CRUD：子类只需实现 loadDB/saveDB
  async _add(coll, item) { const db = await this.loadDB(); db[coll].push(item); await this.saveDB(db); return item; }
  async _update(coll, id, patch, label) { const db = await this.loadDB(); const idx = db[coll].findIndex(r => r.id === id); if (idx < 0) throw new Error((label||coll)+'不存在: '+id); db[coll][idx] = { ...db[coll][idx], ...patch }; await this.saveDB(db); return db[coll][idx]; }
  async _delete(coll, id) { const db = await this.loadDB(); db[coll] = db[coll].filter(r => r.id !== id); await this.saveDB(db); return true; }

  async addRecord(record) { return this._add('records', record); }
  async updateRecord(id, patch) { return this._update('records', id, patch, '记录'); }
  async deleteRecord(id) { return this._delete('records', id); }
  async addUser(user) { return this._add('users', user); }
  async updateUser(id, patch) { return this._update('users', id, patch, '用户'); }
  async deleteUser(id) { return this._delete('users', id); }
  async addTrainee(t) { return this._add('trainees', t); }
  async updateTrainee(id, patch) { return this._update('trainees', id, patch, '学员'); }
  async deleteTrainee(id) { return this._delete('trainees', id); }
}

// ── LocalStorageStrategy ─────────────────────────────────
class LocalStorageStrategy extends IStrategy {
  async init(config) {
    // 本地策略无需额外初始化
    return true;
  }

  async loadDB() {
    return loadData();
  }

  async saveDB(db) {
    saveData(db);
    return true;
  }

  // CRUD 方法继承自 IStrategy 基类
}

// ── (已移除) Schema 定义 ──────────────────────────
// ── (已移除) HTTP策略────────────────────────
// ── 离线写操作队列 ─────────────────────────────────────────
class OfflineQueue {
  constructor() {
    this.queue = [];
    this.maxRetries = 3;
    this._loadQueue();
  }

  _loadQueue() {
    try {
      const raw = localStorage.getItem('zf_offline_queue');
      this.queue = raw ? JSON.parse(raw) : [];
    } catch (e) {
      this.queue = [];
    }
  }

  _saveQueue() {
    try {
      localStorage.setItem('zf_offline_queue', JSON.stringify(this.queue));
    } catch (e) { /* offline queue persistence is best effort */ }
  }

  enqueue(operation) {
    const item = {
      id: 'oq_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      operation: operation,  // { type: 'addRecord'|'updateRecord'|..., data: ... }
      retries: 0,
      createdAt: fmtNow(),
    };
    this.queue.push(item);
    this._saveQueue();
    return item.id;
  }

  dequeue(itemId) {
    this.queue = this.queue.filter(item => item.id !== itemId);
    this._saveQueue();
  }

  peek() {
    return this.queue.length > 0 ? this.queue[0] : null;
  }

  get length() {
    return this.queue.length;
  }

  async replay(dataAdapter) {
    if (this.queue.length === 0) return;
    const items = [...this.queue];
    for (const item of items) {
      try {
        const op = item.operation;
        switch (op.type) {
          case 'addRecord': await dataAdapter.addRecord(op.data); break;
          case 'updateRecord': await dataAdapter.updateRecord(op.id, op.data); break;
          case 'deleteRecord': await dataAdapter.deleteRecord(op.id); break;
          case 'addUser': await dataAdapter.addUser(op.data); break;
          case 'updateUser': await dataAdapter.updateUser(op.id, op.data); break;
          case 'deleteUser': await dataAdapter.deleteUser(op.id); break;
          case 'addTrainee': await dataAdapter.addTrainee(op.data); break;
          case 'updateTrainee': await dataAdapter.updateTrainee(op.id, op.data); break;
          case 'deleteTrainee': await dataAdapter.deleteTrainee(op.id); break;
          default: break;
        }
        this.dequeue(item.id);
      } catch (e) {
        item.retries = (item.retries || 0) + 1;
        if (item.retries >= this.maxRetries) {
          this.dequeue(item.id);
        } else {
          this._saveQueue();
        }
      }
    }
  }
}

// ── DataAdapter 统一入口 ─────────────────────────────────
class DataAdapter {
  constructor() {
    this.strategy = null;
    this._mode = 'local';
    this._isOnline = true;
    this._offlineQueue = new OfflineQueue();
    this._initPromise = null;
  }

  async init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._doInit();
    return this._initPromise;
  }

  async _doInit() {
    this.strategy = new LocalStorageStrategy();
    await this.strategy.init({});
    this._mode = 'local';
    this._isOnline = true;
    this._setupNetworkListeners();
    if (this._offlineQueue.length > 0) {
      await this._offlineQueue.replay(this);
    }
    this._updateStatusIndicator();
  }

  _setupNetworkListeners() {
    window.addEventListener('online', async () => {
      this._isOnline = true;
      // 重放离线队列
      if (this._offlineQueue.length > 0) {
        toast('网络已恢复，正在同步离线操作...', 'info');
        await this._offlineQueue.replay(this);
        toast('离线操作同步完成', 'success');
      }
      this._updateStatusIndicator();
    });
    window.addEventListener('offline', () => {
      this._isOnline = false;
      this._updateStatusIndicator();
    });
  }

  _updateStatusIndicator() {
    const el = document.getElementById('sys-status-indicator');
    if (!el) return;
    const statusDot = this._isOnline ? '<span class="status-dot green"></span>' : '<span class="status-dot red"></span>';
    const statusText = this._isOnline ? '在线' : '离线';
    const queueInfo = this._offlineQueue.length > 0 ? ` (${this._offlineQueue.length}待同步)` : '';
    el.innerHTML = `${statusDot} ${statusText}${queueInfo}`;
    el.className = this._isOnline ? 'badge badge-green text-xs cursor-pointer' : 'badge badge-red text-xs cursor-pointer';
    el.title = `状态: ${statusText}${queueInfo}`;
  }

  async _enqueueIfOffline(type, data, id) {
    if (!this._isOnline && this._mode !== 'local') {
      this._offlineQueue.enqueue({ type, data, id });
      return true;
    }
    return false;
  }

  async loadDB() {
    return await this.strategy.loadDB();
  }

  async saveDB(db) {
    if (await this._enqueueIfOffline('saveDB', db)) {
      saveData(db);  // 离线时仅保存本地
      return true;
    }
    return await this.strategy.saveDB(db);
  }

  async addRecord(record) {
    if (await this._enqueueIfOffline('addRecord', record)) {
      DB.records.push(record); saveData(DB); return record;
    }
    return await this.strategy.addRecord(record);
  }

  async updateRecord(id, patch) {
    if (await this._enqueueIfOffline('updateRecord', patch, id)) {
      const idx = DB.records.findIndex(r => r.id === id);
      if (idx >= 0) { DB.records[idx] = { ...DB.records[idx], ...patch }; saveData(DB); }
      return patch;
    }
    return await this.strategy.updateRecord(id, patch);
  }

  async deleteRecord(id) {
    if (await this._enqueueIfOffline('deleteRecord', null, id)) {
      DB.records = DB.records.filter(r => r.id !== id); saveData(DB); return true;
    }
    return await this.strategy.deleteRecord(id);
  }

  async addUser(user) {
    if (await this._enqueueIfOffline('addUser', user)) {
      DB.users.push(user); saveData(DB); return user;
    }
    return await this.strategy.addUser(user);
  }

  async updateUser(id, patch) {
    if (await this._enqueueIfOffline('updateUser', patch, id)) {
      const idx = DB.users.findIndex(u => u.id === id);
      if (idx >= 0) { DB.users[idx] = { ...DB.users[idx], ...patch }; saveData(DB); }
      return patch;
    }
    return await this.strategy.updateUser(id, patch);
  }

  async deleteUser(id) {
    if (await this._enqueueIfOffline('deleteUser', null, id)) {
      DB.users = DB.users.filter(u => u.id !== id); saveData(DB); return true;
    }
    return await this.strategy.deleteUser(id);
  }

  async addTrainee(trainee) {
    if (await this._enqueueIfOffline('addTrainee', trainee)) {
      DB.trainees.push(trainee); saveData(DB); return trainee;
    }
    return await this.strategy.addTrainee(trainee);
  }

  async updateTrainee(id, patch) {
    if (await this._enqueueIfOffline('updateTrainee', patch, id)) {
      const idx = DB.trainees.findIndex(t => t.id === id);
      if (idx >= 0) { DB.trainees[idx] = { ...DB.trainees[idx], ...patch }; saveData(DB); }
      return patch;
    }
    return await this.strategy.updateTrainee(id, patch);
  }

  async deleteTrainee(id) {
    if (await this._enqueueIfOffline('deleteTrainee', null, id)) {
      DB.trainees = DB.trainees.filter(t => t.id !== id); saveData(DB); return true;
    }
    return await this.strategy.deleteTrainee(id);
  }

  get mode() { return this._mode; }
  get isOnline() { return this._isOnline; }

  // 切换模式（设置中调用）
  async switchMode(newMode, config) {
    try {
      let newStrategy;
      newStrategy = new LocalStorageStrategy();
      await newStrategy.init({});
      this.strategy = newStrategy;
      this._mode = newMode;
      this._isOnline = true;
      // 更新配置
      /* removed */;
      this._updateStatusIndicator();
      toast('已切换到本地模式');
      return true;
    } catch (e) {
      toast('模式切换失败: ' + e.message, 'error');
      return false;
    }
  }

}

// ── 全局 DataAdapter 实例 ──────────────────────────────────
window.dataAdapter = new DataAdapter();

// ── 初始化引导 UI 相关函数 ─────────────────────────────────
// ── 同步进度提示 ──────────────────────────────────────────
// ── 立即同步 ──────────────────────────────────────────────
async function syncNow() {
  const da = window.dataAdapter;
  if (da.mode === 'local') { toast('当前为本地模式，无需同步', 'info'); return; }
  try {
    DB = await da.loadDB();
    toast('数据同步完成', 'success');
    // 刷新当前视图
    const viewId = localStorage.getItem('zf_current_view') || 'dashboard';
    if (typeof navTo === 'function') navTo(viewId);
  } catch (e) {
    toast('同步失败: ' + e.message, 'error');
  }
}

// ── 权限兼容函数 ──────────────────────────────────────────
function getCanReview() {
  if (!currentUser?.role) return [];
  const cfg = getEffectiveRoleConfig(currentUser.role);
  return cfg.canReview || [];
}

function canReviewCode(code) {
  // 基础权限检查
  if(getCanReview().includes(code)) return true;
  // 工作流步骤检查：F01 需要具体记录才能判断，此处仅做基础角色检查
  // 实际审批权限由 canUserApproveStep 在记录级别精确校验
  return false;
}

function getCanViewForms() {
  if (!currentUser?.role) return [];
  const cfg = getEffectiveRoleConfig(currentUser.role);
  const base = cfg.canViewForms || cfg.forms || [];
  // 合并 session 解锁链：F01 审批通过后解锁的表单对学员也可用
  try {
    const sessions = JSON.parse(localStorage.getItem('zf_sessions') || '[]');
    const mySession = sessions.find(s => s.traineeName === currentUser?.displayName || s.traineeName === currentUser?.name);
    if (mySession?.unlocked?.length) {
      return [...new Set([...base, ...mySession.unlocked])];
    }
  } catch { /* localStorage is optional in offline mode */ }
  return base;
}

function getDataScope() {
  if (!currentUser?.role) return 'self';
  const cfg = getEffectiveRoleConfig(currentUser.role);
  return cfg.dataScope || (cfg.canViewAllForms ? 'all' : 'self');
}

function filterByDataScope(records) {
  const scope = getDataScope();
  if (scope === 'all') return records;
  if (scope === 'center') {
    const myCenter = currentUser?.orgCenter || '';
    return records.filter(r => {
      if (!r.submitterCenter) return true;
      return r.submitterCenter === myCenter;
    });
  }
  if (scope === 'department') {
    const myCenter = currentUser?.orgCenter || '';
    const myDept1 = currentUser?.orgDept1 || '';
    return records.filter(r => {
      // 如果记录没有组织信息，保留（向后兼容）
      if (!r.submitterCenter && !r.submitterDept1) return true;
      return r.submitterCenter === myCenter && r.submitterDept1 === myDept1;
    });
  }
  // scope === 'self'
  return records.filter(r => r.traineeName === currentUser?.displayName || r.submitterName === currentUser?.displayName);
}
var DB = loadData();

// ── 会话（带教任务）操作 ────────────────────────────────────
function getMySession() {
  if(!currentUser) return null;
  if(currentUser.role === 'trainee') {
    // 徒弟：找自己名字对应的 active session
    return DB.sessions.find(s => s.traineeName === currentUser.displayName && s.status === 'active');
  }
  if(currentUser.role === 'master') {
    // 师傅：找自己负责的 active session
    return DB.sessions.find(s => s.masterName === currentUser.displayName && s.status === 'active');
  }
  return null;
}

function getCycleProgress(code, session) {
  if(!session) return { done: 0, total: 0, config: null };
  const cfg = FORM_CYCLE_CONFIG[code];
  if(!cfg || cfg.type !== 'cycle') return { done: 0, total: 1, config: cfg };
  const done = session.cycleCounts?.[code] || 0;
  return { done, total: cfg.total, config: cfg };
}

// 为徒弟/师傅的记录自动分配/创建 sessionId
function ensureSessionId() {
  const session = getMySession();
  if(session) return session.id;
  // 无 session 时自动创建 —— 仅为徒弟角色创建，其他角色不创建
  if(currentUser?.role !== 'trainee') return '';
  const myName = currentUser?.displayName || '';
  // 确保该学员存在于 trainees 表中
  const traineeObj = DB.trainees?.find(t => t.name === myName);
  if(!traineeObj) return '';
  const newSession = {
    id: genId('s_auto_'),
    traineeName: myName,
    masterName: traineeObj.mentor || '',
    startDate: traineeObj.joinDate || fmtDate(new Date()),
    status: 'active',
    cycleCounts: { F03: 0, F04: 0, F05: 0, F06: 0, F07: 0 },
  };
  DB.sessions.push(newSession);
  persistDB(DB);
  return newSession.id;
}

// 计算某个 session 下各里程碑表单的完成状态
function getSessionMilestones(session) {
  if(!session) return {};
  const recs = DB.records.filter(r => r.sessionId === session.id);
  const milestoneCodes = Object.entries(FORM_CYCLE_CONFIG)
    .filter(([, cfg]) => cfg.type === 'milestone')
    .map(([code]) => code);
  const result = {};
  milestoneCodes.forEach(code => {
    // 里程碑必须审核完成后才计入进度；待审核/待提交不能提前算完成。
    const done = recs.some(r => r.code === code && ['已审核','已完成'].includes(r.status));
    result[code] = done;
  });
  return result;
}

// 计算 session 总进度（里程碑+循环）
function getSessionProgress(session) {
  if(!session) return { pct: 0, detail: {} };
  const recs = DB.records.filter(r => r.sessionId === session.id);
  const milestoneCfg = Object.entries(FORM_CYCLE_CONFIG)
    .filter(([, cfg]) => cfg.type === 'milestone');
  let msDone = 0, msTotal = milestoneCfg.length;
  milestoneCfg.forEach(([code]) => {
    // 只统计终态记录，防止待审核记录把出师进度提前推满。
    if(recs.some(r => r.code === code && ['已审核','已完成'].includes(r.status))) msDone++;
  });
  // 循环表单：优先用 session.cycleCounts，fallback 从记录状态直接计算
  const cycleCodes = ['F03','F04','F05','F06','F07'];
  const cycleDetail = {};
  let cycleDone = 0, cycleTotal = 0;
  cycleCodes.forEach(code => {
    const cfg = FORM_CYCLE_CONFIG[code];
    const total = cfg?.total || 0;
    // 优先用 session.cycleCounts，如果为 0 则从已完成记录计数
    let done = Math.min(Math.max(0, Number(session.cycleCounts?.[code] || 0) || 0), total);
    if(done === 0) {
      done = Math.min(recs.filter(r => r.code === code && ['已审核','已完成'].includes(r.status)).length, total);
    }
    cycleDetail[code] = { done, total, label: cfg?.label || code, unit: cfg?.unit || '次' };
    cycleDone += done;
    cycleTotal += total;
  });
  const totalItems = msTotal + cycleTotal;
  const doneItems = msDone + cycleDone;
  const pct = totalItems > 0 ? Math.round(doneItems / totalItems * 100) : 0;
  return { pct, msDone, msTotal, cycleDone, cycleTotal, cycleDetail, milestoneDone: msDone, milestoneTotal: msTotal };
}

function markCycleCompleted(rec) {
  if(!rec || rec.cycleCounted) return;
  const cfg = FORM_CYCLE_CONFIG[rec.code];
  if(!cfg || cfg.type !== 'cycle') return;
  const session = DB.sessions.find(s => s.id === rec.sessionId);
  if(!session) return;
  if(!session.cycleCounts) session.cycleCounts = {};
  session.cycleCounts[rec.code] = (session.cycleCounts[rec.code] || 0) + 1;
  rec.cycleCounted = true;
}

/**
 * 检查学员是否完成所有带教任务，如果是则自动设置为已出师
 * 出师周期：30天内完成所有任务即可出师
 * @param {string} traineeName - 学员姓名
 * @param {string} sessionId - 会话ID（可选）
 */
function checkAndAutoGraduate(traineeName, sessionId) {
  if(!traineeName) return;
  
  // 仅在 DB 未加载时重新加载，避免覆盖内存中的最新状态
  if(!DB || !DB.sessions) DB = loadData();
  
  // 查找学员
  const trainee = DB.trainees.find(t => t.name === traineeName);
  if(!trainee || trainee.status === '已出师') return;
  
  // 查找带教session
  const session = sessionId ? 
    DB.sessions.find(s => s.id === sessionId) : 
    DB.sessions.find(s => s.traineeName === traineeName && s.status === 'active');
  if(!session) return;
  
  // 计算进度
  const progress = getSessionProgress(session);

  // 出师必须发生在带教周期 0~30 天内；未来入职日期或超过30天都不能自动出师。
  const startRaw = session.startDate || trainee.joinDate || trainee.f01SignDate || '';
  const startDate = startRaw ? new Date(startRaw) : null;
  let daysElapsed = 0;
  if(startDate && !isNaN(startDate.getTime())) {
    daysElapsed = Math.floor((new Date() - startDate) / (1000 * 60 * 60 * 24));
    if(daysElapsed < 0 || daysElapsed > 30) return;

    // 出师窗口期未达标提醒
    const progress0 = getSessionProgress(session);
    const score0 = Number(trainee.score || 0);
    const recs0 = DB.records.filter(r => r.sessionId === session.id);
    const f01Done = recs0.some(r => r.code === 'F01' && ['已审核','已完成'].includes(r.status));
    const f02Done = recs0.some(r => r.code === 'F02' && ['已审核','已完成'].includes(r.status));
    const missing0 = [];
    if(progress0.pct < 100) missing0.push(`表单进度 ${progress0.pct}%`);
    if(!f01Done) missing0.push('F-01 带教协议书未完成');
    if(!f02Done) missing0.push('F-02 学习考核评分未完成');
    if(!Number.isFinite(score0) || score0 < 70) missing0.push(`F02评分 ${score0}分（需≥70）`);
    if(missing0.length > 0) {
      const daysLeft = 30 - daysElapsed;
      toast(`⚠️ ${traineeName} 距出师还剩 ${daysLeft} 天，以下项目未达标：\n${missing0.map(m=>'· '+m).join('\n')}`, 'warning');
    }
  }

  // F02 评分必须达到”达标”线，避免仅凭表单数量自动出师。
  const score = Number(trainee.score || 0);
  if(!Number.isFinite(score) || score < 70) return;
  
  // 检查是否所有必填表单都已完成
  const isComplete = progress.pct >= 100;
  
  // 检查关键里程碑表单是否完成（F01、F02必须完成，F13在出师后自动生成）
  const criticalForms = ['F01', 'F02'];
  const recs = DB.records.filter(r => r.sessionId === session.id);
  const criticalComplete = criticalForms.every(code => 
    recs.some(r => r.code === code && ['已审核', '已完成'].includes(r.status))
  );
  
  // 如果进度100%且关键表单都完成，自动设置为已出师
  if(isComplete && criticalComplete) {
    const now = new Date();
    const gradDate = fmtDate(now);
    
    // 更新学员状态
    trainee.status = '已出师';
    trainee.graduateDate = gradDate;
    
    // 计算90天留存确认日
    const d90 = new Date(now);
    d90.setDate(d90.getDate() + 90);
    trainee.retentionCheckDate = fmtDate(d90);
    
    // 更新session状态
    session.status = 'completed';
    
    // 自动生成60天话术对标报告待办（出师后60天）
    const d60 = new Date(now);
    d60.setDate(d60.getDate() + 60);
    const f13Todo = {
      id: 'r' + Date.now() + '_f13',
      traineeId: trainee.id,
      traineeName: traineeName,
      code: 'F13',
      name: '60天话术对标报告（出师自动生成）',
      submitTime: '',
      status: '未提交',
      dueDate: fmtDate(d60),
      data: { autoGenerated: true, graduateDate: gradDate }
    };
    const hasAutoF13 = DB.records.some(r =>
      r.code === 'F13' &&
      r.traineeId === trainee.id &&
      r.data?.autoGenerated === true
    );
    if(!hasAutoF13) DB.records.push(f13Todo);
    
    if(!persistDB(DB)) return;
    
    toast(`🎉 恭喜！${traineeName} 已在30天内完成所有带教任务，自动出师！\n📅 出师日期：${gradDate}\n📋 60天对标报告：${fmtDate(d60)}\n✅ 90天留存确认：${fmtDate(d90)}`, 'success');
    
    // 刷新相关页面
    if(typeof renderTrainees === 'function') renderTrainees();
    if(typeof renderDashboard === 'function') renderDashboard();
    if(typeof renderProgressView === 'function') renderProgressView();
  }
}

// ── 进度追踪页面渲染 ──────────────────────────────────────
function renderProgressView() {
  try {
    // 每次渲染都刷新数据，确保 cycleCounts 和 record 状态是最新的
    DB = loadData();

    populateProgOrgFilterSelects();
    const overviewList = document.getElementById('session-overview-list');
    const cycleOverview = document.getElementById('cycle-overview');

    if(!overviewList) {
      return;
    }

    // 仅显示有效学员的 session（traineeName 在 trainees 表中）
    const validTraineeNames = new Set((DB.trainees || []).map(t => t.name));
    const activeSessions = DB.sessions.filter(s => s.status === 'active' && validTraineeNames.has(s.traineeName));
    const completedSessions = DB.sessions.filter(s => s.status === 'completed' && validTraineeNames.has(s.traineeName));

    // 按状态分组
    let allSessions = [
      ...activeSessions.map(s => ({...s, status: 'active'})),
      ...completedSessions.map(s => ({...s, status: 'completed'})),
    ];

    // ── 组织架构筛选
    allSessions = getProgFilteredSessions(allSessions);

    if(allSessions.length === 0) {
      overviewList.innerHTML = '<div class="text-sm text-gray-500 text-center py-4">暂无带教任务</div>';
      if(cycleOverview) cycleOverview.innerHTML = '';
      return;
    }

  overviewList.innerHTML = allSessions.map(session => {
    const { pct, cycleDetail } = getSessionProgress(session);
    const statusColor = session.status === 'completed' ? '#10b981' : '#3b82f6';
    const statusBadge = session.status === 'completed' ?
      '<span class="text-xs px-2.5 py-1 rounded-full font-semibold" style="background:#ecfdf5;color:#059669;border:1px solid #a7f3d0;"><svg viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5" style="width:12px;height:12px;margin-right:3px;vertical-align:-1px;" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>已出师</span>' :
      '<span class="text-xs px-2.5 py-1 rounded-full font-semibold" style="background:#eff6ff;color:#2563eb;border:1px solid #bfdbfe;"><span class="status-dot green" style="margin-right:3px;"></span>进行中</span>';
    // 进度条颜色（根据完成比例分级）
    const pctColor = pct >= 100 ? '#10b981' : pct >= 50 ? '#3b82f6' : pct > 0 ? '#f59e0b' : '#d1d5db';
    const pctBg = pct >= 100 ? '#ecfdf5' : pct >= 50 ? '#eff6ff' : pct > 0 ? '#fffbeb' : '#f9fafb';
    const cycleBars = Object.entries(cycleDetail).map(([code, d]) => {
      if(d.total === 0) return '';
      const pct2 = d.total > 0 ? Math.round(d.done / d.total * 100) : 0;
      const color = d.done >= d.total ? '#10b981' : pct2 >= 50 ? '#3b82f6' : d.done > 0 ? '#f59e0b' : '#d1d5db';
      const barColor = d.done >= d.total ? '#10b981' : pct2 >= 50 ? '#3b82f6' : d.done > 0 ? '#f59e0b' : '#e5e7eb';
      return `<div class="flex items-center gap-3 text-xs" style="white-space:nowrap;">
        <div style="min-width:90px;color:#6b7280;flex-shrink:0;font-weight:500;">${d.label}</div>
        <div style="flex:1;min-width:0;"><div class="progress-bar progress-bar-sm" style="height:6px;border-radius:3px;background:#f1f5f9;"><div style="height:100%;width:${pct2}%;background:${barColor};border-radius:3px;transition:width 0.4s ease;"></div></div></div>
        <div style="min-width:52px;text-align:right;flex-shrink:0;font-weight:600;color:${color};">${d.done}/${d.total}</div>
      </div>`;
    }).join('');
    // 获取导师名字
    const masterName = session.masterName || '—';
    const startDate = session.startDate || '—';
    // 计算已进行天数
    let daysElapsed = '—';
    if(session.startDate) {
      const sd = new Date(session.startDate);
      const now = new Date();
      daysElapsed = Math.max(0, Math.floor((now - sd) / 86400000)) + '天';
    }
    return `<div style="border:1px solid #e2e8f0;border-radius:12px;padding:16px;background:#fff;transition:box-shadow 0.2s,transform 0.2s;cursor:default;" onmouseover="this.style.boxShadow='0 4px 16px rgba(0,0,0,0.08)';this.style.transform='translateY(-1px)'" onmouseout="this.style.boxShadow='none';this.style.transform='none'">
      <div class="flex items-start justify-between mb-3" style="gap:12px;">
        <div class="flex items-center gap-2.5 flex-wrap" style="min-width:0;">
          <div style="width:36px;height:36px;border-radius:10px;background:linear-gradient(135deg,${session.status==='completed'?'#059669,#10b981':'#1e3a5f,#2d5a8e'});display:flex;align-items:center;justify-content:center;color:#fff;font-size:15px;font-weight:700;flex-shrink:0;box-shadow:0 2px 8px rgba(0,0,0,0.15);">${escHtml((session.traineeName||'?')[0])}</div>
          <div>
            <div class="flex items-center gap-2">
              <span style="font-size:14px;font-weight:700;color:#1e293b;">${escHtml(session.traineeName)}</span>
              ${statusBadge}
            </div>
            <div class="flex items-center gap-3 mt-0.5" style="font-size:11.5px;color:#94a3b8;">
              <span class="flex items-center gap-1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:12px;height:12px;" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>${escHtml(masterName)}</span>
              <span class="flex items-center gap-1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:12px;height:12px;" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>${escHtml(startDate)}</span>
              <span style="color:#6b7280;">已${daysElapsed}</span>
            </div>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:2px;min-width:56px;">
          <div style="width:52px;height:52px;border-radius:50%;background:${pctBg};border:3px solid ${pctColor};display:flex;align-items:center;justify-content:center;position:relative;">
            <span style="font-size:15px;font-weight:800;color:${pctColor};">${pct}%</span>
          </div>
        </div>
      </div>
      <div class="space-y-1.5" style="padding:0 2px;">${cycleBars}</div>
    </div>`;
  }).join('');

  // 循环表单整体进度（所有 session 汇总）
  if(cycleOverview) {
    const cycleCodes = [
      { code:'F03', label:'带教过程评估（15次）' },
      { code:'F04', label:'话术对练（12次）' },
      { code:'F05', label:'周带教复盘（4次）' },
      { code:'F06', label:'新人周心得（4次）' },
      { code:'F07', label:'录音学习心得（3次）' },
    ];
    cycleOverview.innerHTML = cycleCodes.map(({code, label}) => {
      const cfg = FORM_CYCLE_CONFIG[code];
      if(!cfg) return '';
      let totalDone = 0, totalExpected = 0;
      allSessions.forEach(s => {
        let done = Number(s.cycleCounts?.[code] || 0);
        // fallback: 从已完成记录计数
        if(done === 0) {
          const recs = DB.records.filter(r => r.sessionId === s.id && r.code === code && ['已审核','已完成'].includes(r.status));
          done = recs.length;
        }
        totalDone += done;
        totalExpected += cfg.total;
      });
      const pct2 = totalExpected > 0 ? Math.round(totalDone / totalExpected * 100) : 0;
      const color = pct2 >= 100 ? '#10b981' : pct2 >= 50 ? '#3b82f6' : totalDone > 0 ? '#f59e0b' : '#d1d5db';
      const barColor = pct2 >= 100 ? '#10b981' : pct2 >= 50 ? '#3b82f6' : totalDone > 0 ? '#f59e0b' : '#e5e7eb';
      const statusIcon = pct2 >= 100 ? '✅' : pct2 >= 50 ? '🔵' : totalDone > 0 ? '🟡' : '⬜';
      return `<div style="display:flex;align-items:center;gap:12px;padding:10px 14px;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
        <span style="font-size:16px;flex-shrink:0;">${statusIcon}</span>
        <div style="flex:1;min-width:0;">
          <div class="flex items-center justify-between mb-1">
            <span style="font-size:12.5px;font-weight:600;color:#374151;">${label}</span>
            <span style="font-size:12px;font-weight:700;color:${color};">${totalDone} / ${totalExpected} 次</span>
          </div>
          <div style="height:7px;background:#e5e7eb;border-radius:4px;overflow:hidden;">
            <div style="height:100%;width:${pct2}%;background:${barColor};border-radius:4px;transition:width 0.4s ease;"></div>
          </div>
        </div>
      </div>`;
    }).join('');
  }
  } catch(err) {
    const overviewList = document.getElementById('session-overview-list');
    const cycleOverview = document.getElementById('cycle-overview');
    if(overviewList) overviewList.innerHTML = '<div class="text-red-500 text-center py-4">加载进度数据时出错: ' + escHtml(err.message || String(err)) + '</div>';
    if(cycleOverview) cycleOverview.innerHTML = '';
  }
}

// ── 带教任务进度卡片渲染 ──────────────────────────────────
function renderSessionProgressCard() {
  DB = loadData();
  const card = document.getElementById('session-progress-card');
  if(!card) return;
  const session = getMySession();
  const roleFormSummary = document.getElementById('role-form-summary');

  // 仅徒弟和师傅显示进度卡片
  const showProgress = session && ['trainee','master'].includes(currentUser?.role);
  card.classList.toggle('hidden', !showProgress);

  // 角色负责表单统计（所有登录用户可见）
  if(roleFormSummary) {
    const myForms = currentUser?.config?.forms || [];
    const roleFormNames = {
      F01:'协议',F02:'考核',F03:'评估',F04:'话术',F05:'复盘',F06:'心得',F07:'录音',
      F08:'评分卡',F09:'徒评师',F10:'主评师',F11:'认证',F12:'激励',F13:'报告',
      F13B:'对标',F14:'台账'
    };
    const cycleForms = ['F03','F04','F05','F06','F07'];
    const cycleInfo = cycleForms.map(c => {
      if(!myForms.includes(c)) return '';
      const cfg = FORM_CYCLE_CONFIG[c];
      const total = cfg?.total || 0;
      const label = cfg?.label || c;
      return `<span class="inline-flex items-center gap-1 bg-blue-50 border border-blue-200 text-blue-700 text-xs px-2 py-1 rounded">
        ${label} <strong>${total}${cfg?.unit||'次'}</strong>
      </span>`;
    }).join('');
    roleFormSummary.innerHTML = `
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-xs text-gray-500">本角色负责表单（${myForms.length}个）：</span>
        ${myForms.filter(f => !cycleForms.includes(f)).map(f =>
          `<span class="text-xs bg-gray-100 text-gray-600 px-2 py-1 rounded border border-gray-200">${roleFormNames[f]||f}</span>`
        ).join('')}
        ${cycleForms.filter(f => myForms.includes(f)).map(f =>
          `<span class="inline-flex items-center gap-1 text-xs bg-blue-50 border border-blue-200 text-blue-700 px-2 py-1 rounded">
            ${roleFormNames[f]||f} <strong>${FORM_CYCLE_CONFIG[f]?.total||'?'}次</strong>
          </span>`
        ).join('')}
      </div>`;
    roleFormSummary.classList.remove('hidden');
  }

  if(!showProgress) return;

  const { pct, cycleDetail } = getSessionProgress(session);
  document.getElementById('spc-pct').textContent = pct;
  document.getElementById('spc-session-name').textContent = `— ${session.traineeName} 的带教周期`;
  document.getElementById('spc-session-meta').innerHTML =
    `<span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span> ${escHtml(session.traineeName)}  |  <span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c0 1.66 2.69 3 6 3s6-1.34 6-3v-5"/></svg></span> ${escHtml(session.masterName)}  |  开始于 ${escHtml(session.startDate)}  |  ${session.status === 'active' ? '<span class="ico ico-sm" style="color:#10b981;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/></svg></span> 进行中' : '<svg viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5" style="width:14px;height:14px;margin-right:3px;vertical-align:-2px;" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>已完成'}`;
  document.getElementById('spc-bar').style.width = pct + '%';

  // 循环表单进度
  const cycleListEl = document.getElementById('spc-cycle-list');
  const cycleLabels = {F03:'带教过程评估（15次）',F04:'话术对练（12次）',F05:'周带教复盘（4次）',F06:'新人周心得（4次）',F07:'录音学习心得（3次）'};
  cycleListEl.innerHTML = ['F03','F04','F05','F06','F07'].map(code => {
    const d = cycleDetail[code] || { done:0, total:0 };
    if(d.total === 0) return '';
    const pct2 = d.total > 0 ? Math.round(d.done / d.total * 100) : 0;
    const color = d.done >= d.total ? '#10b981' : pct2 >= 75 ? '#3b82f6' : pct2 >= 40 ? '#f59e0b' : '#d1d5db';
    const badge = d.done >= d.total ?
      '<span class="text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded font-medium ml-2"><span class="ico ico-sm" style="color:#10b981;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> 全部完成</span>' : '';
    return `<div class="flex items-center gap-3">
      <div class="text-xs text-gray-600 w-28 shrink-0">${cycleLabels[code]}</div>
      <div class="flex-1"><div class="progress-bar h-1.5"><div class="progress-fill" style="width:${pct2}%;background:${color}"></div></div></div>
      <div class="text-xs font-semibold w-20 text-right shrink-0" style="color:${color}">${d.done}/${d.total}次${badge}</div>
    </div>`;
  }).join('');

  // 里程碑进度（徽章形式）
  const msListEl = document.getElementById('spc-milestone-list');
  const forms = ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10','F11','F12','F13','F14'];
  const msLabels = {F01:'协议',F02:'考核',F03:'评估',F08:'评分卡',F09:'徒评师',F10:'主评师',F11:'认证',F12:'激励',F13:'报告',F13B:'对标',F14:'台账'};
  const msStatus = getSessionMilestones(session);
  msListEl.innerHTML = forms.map(code => {
    const done = msStatus[code];
    const myForms = currentUser?.config?.forms || [];
    if(!myForms.includes(code)) return ''; // 只显示本角色相关的里程碑
    return `<span class="text-xs px-2 py-1 rounded border ${done ? 'bg-green-50 border-green-200 text-green-700' : 'bg-gray-50 border-gray-200 text-gray-500'}">${msLabels[code]||code}${done?' <span class="ico ico-sm" style="color:#10b981;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>':''}</span>`;
  }).join('');
}

// ── 表单更正状态 ────────────────────────────────────────
var currentCorrectId = null; // 当前正在更正的记录ID
var currentAdminCorrectionReason = null; // 完成态记录的管理员更正原因
var originalBtnTexts = {}; // 保存原始按钮文本

// ── 角色权限配置 ────────────────────────────────────────
// 表单对应责任人：
// F-01 带教协议书         → 三方签字（师傅+徒弟+培训专员）
// F-02 学习考核评分表     → 业务主管+带教师傅
// F-03 带教过程评估表     → 带教师傅
// F-04 话术演练记录表     → 带教师傅
// F-05 周带教工作复盘     → 带教师傅填写，培训/人才发展审核
// F-06 新人周工作心得     → 新员工（徒弟）
// F-07 录音拆解学习心得   → 新员工（徒弟）
// F-08 录音评分卡        → 培训专员填写
// F-09 徒弟对师傅评价表   → 新员工（徒弟）填写，培训/人才发展审核
// F-10 主管对师傅评价表   → 业务主管
// F-11 师傅资格认证申请   → 师傅候选人
// F-12 带教激励核算       → 培训专员（每月根据带教过程和结果完成情况进行绩效校对）
// F-13 60天对标报告      → 培训专员
// F-14 汇总台账          → 培训专员/项目区域负责人

var ROLE_CONFIG = {
  admin: {
    label: '系统管理员',
    avatar: '管',
    bgColor: '#f59e0b',
    forms: ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10','F11','F12','F13','F14'],
    canViewTrainees: true,
    canViewAllForms: true,
    canViewProgress: true,
    canReview: ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10','F11','F12','F13','F14'],
    canViewForms: ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10','F11','F12','F13','F14'],
    dataScope: 'all',
  },
  trainee: {
    label: '新员工（徒弟）',
    avatar: '徒',
    bgColor: '#3b82f6',
    forms: ['F01','F02','F06','F07','F09'],
    canViewTrainees: false,
    canViewAllForms: false,
    canViewProgress: true,
    canReview: [],
    canViewForms: ['F01','F02','F06','F07','F09'],
    dataScope: 'self',
  },
  master: {
    label: '带教师傅',
    avatar: '师',
    bgColor: '#10b981',
    forms: ['F01','F02','F03','F04','F05','F06','F07'],
    canViewTrainees: false,
    canViewAllForms: false,
    canViewProgress: true,
    canReview: ['F01'],  // 师傅可审核协议
    canViewForms: ['F01','F02','F03','F04','F05','F06','F07'],
    dataScope: 'self',
  },
  manager: {
    label: '业务主管',
    avatar: '管',
    bgColor: '#8b5cf6',
    forms: ['F01','F02','F03','F04','F05','F08','F10'],
    canViewTrainees: true,
    canViewAllForms: true,
    canViewProgress: true,
    canReview: ['F01','F02','F10'],
    canViewForms: ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10'],
    dataScope: 'department',
  },
  trainer: {
    label: '培训/人才发展',
    avatar: '培',
    bgColor: '#ec4899',
    forms: ['F01','F02','F03','F04','F05','F08','F09','F12','F13','F14'],
    canViewTrainees: true,
    canViewAllForms: true,
    canViewProgress: true,
    canReview: ['F02','F03','F04','F05','F09','F10','F12','F13','F14'],
    canViewForms: ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10','F12','F13','F14'],
    dataScope: 'center',
  },
  candidate: {
    label: '师傅候选人',
    avatar: '候',
    bgColor: '#06b6d4',
    forms: ['F11'],
    canViewTrainees: false,
    canViewAllForms: false,
    canViewProgress: false,
    canReview: [],
    canViewForms: ['F11'],
    dataScope: 'self',
  },
};

// 当前登录用户信息
var currentUser = null;

// ── 认证 ──────────────────────────────────────────────────
async function doLogin() {
  const userInput = document.getElementById('login-user');
  const passInput = document.getElementById('login-pass');
  if(!userInput || !passInput) { return; }
  const u = userInput.value.trim();
  const p = passInput.value.trim();
  const errEl = document.getElementById('login-err');
  const btn = document.querySelector('#page-login button[onclick="doLogin()"]') || document.querySelector('.login-btn');

  if(!u || !p) { toast('请输入账号和密码', 'error'); return; }

  if(errEl) errEl.classList.add('hidden');
  if(btn) { btn.disabled = true; btn.textContent = '登录中...'; }

  try {
    // ── 优先: API 登录 (Express+MySQL+JWT) ──
    let apiResult = null;
    if (window.apiAdapter) {
      apiResult = await window.apiAdapter.login(u, p);
    }

    if (apiResult && apiResult.success) {
      // API 登录成功
      const user = apiResult.user;
      currentUser = {
        role: user.role,
        username: user.username,
        displayName: user.name,
        config: getEffectiveRoleConfig(user.role),
        userId: user.id,
        orgCenter: user.center || '',
        orgDept1: user.dept1 || '',
        orgDept2: user.dept2 || '',
        orgPosition: user.position || '',
        orgLevel: user.level || '',
        pwdChanged: user.pwdChanged || false,
      };
      try { localStorage.setItem('zf_auth', '1'); localStorage.setItem('zf_user', JSON.stringify(currentUser)); } catch(e) { /* storage is optional */ }
      // API 登录成功后：先清理缓存、从服务器同步数据，再初始化 UI（避免用旧数据渲染导致报错）
      ['zf_users','zf_trainees','zf_records','zf_sessions'].forEach(k => localStorage.removeItem(k));
      _dataCache = null;
      DB = loadData();
      // 首次登录账号只能访问改密接口；改密完成后下次进入再拉取业务数据。
      if (currentUser.pwdChanged) await syncFromApi().catch(() => {});
      document.getElementById('page-login').classList.add('hidden');
      document.getElementById('page-app').classList.remove('hidden');
      initApp();
      renderAuditBanner();
      if(btn) { btn.disabled = false; btn.textContent = '登 录'; }
      toast('登录成功');
      // 首次登录检测：如果密码未修改过，弹出修改密码提示
      if(!currentUser.pwdChanged) {
        setTimeout(() => showFirstLoginPwdModal(), 500);
      }
      return;
    }

    // ── 降级: 仅开发环境允许本地 localStorage 登录 ──
    const _isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!_isLocal) {
      // 生产环境: API 登录失败则拒绝，并直接展示后端错误，避免所有问题都被盖成“网络错误”。
      const msg = apiResult?.error || '登录失败，请检查网络连接或联系管理员';
      toast('登录失败：' + msg, 'error');
      if(btn) { btn.disabled = false; btn.textContent = '登 录'; }
      return;
    }
    if(!DB || !DB.users) { DB = loadData(); }

    let found = null;
    for (const x of DB.users) {
      if (x.username === u && x.status === 'active') {
        const vp = verifyLocalPassword(p, x.password);
        if (vp) { found = x; break; }
      }
    }
    if(found) {
      // 更新最后登录时间
      found.lastLogin = fmtToday();
      if(!persistDB(DB)) return;

      currentUser = {
        role: found.role,
        username: found.username,
        displayName: found.name,
        config: getEffectiveRoleConfig(found.role),
        userId: found.id,
        orgCenter: found.center || '',
        orgDept1: found.dept1 || '',
        orgDept2: found.dept2 || '',
        orgPosition: found.position || '',
        orgLevel: found.level || '',
      };
      try { localStorage.setItem('zf_auth', '1'); localStorage.setItem('zf_user', JSON.stringify(currentUser)); } catch(e) { /* storage is optional */ }
      document.getElementById('page-login').classList.add('hidden');
      document.getElementById('page-app').classList.remove('hidden');
      initApp();
      renderAuditBanner();

      // 首次登录检测：如果密码未修改过，弹出修改密码提示
      if(!found.pwdChanged) {
        setTimeout(() => showFirstLoginPwdModal(), 500);
      }
      return;
    }

    if(errEl) errEl.classList.remove('hidden');
    toast('账号或密码错误，或账号已被禁用', 'error');
  } catch(e) {
    toast('登录出错：' + (e.message || '未知错误'), 'error');
  } finally {
    if(btn) { btn.disabled = false; btn.textContent = '登 录'; }
  }
}

function doLogout() {
  if(confirm('确认退出登录？')) {
    // 清除 API token (sessionStorage)
    if (window.apiAdapter) window.apiAdapter.logout();
    // 清除所有登录相关数据
    localStorage.removeItem('zf_auth');
    localStorage.removeItem('zf_user');
    sessionStorage.removeItem('zf_token');
    sessionStorage.removeItem('zf_token_expires');
    sessionStorage.clear();
    // 强制刷新（跳过缓存）
    location.reload(true);
  }
}

// ── 初始化控制变量（必须在 restoreSession 之前声明）──
var _initAppCalled = false;

// 登录状态恢复
async function restoreSession() {
  // 如果 currentUser 已存在（刚登录），跳过恢复避免覆盖
  if (window.currentUser) return;
  
  const saved = localStorage.getItem('zf_user');
  if(localStorage.getItem('zf_auth') !== '1' || !saved) return;
  try {
    const parsed = JSON.parse(saved);
    if(!parsed || !parsed.username) return;
    // 安全：生产环境必须从 API 验证登录态；禁止用 localStorage 伪登录态恢复管理员界面。
    const _isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    let verified = false;
    if (window.apiAdapter && window.apiAdapter.isAvailable) {
      try {
        const apiUser = await window.apiAdapter.verifyToken();
        if (apiUser && apiUser.status === 'active') {
          parsed.role = apiUser.role;
          parsed.displayName = apiUser.name || parsed.displayName;
          parsed.orgCenter = apiUser.center || '';
          parsed.orgDept1 = apiUser.dept1 || '';
          parsed.pwdChanged = !!apiUser.pwdChanged;
          verified = true;
        }
      } catch { /* invalid session token is handled as logged out */ }
    }
    if (!verified) {
      if (!_isLocal) {
        localStorage.removeItem('zf_auth');
        localStorage.removeItem('zf_user');
        if (window.apiAdapter) window.apiAdapter.logout();
        return;
      }
      const db = loadDataSafe();
      const dbUser = (db.users || []).find(u => u.username === parsed.username && u.status === 'active');
      if(dbUser) {
        parsed.role = dbUser.role;
        parsed.displayName = dbUser.displayName || dbUser.name || parsed.displayName;
      } else {
        localStorage.removeItem('zf_auth');
        localStorage.removeItem('zf_user');
        if (window.apiAdapter) window.apiAdapter.logout();
        return;
      }
    }
    if(!parsed.config) parsed.config = getEffectiveRoleConfig(parsed.role || 'trainee');
    if(!parsed.displayName) parsed.displayName = parsed.username;
    currentUser = parsed;
    // 刷新页面时先从服务器同步最新数据，再初始化 UI（避免用旧缓存渲染导致报错）
    await syncFromApi().catch(() => {});
    document.getElementById('page-login').classList.add('hidden');
    document.getElementById('page-app').classList.remove('hidden');
    initApp();
  } catch(e) {
    // 连续失败超过 3 次则清除登录状态，防止无限循环
    const failCount = parseInt(sessionStorage.getItem('_restoreFailCount') || '0') + 1;
    sessionStorage.setItem('_restoreFailCount', String(failCount));
    if (failCount >= 3) {
      localStorage.removeItem('zf_auth');
      localStorage.removeItem('zf_user');
      sessionStorage.removeItem('_restoreFailCount');
    }
  }
}
restoreSession();

// ── 定时器管理 ──────────────────────────────────────────────
const _timers = { intervals: [], timeouts: [] };
function _trackInterval(fn, ms) {
  const id = setInterval(fn, ms);
  _timers.intervals.push(id);
  return id;
}
function _trackTimeout(fn, ms) {
  const id = setTimeout(fn, ms);
  _timers.timeouts.push(id);
  return id;
}
function clearAllTimers() {
  _timers.intervals.forEach(id => clearInterval(id));
  _timers.timeouts.forEach(id => clearTimeout(id));
  _timers.intervals = [];
  _timers.timeouts = [];
}

// ── Session 超时（4小时无操作自动退出）──
const SESSION_TIMEOUT = 4 * 60 * 60 * 1000;
let lastActivity = Date.now();
['click','keydown','touchstart'].forEach(evt =>
  document.addEventListener(evt, () => { lastActivity = Date.now(); }, true)
);
_trackInterval(() => {
  if(currentUser && Date.now()-lastActivity > SESSION_TIMEOUT) {
    toast('⏰ 登录已超时，请重新登录','error');
    _trackTimeout(() => { localStorage.removeItem('zf_auth'); localStorage.removeItem('zf_user'); location.reload(); }, 2000);
  }
}, 60000);

// 回车登录
document.getElementById('login-pass').addEventListener('keydown', e => { if(e.key==='Enter') doLogin(); });

// ── 角色菜单过滤 ─────────────────────────────────────────
function applyRoleMenu() {
  if(!currentUser) return;
  // 始终使用最新配置（避免缓存过期）
  const cfg = getEffectiveRoleConfig(currentUser.role || 'trainee');
  currentUser.config = cfg;

  // 头像 + 名字
  const avatarEl = document.getElementById('user-avatar');
  avatarEl.textContent = cfg.avatar;
  avatarEl.style.background = cfg.bgColor;
  document.getElementById('user-display-name').textContent = currentUser.displayName;
  document.getElementById('user-role-label').textContent = cfg.label;

  // 管理员专属菜单：仅 admin 角色可见
  const isAdmin = currentUser && currentUser.role === 'admin';
  document.querySelectorAll('.admin-only').forEach(el => {
    el.style.display = isAdmin ? '' : 'none';
  });

  // 按角色权限动态控制特定导航项
  const navTrainees = document.getElementById('nav-trainees');
  if(navTrainees) navTrainees.style.display = cfg?.canViewTrainees ? '' : 'none';

  // 进度追踪：管理员、师傅、主管、专员可见（默认显示，除非明确配置为 false）
  const navProgress = document.getElementById('nav-progress');
  if(navProgress) {
    const showProgress = cfg?.canViewProgress !== false; // 默认显示
    navProgress.style.display = showProgress ? '' : 'none';
  }

  // 系统设置：所有用户可见（始终显示）
  const navSettings = document.getElementById('nav-settings');
  if(navSettings) navSettings.style.display = '';

  // 待我审核：有审核权限的角色可见，或有工作流待审批记录
  const canReview = cfg?.canReview && cfg.canReview.length > 0;
  const hasWorkflowReview = currentUser && DB.records.some(r => canCurrentUserReviewRecord(r));
  document.querySelectorAll('.review-only').forEach(el => {
    el.style.display = (canReview || hasWorkflowReview) ? '' : 'none';
  });

  // 过滤表单子菜单（合并角色表单 + session 解锁链）
  const sessionUnlocked = (() => {
    try {
      const db = JSON.parse(localStorage.getItem('zf_sessions') || '[]');
      const mySession = db.find(s => s.traineeName === currentUser?.displayName || s.traineeName === currentUser?.name);
      return mySession?.unlocked || [];
    } catch { return []; }
  })();
  const visibleForms = [...new Set([...(cfg.forms || []), ...(cfg.canViewForms || []), ...sessionUnlocked])];
  document.querySelectorAll('.role-form').forEach(el => {
    const formId = el.dataset.form;
    el.style.display = visibleForms.includes(formId) ? '' : 'none';
  });
}

// ── 首次登录修改密码提示 ────────────────────────────────
function showFirstLoginPwdModal() {
  // 创建模态框
  const existing = document.getElementById('modal-first-pwd');
  if(existing) existing.remove();
  const html = `
  <div class="modal-overlay" id="modal-first-pwd" style="z-index:9999;">
    <div class="modal-box max-w-sm w-full p-6" onclick="event.stopPropagation()">
      <div style="text-align:center;margin-bottom:20px;">
        <div style="width:56px;height:56px;border-radius:50%;background:#fef3c7;display:inline-flex;align-items:center;justify-content:center;margin-bottom:12px;">
          <svg viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2" style="width:28px;height:28px;" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>
        </div>
        <h3 style="font-size:17px;font-weight:600;color:#1f2937;margin:0 0 6px;">首次登录，请修改密码</h3>
        <p style="font-size:13px;color:#6b7280;margin:0;">为保障账号安全，请将临时密码修改为您的专属密码</p>
      </div>
      <div style="margin-bottom:16px;">
        <label style="display:block;font-size:13px;font-weight:500;color:#374151;margin-bottom:6px;">新密码 <span style="color:#ef4444;">*</span></label>
        <input id="first-pwd-new" type="password" class="form-input" placeholder="请输入新密码（不少于6位）" style="width:100%;" />
      </div>
      <div style="margin-bottom:20px;">
        <label style="display:block;font-size:13px;font-weight:500;color:#374151;margin-bottom:6px;">确认密码 <span style="color:#ef4444;">*</span></label>
        <input id="first-pwd-confirm" type="password" class="form-input" placeholder="请再次输入新密码" style="width:100%;" />
      </div>
      <div style="display:flex;gap:10px;">
        <button id="first-pwd-submit-btn" class="btn btn-primary" style="flex:1;background:#f59e0b;">确认修改</button>
        <button id="first-pwd-skip-btn" class="btn btn-secondary" style="flex:1;">暂不操作</button>
      </div>
      <p style="font-size:11px;color:#9ca3af;text-align:center;margin-top:12px;margin-bottom:0;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:12px;height:12px;display:inline-block;vertical-align:-1px;margin-right:3px;"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> 稍后修改将在下次登录时再次提醒</p>
    </div>
  </div>`;
  const div = document.createElement('div');
  div.innerHTML = html;
  const modal = div.firstElementChild;
  document.body.appendChild(modal);
  // 用 addEventListener 绑定（避免 CSP 阻止 inline onclick）
  document.getElementById('first-pwd-submit-btn').addEventListener('click', submitFirstLoginPwd);
  document.getElementById('first-pwd-skip-btn').addEventListener('click', skipFirstLoginPwd);
  // 点击遮罩关闭
  modal.addEventListener('click', function(e) { if(e.target === modal) skipFirstLoginPwd(); });
  // Enter 键提交
  document.getElementById('first-pwd-confirm').addEventListener('keydown', function(e) { if(e.key === 'Enter') submitFirstLoginPwd(); });
}

async function submitFirstLoginPwd() {
  const np = document.getElementById('first-pwd-new')?.value;
  const cp = document.getElementById('first-pwd-confirm')?.value;
  if(!np || np.length < 6) { toast('新密码不少于6位', 'error'); return; }
  if(np === '123456') { toast('不能继续使用默认密码', 'error'); return; }
  if(np !== cp) { toast('两次输入的密码不一致', 'error'); return; }
  // API模式：调用后端修改密码
  if(window.apiAdapter && window.apiAdapter.isAvailable && currentUser) {
    try {
      const resp = await fetch(API_BASE + '/api/users/' + currentUser.userId + '/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
        body: JSON.stringify({ newPassword: np, firstLogin: true }),
      });
      const data = await resp.json().catch(() => ({}));
      if(resp.ok) {
        currentUser.pwdChanged = true;
        try { localStorage.setItem('zf_user', JSON.stringify(currentUser)); } catch(e) { /* storage is optional */ }
        toast('密码修改成功，下次登录将使用新密码');
        const modal = document.getElementById('modal-first-pwd');
        if(modal) modal.remove();
        return;
      }
      toast(data.error || '密码修改失败，请重试', 'error');
      return;
    } catch(e) {
      toast('网络连接失败，密码未修改', 'error');
      return;
    }
  }
  // 本地降级
  const db = loadData();
  const me = db.users.find(u => u.username === currentUser?.username);
  if(me) {
    me.password = np;
    me.pwdChanged = true;
    if(persistDB(db)) {
      toast('密码修改成功，下次登录将使用新密码');
      const modal = document.getElementById('modal-first-pwd');
      if(modal) modal.remove();
    }
  }
}

function skipFirstLoginPwd() {
  if(window.apiAdapter && window.apiAdapter.isAvailable && currentUser && !currentUser.pwdChanged) {
    toast('首次登录必须先修改密码', 'error');
    return;
  }
  const modal = document.getElementById('modal-first-pwd');
  if(modal) modal.remove();
  toast('您可在「系统设置」中随时修改密码', 'info');
}

// ── 密码修改 ────────────────────────────────────────────────
async function changePwd() {
  // BUG-12修复: admin改密确认（admin无需旧密码，加一道安全确认）
  if(currentUser && currentUser.role === 'admin' && !confirm('确认修改密码？此操作无需输入旧密码。')) return;
  const np = document.getElementById('new-pwd').value;
  if(!np || np.length < 6) { toast('新密码不少于6位', 'error'); return; }
  if(np === '123456') { toast('不能继续使用默认密码', 'error'); return; }

  // API 模式：调用后端密码修改接口
  if (window.apiAdapter && window.apiAdapter.isAvailable && currentUser) {
    try {
      // 非admin需要旧密码（从system settings输入框获取）
      const oldPwdEl = document.getElementById('old-pwd');
      const body = { newPassword: np };
      if(currentUser.role !== 'admin' && oldPwdEl) {
        body.oldPassword = oldPwdEl.value || '';
      }
      const resp = await fetch(API_BASE + '/api/users/' + currentUser.userId + '/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      if (resp.ok) {
        toast('密码修改成功');
        document.getElementById('new-pwd').value = '';
        return;
      } else {
        toast(data.error || '密码修改失败', 'error');
        return;
      }
    } catch (e) {
      console.error('[changePwd] API request failed:', e);
      toast('网络连接失败，密码未修改', 'error');
      return;
    }
  }

  // 本地降级（仅离线模式）
  const db = loadData();
  const me = db.users.find(u => u.username === currentUser?.username);
  if (me) {
    me.password = np;
    me.pwdChanged = true;
    if (persistDB(db)) {
      toast('密码修改成功');
      document.getElementById('new-pwd').value = '';
    }
  } else {
    toast('当前用户未找到，无法修改密码', 'error');
  }
}

function renderSettingsInfo() {
  try {
    if(!currentUser) {
      const settingsView = document.getElementById('view-settings');
      if(settingsView) {
        settingsView.innerHTML = '<div class="card p-8 text-center"><p class="text-gray-500">请先登录系统</p></div>';
      }
      return;
    }
    const cfg = currentUser.config || getEffectiveRoleConfig(currentUser.role || 'trainee');

    const usernameEl = document.getElementById('cfg-username');
    const roleEl = document.getElementById('cfg-role');

    if (!usernameEl || !roleEl) {
      return;
    }

    usernameEl.value = currentUser.username;
    roleEl.value = cfg.label + '（' + currentUser.displayName + '）';
    const da = window.dataAdapter || { mode: 'local', isOnline: true };
    const storageEl = document.getElementById('cfg-storage-mode');
    const syncBtn = document.getElementById('btn-sync-now');
    if (storageEl) {
      const apiMode = window.apiAdapter && window.apiAdapter.mode === 'api';
      storageEl.textContent = apiMode ? '后端API (多人协作)' : (da.isOnline ? '在线' : '离线');
      storageEl.style.color = apiMode ? '#059669' : '';
    }
    if (syncBtn) syncBtn.style.display = da.mode !== 'local' ? '' : 'none';
    // 在训人数
    const countEl = document.getElementById('cfg-trainee-count');
    if (countEl) {
      const activeCount = (DB.trainees || []).filter(t => t.status !== '已出师').length;
      const totalCount = (DB.trainees || []).length;
      countEl.textContent = activeCount + '人（共' + totalCount + '人）';
    }
    // 角色权限配置（仅管理员可见）
    const roleCard = document.getElementById('role-config-card');
    if (roleCard) {
      const isAdmin = currentUser?.role === 'admin';
      roleCard.style.display = isAdmin ? '' : 'none';
      if (isAdmin) renderRoleMatrix();
    }
  } catch(err) {
    const settingsView = document.getElementById('view-settings');
    if(settingsView) {
      const grid = settingsView.querySelector('.grid');
      if(grid) {
        grid.innerHTML = '<div class="card p-8 text-center"><p class="text-red-500">加载设置页面时出错: ' + escHtml(err.message || String(err)) + '</p><button class="btn btn-navy mt-4" onclick="location.reload()">刷新页面</button></div>';
      }
    }
  }
}

// ── 用户管理 ──────────────────────────────────────────────
function renderUsers() {
  const roleFilter = document.getElementById('user-role-filter')?.value || '';
  const keyword = document.getElementById('user-search')?.value.toLowerCase() || '';
  let users = DB.users.filter(u => u.role !== 'admin' && u.status !== 'disabled');

  if(roleFilter) users = users.filter(u => u.role === roleFilter);
  if(keyword) users = users.filter(u =>
    u.name.includes(keyword) || u.username.includes(keyword) || (u.team||'').includes(keyword)
  );

  // 统计各角色人数（不含已禁用）
  const counts = { trainee:0, master:0, manager:0, trainer:0, candidate:0 };
  DB.users.filter(u => u.role !== 'admin' && u.status !== 'disabled').forEach(u => { if(counts[u.role] !== undefined) counts[u.role]++; });

  // 更新统计卡片
  const statNums = document.querySelectorAll('#user-stat-cards .stat-num');
  const countVals = [counts.trainee, counts.master, counts.manager, counts.trainer, counts.candidate, Object.values(counts).reduce((a,b)=>a+b,0)];
  statNums.forEach((el, i) => { if(el && countVals[i] !== undefined) el.textContent = countVals[i]; });

  const roleLabel = {trainee:'新员工',master:'带教师傅',manager:'业务主管',trainer:'培训/人才发展',candidate:'候选人'};
  const roleColor = {trainee:'#3b82f6',master:'#10b981',manager:'#8b5cf6',trainer:'#ec4899',candidate:'#06b6d4'};

  const tbody = document.getElementById('user-table');
  if(!tbody) return;
  if(users.length === 0) {
    tbody.innerHTML = `<tr><td colspan="12" style="text-align:center;padding:48px 16px;">
      <div style="color:#9ca3af;font-size:14px;margin-bottom:4px;">暂无用户数据</div>
      <div style="color:#d1d5db;font-size:12px;">点击右上角「添加用户」开始创建</div>
    </td></tr>`;
    return;
  }

  tbody.innerHTML = users.map(u => {
    const masterName = u.masterId ? (findUserById(u.masterId)?.name || '-') : '-';
    const mgrName = u.managerId ? (findUserById(u.managerId)?.name || '-') : '-';
    const isActive = u.status === 'active';
    const linkInfo = u.role === 'trainee' ? masterName : u.role === 'master' ? mgrName : '-';
    return `<tr>
      <td style="white-space:nowrap;">
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:32px;height:32px;border-radius:8px;background:${roleColor[u.role]}15;color:${roleColor[u.role]};display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;flex-shrink:0;">${escHtml(u.name[0])}</div>
          <div>
            <div style="font-weight:500;font-size:13.5px;color:#1f2937;">${escHtml(u.name)}</div>
            <div style="font-size:11.5px;color:#9ca3af;">${escHtml(u.username)}</div>
          </div>
        </div>
      </td>
      <td style="white-space:nowrap;"><span class="badge" style="background:${roleColor[u.role]}12;color:${roleColor[u.role]};font-size:12px;padding:2px 8px;border-radius:6px;">${escHtml(roleLabel[u.role] || u.role || '—')}</span></td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(u.team || '—')}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(u.center || '—')}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(u.dept1 || '—')}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(u.dept2 || '—')}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(u.position || '—')}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(u.level || '—')}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(linkInfo || '—')}</td>
      <td style="white-space:nowrap;"><span style="display:inline-flex;align-items:center;gap:4px;font-size:12px;padding:2px 8px;border-radius:6px;${isActive ? 'background:#ecfdf5;color:#059669;' : 'background:#fef2f2;color:#dc2626;'}"><span style="width:6px;height:6px;border-radius:50%;background:${isActive ? '#10b981' : '#ef4444'};"></span>${isActive ? '启用' : '禁用'}</span></td>
      <td style="font-size:12px;color:#9ca3af;white-space:nowrap;">${escHtml(u.lastLogin || '—')}</td>
      <td style="text-align:center;white-space:nowrap;">
        <div style="display:inline-flex;align-items:center;gap:4px;">
          <button class="btn btn-sm" style="background:#f3f4f6;color:#374151;border:1px solid #e5e7eb;padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;" onclick="editUser('${escJsAttr(u.id)}')">编辑</button>
          <button class="btn btn-sm" style="background:${isActive ? '#fef2f2' : '#ecfdf5'};color:${isActive ? '#dc2626' : '#059669'};border:1px solid ${isActive ? '#fecaca' : '#a7f3d0'};padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;" onclick="toggleUserStatus('${escJsAttr(u.id)}')">${isActive ? '禁用' : '启用'}</button>
          <button class="btn btn-sm" style="background:transparent;color:#9ca3af;border:1px solid transparent;padding:4px 8px;font-size:12px;border-radius:6px;cursor:pointer;" onclick="if(confirm('确认删除该用户？'))deleteUser('${escJsAttr(u.id)}')">删除</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

function openUserModal(userId) {
  const isEdit = !!userId;
  document.getElementById('user-modal-title').textContent = isEdit ? '编辑用户' : '添加用户';
  document.getElementById('u-edit-id').value = userId || '';

  // 清空表单
  ['u-name','u-username','u-pwd','u-team'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('u-role').value = '';
  document.querySelectorAll('input[name="u-status"]')[0].checked = true;
  document.getElementById('u-master-row').classList.add('hidden');
  document.getElementById('u-manager-row').classList.add('hidden');

  if(isEdit) {
    const u = DB.users.find(x => x.id === userId);
    if(u) {
      document.getElementById('u-name').value = u.name;
      document.getElementById('u-username').value = u.username;
      document.getElementById('u-username').readOnly = true;
      document.getElementById('u-pwd').placeholder = '留空则不修改密码';
      document.getElementById('u-team').value = u.team || '';
      document.getElementById('u-role').value = u.role;
      document.querySelectorAll('input[name="u-status"]').forEach(r => r.checked = (r.value === u.status));
      populateUserOrgSelects(u);
      onUserRoleChange(u.role, u.masterId, u.managerId);
    }
  } else {
    document.getElementById('u-username').readOnly = false;
    document.getElementById('u-pwd').placeholder = '请输入密码（至少6位）';
    populateUserOrgSelects(null);
  }

  openModal('modal-user');
}

function editUser(id) { openUserModal(id); }

function onUserRoleChange(role, preselectMaster, preselectManager) {
  const masterRow = document.getElementById('u-master-row');
  const mgrRow = document.getElementById('u-manager-row');
  masterRow.classList.add('hidden');
  mgrRow.classList.add('hidden');

  // 填充师傅列表
  const masterSelect = document.getElementById('u-master');
  const masters = DB.users.filter(u => u.role === 'master' && u.status !== 'disabled');
  masterSelect.innerHTML = '<option value="">选择带教师傅</option>' + masters.map(m =>
    `<option value="${m.id}">${escHtml(m.name)}（${escHtml(m.team||'未分组')}）</option>`
  ).join('');
  if(preselectMaster) masterSelect.value = preselectMaster;

  // 填充主管列表
  const mgrSelect = document.getElementById('u-manager');
  const mgrs = DB.users.filter(u => u.role === 'manager' && u.status !== 'disabled');
  mgrSelect.innerHTML = '<option value="">选择上级主管</option>' + mgrs.map(m =>
    `<option value="${m.id}">${escHtml(m.name)}（${escHtml(m.team||'未分组')}）</option>`
  ).join('');
  if(preselectManager) mgrSelect.value = preselectManager;

  if(role === 'trainee') {
    masterRow.classList.remove('hidden');
    mgrRow.classList.remove('hidden');
  } else if(role === 'master') {
    mgrRow.classList.remove('hidden');
  }
}


// ── 自动填充账号名（同名加数字后缀）──────────────────
function autoFillUsername(name) {
  name = name.trim();
  if (!name) { document.getElementById('u-username').value = ''; return; }
  const editId = document.getElementById('u-edit-id').value;
  // 查找所有同名账号（排除当前编辑的）
  const duplicates = DB.users.filter(u => u.name === name && u.id !== editId);
  if (duplicates.length === 0) {
    document.getElementById('u-username').value = name;
  } else {
    // 找到已有的最大后缀
    let maxNum = 1;
    for (const u of duplicates) {
      if (u.username === name) { maxNum = Math.max(maxNum, 1); }
      const suffix = u.username.replace(name, '');
      if (suffix === '') { maxNum = Math.max(maxNum, 1); }
      else if (/^\d+$/.test(suffix)) { maxNum = Math.max(maxNum, parseInt(suffix)); }
    }
    document.getElementById('u-username').value = name + (maxNum + 1);
  }
}

async function saveUser() {
  if (_submitLock) return;
  // 安全：仅管理员可管理用户
  if (!currentUser || currentUser.role !== 'admin') {
    toast('仅系统管理员可管理用户', 'error'); return;
  }
  _submitLock = true;

  try {
    const name = document.getElementById('u-name').value.trim();
    const username = document.getElementById('u-username').value.trim();
    const pwd = document.getElementById('u-pwd').value;
    const role = document.getElementById('u-role').value;
    const team = document.getElementById('u-team').value.trim();
    const status = document.querySelector('input[name="u-status"]:checked')?.value || 'active';
    const masterId = document.getElementById('u-master')?.value || '';
    const managerId = document.getElementById('u-manager')?.value || '';
    const editId = document.getElementById('u-edit-id').value;
    const center = document.getElementById('u-center')?.value || '';
    const dept1 = document.getElementById('u-dept1')?.value || '';
    const dept2 = document.getElementById('u-dept2')?.value || '';
    const position = document.getElementById('u-position')?.value || '';
    const level = document.getElementById('u-level')?.value || '';

    if(!name || !username || !role) { toast('姓名、账号、角色为必填项', 'error'); return; }
    const pwdBytes = pwd ? new TextEncoder().encode(pwd).length : 0;
    if ((!editId && (!pwd || pwdBytes < 6 || pwdBytes > 72)) || (pwd && (pwdBytes < 6 || pwdBytes > 72))) {
      toast('密码必须为6-72字节', 'error'); return;
    }
    if (pwd === '123456') { toast('不能使用默认密码', 'error'); return; }

    if(!editId) {
      // 新增：检查账号重复
      if(DB.users.find(u => u.username === username)) { toast('账号已存在，请换一个', 'error'); return; }
      const newUserId = genId('u');
      // 生产环境创建用户必须写入后端数据库；没有有效 JWT 时禁止本地假创建。
      const _isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
      if(!window.apiAdapter || !window.apiAdapter.isAvailable) {
        if(!_isLocal) {
          toast('登录状态已失效，请重新登录后再创建用户', 'error');
          return;
        }
      }
      // 通过API创建用户（后端负责bcrypt哈希，避免前端SHA-256导致双重哈希）
      if(window.apiAdapter && window.apiAdapter.isAvailable) {
        try {
          const apiResult = await window.apiAdapter.saveUser({
            id: newUserId, name, username, role, team, status,
            password: pwd,  // 明文，后端bcrypt哈希
            center, dept1, dept2, position, level,
          });
          if(apiResult && apiResult.error) { toast(apiResult.error, 'error'); return; }
        } catch(e) {
          // P0修复：API失败时必须阻止继续执行，否则用户只存在于本地
          toast('用户创建失败：' + (e.message || '网络连接异常，请检查服务器'), 'error');
          return;
        }
      }
      // 同步到本地DB
      const newUser = {
        id: newUserId,
        name, username, role, team, status,
        password: pwd,
        masterId: role==='trainee' ? masterId : '',
        managerId: (role==='trainee'||role==='master') ? managerId : '',
        lastLogin: '',
        center, dept1, dept2, position, level,
      };
      DB.users.push(newUser);
    } else {
      // 编辑
      const idx = DB.users.findIndex(u => u.id === editId);
      if(idx < 0) { toast('用户不存在', 'error'); return; }
      DB.users[idx].name = name;
      DB.users[idx].team = team;
      // 安全：角色变更确认（防止意外提权）
      const oldRole = DB.users[idx].role;
      if(oldRole !== role) {
        if(DB.users[idx].username === currentUser?.username) {
          if(!confirm('确认将自己的角色从「'+getRoleLabel(oldRole)+'」变更为「'+getRoleLabel(role)+'」？')) { return; }
        }
      }
      DB.users[idx].role = role;
      DB.users[idx].status = status;
      DB.users[idx].masterId = role==='trainee' ? masterId : '';
      DB.users[idx].managerId = (role==='trainee'||role==='master') ? managerId : '';
      DB.users[idx].center = center;
      DB.users[idx].dept1 = dept1;
      DB.users[idx].dept2 = dept2;
      DB.users[idx].position = position;
      DB.users[idx].level = level;
      if(pwd) DB.users[idx].password = pwd;
      // 直接调用 API 更新用户（不依赖全量同步，确保角色等字段立即生效）
      if(window.apiAdapter && window.apiAdapter.isAvailable) {
        try {
          await window.apiAdapter.updateUser(editId, {
            name, username, role, team, status, center, dept1, dept2, position, level,
            master_id: DB.users[idx].masterId || '', manager_id: DB.users[idx].managerId || '',
          });
        } catch(e) { console.error('[saveUser] API更新失败:', e); }
      }
      // 如果编辑的是当前登录用户，同步更新
      if(currentUser && currentUser.username === username) {
        currentUser.displayName = name;
        currentUser.config = getEffectiveRoleConfig(role);
        currentUser.orgCenter = center || '';
        currentUser.orgDept1 = dept1 || '';
        currentUser.orgDept2 = dept2 || '';
        currentUser.orgPosition = position || '';
        currentUser.orgLevel = level || '';
        try { localStorage.setItem('zf_user', JSON.stringify(currentUser)); } catch(e) { /* QuotaExceededError */ }
      }
    }

    if(!persistDB(DB)) return;
    // 刷新本地数据（从服务器拉取最新用户列表，确保跨中心同步）
    if(window.apiAdapter && window.apiAdapter.isAvailable) {
      await syncFromApi().catch(() => {});
    }
    closeModal('modal-user');
    renderUsers();
    toast(editId ? '用户信息已更新' : '用户添加成功');
  } finally {
    _submitLock = false;
  }
}

async function toggleUserStatus(id) {
  const u = DB.users.find(x => x.id === id);
  if(!u) return;
  u.status = u.status === 'active' ? 'disabled' : 'active';
  // 通过API更新
  if(window.apiAdapter && window.apiAdapter.isAvailable) {
    try { await window.apiAdapter.updateUser(id, { status: u.status }); } catch(e) { /* sync retry is handled by the next refresh */ }
  }
  if(!persistDB(DB)) return;
  // 刷新本地数据
  if(window.apiAdapter && window.apiAdapter.isAvailable) {
    await syncFromApi().catch(() => {});
  }
  renderUsers();
  toast(`账号已${u.status==='active'?'启用':'禁用'}`);
}

async function deleteUser(id) {
  const u = DB.users.find(x => x.id === id);
  if(!u) return;
  if(!confirm(`确认删除用户「${u.name}」（${u.username}）？删除后其提交的表单记录仍保留。`)) return;
  // 通过API禁用用户（软删除，保持数据完整性）
  if(window.apiAdapter && window.apiAdapter.isAvailable) {
    try {
      const resp = await fetch(API_BASE + '/api/users/' + id, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
      });
      if(!resp.ok) { const d = await resp.json(); toast(d.error || '删除失败', 'error'); return; }
    } catch(e) { /* silent */ }
  }
  // 本地同步
  DB.users = DB.users.filter(x => x.id !== id);
  persistDB(DB);
  // 刷新本地数据
  if(window.apiAdapter && window.apiAdapter.isAvailable) {
    await syncFromApi().catch(() => {});
  }
  renderUsers();
  toast('用户已删除');
}

function filterRoleAndSearch(role) {
  if(document.getElementById('user-role-filter')) document.getElementById('user-role-filter').value = role;
  if(document.getElementById('user-search')) document.getElementById('user-search').value = '';
  renderUsers();
}
function clearData() {
  localStorage.clear();
  DB = loadData();
  toast('本地缓存已清空');
  navTo('dashboard');
}

// ── 侧边栏 ────────────────────────────────────────────────
let formMenuOpen = true;
function toggleFormMenu() {
  formMenuOpen = !formMenuOpen;
  const sub = document.getElementById('form-submenu');
  const arrow = document.getElementById('form-arrow');
  sub.style.display = formMenuOpen ? '' : 'none';
  arrow.textContent = formMenuOpen ? '▼' : '▶';
}
function toggleSidebar() {
  const sb = document.getElementById('sidebar');
  const ov = document.getElementById('sidebar-overlay');
  const isOpen = sb.classList.contains('open');
  sb.classList.toggle('open');
  ov.classList.toggle('hidden', isOpen);
  // ARIA: 更新侧边栏和遮罩状态
  sb.setAttribute('aria-hidden', isOpen ? 'true' : 'false');
  ov.setAttribute('aria-hidden', isOpen ? 'true' : 'false');
  // ARIA: 更新汉堡按钮展开状态
  const menuBtn = document.querySelector('[aria-label="打开导航菜单"]');
  if(menuBtn) menuBtn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
}

// ── 时钟 ───────────────────────────────────────────────────
function updateClock() {
  const el = document.getElementById('current-time');
  if(el) el.textContent = new Date().toLocaleString('zh-CN',{hour12:false});
}
_trackInterval(updateClock, 1000);
updateClock();

// ── 初始化 ─────────────────────────────────────────────────
// 清理无效的 session（traineeName 不是实际学员的 session）
function cleanupBadSessions() {
  try {
    const db = loadDataSafe();
    if(!db.sessions || !db.trainees) return;
    const traineeNames = new Set(db.trainees.map(t => t.name));
    const badSessions = db.sessions.filter(s => s.traineeName && !traineeNames.has(s.traineeName));
    if(badSessions.length > 0) {
      badSessions.forEach(s => {
        const idx = db.sessions.findIndex(x => x.id === s.id);
        if(idx >= 0) db.sessions.splice(idx, 1);
      });
      persistDB(db);
    }
  } catch(e) { /* silent */ }
}

// 清理重复的 F02 记录（每个学员只保留最新的待处理记录）
function cleanupDuplicateF02() {
  try {
    const db = loadDataSafe();
    if(!db.records) return;
    const byTrainee = {};
    db.records.forEach(r => {
      if(r.code !== 'F02') return;
      if(r.wfStep === 'completed' || r.status === '已完成' || r.status === '已审核') return;
      if(!byTrainee[r.traineeName]) byTrainee[r.traineeName] = [];
      byTrainee[r.traineeName].push(r);
    });
    let removed = 0;
    Object.values(byTrainee).forEach(recs => {
      if(recs.length <= 1) return;
      // 按提交时间排序，保留最新的一条
      recs.sort((a, b) => (b.submitTime || '').localeCompare(a.submitTime || ''));
      const keepId = recs[0].id;
      recs.slice(1).forEach(r => {
        const idx = db.records.findIndex(x => x.id === r.id);
        if(idx >= 0) { db.records.splice(idx, 1); removed++; }
      });
    });
    if(removed > 0) {
      persistDB(db);
    }
  } catch(e) { /* silent */ }
}

function initApp() {
  if(_initAppCalled) return;
  _initAppCalled = true;
  cleanupBadSessions();
  cleanupDuplicateF02();
  applyRoleMenu();
  initF02ScoreTable();
  // 恢复上次停留的页面，无记录时默认数据看板
  let savedView = 'dashboard';
  let savedExtra = undefined;
  try {
    savedView = localStorage.getItem('zf_current_view') || 'dashboard';
    savedExtra = localStorage.getItem('zf_form_list_mode') || undefined;
  } catch(e) { /* view state is optional */ }
  if(!VIEWS.includes(savedView)) savedView = 'dashboard';
  navTo(savedView, savedView === 'form-list' ? savedExtra : undefined);

  // 显示 FAB 浮动按钮
  const fab = document.getElementById('fab-container');
  if(fab) fab.style.display = '';

  // 更新待处理事项 badge
  updatePendingBadge();

  // 初始化 DataAdapter
  window.dataAdapter.init().then(() => {
    window.dataAdapter._updateStatusIndicator();
    // 数据加载后再次更新 badge
    updatePendingBadge();

    // ── 多地实时同步：30秒轮询拉取最新数据 ──
    setInterval(async () => {
      try {
        await syncFromApi();
        updatePendingBadge();
      } catch(e) { /* 静默失败，下次重试 */ }
    }, 30000);
  });
}

// ── 导航 ───────────────────────────────────────────────────
const VIEWS = ['dashboard','users','trainees','form-list','progress','settings'];
let formListMode = 'mine'; // 'mine' 我的表单, 'all' 所有表单

function setFormListMode(mode) {
  formListMode = mode;
  // 更新 tab 样式
  document.querySelectorAll('.fl-mode-tab').forEach(btn => {
    const isActive = btn.id === 'fl-tab-' + mode;
    btn.style.background = isActive ? '#fff' : 'transparent';
    btn.style.color = isActive ? '#1e293b' : '#6b7280';
    btn.style.boxShadow = isActive ? '0 1px 3px rgba(0,0,0,0.08)' : 'none';
  });
  renderSessionProgressCard();
  renderFormList();
}

async function navTo(viewId, extra) {
  // 权限检查：用户管理和带教对象管理仅 admin 可访问
  if(viewId === 'users' && currentUser && currentUser.role !== 'admin') {
    toast('您没有权限访问「用户管理」', 'error'); return;
  }
  if(viewId === 'trainees' && currentUser && !currentUser.config?.canViewTrainees) {
    toast('您没有权限访问「带教对象管理」', 'error'); return;
  }
  // 表单中心：所有登录用户均可访问（根据权限显示不同内容）
  // 已移除 canViewAllForms 限制，让普通用户也能查看自己提交的记录
  // 进度追踪：默认显示，除非明确配置为 false
  if(viewId === 'progress' && currentUser && currentUser.config?.canViewProgress === false) {
    toast('您没有权限访问「进度追踪」', 'error'); return;
  }

  VIEWS.forEach(v => {
    const el = document.getElementById('view-'+v);
    if(el) el.classList.toggle('hidden', v !== viewId);
  });
  // 高亮导航项
  ['dashboard','users','trainees','forms','progress','settings'].forEach(k => {
    const el = document.getElementById('nav-'+k);
    if(el) el.classList.remove('active');
  });
  document.querySelectorAll('#form-submenu .nav-sub').forEach(el => el.classList.remove('active'));
  const navMap = {dashboard:'dashboard',users:'users',trainees:'trainees','form-list':'forms',progress:'progress',settings:'settings'};
  const navKey = navMap[viewId];
  if(navKey) {
    const el = document.getElementById('nav-'+navKey);
    if(el) el.classList.add('active');
  }
  // 高亮子菜单项
  if(viewId === 'form-list') {
    if(extra === 'review') {
      const el = document.getElementById('nav-review-forms');
      if(el) el.classList.add('active');
    } else if(extra === 'all') {
      // admin all mode - no specific sub highlight needed
    } else {
      const el = document.getElementById('nav-my-forms');
      if(el) el.classList.add('active');
    }
  }
  // 页面标题
  const titles = {dashboard:'数据看板',users:'用户管理',trainees:'带教对象管理','form-list':'表单中心',progress:'进度追踪',settings:'系统设置'};
  document.getElementById('page-title').textContent = titles[viewId] || viewId;
  // 记住当前页面（刷新后恢复）
  try {
    localStorage.setItem('zf_current_view', viewId);
    if(viewId === 'form-list' && extra) localStorage.setItem('zf_form_list_mode', extra);
  } catch(e) { /* view state is optional */ }
  // 渲染内容（添加错误处理，避免白屏）
  try {
    if(viewId==='dashboard') renderDashboard();
    if(viewId==='users') { await syncFromApi().catch(()=>{}); renderUsers(); }
    if(viewId==='trainees') renderTrainees();
    if(viewId==='form-list') {
      formListMode = extra || 'mine'; // 保存当前模式
      renderSessionProgressCard();
      renderFormList();
    }
    if(viewId==='progress') {
      await syncFromApi().catch(()=>{});
      renderProgressView();
      renderGantt();
    }
    if(viewId==='settings') renderSettingsInfo();
  } catch (renderError) {
    // ⚠️ 不要替换 page-content 的 innerHTML，否则会销毁所有 view div
    // 改为只在当前 view 内显示错误信息
    const errorView = document.getElementById('view-' + viewId);
    if (errorView) {
      errorView.classList.remove('hidden');
      errorView.innerHTML = `
        <div class="card p-8 text-center">
          <div class="text-4xl mb-4"><svg viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2" style="width:48px;height:48px;" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div>
          <h2 class="text-xl font-bold text-gray-800 mb-2">页面加载出错</h2>
          <p class="text-gray-600 mb-4">错误信息: ${escHtml(renderError.message || '未知错误')}</p>
          <button class="btn btn-navy" onclick="location.reload()"><span class="ico ico-sm" style="color:#fff;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg></span> 刷新页面</button>
        </div>
      `;
    } else {
      // 备用：找到 page-content 但只在其内部显示错误
      const contentEl = document.getElementById('page-content');
      if (contentEl) {
        const errorDiv = document.createElement('div');
        errorDiv.className = 'card p-8 text-center';
        errorDiv.innerHTML = `
          <div class="text-4xl mb-4"><svg viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2" style="width:48px;height:48px;" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div>
          <h2 class="text-xl font-bold text-gray-800 mb-2">页面加载出错</h2>
          <p class="text-gray-600 mb-4">错误信息: ${escHtml(renderError.message || '未知错误')}</p>
          <button class="btn btn-navy" onclick="location.reload()"><span class="ico ico-sm" style="color:#fff;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg></span> 刷新页面</button>
        `;
        contentEl.appendChild(errorDiv);
      }
    }
  }
  // 关闭移动端侧边栏
  if(window.innerWidth < 768) toggleSidebar();
}
// initApp 仅由 restoreSession 在 currentUser 就绪后调用，避免竞争条件
// (删除了 DOMContentLoaded 提前调用 initApp 的逻辑)

// ============================================================
// 组织架构筛选辅助
// ============================================================
function getOrgFilteredTrainees(trainees) {
  const scope = currentUser?.config?.dataScope || 'self';

  // all 角色: 返回全部数据（管理员）
  if (scope === 'all') return trainees;

  // self 角色: 只返回与自己相关的学员
  if (scope === 'self') {
    const myName = currentUser?.displayName || currentUser?.username || '';
    // 与后端 API trainees 过滤逻辑对齐：trainee 看自己，master 看自己+自己的学员
    if (currentUser?.role === 'master') {
      return trainees.filter(t => t.name === myName || t.mentor === myName);
    }
    if (currentUser?.role === 'trainee') {
      return trainees.filter(t => t.name === myName);
    }
    // candidate 等其他 self 角色
    return trainees.filter(t => t.name === myName || t.mentor === myName || t.supervisor === myName);
  }

  // department 角色: 按分中心+一级部门过滤
  const myCenter = currentUser?.orgCenter || '';
  const myDept1 = currentUser?.orgDept1 || '';

  // center/department: 按筛选值过滤
  const fc = document.getElementById('org-filter-center')?.value || (scope === 'center' ? myCenter : '') || (scope === 'department' ? myCenter : '');
  const fd1 = document.getElementById('org-filter-dept1')?.value || (scope === 'department' ? myDept1 : '');
  const fd2 = document.getElementById('org-filter-dept2')?.value || '';
  const fg = document.getElementById('org-filter-group')?.value || '';
  const fp = document.getElementById('org-filter-position')?.value || '';
  const fl = document.getElementById('org-filter-level')?.value || '';

  // center 模式下 center 为空 → 不返回数据
  if (scope === 'center' && !fc) return [];
  // department 模式下 center/dept1 为空 → 不返回数据
  if (scope === 'department' && (!fc || !fd1)) return [];

  const orgMatched = trainees.filter(t => {
    if(fc && t.center !== fc) return false;
    if(fd1 && t.dept1 !== fd1) return false;
    if(fd2 && t.dept2 !== fd2) return false;
    if(fg && t.team !== fg) return false;
    if(fp && t.position !== fp) return false;
    if(fl && t.level !== fl) return false;
    return true;
  });

  // BUGFIX: 主管必须能看到 F01 显式指定自己为 supervisor 的跨部门学员
  const myName = currentUser?.displayName || currentUser?.username || '';
  if (currentUser?.role === 'manager' && myName) {
    const orgNames = new Set(orgMatched.map(t => t.name));
    trainees.forEach(t => {
      if (t.supervisor === myName && !orgNames.has(t.name)) {
        orgMatched.push(t);
        orgNames.add(t.name);
      }
    });
  }
  return orgMatched;
}

function getOrgFilteredRecords(records, trainees) {
  const filtered = getOrgFilteredTrainees(trainees);
  const names = new Set(filtered.map(t => t.name));
  return records.filter(r => names.has(r.traineeName));
}

function populateOrgFilterSelects() {
  const centerSel = document.getElementById('org-filter-center');
  const dept1Sel = document.getElementById('org-filter-dept1');
  const dept2Sel = document.getElementById('org-filter-dept2');
  const groupSel = document.getElementById('org-filter-group');
  const posSel = document.getElementById('org-filter-position');
  const levelSel = document.getElementById('org-filter-level');
  if(!centerSel) return;

  // ── 根据用户 dataScope 锁定筛选条件 ──
  const scope = currentUser?.config?.dataScope || 'self';
  const myCenter = currentUser?.orgCenter || '';
  const myDept1 = currentUser?.orgDept1 || '';
  const filterBar = document.getElementById('org-filter-bar');

  if (scope === 'self') {
    // 自己的数据：隐藏筛选器，不显示任何筛选选项
    if (filterBar) filterBar.style.display = 'none';
    return;
  }

  if (scope === "center") {
    if (myCenter) {
      centerSel.innerHTML = `<option value="${escHtml(myCenter)}" selected>${escHtml(myCenter)}</option>`;
      centerSel.disabled = true;
      centerSel.style.opacity = "0.6";
      // 级联填充dept1/dept2/group
      const dept1Options = ORG_STRUCTURE.cityMap[myCenter] || [];
      if (dept1Sel) {
        const prevDept1 = dept1Sel.value;
        dept1Sel.innerHTML = '<option value="">全部城市</option>' + dept1Options.map(d => `<option value="${d}" ${d===prevDept1?'selected':''}>${d}</option>`).join('');
        dept1Sel.disabled = false;
        dept1Sel.style.opacity = '';
      }
      const curDept1 = dept1Sel?.value || '';
      const dept1s = curDept1 ? [curDept1] : dept1Options;
      const dept2Options = [...new Set(dept1s.flatMap(d => ORG_STRUCTURE.deptMap[d] || []))];
      if (dept2Sel) {
        const prevDept2 = dept2Sel.value;
        dept2Sel.innerHTML = '<option value="">全部部门</option>' + dept2Options.map(d => `<option value="${d}" ${d===prevDept2?'selected':''}>${d}</option>`).join('');
      }
      if (groupSel) {
        const dept2s = dept2Sel?.value ? [dept2Sel.value] : dept2Options;
        const groupOptions = [...new Set(dept2s.flatMap(d => getGroupsForDept('', d) || []))];
        const prevGroup = groupSel.value;
        groupSel.innerHTML = '<option value="">全部组别</option>' + groupOptions.map(g => `<option value="${g}" ${g===prevGroup?'selected':''}>${g}</option>`).join('');
      }
      if (posSel) posSel.innerHTML = '<option value="">全部职位</option>' + ORG_STRUCTURE.positions.map(p => `<option value="${p}">${p}</option>`).join('');
      if (levelSel) levelSel.innerHTML = '<option value="">全部职级</option>' + ORG_STRUCTURE.levels.map(l => `<option value="${l}">${l}</option>`).join('');
    } else {
      if (filterBar) filterBar.style.display = 'none';
    }
    return;
  }
  if (scope === 'department') {
    if (myCenter) {
      centerSel.innerHTML = `<option value="${escHtml(myCenter)}" selected>${escHtml(myCenter)}</option>`;
      centerSel.disabled = true;
      centerSel.style.opacity = '0.6';
      if (myDept1 && dept1Sel) {
        dept1Sel.innerHTML = `<option value="${escHtml(myDept1)}" selected>${escHtml(myDept1)}</option>`;
        dept1Sel.disabled = true;
        dept1Sel.style.opacity = '0.6';
      }
    } else {
      // center/dept1 为空：隐藏筛选器
      if (filterBar) filterBar.style.display = 'none';
    }
    return;
  }
  // admin: 全部可选，恢复默认
  centerSel.disabled = false;
  centerSel.style.opacity = '';
  if (dept1Sel) { dept1Sel.disabled = false; dept1Sel.style.opacity = ''; }

  const curCenter = centerSel.value;
  const curDept1 = dept1Sel?.value || '';
  const curDept2 = dept2Sel?.value || '';
  const curGroup = groupSel?.value || '';

  // Centers (admin 才填充全部)
  if (!centerSel.disabled) {
    centerSel.innerHTML = '<option value="">全部中心</option>' + ORG_STRUCTURE.centers.map(c => `<option value="${c}" ${c===curCenter?'selected':''}>${c}</option>`).join('');
  }

  // Dept1 - 根据选择的中心筛选
  const centers = curCenter ? [curCenter] : ORG_STRUCTURE.centers;
  const dept1Options = [...new Set(centers.flatMap(c => ORG_STRUCTURE.cityMap[c] || []))];
  const validDept1 = dept1Options.includes(curDept1) ? curDept1 : '';
  if (dept1Sel && !dept1Sel.disabled) {
    dept1Sel.innerHTML = '<option value="">全部城市</option>' + dept1Options.map(d => `<option value="${d}" ${d===validDept1?'selected':''}>${d}</option>`).join('');
  }

  // Dept2 - 根据选择的一级部门筛选
  const dept1s = validDept1 ? [validDept1] : dept1Options;
  const dept2Options = [...new Set(dept1s.flatMap(d => ORG_STRUCTURE.deptMap[d] || []))];
  const validDept2 = dept2Options.includes(curDept2) ? curDept2 : '';
  if(dept2Sel) dept2Sel.innerHTML = '<option value="">全部部门</option>' + dept2Options.map(d => `<option value="${d}" ${d===validDept2?'selected':''}>${d}</option>`).join('');

  // Group - 根据选择的二级部门筛选
  if(groupSel) {
    const dept2s = validDept2 ? [validDept2] : dept2Options;
    const groupOptions = [...new Set(dept2s.flatMap(d => getGroupsForDept('', d) || []))];
    const validGroup = groupOptions.includes(curGroup) ? curGroup : '';
    groupSel.innerHTML = '<option value="">全部组别</option>' + groupOptions.map(g => `<option value="${g}" ${g===validGroup?'selected':''}>${g}</option>`).join('');
  }

  // Position
  if(posSel) posSel.innerHTML = '<option value="">全部职位</option>' + ORG_STRUCTURE.positions.map(p => `<option value="${p}">${p}</option>`).join('');

  // Level
  if(levelSel) levelSel.innerHTML = '<option value="">全部职级</option>' + ORG_STRUCTURE.levels.map(l => `<option value="${l}">${l}</option>`).join('');
}

function onOrgFilterChange() {
  populateOrgFilterSelects();
  updateOrgFilterUI();
  renderDashboard();
}

function clearOrgFilter() {
  ['org-filter-center','org-filter-dept1','org-filter-dept2','org-filter-group','org-filter-position','org-filter-level'].forEach(id => {
    const el = document.getElementById(id);
    if(el) el.value = '';
  });
  populateOrgFilterSelects();
  renderDashboard();

  updateOrgFilterUI();
}

// ── 组织筛选 UI 增强 ──────────────────────────────────
function updateOrgFilterUI() {
  // 1. 高亮已选 select
  ['org-filter-center','org-filter-dept1','org-filter-dept2','org-filter-group','org-filter-position','org-filter-level'].forEach(id => {
    const el = document.getElementById(id);
    if(!el) return;
    el.classList.toggle('has-value', !!el.value);
  });

  // 2. 显示已选标签
  const tagsEl = document.getElementById('org-filter-tags');
  if(tagsEl) {
    const labelMap = {'org-filter-center':'分中心','org-filter-dept1':'一级部门','org-filter-dept2':'二级部门','org-filter-group':'队列','org-filter-position':'职位','org-filter-level':'职级'};
    let html = '';
    Object.entries(labelMap).forEach(([id, label]) => {
      const el = document.getElementById(id);
      if(el && el.value) {
        html += '<span class="of-tag">' + label + '：' + el.value +
          ' <span class="of-tag-x" onclick="clearOrgFilterItem(\'' + id + '\')">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</span></span>';
      }
    });
    tagsEl.innerHTML = html;
  }
}


// ── 通用 org select 高亮 ──────────────────────────────────
function updateSelectHasValue(selectEl) {
  if(!selectEl) return;
  selectEl.classList.toggle('has-value', !!selectEl.value);
}
function refreshOrgSelectHighlights() {
  document.querySelectorAll('.org-filter-bar select, #trainee-org-center, #trainee-org-dept1, #trainee-org-dept2, #fl-org-center, #fl-org-dept1, #fl-org-dept2').forEach(updateSelectHasValue);
}

function clearOrgFilterItem(id) {
  const el = document.getElementById(id);
  if(el) { el.value = ''; el.dispatchEvent(new Event('change')); }
  onOrgFilterChange();
  renderDashboard();
}


// Progress view org filter helpers
function getProgFilteredSessions(sessions) {
  const scope = currentUser?.config?.dataScope || 'self';

  // self 角色: 只返回与自己相关的 session
  if (scope === 'self') {
    const myName = currentUser?.displayName || currentUser?.username || '';
    // 与后端 API sessions 过滤逻辑对齐
    if (currentUser?.role === 'master') {
      return sessions.filter(s => s.masterName === myName);
    }
    if (currentUser?.role === 'trainee') {
      return sessions.filter(s => s.traineeName === myName);
    }
    // candidate 不返回 sessions
    if (currentUser?.role === 'candidate') return [];
    return sessions.filter(s => {
      const t = findTraineeByName(s.traineeName);
      return s.traineeName === myName || (t && (t.mentor === myName || t.supervisor === myName));
    });
  }

  // department 角色: 按分中心+一级部门过滤
  const myCenter = currentUser?.orgCenter || '';
  const myDept1 = currentUser?.orgDept1 || '';
  // center/department: 按筛选值过滤
  const fc = document.getElementById('prog-org-center')?.value || (scope === 'center' ? myCenter : '') || (scope === 'department' ? myCenter : '');
  const fd1 = document.getElementById('prog-org-dept1')?.value || (scope === 'department' ? myDept1 : '');
  const fd2 = document.getElementById('prog-org-dept2')?.value || '';

  // center 模式下 center 为空 → 不返回数据
  if (scope === 'center' && !fc) return [];
  // department 模式下 center/dept1 为空 → 不返回数据
  if (scope === 'department' && (!fc || !fd1)) return [];

  const orgMatched = sessions.filter(s => {
    const t = findTraineeByName(s.traineeName);
    if(!t) return false; // 孤儿会话（学员已删除）不返回
    if(fc && t.center !== fc) return false;
    if(fd1 && t.dept1 !== fd1) return false;
    if(fd2 && t.dept2 !== fd2) return false;
    return true;
  });

  // BUGFIX: 主管必须能看到 F01 显式指定自己为 supervisor 的跨部门学员的 session
  const myName = currentUser?.displayName || currentUser?.username || '';
  if (currentUser?.role === 'manager' && myName) {
    const orgNames = new Set(orgMatched.map(s => s.traineeName));
    sessions.forEach(s => {
      const t = findTraineeByName(s.traineeName);
      if (t && t.supervisor === myName && !orgNames.has(s.traineeName)) {
        orgMatched.push(s);
        orgNames.add(s.traineeName);
      }
    });
  }
  return orgMatched;
}

function populateProgOrgFilterSelects() {
  const centerSel = document.getElementById('prog-org-center');
  const dept1Sel = document.getElementById('prog-org-dept1');
  const dept2Sel = document.getElementById('prog-org-dept2');
  if(!centerSel) return;

  // ── 根据用户 dataScope 锁定筛选条件 ──
  const scope = currentUser?.config?.dataScope || 'self';
  const myCenter = currentUser?.orgCenter || '';
  const myDept1 = currentUser?.orgDept1 || '';
  const progFilterBar = document.getElementById('prog-filter-bar');

  if (scope === 'self') {
    if (progFilterBar) progFilterBar.style.display = 'none';
    return;
  }

  if (scope === "center") {
    if (myCenter) {
      centerSel.innerHTML = `<option value="${escHtml(myCenter)}" selected>${escHtml(myCenter)}</option>`;
      centerSel.disabled = true;
      centerSel.style.opacity = "0.6";
      // 级联填充dept1
      const dept1Options = ORG_STRUCTURE.cityMap[myCenter] || [];
      if (dept1Sel) {
        const prevDept1 = dept1Sel.value;
        dept1Sel.innerHTML = '<option value="">全部城市</option>' + dept1Options.map(d => `<option value="${d}">${d}</option>`).join('');
        dept1Sel.value = dept1Options.includes(prevDept1) ? prevDept1 : '';
        dept1Sel.disabled = false;
        dept1Sel.style.opacity = '';
      }
      // 级联填充dept2
      if (dept2Sel) {
        const dept1s = dept1Sel?.value ? [dept1Sel.value] : dept1Options;
        const dept2Options = [...new Set(dept1s.flatMap(d => ORG_STRUCTURE.deptMap[d] || []))];
        const prevDept2 = dept2Sel.value;
        dept2Sel.innerHTML = '<option value="">全部部门</option>' + dept2Options.map(d => `<option value="${d}">${d}</option>`).join('');
        dept2Sel.value = dept2Options.includes(prevDept2) ? prevDept2 : '';
      }
    } else {
      if (progFilterBar) progFilterBar.style.display = 'none';
    }
    return;
  }
  if (scope === 'department') {
    if (myCenter) {
      centerSel.innerHTML = `<option value="${escHtml(myCenter)}" selected>${escHtml(myCenter)}</option>`;
      centerSel.disabled = true;
      centerSel.style.opacity = '0.6';
      if (myDept1 && dept1Sel) {
        dept1Sel.innerHTML = `<option value="${escHtml(myDept1)}" selected>${escHtml(myDept1)}</option>`;
        dept1Sel.disabled = true;
        dept1Sel.style.opacity = '0.6';
      }
    } else {
      if (progFilterBar) progFilterBar.style.display = 'none';
    }
    return;
  }
  centerSel.disabled = false;
  centerSel.style.opacity = '';
  if (dept1Sel) { dept1Sel.disabled = false; dept1Sel.style.opacity = ''; }

  const curCenter = centerSel.value;
  const curDept1 = dept1Sel?.value || '';
  // 填充中心选项
  if (!centerSel.disabled) {
    centerSel.innerHTML = '<option value="">全部中心</option>' + ORG_STRUCTURE.centers.map(c => `<option value="${c}">${c}</option>`).join('');
    centerSel.value = ORG_STRUCTURE.centers.includes(curCenter) ? curCenter : '';
  }
  const centers = curCenter ? [curCenter] : ORG_STRUCTURE.centers;
  const dept1Options = [...new Set(centers.flatMap(c => ORG_STRUCTURE.cityMap[c] || []))];
  const prevDept1 = curDept1;
  if (dept1Sel && !dept1Sel.disabled) {
    dept1Sel.innerHTML = '<option value="">全部城市</option>' + dept1Options.map(d => `<option value="${d}">${d}</option>`).join('');
    dept1Sel.value = dept1Options.includes(prevDept1) ? prevDept1 : '';
  }
  const dept1s = dept1Sel?.value ? [dept1Sel.value] : dept1Options;
  const dept2Options = [...new Set(dept1s.flatMap(d => ORG_STRUCTURE.deptMap[d] || []))];
  if(dept2Sel) {
    const prevDept2 = dept2Sel.value;
    dept2Sel.innerHTML = '<option value="">全部部门</option>' + dept2Options.map(d => `<option value="${d}">${d}</option>`).join('');
    dept2Sel.value = dept2Options.includes(prevDept2) ? prevDept2 : '';
  }
}

function onProgOrgFilterChange() {
  populateProgOrgFilterSelects();
  renderProgressView();
}

function clearProgOrgFilter() {
  ['prog-org-center','prog-org-dept1','prog-org-dept2'].forEach(id => {
    const el = document.getElementById(id);
    if(el) el.value = '';
  });
  populateProgOrgFilterSelects();
  renderProgressView();
}

// ── 通用级联选择器 ─────────────────────────────────────────
function onCenterChange(centerId, dept1Id, dept2Id, ph1, ph2, val) {
  const center = val !== undefined ? val : (document.getElementById(centerId)?.value || '');
  const d1 = document.getElementById(dept1Id);
  const d2 = document.getElementById(dept2Id);
  if(!d1) return;
  d1.innerHTML = `<option value="">${ph1||'全部城市'}</option>`;
  if(d2) d2.innerHTML = `<option value="">${ph2||'全部部门'}</option>`;
  if(center && ORG_STRUCTURE.cityMap[center]) {
    ORG_STRUCTURE.cityMap[center].forEach(d => { d1.innerHTML += `<option value="${d}">${d}</option>`; });
  }
}
function onDept1Change(dept1Id, dept2Id, ph, val) {
  const dept1 = val !== undefined ? val : (document.getElementById(dept1Id)?.value || '');
  const d2 = document.getElementById(dept2Id);
  if(!d2) return;
  d2.innerHTML = `<option value="">${ph||'全部部门'}</option>`;
  if(dept1 && ORG_STRUCTURE.deptMap[dept1]) {
    ORG_STRUCTURE.deptMap[dept1].forEach(d => { d2.innerHTML += `<option value="${d}">${d}</option>`; });
  }
}

function onFlOrgCenterChange() { onCenterChange('fl-org-center','fl-org-dept1','fl-org-dept2'); }
function onFlOrgDept1Change() { onDept1Change('fl-org-dept1','fl-org-dept2'); }

function populateFlOrgSelects() {
  const centerSel = document.getElementById('fl-org-center');
  const dept1Sel = document.getElementById('fl-org-dept1');
  const dept2Sel = document.getElementById('fl-org-dept2');
  if(!centerSel || !dept1Sel || !dept2Sel) return;

  // ── 根据用户 dataScope 锁定筛选条件 ──
  const scope = currentUser?.config?.dataScope || 'self';
  const myCenter = currentUser?.orgCenter || '';
  const myDept1 = currentUser?.orgDept1 || '';
  const flFilterBar = document.getElementById('fl-org-filter-bar');

  if (scope === 'self') {
    if (flFilterBar) flFilterBar.style.display = 'none';
    return;
  }

  if (scope === 'center') {
    if (myCenter) {
      centerSel.innerHTML = `<option value="${escHtml(myCenter)}" selected>${escHtml(myCenter)}</option>`;
      centerSel.disabled = true;
      centerSel.style.opacity = '0.6';
      // 级联填充dept1
      if (ORG_STRUCTURE.cityMap[myCenter]) {
        dept1Sel.innerHTML = '<option value="">全部城市</option>' + ORG_STRUCTURE.cityMap[myCenter].map(d => `<option value="${d}">${d}</option>`).join('');
      }
    } else {
      if (flFilterBar) flFilterBar.style.display = 'none';
    }
    return;
  }
  if (scope === 'department') {
    if (myCenter) {
      centerSel.innerHTML = `<option value="${escHtml(myCenter)}" selected>${escHtml(myCenter)}</option>`;
      centerSel.disabled = true;
      centerSel.style.opacity = '0.6';
      if (myDept1) {
        dept1Sel.innerHTML = `<option value="${escHtml(myDept1)}" selected>${escHtml(myDept1)}</option>`;
        dept1Sel.disabled = true;
        dept1Sel.style.opacity = '0.6';
        // 级联填充dept2
        if (ORG_STRUCTURE.deptMap[myDept1]) {
          dept2Sel.innerHTML = '<option value="">全部部门</option>' + ORG_STRUCTURE.deptMap[myDept1].map(d => `<option value="${d}">${d}</option>`).join('');
        }
      }
    } else {
      if (flFilterBar) flFilterBar.style.display = 'none';
    }
    return;
  }

  // admin：填充全部选项并级联
  centerSel.disabled = false;
  centerSel.style.opacity = '';
  dept1Sel.disabled = false;
  dept1Sel.style.opacity = '';

  const curCenter = centerSel.value;
  const curDept1 = dept1Sel.value;
  const curDept2 = dept2Sel.value;
  centerSel.innerHTML = '<option value="">全部中心</option>' + ORG_STRUCTURE.centers.map(c => `<option value="${c}" ${c===curCenter?'selected':''}>${c}</option>`).join('');
  const centers = curCenter ? [curCenter] : ORG_STRUCTURE.centers;
  const dept1Options = [...new Set(centers.flatMap(c => ORG_STRUCTURE.cityMap[c] || []))];
  const validDept1 = dept1Options.includes(curDept1) ? curDept1 : '';
  dept1Sel.innerHTML = '<option value="">全部城市</option>' + dept1Options.map(d => `<option value="${d}" ${d===validDept1?'selected':''}>${d}</option>`).join('');
  const dept1s = validDept1 ? [validDept1] : dept1Options;
  const dept2Options = [...new Set(dept1s.flatMap(d => ORG_STRUCTURE.deptMap[d] || []))];
  const validDept2 = dept2Options.includes(curDept2) ? curDept2 : '';
  dept2Sel.innerHTML = '<option value="">全部部门</option>' + dept2Options.map(d => `<option value="${d}" ${d===validDept2?'selected':''}>${d}</option>`).join('');
}

// User modal org cascade helpers
function onUserCenterChange() {
  const center = document.getElementById('u-center').value;
  const dept1Inp = document.getElementById('u-dept1');
  const dept2Inp = document.getElementById('u-dept2');
  const dept1List = document.getElementById('dept1-list');
  const dept2List = document.getElementById('dept2-list');
  dept1Inp.value = '';
  dept1List.innerHTML = '';
  dept2Inp.value = '';
  dept2List.innerHTML = '';
  if(center && ORG_STRUCTURE.cityMap[center]) {
    ORG_STRUCTURE.cityMap[center].forEach(d => {
      dept1List.innerHTML += `<option value="${d}">`;
    });
  }
}

function onUserDept1Change() {
  const dept1 = document.getElementById('u-dept1').value;
  const dept2Inp = document.getElementById('u-dept2');
  const dept2List = document.getElementById('dept2-list');
  dept2Inp.value = '';
  dept2List.innerHTML = '';
  if(dept1 && ORG_STRUCTURE.deptMap[dept1]) {
    ORG_STRUCTURE.deptMap[dept1].forEach(d => {
      dept2List.innerHTML += `<option value="${d}">`;
    });
  }
  // 清空组别
  const teamInp = document.getElementById('u-team');
  const teamList = document.getElementById('team-list');
  if(teamInp) teamInp.value = '';
  if(teamList) teamList.innerHTML = '';
}

function onUserDept2Change() {
  const dept2 = document.getElementById('u-dept2').value;
  const city = document.getElementById('u-dept1')?.value || '';
  const teamInp = document.getElementById('u-team');
  const teamList = document.getElementById('team-list');
  if(teamInp) teamInp.value = '';
  if(teamList) teamList.innerHTML = '';
  if(dept2) {
    const groups = getGroupsForDept(city, dept2);
    groups.forEach(g => {
      teamList.innerHTML += `<option value="${g}">`;
    });
  }
}

// 切换手动输入模式（清除datalist提示）
function toggleManualInput(inputId) {
  const inp = document.getElementById(inputId);
  if(inp) {
    inp.value = '';
    inp.focus();
  }
}

function onTraineeOrgCenterChange() { onCenterChange('trainee-org-center','trainee-org-dept1','trainee-org-dept2'); }
function onTraineeOrgDept1Change() { onDept1Change('trainee-org-dept1','trainee-org-dept2'); }

function populateTraineeOrgSelects() {
  const centerSel = document.getElementById('trainee-org-center');
  const dept1Sel = document.getElementById('trainee-org-dept1');
  const dept2Sel = document.getElementById('trainee-org-dept2');
  if(!centerSel || !dept1Sel || !dept2Sel) return;

  const scope = currentUser?.config?.dataScope || 'self';
  const myCenter = currentUser?.orgCenter || '';
  const myDept1 = currentUser?.orgDept1 || '';

  // self角色：隐藏筛选栏
  if (scope === 'self') {
    const bar = document.getElementById('trainee-org-filter-bar');
    if (bar) bar.style.display = 'none';
    return;
  }
  // center角色：锁定分中心
  if (scope === 'center') {
    if (myCenter) {
      centerSel.innerHTML = `<option value="${escHtml(myCenter)}" selected>${escHtml(myCenter)}</option>`;
      centerSel.disabled = true;
    }
    return;
  }
  // department角色：锁定分中心+一级部门
  if (scope === 'department') {
    if (myCenter) {
      centerSel.innerHTML = `<option value="${escHtml(myCenter)}" selected>${escHtml(myCenter)}</option>`;
      centerSel.disabled = true;
      if (myDept1 && dept1Sel) {
        dept1Sel.innerHTML = `<option value="${escHtml(myDept1)}" selected>${escHtml(myDept1)}</option>`;
        dept1Sel.disabled = true;
        // 填充二级部门
        if (ORG_STRUCTURE.deptMap[myDept1]) {
          dept2Sel.innerHTML = '<option value="">全部部门</option>' + ORG_STRUCTURE.deptMap[myDept1].map(d => `<option value="${d}">${d}</option>`).join('');
        }
      }
    }
    return;
  }

  // admin：填充全部选项
  const curCenter = centerSel.value;
  const curDept1 = dept1Sel.value;
  const curDept2 = dept2Sel.value;
  centerSel.innerHTML = '<option value="">全部中心</option>' + ORG_STRUCTURE.centers.map(c => `<option value="${c}" ${c===curCenter?'selected':''}>${c}</option>`).join('');
  const centers = curCenter ? [curCenter] : ORG_STRUCTURE.centers;
  const dept1Options = [...new Set(centers.flatMap(c => ORG_STRUCTURE.cityMap[c] || []))];
  const validDept1 = dept1Options.includes(curDept1) ? curDept1 : '';
  dept1Sel.innerHTML = '<option value="">全部城市</option>' + dept1Options.map(d => `<option value="${d}" ${d===validDept1?'selected':''}>${d}</option>`).join('');
  const dept1s = validDept1 ? [validDept1] : dept1Options;
  const dept2Options = [...new Set(dept1s.flatMap(d => ORG_STRUCTURE.deptMap[d] || []))];
  const validDept2 = dept2Options.includes(curDept2) ? curDept2 : '';
  dept2Sel.innerHTML = '<option value="">全部部门</option>' + dept2Options.map(d => `<option value="${d}" ${d===validDept2?'selected':''}>${d}</option>`).join('');
}

function populateUserOrgSelects(user) {
  const centerInp = document.getElementById('u-center');
  const dept1Inp = document.getElementById('u-dept1');
  const dept2Inp = document.getElementById('u-dept2');
  const posInp = document.getElementById('u-position');
  const levelInp = document.getElementById('u-level');
  const centerList = document.getElementById('center-list');
  const dept1List = document.getElementById('dept1-list');
  const dept2List = document.getElementById('dept2-list');
  const posList = document.getElementById('position-list');
  const levelList = document.getElementById('level-list');
  
  // Center - populate datalist with all centers
  centerList.innerHTML = ORG_STRUCTURE.centers.map(c => `<option value="${c}">`).join('');
  
  // Dept1 - populate based on selected center or all
  const c = user?.center;
  if(c && ORG_STRUCTURE.cityMap[c]) {
    dept1List.innerHTML = ORG_STRUCTURE.cityMap[c].map(d => `<option value="${d}">`).join('');
  } else {
    // All dept1 options
    const allDept1 = [...new Set(Object.values(ORG_STRUCTURE.cityMap || {}).flat())];
    dept1List.innerHTML = allDept1.map(d => `<option value="${d}">`).join('');
  }
  
  // Dept2 - populate based on selected dept1 or all
  const d1 = user?.dept1;
  if(d1 && ORG_STRUCTURE.deptMap[d1]) {
    dept2List.innerHTML = ORG_STRUCTURE.deptMap[d1].map(d => `<option value="${d}">`).join('');
  } else {
    // All dept2 options
    const allDept2 = [...new Set(Object.values(ORG_STRUCTURE.deptMap || {}).flat())];
    dept2List.innerHTML = allDept2.map(d => `<option value="${d}">`).join('');
  }
  
  // Position
  posList.innerHTML = ORG_STRUCTURE.positions.map(p => `<option value="${p}">`).join('');
  
  // Level
  levelList.innerHTML = ORG_STRUCTURE.levels.map(l => `<option value="${l}">`).join('');
  
  // Set values
  if(user) {
    centerInp.value = user.center || '';
    dept1Inp.value = user.dept1 || '';
    dept2Inp.value = user.dept2 || '';
    posInp.value = user.position || '';
    levelInp.value = user.level || '';
  }
}


function onF12CenterChange() { onCenterChange('f12-org-center','f12-org-dept1','f12-org-dept2','请选择','请选择'); }
function onF12Dept1Change() { onDept1Change('f12-org-dept1','f12-org-dept2','请选择'); }
function populateF12OrgSelects() {
  const centerSel = document.getElementById('f12-org-center');
  if(centerSel) { centerSel.innerHTML = '<option value="">请选择</option>' + ORG_STRUCTURE.centers.map(c => `<option value="${c}">${c}</option>`).join(''); }
}

// ─────────────────────────────────────────
// 姓名→组织架构自动关联
// ─────────────────────────────────────────

// 查找某人的组织架构信息（查 DB.users + DB.trainees）
function lookupOrgByName(name) {
  if(!name || !name.trim()) return null;
  const n = name.trim();
  // 优先查 DB.users（使用索引优化）
  if(DB && DB.users) {
    const u = findUserByName(n) || findUserByUsername(n);
    if(u && (u.center || u.dept1 || u.dept2)) return { center: u.center||'', dept1: u.dept1||'', dept2: u.dept2||'' };
  }
  // 再查 DB.trainees（使用索引优化）
  if(DB && DB.trainees) {
    const t = findTraineeByName(n);
    if(t && (t.center || t.dept1 || t.dept2)) return { center: t.center||'', dept1: t.dept1||'', dept2: t.dept2||'' };
  }
  return null;
}

// 根据表单编号和触发字段（trainee / mentor），自动填充分中心/部门下拉框
// orgPrefix：F02/F03/F12 用 '-org-' 后缀，其他表单无后缀
function fillOrgByName(formCode, orgPrefix) {
  // 1) 找出人员姓名字段（trainee 优先，其次 mentor）
  let nameFieldId = `f${formCode.slice(1)}-trainee`;
  let nameEl = document.getElementById(nameFieldId);
  let personType = '徒弟/学员';
  if(!nameEl || !nameEl.value?.trim()) {
    nameFieldId = `f${formCode.slice(1)}-name`;   // F01 用 -name
    nameEl = document.getElementById(nameFieldId);
    personType = '姓名';
    if(!nameEl || !nameEl.value?.trim()) {
      nameFieldId = `f${formCode.slice(1)}-mentor`;
      nameEl = document.getElementById(nameFieldId);
      personType = '师傅';
    }
  }
  const name = nameEl?.value?.trim();
  if(!name) return;

  // 2) 查找组织信息
  const org = lookupOrgByName(name);
  if(!org || (!org.center && !org.dept1 && !org.dept2)) return;

  // 3) 确定 org 字段 ID 前缀
  const prefix = orgPrefix || '';

  const centerId = `f${formCode.slice(1)}-${prefix}center`;
  const dept1Id  = `f${formCode.slice(1)}-${prefix}dept1`;
  const dept2Id  = `f${formCode.slice(1)}-${prefix}dept2`;

  // 4) 填充分中心（如果该字段为空）
  if(org.center && document.getElementById(centerId)) {
    const sel = document.getElementById(centerId);
    if(!sel.value) {
      sel.value = org.center;
      sel.dispatchEvent(new Event('change'));
      // 如果还有一级/二级部门，也一并触发下拉
      if(org.dept1) {
        const d1 = document.getElementById(dept1Id);
        if(d1 && !d1.value) {
          setTimeout(() => {
            d1.value = org.dept1;
            d1.dispatchEvent(new Event('change'));
            if(org.dept2) {
              const d2 = document.getElementById(dept2Id);
              if(d2 && !d2.value) {
                setTimeout(() => { d2.value = org.dept2; }, 50);
              }
            }
          }, 80);
        }
      }
    }
  }
}

function onF14CenterChange() { onCenterChange('f14-center','f14-dept1','f14-dept2','请选择','请选择'); }
function onF14Dept1Change() { onDept1Change('f14-dept1','f14-dept2','请选择'); }
function populateF14OrgSelects() {
  const centerSel = document.getElementById('f14-center');
  if(centerSel) { centerSel.innerHTML = '<option value="">请选择</option>' + ORG_STRUCTURE.centers.map(c => `<option value="${c}">${c}</option>`).join(''); }
}

// ============================================================
// 数据看板
// ============================================================
let chartTrend=null, chartPie=null, chartBar=null;

function renderDashboard() {
  try {
    // ── 显示骨架屏，隐藏实际内容
    const skeleton = document.getElementById('dashboard-skeleton');
    const content = document.getElementById('dashboard-content');
    if(skeleton) skeleton.style.display = '';
    if(content) content.style.display = 'none';

    destroyCharts();
    // 直接使用内存中的 DB（始终最新），不走 localStorage 缓存
    if(!DB || !DB.records) DB = loadDataSafe();
    populateOrgFilterSelects();

    // ── 组织架构筛选后的数据
    const filteredTrainees = getOrgFilteredTrainees(DB.trainees);
    const filteredRecords = getOrgFilteredRecords(DB.records, DB.trainees);
    const records = filteredRecords;
    const today = new Date(); today.setHours(0,0,0,0);

    // ── 在训新人数（动态，按筛选后计算）
    const inTraining = filteredTrainees.filter(t => t.status !== '已出师').length;
    const el_count = document.getElementById('trainee-count');
    const el_sub   = document.getElementById('trainee-count-sub');
    if(el_count) el_count.textContent = inTraining;
    if(el_sub)   el_sub.textContent   = `筛选结果共 ${filteredTrainees.length} 人`;

  // ── 师傅合格率（动态，基于F-03均分≥70）
  const masterScores = {};
  records.filter(r => r.code==='F03' && ['已提交','已审核','待审核','已完成'].includes(r.status)).forEach(r => {
    const m = r.data?.master || r.data?.['sf-mentor'] || '';
    const s = parseScore(r.data?.total || 0);
    if(m) { if(!masterScores[m]) masterScores[m]=[]; masterScores[m].push(s); }
  });
  const masterList = Object.entries(masterScores);
  const qualified  = masterList.filter(([,arr]) => arr.reduce((a,b)=>a+b,0)/arr.length >= 70);
  const masterRateEl    = document.getElementById('master-rate');
  const masterRateSubEl = document.getElementById('master-rate-sub');
  if(masterRateEl)    masterRateEl.textContent    = masterList.length > 0 ? Math.round(qualified.length/masterList.length*100)+'%' : '--';
  if(masterRateSubEl) masterRateSubEl.textContent = masterList.length > 0 ? `${masterList.length}名师傅中${qualified.length}名达标` : '暂无F-03数据';

  // ── 表单完成率（排除未提交/逾期的占位记录）
  const activeRecords = records.filter(r => !['未提交','逾期'].includes(r.status));
  const total     = activeRecords.length;
  const submitted = activeRecords.filter(r => !['未提交','逾期','已驳回'].includes(r.status)).length;
  const rate = total > 0 ? Math.round(submitted/total*100) : 0;
  const formRateEl = document.getElementById('form-rate');
  const formBarEl  = document.getElementById('form-rate-bar');
  if(formRateEl) formRateEl.textContent = total > 0 ? rate+'%' : '--';
  if(formBarEl)  formBarEl.style.width  = rate+'%';

  // ── 30天节点提醒
  const deadlineThreshold = 5; // 剩余5天内视为即将到期
  let deadlineCount = 0;
  let overdueCount = 0;
  
  filteredTrainees.filter(t => t.status !== '已出师' && t.joinDate).forEach(t => {
    const joinDate = new Date(t.joinDate);
    joinDate.setHours(0,0,0,0);
    const deadline = new Date(joinDate);
    deadline.setDate(deadline.getDate() + 30);
    
    const daysRemaining = Math.ceil((deadline - today) / (1000 * 60 * 60 * 24));
    
    if(daysRemaining < 0) {
      overdueCount++; // 已超期
    } else if(daysRemaining <= deadlineThreshold) {
      deadlineCount++; // 即将到期
    }
  });
  
  const deadlineEl = document.getElementById('deadline-count');
  const deadlineSubEl = document.getElementById('deadline-count-sub');
  if(deadlineEl) {
    const totalAlert = deadlineCount + overdueCount;
    deadlineEl.textContent = totalAlert;
    deadlineEl.style.color = overdueCount > 0 ? '#ef4444' : (deadlineCount > 0 ? '#f59e0b' : '#10b981');
  }
  if(deadlineSubEl) {
    if(overdueCount > 0) {
      deadlineSubEl.textContent = `${overdueCount}人已超期，${deadlineCount}人即将到期`;
      deadlineSubEl.className = 'text-xs text-red-500';
    } else if(deadlineCount > 0) {
      deadlineSubEl.textContent = `${deadlineCount}人将在5天内到期`;
      deadlineSubEl.className = 'text-xs text-amber-500';
    } else {
      deadlineSubEl.textContent = '30天周期内无预警';
      deadlineSubEl.className = 'text-xs text-green-500';
    }
  }

  // ── 待处理任务统计（跨角色汇总）──
  const pendingTasksEl = document.getElementById('pending-tasks-card');
  const pendingContentEl = document.getElementById('pending-tasks-content');
  if(pendingTasksEl && pendingContentEl) {
    const pendingByStatus = {};
    records.forEach(r => {
      if(r.status && !['已完成','已驳回','未提交','逾期'].includes(r.status)) {
        if(!pendingByStatus[r.status]) pendingByStatus[r.status] = [];
        pendingByStatus[r.status].push(r);
      }
    });
    const pendingEntries = Object.entries(pendingByStatus);
    if(pendingEntries.length > 0) {
      pendingTasksEl.classList.remove('hidden');
      const statusColors = {
        '待师傅审批': {bg:'#dbeafe', border:'#93c5fd', text:'#1d4ed8', icon:'👨‍🏫'},
        '待主管审批': {bg:'#e0e7ff', border:'#a5b4fc', text:'#4338ca', icon:'👔'},
        '待师傅评分': {bg:'#dcfce7', border:'#86efac', text:'#15803d', icon:'📊'},
        '待徒弟自评': {bg:'#fef3c7', border:'#fcd34d', text:'#92400e', icon:'📝'},
        '待学员自评': {bg:'#fef3c7', border:'#fcd34d', text:'#92400e', icon:'📝'},
        '待主管评分': {bg:'#e0e7ff', border:'#a5b4fc', text:'#4338ca', icon:'👔'},
        '待专员汇总': {bg:'#fce7f3', border:'#f9a8d4', text:'#be185d', icon:'📋'},
        '待培训终审': {bg:'#fce7f3', border:'#f9a8d4', text:'#be185d', icon:'📋'},
        '待审核': {bg:'#dbeafe', border:'#93c5fd', text:'#1d4ed8', icon:'⏳'},
        '待提交': {bg:'#f3f4f6', border:'#d1d5db', text:'#374151', icon:'📄'},
      };
      pendingContentEl.innerHTML = pendingEntries.map(([status, items]) => {
        const colors = statusColors[status] || {bg:'#f3f4f6', border:'#d1d5db', text:'#374151', icon:'📄'};
        const traineeNames = [...new Set(items.map(r => escHtml(r.traineeName || r.submitterName || '—')))].slice(0, 3);
        const extra = items.length > 3 ? `等${items.length}条` : `${items.length}条`;
        return `<div style="background:${colors.bg};border:1px solid ${colors.border};border-radius:10px;padding:8px 14px;display:inline-flex;align-items:center;gap:8px;">
          <span style="font-size:16px;">${colors.icon}</span>
          <div>
            <div style="font-size:12px;font-weight:700;color:${colors.text};">${escHtml(status)}</div>
            <div style="font-size:11px;color:${colors.text};opacity:0.7;">${traineeNames.join('、')}${items.length > 1 ? ' 等' + items.length + '条' : ''}</div>
          </div>
        </div>`;
      }).join('');
    } else {
      pendingTasksEl.classList.add('hidden');
    }
  }

  // ── 逾期判定（含dueDate超期的未提交）
  const overdue = records.filter(r => {
    if(r.status === '逾期') return true;
    if(r.status === '未提交' && r.dueDate) {
      const due = new Date(r.dueDate); due.setHours(0,0,0,0);
      return today > due;
    }
    return false;
  });

  // ── 逾期预警横幅
  const alertText   = document.getElementById('alert-text');
  const alertBanner = document.getElementById('alert-banner');
  if(alertText) {
    alertText.textContent = overdue.length > 0
      ? `共 ${overdue.length} 条逾期：${overdue.slice(0,3).map(r=>`${r.traineeName}的${r.name}`).join('、')}${overdue.length>3?'…':''}`
      : '暂无逾期记录，状态良好！';
    if(alertBanner) alertBanner.className = overdue.length > 0
      ? 'mb-4 bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex items-center gap-3'
      : 'mb-4 bg-green-50 border border-green-200 rounded-lg px-4 py-3 flex items-center gap-3';
  }

  // ── 逾期明细（精确逾期天数）
  const tbody = document.getElementById('overdue-table');
  if(tbody) {
    if(overdue.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center text-gray-500 py-4">暂无逾期记录 <span class="ico ico-sm" style="color:#10b981;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 010-5H6"/><path d="M18 9h1.5a2.5 2.5 0 000-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20 7 22h10c0-2-0.85-3.25-2.03-3.79-.5-.23-.97-.66-.97-1.21v-2.34"/><path d="M18 2H6v7a6 6 0 0012 0V2z"/></svg></span></td></tr>';
    } else {
      tbody.innerHTML = overdue.map(r => {
        let days = '--';
        if(r.dueDate) { const due=new Date(r.dueDate);due.setHours(0,0,0,0); days=Math.max(0,Math.floor((today-due)/86400000))+'天'; }
        const sn = escHtml(r.traineeName||'');
        const fn = escHtml(r.name||'');
        const dd = escHtml(r.dueDate||'—');
        return `<tr><td>${sn}</td><td>${escHtml(r.code)} ${fn}</td><td class="text-gray-500">${dd}</td>
          <td><span class="badge badge-red blink">${days}</span></td>
          <td><button class="btn btn-sm btn-secondary" onclick="sendReminder('${escJsAttr(r.id)}')">催办</button></td></tr>`;
      }).join('');
    }
  }

  // ── 趋势折线图
  // ── 图表（懒加载 Chart.js）──────────────────────────────
  loadChartJs().then(() => {
    const trendCtx = document.getElementById('chart-trend')?.getContext('2d');
    if(trendCtx) {
      if(chartTrend) chartTrend.destroy();
      const trendLabels=[], trendData=[];
      for(let w=3;w>=0;w--) {
        const ws=new Date(today); ws.setDate(today.getDate()-today.getDay()-w*7+1);
        const we=new Date(ws); we.setDate(ws.getDate()+6);
        const wss=fmtDate(ws), wes=fmtDate(we);
        trendLabels.push(`${ws.getMonth()+1}/${ws.getDate()}周`);
        trendData.push(records.filter(r=>r.submitTime&&['已提交','待审核','已审核','已完成'].includes(r.status)&&r.submitTime>=wss&&r.submitTime<=wes).length);
      }
      chartTrend = new Chart(trendCtx,{type:'line',data:{labels:trendLabels,datasets:[{
        label:'当周提交表单数',data:trendData,borderColor:'#1e3a5f',
        backgroundColor:'rgba(30,58,95,0.08)',tension:0.4,fill:true,pointRadius:5,
        pointBackgroundColor:'#f59e0b',pointBorderColor:'#fff',pointBorderWidth:2,
        borderWidth:2.5
      }]},options:{responsive:true,maintainAspectRatio:false,
        plugins:{legend:{display:false},tooltip:{backgroundColor:'#1e3a5f',titleFont:{size:12},bodyFont:{size:11},padding:10,cornerRadius:8,displayColors:false}},
        scales:{y:{beginAtZero:true,ticks:{stepSize:1,font:{size:11},color:'#6b7280'},grid:{color:'#f1f5f9',drawBorder:false}},
                x:{ticks:{font:{size:11},color:'#6b7280'},grid:{display:false}}}}});
    }

    // ── 饼图
    const pieCtx = document.getElementById('chart-pie')?.getContext('2d');
    if(pieCtx) {
      if(chartPie) chartPie.destroy();
      const st={'已完成':0,'待审核':0,'已提交':0,'已审核':0,'已驳回':0,'待师傅审批':0,'待主管审批':0,'待师傅评分':0,'待徒弟自评':0,'待学员自评':0,'待主管评分':0,'待专员汇总':0,'待培训终审':0,'待徒弟评分':0,'逾期':0,'未提交':0};
      records.forEach(r=>{ if(st[r.status]!==undefined) st[r.status]++; else { st['其他']=(st['其他']||0)+1; } });
      // 移除计数为0的项以保持图表简洁
      Object.keys(st).forEach(k => { if(st[k]===0) delete st[k]; });
      chartPie = new Chart(pieCtx,{type:'doughnut',data:{labels:Object.keys(st),
        datasets:[{data:Object.values(st),backgroundColor:Object.keys(st).map(k => {
          const colorMap = {'已完成':'#10b981','已审核':'#059669','已提交':'#3b82f6','待审核':'#f59e0b','已驳回':'#ef4444','逾期':'#dc2626','未提交':'#9ca3af','待师傅审批':'#3b82f6','待主管审批':'#6366f1','待师傅评分':'#14b8a6','待徒弟自评':'#f59e0b','待学员自评':'#f59e0b','待主管评分':'#8b5cf6','待专员汇总':'#ec4899','待培训终审':'#ec4899','待徒弟评分':'#f59e0b','其他':'#94a3b8'};
          return colorMap[k] || '#6b7280';
        }),borderWidth:2,borderColor:'#fff',hoverOffset:6}]
      },options:{responsive:true,maintainAspectRatio:false,
        plugins:{legend:{position:'bottom',labels:{font:{size:11},padding:10,usePointStyle:true,pointStyleWidth:8}},
                 tooltip:{backgroundColor:'#1e3a5f',titleFont:{size:12},bodyFont:{size:11},padding:10,cornerRadius:8}}}});
    }

    // ── 柱状图（优先读F-02实际得分）
    const barCtx = document.getElementById('chart-bar')?.getContext('2d');
    if(barCtx) {
      if(chartBar) chartBar.destroy();
      const tscores = filteredTrainees.map(t => {
        const f02 = records.filter(r=>r.code==='F02'&&['已提交','待审核','已审核','已完成'].includes(r.status)&&(r.traineeId===t.id||r.traineeName===t.name));
        const sc = f02.length>0 ? parseScore(f02[f02.length-1].data?.total||0) : (t.score||0);
        return {name:t.name,score:sc};
      });
      chartBar = new Chart(barCtx,{type:'bar',data:{labels:tscores.map(x=>x.name),
        datasets:[{label:'综合评分',data:tscores.map(x=>x.score),
          backgroundColor:tscores.map(x=>x.score>=90?'#10b981':x.score>=80?'#3b82f6':'#f59e0b'),
          borderRadius:6,borderSkipped:false,barThickness:28}]
      },options:{responsive:true,maintainAspectRatio:false,
        plugins:{legend:{display:false},
                 tooltip:{backgroundColor:'#1e3a5f',titleFont:{size:12},bodyFont:{size:11},padding:10,cornerRadius:8,
                          callbacks:{label:ctx=>ctx.parsed.y+'分'}}},
        scales:{y:{min:0,max:100,ticks:{callback:v=>v+'分',font:{size:11},color:'#6b7280'},grid:{color:'#f1f5f9',drawBorder:false}},
                x:{ticks:{font:{size:11},color:'#6b7280'},grid:{display:false}}}}});
    }
  }).catch(e => {
  });

  // ── 数据加载完成，隐藏骨架屏，显示实际内容
  setTimeout(() => {
    if(skeleton) skeleton.style.display = 'none';
    if(content) content.style.display = '';
  }, 300);

  } catch (error) {
    toast('仪表盘加载失败，请刷新页面', 'error');
    // 出错时也隐藏骨架屏
    const skeleton = document.getElementById('dashboard-skeleton');
    const content = document.getElementById('dashboard-content');
    if(skeleton) skeleton.style.display = 'none';
    if(content) content.style.display = '';
  }
}

// ============================================================
// 带教对象管理
// ============================================================
function renderTrainees() {
  refreshOrgSelectHighlights();
  try {
    DB = loadDataSafe();
    const search = document.getElementById('trainee-search')?.value?.toLowerCase() || '';
    const statusFilter = document.getElementById('trainee-status-filter')?.value || '';
    const orgCenter = document.getElementById('trainee-org-center')?.value || '';
    const orgDept1 = document.getElementById('trainee-org-dept1')?.value || '';
    const orgDept2 = document.getElementById('trainee-org-dept2')?.value || '';

    // 首次渲染时初始化组织架构下拉框
    if(document.getElementById('trainee-org-center')?.options.length <= 1) {
      populateTraineeOrgSelects();
    }

    let list = DB.trainees.filter(t => {
      const matchSearch = !search || t.name.includes(search) || t.mentor.includes(search) || (t.team||'').includes(search) || (t.center||'').includes(search) || (t.dept1||'').includes(search);
      const matchStatus = !statusFilter || t.status === statusFilter;
      const matchCenter = !orgCenter || t.center === orgCenter;
      const matchDept1 = !orgDept1 || t.dept1 === orgDept1;
      const matchDept2 = !orgDept2 || t.dept2 === orgDept2;
      return matchSearch && matchStatus && matchCenter && matchDept1 && matchDept2;
    });

    // BUGFIX: 主管必须能看到 F01 显式指定自己为 supervisor 的跨部门学员
    const _myName = currentUser?.displayName || currentUser?.username || '';
    if (currentUser?.role === 'manager' && _myName) {
      const existingNames = new Set(list.map(t => t.name));
      DB.trainees.forEach(t => {
        if (t.supervisor === _myName && !existingNames.has(t.name)) {
          const matchSearch = !search || t.name.includes(search) || t.mentor.includes(search) || (t.team||'').includes(search) || (t.center||'').includes(search) || (t.dept1||'').includes(search);
          const matchStatus = !statusFilter || t.status === statusFilter;
          if (matchSearch && matchStatus) {
            list.push(t);
            existingNames.add(t.name);
          }
        }
      });
    }

    const tbody = document.getElementById('trainee-table');
    if(list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="11" class="text-center text-gray-500 py-6">暂无数据</td></tr>';
      return;
    }

  tbody.innerHTML = list.map(t => {
    const scoreNum = t.score || 0;
    const scoreColor = scoreNum >= 90 ? '#059669' : scoreNum >= 80 ? '#2563eb' : scoreNum >= 70 ? '#d97706' : '#dc2626';
    const scoreBg = scoreNum >= 90 ? '#ecfdf5' : scoreNum >= 80 ? '#eff6ff' : scoreNum >= 70 ? '#fffbeb' : '#fef2f2';
    const statusStyle = t.status === '在训' ? 'background:#eff6ff;color:#2563eb;' : t.status === '已出师' ? 'background:#ecfdf5;color:#059669;' : 'background:#fef2f2;color:#dc2626;';
    const weekText = t.status === '已出师' ? '已出师' : `第${t.week}周`;

    // 计算30天进度
    let deadlineHtml = '—';
    if(t.status !== '已出师' && t.joinDate) {
      const joinDate = new Date(t.joinDate);
      joinDate.setHours(0,0,0,0);
      const deadline = new Date(joinDate);
      deadline.setDate(deadline.getDate() + 30);
      const today = new Date();
      today.setHours(0,0,0,0);

      const daysRemaining = Math.ceil((deadline - today) / (1000 * 60 * 60 * 24));
      const daysUsed = 30 - daysRemaining;
      const progressPct = Math.min(Math.round(daysUsed / 30 * 100), 100);

      if(daysRemaining < 0) {
        deadlineHtml = `<div style="display:flex;align-items:center;gap:6px;">
          <span style="color:#dc2626;font-weight:600;font-size:12.5px;">超期${Math.abs(daysRemaining)}天</span>
        </div>`;
      } else if(daysRemaining <= 5) {
        deadlineHtml = `<div style="display:flex;align-items:center;gap:6px;">
          <span style="color:#d97706;font-weight:600;font-size:12.5px;">剩${daysRemaining}天</span>
          <div style="flex:1;max-width:64px;height:5px;background:#f3f4f6;border-radius:10px;overflow:hidden;">
            <div style="height:100%;width:${progressPct}%;background:#f59e0b;border-radius:10px;transition:width 0.3s;"></div>
          </div>
        </div>`;
      } else {
        deadlineHtml = `<div style="display:flex;align-items:center;gap:6px;">
          <span style="color:#6b7280;font-size:12.5px;">${daysRemaining}天</span>
          <div style="flex:1;max-width:64px;height:5px;background:#f3f4f6;border-radius:10px;overflow:hidden;">
            <div style="height:100%;width:${progressPct}%;background:#3b82f6;border-radius:10px;transition:width 0.3s;"></div>
          </div>
        </div>`;
      }
    } else if(t.status === '已出师') {
      deadlineHtml = `<span style="display:inline-flex;align-items:center;gap:4px;color:#059669;font-size:12.5px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:14px;height:14px;" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>已出师</span>`;
    }

    return `<tr>
      <td style="white-space:nowrap;">
        <div style="display:flex;align-items:center;gap:10px;cursor:pointer;" onclick="showTraineeDetail('${escJsAttr(t.id)}')">
          <div style="width:32px;height:32px;border-radius:8px;background:#eff6ff;color:#2563eb;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;flex-shrink:0;">${escHtml(t.name[0])}</div>
          <span style="font-weight:500;font-size:13.5px;color:#1e3a5f;">${escHtml(t.name)}</span>
        </div>
      </td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(t.team || '—')}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(t.center || '—')}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(t.dept1 || '—')}</td>
      <td style="font-size:12.5px;color:#374151;font-weight:500;white-space:nowrap;">${escHtml(t.mentor)}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${escHtml(t.joinDate || '—')}</td>
      <td style="white-space:nowrap;">${deadlineHtml}</td>
      <td style="font-size:12.5px;color:#6b7280;white-space:nowrap;">${weekText}</td>
      <td style="white-space:nowrap;"><span style="display:inline-flex;align-items:center;font-size:12px;font-weight:600;padding:2px 8px;border-radius:6px;background:${scoreBg};color:${scoreColor};">${scoreNum}分</span></td>
      <td style="white-space:nowrap;"><span style="display:inline-flex;align-items:center;font-size:12px;padding:2px 8px;border-radius:6px;${statusStyle}">${escHtml(t.status || '—')}</span></td>
      <td style="text-align:center;white-space:nowrap;">
        <div style="display:inline-flex;align-items:center;gap:4px;">
          <button class="btn btn-sm btn-edit" onclick="openTraineeModal('${escJsAttr(t.id)}')">编辑</button>
          <button class="btn btn-sm btn-delete" onclick="if(confirm('确认删除该学员？'))deleteTrainee('${escJsAttr(t.id)}')">删除</button>
        </div>
      </td>
    </tr>`;
  }).join('');
  } catch (error) {
    toast('带教对象列表加载失败', 'error');
  }
}

function showTraineeDetail(id) {
  DB = loadData();
  const t = DB.trainees.find(x => x.id===id);
  if(!t) return;
  document.getElementById('trainee-detail-section').classList.remove('hidden');
  document.getElementById('detail-trainee-name').textContent = `${t.name} 的表单记录`;
  const recs = DB.records.filter(r => r.traineeId===id);
  const tbody = document.getElementById('trainee-form-records');
  if(recs.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="text-center text-gray-500 py-4">暂无表单记录</td></tr>';
    return;
  }
  tbody.innerHTML = recs.map(r => {
    const badgeMap = {'已提交':'badge-blue','待审核':'badge-yellow','已审核':'badge-green','已驳回':'badge-red','已换师傅':'badge-blue','逾期':'badge-red','未提交':'badge-gray'};
    return `<tr>
      <td class="font-mono text-xs">${escHtml(r.code)}</td>
      <td>${escHtml(r.name)}</td>
      <td>${escHtml(r.submitTime || '—')}</td>
      <td><span class="badge ${badgeMap[r.status]||'badge-gray'}">${escHtml(r.status)}</span></td>
      <td><button class="btn btn-sm btn-secondary" onclick="openFormModal('${escJsAttr(r.code)}')">填写/查看</button></td>
    </tr>`;
  }).join('');
}

function closeTraineeDetail() {
  document.getElementById('trainee-detail-section').classList.add('hidden');
}

function initTModalOrgSelects() {
  const centerSel = document.getElementById('t-center');
  const dept1Sel = document.getElementById('t-dept1');
  const dept2Sel = document.getElementById('t-dept2');
  const posSel = document.getElementById('t-position');
  const lvlSel = document.getElementById('t-level');
  if(!centerSel) return;
  centerSel.innerHTML = '<option value="">请选择</option>';
  dept1Sel.innerHTML = '<option value="">请选择</option>';
  dept2Sel.innerHTML = '<option value="">请选择</option>';
  posSel.innerHTML = '<option value="">请选择</option>';
  ORG_STRUCTURE.positions.forEach(p => { posSel.innerHTML += `<option value="${p}">${p}</option>`; });
  lvlSel.innerHTML = '<option value="">请选择</option>';
  ORG_STRUCTURE.levels.forEach(l => { lvlSel.innerHTML += `<option value="${l}">${l}</option>`; });
  // 初始化分中心下拉框
  centerSel.innerHTML = '<option value="">请选择</option>' + ORG_STRUCTURE.centers.map(c => `<option value="${c}">${c}</option>`).join('');
}

function onTModalCenterChange(curCenter) { onCenterChange('t-center','t-dept1','t-dept2','请选择','请选择',curCenter); }
function onTModalDept1Change(curDept1) { onDept1Change('t-dept1','t-dept2','请选择',curDept1); }

function openTraineeModal(id) {
  const modal = document.getElementById('modal-trainee');
  document.getElementById('t-edit-id').value = id || '';
  // 初始化组织架构下拉框
  initTModalOrgSelects();
  if(id) {
    DB = loadData();
    const t = DB.trainees.find(x => x.id===id);
    if(t) {
      document.getElementById('t-name').value = t.name;
      document.getElementById('t-team').value = t.team;
      document.getElementById('t-mentor').value = t.mentor;
      document.getElementById('t-supervisor').value = t.supervisor || '';
      document.getElementById('t-joindate').value = t.joinDate || '';
      document.getElementById('t-score').value = t.score;
      document.getElementById('t-status').value = t.status;
      // 回填组织架构
      document.getElementById('t-center').value = t.center || '';
      onTModalCenterChange(t.center || '');
      document.getElementById('t-dept1').value = t.dept1 || '';
      onTModalDept1Change(t.dept1 || '');
      document.getElementById('t-dept2').value = t.dept2 || '';
      document.getElementById('t-position').value = t.position || '';
      document.getElementById('t-level').value = t.level || '';
      document.getElementById('trainee-modal-title').textContent = '编辑学员';
    }
  } else {
    ['t-name','t-team','t-mentor','t-supervisor','t-joindate'].forEach(id => document.getElementById(id).value='');
    document.getElementById('t-score').value = '';
    document.getElementById('t-status').value = '在训';
    ['t-center','t-dept1','t-dept2','t-position','t-level'].forEach(id => document.getElementById(id).value='');
    document.getElementById('trainee-modal-title').textContent = '新增学员';
  }
  modal.classList.remove('hidden');
}

async function saveTrainee() {
  if (_submitLock) return;
  _submitLock = true;
  try {
    const name = document.getElementById('t-name').value.trim();
    if(!name) { toast('请填写姓名', 'error'); return; }
    DB = loadData();
    const editId = document.getElementById('t-edit-id').value;
    const trainee = {
    id: editId || 't'+Date.now(),
    name, team: document.getElementById('t-team').value.trim(),
    mentor: document.getElementById('t-mentor').value.trim(),
    supervisor: document.getElementById('t-supervisor').value.trim(),
    joinDate: document.getElementById('t-joindate').value,
    score: parseInt(document.getElementById('t-score').value)||0,
    status: document.getElementById('t-status').value,
    center: document.getElementById('t-center').value,
    dept1: document.getElementById('t-dept1').value,
    dept2: document.getElementById('t-dept2').value,
    position: document.getElementById('t-position').value,
    level: document.getElementById('t-level').value,
    };
    if(editId) {
    const idx = DB.trainees.findIndex(t => t.id===editId);
      if(idx>=0) DB.trainees[idx] = {...DB.trainees[idx], ...trainee};
    } else {
      trainee.week = 1;
      DB.trainees.push(trainee);
    }
    // 直接调用 API 同步学员数据
    if(window.apiAdapter && window.apiAdapter.isAvailable) {
      try {
        const snakeTrainee = objectCamelToSnake(trainee);
        if(editId) {
          await fetch(API_BASE + '/api/trainees/' + editId, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
            body: JSON.stringify(snakeTrainee),
          });
        } else {
          await fetch(API_BASE + '/api/trainees', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
            body: JSON.stringify(snakeTrainee),
          });
        }
      } catch(e) { console.error('[saveTrainee] API同步失败:', e); }
    }
    if(!persistDB(DB)) return;
    // 刷新用户数据（确保 ensureTraineeUser 自动创建的账号立即可见）
    if(window.apiAdapter && window.apiAdapter.isAvailable) {
      await syncFromApi().catch(() => {});
    }
    closeModal('modal-trainee');
    renderTrainees();
    toast(editId ? '学员信息已更新' : '学员已新增');
  } finally {
    _submitLock = false;
  }
}

async function deleteTrainee(id) {
  if(!confirm('确认删除该学员？')) return;
  // 直接调用 API 删除学员
  if(window.apiAdapter && window.apiAdapter.isAvailable) {
    try {
      await fetch(API_BASE + '/api/trainees/' + id, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
      });
    } catch(e) { console.error('[deleteTrainee] API删除失败:', e); }
  }
  DB = loadData();
  DB.trainees = DB.trainees.filter(t => t.id!==id);
  DB.records = DB.records.filter(r => r.traineeId!==id);
  if(!persistDB(DB)) return;
  renderTrainees();
  toast('已删除');
}

async function deleteRecord(id, code, traineeName) {
  if(!confirm(`确认删除表单「${code}」（${traineeName}）？此操作不可撤销。`)) return;
  if(window.apiAdapter && window.apiAdapter.isAvailable) {
    try {
      const resp = await fetch(API_BASE + '/api/records/' + id, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
      });
      if(!resp.ok) { const d = await resp.json(); toast(d.error || '删除失败', 'error'); return; }
    } catch(e) { console.error('[deleteRecord] API删除失败:', e); toast('网络错误', 'error'); return; }
  }
  DB = loadData();
  DB.records = DB.records.filter(r => r.id !== id);
  if(!persistDB(DB)) return;
  renderFormList();
  toast('已删除');
}

// ── 更换师傅 ──
function openTransferDialog(f01Id, traineeName, currentMaster) {
  // 获取所有 master 角色用户
  const masters = DB.users.filter(u => u.role === 'master' && u.name !== currentMaster);
  if(masters.length === 0) { toast('系统中没有其他师傅可选', 'error'); return; }

  const supervisors = DB.users.filter(u => u.role === 'manager');
  const supOptions = supervisors.map(s => `<option value="${escHtml(s.name)}">${escHtml(s.name)} (${escHtml(s.center||'')})</option>`).join('');

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;';
  overlay.innerHTML = `
    <div style="background:#fff;border-radius:16px;padding:28px;max-width:460px;width:90%;box-shadow:0 20px 60px rgba(0,0,0,0.3);">
      <h3 style="font-size:18px;font-weight:700;color:#1f2937;margin-bottom:6px;">更换带教师傅</h3>
      <p style="font-size:13px;color:#6b7280;margin-bottom:20px;">学员：<strong>${escHtml(traineeName)}</strong> 当前师傅：<strong>${escHtml(currentMaster)}</strong></p>

      <div style="margin-bottom:14px;">
        <label style="font-size:13px;font-weight:600;color:#374151;display:block;margin-bottom:4px;">新师傅 *</label>
        <select id="transfer-new-master" class="form-input" style="width:100%;">
          ${masters.map(m => `<option value="${escHtml(m.name)}">${escHtml(m.name)} (${escHtml(m.center||'')})</option>`).join('')}
        </select>
      </div>

      <div style="margin-bottom:14px;">
        <label style="font-size:13px;font-weight:600;color:#374151;display:block;margin-bottom:4px;">新主管（可选，留空则不变更）</label>
        <select id="transfer-new-supervisor" class="form-input" style="width:100%;">
          <option value="">-- 不变更 --</option>
          ${supOptions}
        </select>
      </div>

      <div style="margin-bottom:14px;">
        <label style="font-size:13px;font-weight:600;color:#374151;display:block;margin-bottom:4px;">更换原因</label>
        <textarea id="transfer-reason" class="form-input" rows="2" style="width:100%;" placeholder="请填写更换原因"></textarea>
      </div>

      <div style="margin-bottom:20px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 14px;">
        <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;font-size:13px;color:#92400e;">
          <input type="checkbox" id="transfer-require-resign" style="margin-top:2px;">
          <span>需要新师傅重新签署带教协议（签署前锁定后续表单）</span>
        </label>
      </div>

      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button onclick="this.closest('.modal-overlay').remove()" style="padding:8px 20px;border-radius:8px;font-size:13px;background:#f3f4f6;color:#374151;border:1px solid #e5e7eb;cursor:pointer;">取消</button>
        <button onclick="doTransfer('${f01Id}')" style="padding:8px 20px;border-radius:8px;font-size:13px;background:#2563eb;color:#fff;border:none;cursor:pointer;font-weight:600;">确认更换</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if(e.target === overlay) overlay.remove(); });
}

async function doTransfer(f01Id) {
  const newMaster = document.getElementById('transfer-new-master')?.value;
  const newSupervisor = document.getElementById('transfer-new-supervisor')?.value;
  const reason = document.getElementById('transfer-reason')?.value;
  const requireResign = document.getElementById('transfer-require-resign')?.checked;

  if(!newMaster) { toast('请选择新师傅', 'error'); return; }

  try {
    const resp = await fetch(API_BASE + '/api/records/' + f01Id + '/transfer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + window.apiAdapter._token },
      body: JSON.stringify({ newMaster, newSupervisor: newSupervisor || undefined, requireResign, reason }),
    });
    const data = await resp.json();
    if(!resp.ok) { toast(data.error || '操作失败', 'error'); return; }

    // 关闭弹窗
    document.querySelector('.modal-overlay')?.remove();

    // 刷新本地数据
    if(window.apiAdapter && window.apiAdapter.isAvailable) {
      await syncFromApi();
    }
    renderFormList();

    const msg = data.newF01Id
      ? `已更换师傅：${data.oldMaster} → ${data.newMaster}，新协议已创建，等待新师傅签署`
      : `已更换师傅：${data.oldMaster} → ${data.newMaster}，带教进度已保留`;
    toast(msg, 'success');
  } catch(e) {
    console.error('[doTransfer]', e);
    toast('网络错误', 'error');
  }
}

// ============================================================
// 表单中心
// ============================================================
let _formListPage = 1;
function renderFormList(page) {
  if(page) _formListPage = page;
  page = _formListPage;
  refreshOrgSelectHighlights();
  const PAGE_SIZE = 20;
  DB = loadDataSafe();
  const typeFilter  = document.getElementById('fl-type').value;
  const traineeFilter = document.getElementById('fl-trainee').value;
  const statusFilter  = document.getElementById('fl-status').value;
  const flCenter = document.getElementById('fl-org-center')?.value || '';
  const flDept1 = document.getElementById('fl-org-dept1')?.value || '';
  const flDept2 = document.getElementById('fl-org-dept2')?.value || '';

  // 首次渲染时初始化组织架构下拉框
  if(document.getElementById('fl-org-center')?.options.length <= 1) {
    populateFlOrgSelects();
  }

  // 填充学员下拉（首次）
  const traineeSelect = document.getElementById('fl-trainee');
  if(traineeSelect.options.length <= 1) {
    DB.trainees.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.name;
      traineeSelect.appendChild(opt);
    });
  }

  const isAdmin = currentUser && currentUser.role === 'admin';
  const isManager = currentUser && (currentUser.role === 'manager' || currentUser.role === 'trainer');

  // 判断当前模式
  const isReviewMode = formListMode === 'review';
  const isMineMode = formListMode === 'mine';
  const isAllMode = formListMode === 'all';
  const canViewAll = isAllMode || getDataScope() === 'all' || getDataScope() === 'department';
  const canViewForms = getCanViewForms();

  // 审核模式：自动筛选待审核且当前用户有审核权限的表单
  let list = DB.records.filter(r => {
    // 审核模式：与 updatePendingBadge 使用相同的筛选逻辑
    if(isReviewMode) {
      // API 已按权限返回数据；前端只判断“我是否当前可审核”。
      // 不再按当前中心/部门二次过滤，否则跨中心但显式分配给自己的 F01/F02/F10 会被隐藏。
      if(!canCurrentUserReviewRecord(r)) return false;
      const matchType    = !typeFilter    || r.code === typeFilter;
      const matchTrainee = !traineeFilter || r.traineeId === traineeFilter;
      return matchType && matchTrainee;
    }

    // 按表单类型过滤
    if(canViewForms.length > 0 && !canViewForms.includes(r.code)) return false;

    // 按数据范围过滤（仅 admin 的 all 模式跳过此过滤）
    if(!(isAllMode && getDataScope() === 'all')) {
      const scope = getDataScope();
      const myName = currentUser?.displayName || currentUser?.name || '';
      if(scope === 'self') {
        if (currentUser?.role === 'master') {
          // master: 自己提交的 + 自己带教学员的
          const trainee = DB.trainees.find(t => t.name === r.traineeName);
          if(r.submitterName !== myName && (!trainee || trainee.mentor !== myName)) return false;
        } else if (currentUser?.role === 'trainee') {
          // trainee: 自己提交的 + 自己是学员的
          if(r.traineeName !== myName && r.submitterName !== myName) return false;
        } else if (currentUser?.role === 'candidate') {
          // candidate: 仅自己提交的
          if(r.submitterName !== myName) return false;
        } else {
          // 其他（理论上 self 角色只有以上三种）
          if(r.traineeName !== myName && r.submitterName !== myName) return false;
        }
      } else if(scope === 'center') {
        const myCenter = currentUser?.orgCenter || '';
        if (!myCenter) return false;
        // 已完成/已审核的记录不限制中心（培训专员需审核跨中心表单）
        if(!['已完成','已审核','已驳回'].includes(r.status)) {
          if(r.submitterCenter && r.submitterCenter !== myCenter) return false;
        }
      } else if(scope === 'department') {
        const myCenter = currentUser?.orgCenter || '';
        const myDept1 = currentUser?.orgDept1 || '';
        if (!myCenter || !myDept1) return false;
        // 已完成/已审核的记录：按中心+部门过滤
        // BUGFIX: 主管的 supervisor-linked 学员的记录不按 dept1 过滤
        if(['已完成','已审核','已驳回'].includes(r.status)) {
          if(r.submitterCenter && r.submitterCenter !== myCenter) return false;
          if(r.submitterDept1 && r.submitterDept1 !== myDept1) {
            // 检查是否是 supervisor-linked 学员的记录
            const _t = DB.trainees.find(t => t.name === r.traineeName);
            if(!(_t && _t.supervisor === myName)) return false;
          }
        } else {
          // 进行中的记录：如果已流转到下一步且我不是当前审批人，隐藏
          // BUGFIX: 主管的 supervisor-linked 学员的记录不按 dept1 过滤
          if(r.submitterCenter || r.submitterDept1) {
            if(r.submitterCenter !== myCenter || r.submitterDept1 !== myDept1) {
              const _t2 = DB.trainees.find(t => t.name === r.traineeName);
              if(!(_t2 && _t2.supervisor === myName)) return false;
            }
          }
          // 主管已提交到 reviewer 步骤的记录，隐藏（不需要再看）
          if(r.wfStep && r.wfStep !== 'completed' && r.submitterName === myName) {
            const wf = typeof getWorkflowConfig === 'function' ? getWorkflowConfig(r.code) : null;
            if(wf) {
              const step = wf.steps?.find(s => s.id === r.wfStep);
              if(step && step.role !== currentUser?.role) return false;
            }
          }
        }
      }
    }

    const matchType    = !typeFilter    || r.code === typeFilter;
    const matchTrainee = !traineeFilter || r.traineeId === traineeFilter;
    const matchStatus  = !statusFilter  || r.status === statusFilter;
    const matchCenter  = !flCenter || r.submitterCenter === flCenter;
    const matchDept1   = !flDept1  || r.submitterDept1 === flDept1;
    const matchDept2   = !flDept2  || r.submitterDept2 === flDept2;
    return matchType && matchTrainee && matchStatus && matchCenter && matchDept1 && matchDept2;
  });

  // 审核看板：按表单类型统计待审核数量（含工作流待审批）
  const reviewDash = document.getElementById('review-dashboard');
  if(isReviewMode && reviewDash) {
    const pendingByCode = {};
    // 与 updatePendingBadge 使用相同的筛选逻辑，确保计数一致
    DB.records.filter(r => canCurrentUserReviewRecord(r)).forEach(r => {
      pendingByCode[r.code] = (pendingByCode[r.code] || 0) + 1;
    });
    const totalPending = Object.values(pendingByCode).reduce((a,b)=>a+b, 0);
    const codeLabels = {F01:'协议',F02:'考核',F03:'评估',F04:'话术',F05:'复盘',F06:'心得',F07:'录音',F08:'评分卡',F09:'徒评师',F10:'主评师',F11:'认证',F12:'激励',F13:'报告',F14:'台账'};
    if(totalPending > 0) {
      reviewDash.innerHTML = `
      <div style="background:linear-gradient(135deg,#eff6ff,#f0f9ff);border:1px solid #bfdbfe;border-radius:12px;padding:16px 20px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
          <div style="display:flex;align-items:center;gap:10px;">
            <div style="width:36px;height:36px;border-radius:10px;background:#2563eb;display:flex;align-items:center;justify-content:center;">
              <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" style="width:18px;height:18px;" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>
            </div>
            <div>
              <div style="font-size:15px;font-weight:600;color:#1e3a5f;">待我审核</div>
              <div style="font-size:12px;color:#6b7280;">共 ${totalPending} 条表单等待您的审核（全部门统计）</div>
            </div>
          </div>
          <div style="font-size:28px;font-weight:700;color:#2563eb;">${totalPending}</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${Object.entries(pendingByCode).map(([code, count]) => `
            <div onclick="document.getElementById('fl-type').value='${code}';renderFormList();" style="cursor:pointer;display:inline-flex;align-items:center;gap:4px;background:#fff;border:1px solid #dbeafe;border-radius:8px;padding:5px 10px;font-size:12px;color:#1e40af;transition:all 0.15s;" onmouseover="this.style.borderColor='#93c5fd';this.style.boxShadow='0 2px 8px rgba(37,99,235,0.1)'" onmouseout="this.style.borderColor='#dbeafe';this.style.boxShadow='none'">
              <span style="font-weight:600;">${escHtml(code)}</span>
              <span style="color:#6b7280;">${escHtml(codeLabels[code]||code)}</span>
              <span style="background:#2563eb;color:#fff;font-size:10px;min-width:18px;height:18px;border-radius:9px;display:inline-flex;align-items:center;justify-content:center;padding:0 5px;font-weight:600;">${count}</span>
            </div>
          `).join('')}
        </div>
      </div>`;
      reviewDash.classList.remove('hidden');
    } else {
      reviewDash.innerHTML = `
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:16px 20px;text-align:center;">
        <div style="font-size:14px;color:#059669;font-weight:500;">暂无待审核表单</div>
        <div style="font-size:12px;color:#6b7280;margin-top:2px;">所有表单已审核完毕</div>
      </div>`;
      reviewDash.classList.remove('hidden');
    }
  } else if(reviewDash) {
    reviewDash.classList.add('hidden');
    reviewDash.innerHTML = '';
  }

  const tbody = document.getElementById('form-list-table');
  if(list.length===0) {
    const emptyMsg = isReviewMode ? '暂无待审核表单' : isMineMode ? '暂无表单记录' : '暂无符合条件的记录';
    const emptyHint = isReviewMode ? '所有表单已审核完毕' : isMineMode ? '请从左侧菜单选择表单进行填写' : '尝试调整筛选条件';
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:48px 16px;">
      <div style="color:#9ca3af;font-size:14px;margin-bottom:4px;">${emptyMsg}</div>
      <div style="color:#d1d5db;font-size:12px;">${emptyHint}</div>
    </td></tr>`;
    return;
  }
  const badgeMap = {'已提交':'badge-blue','待审核':'badge-yellow','已审核':'badge-green','已驳回':'badge-red','已换师傅':'badge-blue','逾期':'badge-red','未提交':'badge-gray'};
  const auditDays = safeNum(localStorage.getItem('zf_audit_alert_days'), 3);

  // 判断批量操作可见性
  const hasPending = list.some(r => r.status === '待审核' && canReviewCode(r.code));
  const hasRejected = list.some(r => r.status === '已驳回' && r.submitterName === currentUser?.displayName);
  const batchToolbar = document.getElementById('batch-toolbar');
  if (batchToolbar) {
    batchToolbar.classList.toggle('hidden', !hasPending && !hasRejected);
    // 动态显示/隐藏按钮
    const btns = batchToolbar.querySelectorAll('button');
    const btnApprove = batchToolbar.querySelector('[data-action="approve"]');
    const btnReject = batchToolbar.querySelector('[data-action="reject"]');
    if (btnApprove) btnApprove.classList.toggle('hidden', !hasPending);
    if (btnReject) btnReject.classList.toggle('hidden', !hasRejected);
  }

  // 分页切片
  const filtered = list;
  const totalPages = Math.ceil(filtered.length/PAGE_SIZE);
  const paged = filtered.slice((page-1)*PAGE_SIZE, page*PAGE_SIZE);

  tbody.innerHTML = paged.map(r => {
    const isTerminalRecord = r.wfStep === 'completed' || ['已完成','已审核'].includes(r.status);
    const canCorrect = (isAdmin && isTerminalRecord) ||
                       (!isAdmin && !isManager && currentUser &&
                        r.traineeName === currentUser.displayName &&
                        ['已提交','待审核','已驳回'].includes(r.status));
    // 逾期审核标签
    let overdueTag = '';
    if (r.status === '待审核' && r.submitTime) {
      const days = Math.floor((Date.now() - new Date(r.submitTime).getTime()) / 86400000);
      if (days > auditDays) {
        const tagColor = days > 5 ? '#dc2626' : '#d97706';
        const tagBg = days > 5 ? '#fef2f2' : '#fffbeb';
        overdueTag = `<span style="font-size:11px;color:${tagColor};background:${tagBg};padding:1px 6px;border-radius:4px;margin-left:6px;">逾期${days}天</span>`;
      }
    }
    // 复选框可见性
    let showCheck = false;
    const canWorkflowReview = !!(r.wfStep && r.wfStep !== 'completed' && canUserApproveStep(r.code, r.wfStep, r));
    const canDirectReview = r.status === '待审核' && (canReviewCode(r.code) || canWorkflowReview);
    if (canDirectReview) showCheck = true;
    if (r.status === '已驳回' && r.submitterName === currentUser?.displayName) showCheck = true;

    // 状态样式
    const statusStyles = {
      '已提交': 'background:#eff6ff;color:#2563eb;',
      '待审核': 'background:#fffbeb;color:#d97706;',
      '待师傅审批': 'background:#fffbeb;color:#d97706;',
      '待主管审批': 'background:#fffbeb;color:#d97706;',
      '待师傅评分': 'background:#fffbeb;color:#d97706;',
      '待徒弟自评': 'background:#ecfdf5;color:#059669;',
      '待主管评分': 'background:#fff7ed;color:#ea580c;',
      '待专员汇总': 'background:#faf5ff;color:#9333ea;',
      '已审核': 'background:#ecfdf5;color:#059669;',
      '已完成': 'background:#ecfdf5;color:#059669;',
      '已驳回': 'background:#fef2f2;color:#dc2626;',
      '已换师傅': 'background:#eff6ff;color:#2563eb;',
      '逾期':   'background:#fef2f2;color:#dc2626;',
      '未提交': 'background:#f9fafb;color:#9ca3af;',
    };
    const stStyle = statusStyles[r.status] || 'background:#f9fafb;color:#9ca3af;';

    return `<tr>
      <td style="text-align:center;">${showCheck ? `<input type="checkbox" class="form-check" data-id="${r.id}" onchange="updateBatchCount()" style="width:14px;height:14px;accent-color:#2563eb;" />` : ''}</td>
      <td>
        <span style="font-family:monospace;font-size:12px;color:#6b7280;background:#f3f4f6;padding:2px 6px;border-radius:4px;">${escHtml(r.code)}</span>
      </td>
      <td>
        <div style="font-size:13.5px;color:#1f2937;font-weight:500;">${escHtml(r.name)}</div>
      </td>
      <td>
        <div style="font-size:13px;color:#374151;">${escHtml(r.submitterName || r.traineeName || '—')}</div>
      </td>
      <td style="font-size:12px;color:#9ca3af;">${r.submitterCenter && r.submitterDept1 ? escHtml(r.submitterCenter + ' · ' + r.submitterDept1) : '—'}</td>
      <td style="font-size:12.5px;color:#6b7280;">${escHtml(r.submitTime || '—')}</td>
      <td>
        <span style="display:inline-flex;align-items:center;font-size:12px;padding:2px 8px;border-radius:6px;${stStyle}">${escHtml(r.status)}</span>
        ${overdueTag}
        ${r.status==='待审核' && r.reviewer ? `<span style="font-size:11px;color:#9ca3af;margin-left:6px;" title="分配给：${escHtml(r.reviewer)}">→ ${escHtml(r.reviewer.slice(0,6))}</span>` : ''}
      </td>
      <td style="text-align:center;">
        <div style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:center;">
          ${r.status!=='未提交' ? `<button class="btn btn-sm" style="background:#f3f4f6;color:#374151;border:1px solid #e5e7eb;padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" onclick="viewRecord('${escJsAttr(r.id)}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px;" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>查看</button>` : ''}
          ${canCorrect ? `<button class="btn btn-sm" style="background:#fffbeb;color:#d97706;border:1px solid #fde68a;padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" onclick="correctRecord('${escJsAttr(r.id)}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px;" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>更正</button>` : ''}
          ${canDirectReview ? `<button class="btn btn-sm" style="background:#059669;color:#fff;padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" onclick="approveRecord('${escJsAttr(r.id)}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:13px;height:13px;" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>通过</button><button class="btn btn-sm" style="background:#dc2626;color:#fff;padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" onclick="rejectRecord('${escJsAttr(r.id)}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:13px;height:13px;" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>驳回</button>` : ''}
          ${(r.status === '待师傅审批' || r.status === '待主管审批') && r.code === 'F01' ? `<button class="btn btn-sm" style="background:#059669;color:#fff;padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" onclick="openF01ReviewRecord('${escJsAttr(r.id)}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:13px;height:13px;" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>去审批</button>` : ''}
          ${r.code === 'F02' && r.status !== '已完成' && r.status !== '已审核' && r.status !== '已驳回' && typeof F02_STEPS !== 'undefined' && F02_STEPS[r.wfStep]?.role === currentUser?.role ? `<button class="btn btn-sm" style="background:#059669;color:#fff;padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" onclick="openFormModal('F02')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:13px;height:13px;" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>去评分</button>` : ''}
          ${isAdmin && r.code === 'F01' && (r.status === '已完成' || r.status === '已审核' || r.status === '已换师傅') ? `<button class="btn btn-sm" style="background:#eff6ff;color:#2563eb;border:1px solid #bfdbfe;padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" onclick="openTransferDialog('${escJsAttr(r.id)}','${escJsAttr(r.traineeName)}','${escJsAttr(r.mentorName||'')}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px;" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></svg>换师傅</button>` : ''}
          ${isAdmin ? `<button class="btn btn-sm" style="background:#fef2f2;color:#dc2626;border:1px solid #fecaca;padding:4px 10px;font-size:12px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;" onclick="deleteRecord('${escJsAttr(r.id)}','${escJsAttr(r.code)}','${escJsAttr(r.traineeName)}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px;" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>删除</button>` : ''}
        </div>
      </td>
    </tr>`;
  }).join('');

  updateBatchCount();

  // 分页控件
  if(totalPages > 1) {
    tbody.innerHTML += `
    <tr><td colspan="8" style="text-align:center;padding:14px 16px;border-top:1px solid #f1f5f9;">
      <div style="display:inline-flex;align-items:center;gap:12px;">
        ${page>1?`<button class="btn btn-sm" style="background:#f3f4f6;color:#374151;border:1px solid #e5e7eb;padding:5px 14px;font-size:12px;border-radius:6px;cursor:pointer;" onclick="renderFormList(${page-1})">上一页</button>`:''}
        <span style="font-size:12.5px;color:#6b7280;">第 <strong style="color:#1f2937;">${page}</strong> / ${totalPages} 页 · 共 ${filtered.length} 条</span>
        ${page<totalPages?`<button class="btn btn-sm" style="background:#f3f4f6;color:#374151;border:1px solid #e5e7eb;padding:5px 14px;font-size:12px;border-radius:6px;cursor:pointer;" onclick="renderFormList(${page+1})">下一页</button>`:''}
      </div>
    </td></tr>`;
  }
}

function openF01ReviewRecord(id) {
  DB = loadData();
  const rec = DB.records.find(r => r.id === id && r.code === 'F01');
  if(!rec) { toast('记录不存在', 'error'); return; }
  if(!canUserApproveStep('F01', rec.wfStep || 'manager', rec) && rec.reviewer !== (currentUser?.displayName || currentUser?.name || '')) {
    toast('您不是当前审批人', 'error');
    return;
  }
  currentEditingRecord = rec;
  loadF01ForReview(rec);
  const modal = document.getElementById('modal-F01');
  if(modal) modal.classList.remove('hidden');
}

function toggleAllCheck(el) {
  document.querySelectorAll('.form-check').forEach(c => c.checked = el.checked);
}

function approveRecord(id) {
  document.getElementById('review-action-type').value = 'approve';
  document.getElementById('review-record-id').value = id;
  document.getElementById('review-action-title').textContent = '审核通过';
  document.getElementById('review-comment-input').value = '';
  document.getElementById('review-comment-required').classList.add('hidden');
  document.getElementById('review-comment-hint').classList.add('hidden');
  const btn = document.getElementById('review-confirm-btn');
  btn.textContent = '确认通过';
  btn.className = 'btn bg-green-600 text-white hover:bg-green-700';
  openModal('modal-review-action');
}

function rejectRecord(id) {
  document.getElementById('review-action-type').value = 'reject';
  document.getElementById('review-record-id').value = id;
  document.getElementById('review-action-title').textContent = '审核驳回';
  document.getElementById('review-comment-input').value = '';
  document.getElementById('review-comment-required').classList.remove('hidden');
  document.getElementById('review-comment-hint').classList.remove('hidden');
  const btn = document.getElementById('review-confirm-btn');
  btn.textContent = '确认驳回';
  btn.className = 'btn bg-red-600 text-white hover:bg-red-700';
  openModal('modal-review-action');
}

async function submitReview() {
  if (_submitLock) return;
  if (!currentUser) { toast('请先登录', 'error'); return; }
  _submitLock = true;
  try {
  const action = document.getElementById('review-action-type').value;
  const id = document.getElementById('review-record-id').value;
  const comment = document.getElementById('review-comment-input').value.trim();

  if (action === 'reject' && !comment) {
    toast('驳回时必须填写审核意见', 'error');
    return;
  }

  DB = loadData();
  const rec = DB.records.find(r => r.id === id);
  if (!rec) { toast('记录不存在', 'error'); return; }

  const wf = getWorkflowConfig(rec.code);
  const useWorkflow = wf && rec.wfStep && rec.wfStep !== 'completed';

  if (useWorkflow) {
    // 使用工作流引擎处理多级审批
    if (!canUserApproveStep(rec.code, rec.wfStep, rec)) {
      const step = getWorkflowStep(rec.code, rec.wfStep);
      toast(`当前步骤「${step?.label || ''}」需要 ${getRoleLabel(step?.role)} 审核`, 'error');
      return;
    }
    advanceWorkflow(rec, comment, action);
    await pushWorkflowToServer(rec, action);
    persistDB(DB); await waitForSync(5000);
    closeModal('modal-review-action');
    renderFormList();
    if (action === 'approve') {
      toast('已审核通过');
    } else {
      toast('已驳回', 'info');
    }
    // 刷新进度追踪和数据看板
    try {
      if(!document.getElementById('view-progress')?.classList.contains('hidden')) { renderProgressView(); renderGantt(); }
      if(!document.getElementById('view-dashboard')?.classList.contains('hidden')) renderDashboard();
    } catch(_e) { /* localStorage is optional */ }
  } else {
    // 通用单级审核
    // 安全：验证当前用户有审核此表单的权限
    if (!canReviewCode(rec.code)) {
      toast('您没有审核此表单的权限', 'error'); return;
    }
    const now = fmtNow();
    rec.reviewer = currentUser.displayName;
    rec.reviewTime = now;
    rec.reviewComment = comment;
    rec.reviewLogs = rec.reviewLogs || [];
    rec.reviewLogs.unshift({
      action: action,
      reviewer: currentUser.displayName,
      reviewTime: now,
      comment: comment,
    });

    if (action === 'approve') {
      rec.status = '已审核';
      if(!persistDB(DB)) return;
      if (rec.sessionId) unlockSessionForms(rec.sessionId, rec.code);
      closeModal('modal-review-action');
      renderFormList();
      toast('已审核通过');
      if(rec.traineeName) {
        checkAndAutoGraduate(rec.traineeName, rec.sessionId);
      }
      // 刷新进度追踪和数据看板
      try {
        if(!document.getElementById('view-progress')?.classList.contains('hidden')) { renderProgressView(); renderGantt(); }
        if(!document.getElementById('view-dashboard')?.classList.contains('hidden')) renderDashboard();
      } catch(_e) { /* localStorage is optional */ }
    } else {
      rec.status = '已驳回';
      if(!persistDB(DB)) return;
      closeModal('modal-review-action');
      renderFormList();
      toast('已驳回', 'info');
      // 刷新进度追踪和数据看板
      try {
        if(!document.getElementById('view-progress')?.classList.contains('hidden')) { renderProgressView(); renderGantt(); }
        if(!document.getElementById('view-dashboard')?.classList.contains('hidden')) renderDashboard();
      } catch(_e) { /* localStorage is optional */ }
    }
  }
  } catch (e) {
    console.error('[submitReview] workflow sync failed:', e);
    _dataCache = null;
    DB = loadData();
    renderFormList();
    toast('审批结果未能同步到服务器，请重试', 'error');
  } finally {
    _submitLock = false;
  }
}

// ── 批量操作（增量优化 T02）────────────────────────────────
const BATCH_REVIEW_MAX = 20;

function getSelectedRecordIds() {
  return Array.from(document.querySelectorAll('.form-check:checked')).map(c => c.dataset.id).filter(Boolean);
}

function updateBatchCount() {
  const count = getSelectedRecordIds().length;
  const el = document.getElementById('batch-count');
  if (el) el.textContent = count;
}

async function batchReview(action) {
  if (!currentUser) { toast('请先登录', 'error'); return; }
  const ids = getSelectedRecordIds();
  if (ids.length === 0) { toast('请先勾选记录', 'error'); return; }
  if (ids.length > BATCH_REVIEW_MAX) { toast(`单次最多批量${BATCH_REVIEW_MAX}条`, 'error'); return; }

  let comment = '';
  if (action === 'reject') {
    comment = prompt('请输入批量驳回的统一审核意见（必填）：');
    if (!comment || !comment.trim()) { toast('批量驳回必须填写审核意见', 'error'); return; }
    comment = comment.trim();
  }

  DB = loadData();
  let success = 0, skip = 0;
  const now = fmtNow();
  const traineesToCheck = new Set();
  const _workflowApproved = []; // 收集需要直接 PUT 的工作流记录

  ids.forEach(id => {
    const rec = DB.records.find(r => r.id === id);
    if (!rec) { skip++; return; }

    const wf = getWorkflowConfig(rec.code);
    const useWorkflow = wf && rec.wfStep && rec.wfStep !== 'completed';

    if (useWorkflow) {
      // 工作流记录：检查当前步骤是否可审核
      if (!canUserApproveStep(rec.code, rec.wfStep, rec)) { skip++; return; }
      advanceWorkflow(rec, comment, action);
      _workflowApproved.push({ rec, action });
    } else {
      // 通用记录：原有逻辑
      if (rec.status !== '待审核') { skip++; return; }
      if (!canReviewCode(rec.code)) { skip++; return; }

      rec.reviewer = currentUser.displayName;
      rec.reviewTime = now;
      rec.reviewComment = comment;
      rec.reviewLogs = rec.reviewLogs || [];
      rec.reviewLogs.unshift({ action, reviewer: currentUser.displayName, reviewTime: now, comment });
      rec.status = action === 'approve' ? '已审核' : '已驳回';
      if (action === 'approve' && rec.sessionId) unlockSessionForms(rec.sessionId, rec.code);
    }

    success++;
    if (action === 'approve' && rec.traineeName) {
      traineesToCheck.add(rec.traineeName);
    }
  });

  // 批量审批后直接 PUT 到服务端（防止 syncFromApi 覆盖本地 wfStep）
  try {
    for (const { rec, action: act } of _workflowApproved) {
      await pushWorkflowToServer(rec, act);
    }
  } catch (e) {
    console.error('[batchReview] workflow sync failed:', e);
    // 本批次尚未持久化到本地；回读本地快照，避免失败结果被误保存。
    _dataCache = null;
    DB = loadData();
    renderFormList();
    toast('批量审批未能同步到服务器，请重试', 'error');
    return;
  }

  if (success > 0) persistDB(DB);
  renderFormList();
  toast(`批量${action==='approve'?'通过':'驳回'}完成：成功 ${success} 条，跳过 ${skip} 条`);

  if(action === 'approve') {
    traineesToCheck.forEach(name => checkAndAutoGraduate(name));
  }
  // 刷新进度追踪和数据看板
  try {
    if(!document.getElementById('view-progress')?.classList.contains('hidden')) { renderProgressView(); renderGantt(); }
    if(!document.getElementById('view-dashboard')?.classList.contains('hidden')) renderDashboard();
  } catch(_e) { /* localStorage is optional */ }
}

function batchResubmit() {
  if (!currentUser) { toast('请先登录', 'error'); return; }
  const ids = getSelectedRecordIds();
  if (ids.length === 0) { toast('请先勾选记录', 'error'); return; }
  if (ids.length > BATCH_REVIEW_MAX) { toast(`单次最多批量${BATCH_REVIEW_MAX}条`, 'error'); return; }

  DB = loadData();
  let success = 0, skip = 0;
  const now = fmtNow();

  ids.forEach(id => {
    const rec = DB.records.find(r => r.id === id);
    if (!rec || rec.status !== '已驳回') { skip++; return; }
    if (rec.submitterName !== currentUser?.displayName) { skip++; return; }

    const wf = getWorkflowConfig(rec.code);
    if (wf && rec.wfStep) {
      // 工作流记录：使用引擎重提
      resubmitWorkflowRecord(rec, '批量重新提交');
    } else {
      // 通用记录：原有逻辑
      rec.status = '待审核';
      rec.reviewLogs = rec.reviewLogs || [];
      rec.reviewLogs.unshift({ action: 'resubmit', reviewer: currentUser.displayName, reviewTime: now, comment: '批量重新提交' });
    }
    success++;
  });

  if (success > 0) persistDB(DB);
  renderFormList();
  toast(`批量重新提交完成：成功 ${success} 条，跳过 ${skip} 条`);
}

// ── 审核催办提醒（增量优化 T02）────────────────────────────
function checkAuditReminder() {
  const auditDays = safeNum(localStorage.getItem('zf_audit_alert_days'), 3);
  const db = loadDataSafe();
  const myName = currentUser?.displayName;
  const canReview = getCanReview();
  const overdue = db.records.filter(r => {
    if (r.status !== '待审核') return false;
    if (!canReview.includes(r.code)) return false;
    if (!r.submitTime) return false;
    const days = Math.floor((Date.now() - new Date(r.submitTime).getTime()) / 86400000);
    return days > auditDays;
  });
  return { count: overdue.length, records: overdue };
}

function renderAuditBanner() {
  const banner = document.getElementById('audit-reminder-banner');
  if (!banner) return;
  const { count, records } = checkAuditReminder();
  if (count === 0) { banner.classList.add('hidden'); return; }

  const maxDays = Math.max(...records.map(r => Math.floor((Date.now() - new Date(r.submitTime).getTime()) / 86400000)));
  const bgColor = maxDays > 5 ? '#fee2e2' : '#fef3c7';
  const textColor = maxDays > 5 ? '#991b1b' : '#92400e';

  banner.innerHTML = `
    <div class="rounded-lg p-3 flex items-center justify-between" style="background:${bgColor};color:${textColor}">
      <div class="flex items-center gap-2">
        <span class="text-lg"><span class="ico" style="width:20px;height:20px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span></span>
        <span class="font-medium">您有 ${count} 条表单已逾期未审核（最久 ${maxDays} 天），请尽快处理</span>
      </div>
      <button class="btn btn-sm" style="background:${textColor};color:#fff;" onclick="navTo('form-list');document.getElementById('fl-status').value='待审核';renderFormList();">查看待审</button>
    </div>`;
  banner.classList.remove('hidden');
}

// ── 表单解锁链（增量优化 T03）──────────────────────────────
const UNLOCK_CHAIN_CONFIG = {
  'F01': { unlocks: ['F02','F03','F04','F05','F06','F07','F08','F09','F10'], trigger: 'onApproved' },
  // F01完成→解锁全部带教流程表单
  // F04-F07循环表单+ F08评分卡+ F09/F10互评均在协议签订后可用
  // F12激励/F13对标/F14台账由trainer独立操作，不需解锁链
};

function unlockSessionForms(sessionId, triggerCode) {
  // 关键修复：必须使用全局 DB 而非 loadDataSafe() 副本
  const session = DB.sessions.find(s => s.id === sessionId);
  if (!session) return;
  const cfg = UNLOCK_CHAIN_CONFIG[triggerCode];
  if (!cfg || !cfg.unlocks) return;
  session.unlocked = session.unlocked || [];
  let changed = false;
  cfg.unlocks.forEach(code => {
    if (!session.unlocked.includes(code)) { session.unlocked.push(code); changed = true; }
  });
  // 直接同步 session 到 API，确保 unlocked 数据持久化
  if (changed) {
    const token = sessionStorage.getItem('zf_api_token') || '';
    fetch(API_BASE + '/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({
        id: session.id, trainee_name: session.traineeName || '', master_name: session.masterName || '',
        start_date: session.startDate || null, status: session.status || 'active',
        unlocked: session.unlocked || [], cycle_counts: session.cycleCounts || {},
      }),
    }).then(r => r.json()).then(() => {})
      .catch(() => {});
  }
}

// ── 审核人自动路由（增量优化 T03）──────────────────────────
const AUTO_ROUTE_CONFIG = {
  'F01': { roles: ['master'], fallback: 'admin' },
  'F03': { roles: ['trainer'], fallback: 'admin' },
  'F05': { roles: ['trainer'], fallback: 'admin' },
  'F04': { roles: ['master'], fallback: 'admin' },
  'F06': { roles: ['master'], fallback: 'admin' },
  'F07': { roles: ['master'], fallback: 'admin' },
  'F08': { roles: ['trainer'], fallback: 'admin' },
  'F09': { roles: ['trainer'], fallback: 'admin' },
  'F10': { roles: ['trainer'], fallback: 'admin' },
  'F12': { roles: ['trainer'], fallback: 'admin' },
  'F13': { roles: ['trainer'], fallback: 'admin' },
  'F14': { roles: ['trainer'], fallback: 'admin' },
};

function getAutoReviewer(code, formData) {
  const cfg = AUTO_ROUTE_CONFIG[code];
  if (!cfg) return '';
  const db = loadDataSafe();
  // 优先: 根据学员的师傅/主管匹配
  const traineeName = formData?.traineeName || formData?.trainee || '';
  const trainee = traineeName ? db.trainees.find(t => t.name === traineeName) : null;
  if (trainee) {
    for (const role of cfg.roles) {
      if (role === 'master' && trainee.mentor) {
        const m = db.users.find(u => u.name === trainee.mentor && u.status === 'active');
        if (m) return m.name;
      }
      if (role === 'manager' && trainee.supervisor) {
        const m = db.users.find(u => u.name === trainee.supervisor && u.status === 'active');
        if (m) return m.name;
      }
    }
  }
  // 降级: 取第一个匹配角色的活跃用户
  for (const role of cfg.roles) {
    const user = db.users.find(u => u.role === role && u.status === 'active');
    if (user) return user.name;
  }
  const admin = db.users.find(u => u.role === 'admin' && u.status === 'active');
  return admin ? admin.name : '管理员';
}

// ── 审核工作流引擎 ──────────────────────────────────────────
// 通用多级审批配置：任何表单通过配置即可启用多级审批
const WORKFLOW_CONFIG = {
  'F01': {
    steps: [
      { id: 'trainee', label: '徒弟填写', status: '待师傅审批', role: 'trainee', action: 'submit', next: 'master' },
      { id: 'master',  label: '师傅审批', status: '待师傅审批', role: 'master',  action: 'approve', next: 'manager' },
      { id: 'manager', label: '主管审批', status: '待主管审批', role: 'manager', action: 'approve', next: null },
    ],
    onComplete: 'createTraineeAndUnlock',
  },
  'F02': {
    steps: [
      { id: 'master',   label: '待师傅评分', status: '待师傅评分', role: 'master',   action: 'score', next: 'trainee' },
      { id: 'trainee',  label: '待徒弟自评', status: '待学员自评', role: 'trainee',  action: 'score', next: 'manager' },
      { id: 'manager',  label: '待主管评分', status: '待主管评分', role: 'manager',  action: 'score', next: 'trainer' },
      { id: 'trainer',  label: '待专员汇总', status: '待培训终审', role: 'trainer',  action: 'score', next: null },
    ],
    onComplete: 'calculateF02Score',
  },
  // 单级审核表单（提交人填写，下一角色审核）
  'F03': {
    steps: [
      { id: 'submitter', label: '提交', status: '待审核', role: 'master', action: 'submit', next: 'trainer' },
      { id: 'trainer',  label: '专员审核', status: '待审核', role: 'trainer',  action: 'approve', next: null },
    ],
    onComplete: 'unlockNext',
  },
  'F04': { // 话术演练：师傅填写，培训专员审核
    steps: [
      { id: 'submitter', label: '师傅填写', status: '待审核', role: 'master', action: 'submit', next: 'trainer' },
      { id: 'trainer',  label: '专员审核', status: '待审核', role: 'trainer',  action: 'approve', next: null },
    ],
    onComplete: 'unlockNext',
  },
  'F05': { // 周带教工作复盘：师傅填写，培训/人才发展审核
    steps: [
      { id: 'master', label: '师傅填写', status: '待审核', role: 'master', action: 'submit', next: 'trainer' },
      { id: 'trainer',  label: '专员审核', status: '待审核', role: 'trainer',  action: 'approve', next: null },
    ],
    onComplete: 'unlockNext',
  },
  'F06': { // 新人周工作心得：提交即完成，无需审批
    steps: [
      { id: 'submitter', label: '提交', status: '已完成', role: 'trainee', action: 'submit', next: null },
    ],
    onComplete: 'unlockNext',
  },
  'F07': { // 录音学习心得：提交即完成，无需审批
    steps: [
      { id: 'submitter', label: '提交', status: '已完成', role: 'trainee', action: 'submit', next: null },
    ],
    onComplete: 'unlockNext',
  },
  'F08': { // 录音评分卡：培训专员填写，无需审核
    steps: [
      { id: 'submitter', label: '专员评分', status: '已完成', role: 'trainer', action: 'submit', next: null },
    ],
    onComplete: 'unlockNext',
    onUnlockTarget: ['F09', 'F10'],
  },
  'F09': { // 徒弟评师傅：徒弟填写，培训/人才发展审核
    steps: [
      { id: 'trainee', label: '徒弟评价', status: '待审核', role: 'trainee', action: 'submit', next: 'reviewer' },
      { id: 'reviewer',  label: '专员审核', status: '待审核', role: 'trainer', action: 'approve', next: null },
    ],
    onComplete: 'calculateF02Score', // F02分数独立计算，此处仅为工作流完成标记
  },
  'F10': { // 主管评师傅（主管填写）
    steps: [
      { id: 'manager', label: '主管评分', status: '待审核', role: 'manager', action: 'submit', next: 'reviewer' },
      { id: 'reviewer',  label: '专员审核', status: '待审核', role: 'trainer', action: 'approve', next: null },
    ],
    onComplete: 'calculateF02Score',
  },
  'F11': { // 师傅资格认证（自动审核）
    onComplete: 'autoApprove',
  },
  'F12': { // 带教激励核算（trainer提交审核）
    steps: [
      { id: 'submitter', label: '提交', status: '待审核', role: 'trainer', action: 'submit', next: 'reviewer' },
      { id: 'reviewer', label: '专员审核', status: '待审核', role: 'trainer', action: 'approve', next: null },
    ],
    onComplete: 'unlockNext',
  },
  'F13': { // 60天对标报告（trainer提交审核）
    steps: [
      { id: 'submitter', label: '提交', status: '待审核', role: 'trainer', action: 'submit', next: 'reviewer' },
      { id: 'reviewer', label: '专员审核', status: '待审核', role: 'trainer', action: 'approve', next: null },
    ],
    onComplete: 'noop',
  },
  'F14': { // 汇总台账（trainer提交审核）
    steps: [
      { id: 'submitter', label: '提交', status: '待审核', role: 'trainer', action: 'submit', next: 'reviewer' },
      { id: 'reviewer', label: '专员审核', status: '待审核', role: 'trainer', action: 'approve', next: null },
    ],
    onComplete: 'noop',
  },
};

function getWorkflowConfig(code) {
  return WORKFLOW_CONFIG[code] || null;
}

function getWorkflowStep(code, stepId) {
  const wf = getWorkflowConfig(code);
  if (!wf || !wf.steps) return null;
  return wf.steps.find(s => s.id === stepId) || null;
}

function getNextWorkflowStep(code, currentStepId) {
  const wf = getWorkflowConfig(code);
  if (!wf) return null;
  const current = wf.steps.find(s => s.id === currentStepId);
  if (!current || !current.next) return null;
  return wf.steps.find(s => s.id === current.next) || null;
}

function canUserApproveStep(code, stepId, rec) {
  const step = getWorkflowStep(code, stepId);
  if (!step) return false;
  if (currentUser?.role !== step.role) return false;

  // 身份校验：特定角色必须是被分配的人员
  if (rec) {
    const myName = currentUser?.displayName || currentUser?.name || '';
    if (code === 'F01') {
      if (stepId === 'master') {
        // 师傅必须是该学员的指定师傅
        const mentor = rec.data?.master || rec.data?.f01Mentor || '';
        return mentor === myName;
      }
      if (stepId === 'manager') {
        // 主管必须是该学员的指定主管，或是管理员
        const supervisor = rec.data?.supervisor || rec.data?.f01Supervisor || '';
        return supervisor === myName || currentUser?.role === 'admin';
      }
    }
    if (code === 'F02') {
      if (stepId === 'master') {
        return rec.data?.f02Mentor === myName;
      }
      if (stepId === 'trainee') {
        return rec.traineeName === myName;
      }
      if (stepId === 'manager') {
        // 主管必须是该学员的指定主管
        const db = typeof loadDataSafe === 'function' ? loadDataSafe() : {trainees:[]};
        const t = db.trainees?.find(t => t.name === rec.traineeName);
        return (t && t.supervisor === myName) || currentUser?.role === 'admin';
      }
    }
    // F03-F07: 师傅审核步骤需验证是指定师傅
    if (['F03','F04','F05','F06','F07'].includes(code)) {
      if (stepId === 'master' || step.role === 'master') {
        const db = typeof loadDataSafe === 'function' ? loadDataSafe() : {trainees:[]};
        const t = db.trainees?.find(t => t.name === rec.traineeName);
        return (t && t.mentor === myName) || currentUser?.role === 'admin';
      }
    }
    // P1修复：F08/F10 manager步骤需验证是指定主管
    if (['F08','F10'].includes(code) && (stepId === 'manager' || step.role === 'manager')) {
      const db = typeof loadDataSafe === 'function' ? loadDataSafe() : {trainees:[]};
      const t = db.trainees?.find(t => t.name === rec.traineeName);
      return (t && t.supervisor === myName) || currentUser?.role === 'admin';
    }
    // trainer 审核/汇总必须限制在本人分中心，不能只看角色。
    if (step.role === 'trainer') {
      const db = typeof loadDataSafe === 'function' ? loadDataSafe() : {trainees:[]};
      const t = db.trainees?.find(t => t.name === rec.traineeName);
      const myCenter = currentUser?.orgCenter || currentUser?.center || '';
      const recCenter = rec.submitterCenter || rec.submitter_center || t?.center || rec.data?.orgCenter || '';
      return currentUser?.role === 'admin' || (!!myCenter && myCenter === recCenter);
    }
    // 通用校验：仅对非工作流记录检查 reviewer（工作流记录由步骤角色控制）
    const wf = typeof getWorkflowConfig === 'function' ? getWorkflowConfig(code) : null;
    if (!wf && rec.reviewer && rec.reviewer !== myName && currentUser?.role !== 'admin') {
      return false;
    }
  }

  return true;
}

function canCurrentUserReviewRecord(rec) {
  if (!rec || !currentUser) return false;
  const myName = currentUser.displayName || currentUser.name || '';
  const wf = getWorkflowConfig(rec.code);
  // 工作流记录：必须是当前步骤可审核人；显式 reviewer 也视为可审核，避免跨中心/部门被前端二次过滤。
  if (wf && rec.wfStep && rec.wfStep !== 'completed') {
    if (rec.reviewer && rec.reviewer === myName) return true;
    return canUserApproveStep(rec.code, rec.wfStep, rec);
  }
  // 非工作流普通待审：保留原角色权限，同时支持显式 reviewer。
  if (rec.status === '待审核') {
    if (rec.reviewer && rec.reviewer === myName) return true;
    return canReviewCode(rec.code);
  }
  return false;
}

function getRoleLabel(role) {
  return ROLE_CONFIG[role]?.label || role || '未知';
}

function getWorkflowStepIndex(code, stepId) {
  const wf = getWorkflowConfig(code);
  if (!wf) return -1;
  return wf.steps.findIndex(s => s.id === stepId);
}

/**
 * 推进工作流到下一步
 * @returns {boolean} 是否成功
 */
function advanceWorkflow(rec, comment, action) {
  if (!rec || !rec.code) return false;
  if (rec.wfStep === 'completed') return false;  // 已完成的工作流不可重复推进
  var wf = getWorkflowConfig(rec.code);
  if (!wf) return false;

  const currentStep = getWorkflowStep(rec.code, rec.wfStep);
  if (!currentStep) return false;

  const now = fmtNow();

  // 记录审核日志
  rec.reviewLogs = rec.reviewLogs || [];
  rec.reviewLogs.unshift({
    action: action === 'reject' ? 'reject' : (currentStep.action === 'submit' ? 'submit' : 'approve'),
    step: rec.wfStep,
    stepLabel: currentStep.label,
    reviewer: currentUser?.displayName || currentUser?.name || '',
    reviewTime: now,
    comment: comment || '',
  });

  // 更新最终审核信息
  rec.reviewer = currentUser?.displayName || currentUser?.name || '';
  rec.reviewTime = now;
  rec.reviewComment = comment || '';

  if (action === 'reject') {
    rec.status = '已驳回';
    rec.wfRejectStep = rec.wfStep;
    // 不回退 wfStep，保持在当前驳回步骤，供重提时恢复
    return true;
  }

  const nextStep = getNextWorkflowStep(rec.code, rec.wfStep);
  if (nextStep) {
    rec.wfStep = nextStep.id;
    rec.status = nextStep.status;
  } else {
    // 最后一步完成
    rec.wfStep = 'completed';
    rec.status = wf.onComplete ? '已完成' : '已审核';
    handleWorkflowComplete(rec, wf);
  }

  return true;
}

/**
 * 审批后直接 PUT 到服务端（绕过同步队列，防止 syncFromApi 覆盖本地 wfStep）
 */
async function pushWorkflowToServer(rec, action) {
  if (!window.apiAdapter || !window.apiAdapter.isAvailable) return;
  try {
    await window.apiAdapter.updateRecord(rec.id, objectCamelToSnake({
      action: action || 'approve',
      code: rec.code,
      wfStep: rec.wfStep,
      wf_step: rec.wfStep,
      status: rec.status,
      reviewer: rec.reviewer,
      reviewTime: rec.reviewTime,
      reviewComment: rec.reviewComment || '',
      reviewLogs: rec.reviewLogs || [],
      data: rec.data,
    }));
    // 审批PUT成功后，立即更新同步基准，防止sync队列重复PUT同一记录→403
    const _syncIdx = _lastSyncedRecords.findIndex(r => r.id === rec.id);
    if (_syncIdx >= 0) {
      _lastSyncedRecords[_syncIdx] = JSON.parse(JSON.stringify(rec));
    } else {
      _lastSyncedRecords.push(JSON.parse(JSON.stringify(rec)));
    }
  } catch(e) {
    console.error('[pushWorkflowToServer] PUT failed:', e);
    throw e;
  }
}

/**
 * 驳回后重新提交工作流记录
 */
function resubmitWorkflowRecord(rec, comment) {
  const wf = getWorkflowConfig(rec.code);
  if (!wf) return false;

  const rejectStep = rec.wfRejectStep || rec.wfStep;
  const step = getWorkflowStep(rec.code, rejectStep);
  rec.wfStep = rejectStep;
  rec.status = step ? step.status : '待审核';
  rec.wfRejectStep = null;
  rec.reviewer = ''; // 清除旧审核人，允许新的审核人操作
  rec.reviewTime = null;
  rec.reviewComment = '';

  rec.reviewLogs = rec.reviewLogs || [];
  rec.reviewLogs.unshift({
    action: 'resubmit',
    step: rejectStep,
    stepLabel: step ? step.label : '',
    reviewer: currentUser?.displayName || currentUser?.name || '',
    reviewTime: fmtNow(),
    comment: comment || '重新提交',
  });

  return true;
}

/**
 * 工作流完成后的回调处理
 */
function handleWorkflowComplete(rec, wf) {
  switch (wf.onComplete) {
    case 'createTraineeAndUnlock':
      createTraineeFromF01(rec);
      if (rec.sessionId) unlockSessionForms(rec.sessionId, rec.code);
      break;
    case 'calculateF02Score':
      // F02 综合分数已在 submitForm 中计算
      break;
    default:
      markCycleCompleted(rec);
      if (rec.sessionId) unlockSessionForms(rec.sessionId, rec.code);
      if (rec.traineeName) checkAndAutoGraduate(rec.traineeName, rec.sessionId);
  }
}

/**
 * F01 完成时创建学员记录
 */
function createTraineeFromF01(rec) {
  const formData = rec.data || {};
  const traineeName = rec.traineeName;
  const mentorName = formData.master || formData.f01Mentor || '';
  const supervisorName = formData.supervisor || formData.f01Supervisor || '';
  const joinDate = formData.startDate || formData.f01Start || '';

  let found = DB.trainees.find(t => t.name === traineeName);
  if (!found) {
    DB.trainees.push({
      id: 't' + Date.now(),
      name: traineeName,
      team: formData.orgGroup || formData.team || '',
      mentor: mentorName,
      supervisor: supervisorName,
      joinDate: joinDate,
      score: 0,
      status: '在训',
      week: 1,
      center: formData.orgCenter || rec.submitterCenter || '',
      dept1: formData.orgDept1 || rec.submitterDept1 || '',
      dept2: formData.orgDept2 || rec.submitterDept2 || '',
      position: formData.orgPosition || rec.submitterPosition || '',
      level: formData.orgLevel || rec.submitterLevel || '',
      f01Signed: true,
      f01SignDate: joinDate,
      traineeId: rec.traineeId || '',
    });
    toast('主管审批通过，协议已完成！新学员已自动添加到带教对象管理。', 'success');
  } else {
    found.joinDate = found.joinDate || joinDate;
    found.f01Signed = true;
    found.f01SignDate = joinDate;
    if (mentorName && !found.mentor) found.mentor = mentorName;
    if (supervisorName && !found.supervisor) found.supervisor = supervisorName;
    toast('主管审批通过，协议已完成！', 'success');
  }

  // 更新 session 的师傅名和徒弟名（确保 getMySession 能找到）
  if(rec.sessionId) {
    const session = DB.sessions.find(s => s.id === rec.sessionId);
    if(session) {
      if(mentorName && !session.masterName) session.masterName = mentorName;
      if(traineeName && !session.traineeName) session.traineeName = traineeName;
      if(joinDate && !session.startDate) session.startDate = joinDate;
    }
  }
}

/**
 * 渲染工作流步骤指示器
 */
function renderWorkflowStepIndicator(code, currentStepId, containerId) {
  const wf = getWorkflowConfig(code);
  if (!wf) return;

  const container = document.getElementById(containerId);
  if (!container) return;

  const currentIndex = getWorkflowStepIndex(code, currentStepId);

  let html = '<div class="flex items-center gap-2 mb-4">';
  wf.steps.forEach((step, i) => {
    const isActive = i === currentIndex;
    const isDone = i < currentIndex;
    const colorClass = isDone ? 'bg-green-500 text-white' :
                       isActive ? 'bg-blue-500 text-white' :
                       'bg-gray-200 text-gray-500';
    html += `<span id="wf-step-${code}-${step.id}" class="px-3 py-1 rounded-full text-sm font-medium ${colorClass}">${step.label}</span>`;
    if (i < wf.steps.length - 1) {
      html += '<span class="text-gray-500">→</span>';
    }
  });
  html += '</div>';
  container.innerHTML = html;
}

// ── 权限配置（增量优化 T04）────────────────────────────────
function loadRoleConfig() {
  try {
    return JSON.parse(localStorage.getItem('zf_role_config') || '{}');
  } catch(e) { return {}; }
}

function getEffectiveRoleConfig(role) {
  const hardcoded = ROLE_CONFIG[role] || {};
  const custom = loadRoleConfig()[role] || {};
  // 安全: forms/canReview/dataScope 始终使用硬编码，防止 localStorage 篡改提权
  const forms = hardcoded.forms || [];
  // canViewForms 合并: 自定义(只读权限) + 硬编码
  const customView = custom.canViewForms || [];
  const mergedCanViewForms = [...new Set([...forms, ...customView])];
  return {
    ...hardcoded,
    forms: forms,
    canViewForms: mergedCanViewForms,
    canReview: hardcoded.canReview || [],           // 强制硬编码
    dataScope: hardcoded.dataScope || 'self',       // 强制硬编码
    canViewTrainees: hardcoded.canViewTrainees || false,
    canViewProgress: hardcoded.canViewProgress || false,
    canViewAllForms: hardcoded.canViewAllForms || false,
  };
}

function saveRoleConfig() {
  const config = {};
  const roles = Object.keys(ROLE_CONFIG);
  const forms = ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10','F11','F12','F13','F14'];
  roles.forEach(role => {
    config[role] = { canViewForms: [], canReview: [], dataScope: ROLE_CONFIG[role]?.dataScope || 'self' };
    forms.forEach(code => {
      const viewEl = document.getElementById(`rc-view-${role}-${code}`);
      const reviewEl = document.getElementById(`rc-review-${role}-${code}`);
      if (viewEl?.checked) config[role].canViewForms.push(code);
      // canReview 必须是 canViewForms 的子集
      if (reviewEl?.checked && viewEl?.checked) config[role].canReview.push(code);
    });
  });
  try { localStorage.setItem('zf_role_config', JSON.stringify(config)); } catch(e) { console.warn('[config] localStorage 满'); }
  if(typeof applyRoleMenu === 'function') applyRoleMenu();
  toast('权限配置已保存');
}

function renderRoleMatrix() {
  const container = document.getElementById('role-matrix-container');
  if (!container) return;
  const roles = [
    { key: 'admin', label: '培训管理员' },
    { key: 'trainee', label: '新员工' },
    { key: 'master', label: '带教师傅' },
    { key: 'manager', label: '业务主管' },
    { key: 'trainer', label: '培训/人才发展' },
    { key: 'candidate', label: '师傅候选人' },
  ];
  const forms = [
    { code: 'F01', name: '带教协议书' },
    { code: 'F02', name: '学习考核评分' },
    { code: 'F03', name: '带教过程评估' },
    { code: 'F04', name: '话术演练' },
    { code: 'F05', name: '周带教复盘' },
    { code: 'F06', name: '新人周心得' },
    { code: 'F07', name: '录音心得' },
    { code: 'F08', name: '录音评分卡' },
    { code: 'F09', name: '徒弟评师傅' },
    { code: 'F10', name: '主管评师傅' },
    { code: 'F11', name: '师傅资格申请' },
    { code: 'F12', name: '激励核算' },
    { code: 'F13', name: '60天对标' },
    { code: 'F14', name: '汇总台账' },
  ];
  const effective = {};
  roles.forEach(r => effective[r.key] = getEffectiveRoleConfig(r.key));

  let html = `<div class="overflow-x-auto"><table class="data-table text-xs"><thead><tr><th class="whitespace-nowrap">角色</th>`;
  forms.forEach(f => html += `<th class="text-center" style="min-width:60px">${f.code}<div class="text-[10px] font-normal text-gray-500">${f.name.slice(0,4)}</div></th>`);
  html += `</tr></thead><tbody>`;
  roles.forEach(r => {
    html += `<tr><td class="font-medium whitespace-nowrap">${r.label}</td>`;
    forms.forEach(f => {
      const canView = effective[r.key].canViewForms.includes(f.code);
      const canReview = effective[r.key].canReview.includes(f.code);
      html += `<td class="text-center">
        <div class="flex flex-col items-center gap-0.5">
          <label class="flex items-center gap-0.5 cursor-pointer" title="可查看">
            <input type="checkbox" id="rc-view-${r.key}-${f.code}" ${canView?'checked':''} class="w-3 h-3" onchange="var rev=document.getElementById('rc-review-'+this.id.split('rc-view-')[1]);if(rev){rev.disabled=!this.checked;if(!this.checked)rev.checked=false;}" />
            <span class="text-[10px]"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></span></span>
          </label>
          <label class="flex items-center gap-0.5 cursor-pointer" title="可审核">
            <input type="checkbox" id="rc-review-${r.key}-${f.code}" ${canReview?'checked':''} ${canView?'':'disabled'} class="w-3 h-3" />
            <span class="text-[10px]"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span></span>
          </label>
        </div>
      </td>`;
    });
    html += `</tr>`;
  });
  html += `</tbody></table></div>
  <div class="flex items-center gap-4 mt-3 text-xs text-gray-500">
    <span><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></span> = 可查看</span><span><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> = 可审核</span>
    <button class="btn btn-primary btn-sm ml-auto" onclick="saveRoleConfig()"><span class="ico ico-sm" style="color:#fff;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="12" x2="2" y2="12"/><path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z"/><line x1="6" y1="16" x2="6.01" y2="16"/><line x1="10" y1="16" x2="10.01" y2="16"/></svg></span> 保存权限配置</button>
  </div>`;
  container.innerHTML = html;
}

function viewRecord(id) {
  DB = loadData();
  const rec = DB.records.find(r => r.id===id);
  if(!rec) { toast('记录不存在', 'error'); return; }

  document.getElementById('view-rec-title').textContent =
    `${rec.code.replace(/^F0?/,'F-')} ${rec.name} — 提交详情`;

  const body = document.getElementById('view-rec-body');

  // 基本信息
  let orgInfoHtml = '';
  if(rec.submitterCenter || rec.submitterDept1) {
    orgInfoHtml = `<div class="flex text-sm border-b border-gray-100 pb-1"><span class="text-gray-500 w-32 shrink-0">提交人归属</span><span class="text-gray-800">${escHtml([rec.submitterCenter,rec.submitterDept1,rec.submitterDept2,rec.submitterPosition,rec.submitterLevel].filter(Boolean).join(' · '))}</span></div>`;
  }
  // 审核信息（仅审核后显示）
  let reviewInfoHtml = '';
  if(rec.reviewer || rec.reviewTime || rec.reviewComment) {
    reviewInfoHtml = `
    <div class="bg-orange-50 rounded-lg p-3 mb-3 border border-orange-200">
      <div class="text-sm font-medium text-orange-700 mb-2"><span class="ico ico-sm" style="color:#f59e0b;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg></span> 审核信息</div>
      <div class="grid grid-cols-2 gap-2 text-sm">
        ${rec.reviewer ? `<div><span class="text-gray-500">审核人：</span><span class="font-medium">${escHtml(rec.reviewer)}</span></div>` : ''}
        ${rec.reviewTime ? `<div><span class="text-gray-500">审核时间：</span><span class="font-medium">${rec.reviewTime.replace('T',' ').slice(0,16)}</span></div>` : ''}
      </div>
      ${rec.reviewComment ? `<div class="mt-2 text-sm"><span class="text-gray-500">审核意见：</span><span class="text-gray-700">${escHtml(rec.reviewComment)}</span></div>` : ''}
    </div>
  `;
  }

  // 审核时间线
  let timelineHtml = '';
  if(rec.reviewLogs && rec.reviewLogs.length > 0) {
    const actionLabels = { approve: '<span class="ico ico-sm" style="color:#10b981;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> 审核通过', reject: '<span class="ico ico-sm" style="color:#ef4444;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></span> 审核驳回', resubmit: '<span class="ico ico-sm" style="color:#3b82f6;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg></span> 重新提交', submit: '<span class="ico ico-sm" style="color:#3b82f6;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></span> 提交', score: '<span class="ico ico-sm" style="color:#8b5cf6;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/></svg></span> 评分' };
    const actionColors = { approve: 'text-green-600', reject: 'text-red-600', resubmit: 'text-blue-600', submit: 'text-blue-600', score: 'text-purple-600' };
    const dotColors = { approve: 'bg-green-500', reject: 'bg-red-500', resubmit: 'bg-blue-500', submit: 'bg-blue-500', score: 'bg-purple-500' };
    timelineHtml = `
    <div class="bg-gray-50 rounded-lg p-3 mb-3 border border-gray-200">
      <div class="text-sm font-medium text-gray-700 mb-3"><span class="ico ico-sm" style="color:#6b7280;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></span> 审核记录</div>
      <div class="space-y-0">
        ${rec.reviewLogs.map((log, i) => `
          <div class="flex gap-3 ${i < rec.reviewLogs.length - 1 ? 'pb-3' : ''}">
            <div class="flex flex-col items-center">
              <div class="w-3 h-3 rounded-full ${dotColors[log.action] || 'bg-gray-400'} shrink-0"></div>
              ${i < rec.reviewLogs.length - 1 ? '<div class="w-0.5 flex-1 bg-gray-200 mt-1"></div>' : ''}
            </div>
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2">
                <span class="text-sm font-medium ${actionColors[log.action] || 'text-gray-600'}">${actionLabels[log.action] || log.action}</span>
                ${log.stepLabel ? `<span class="text-xs px-1.5 py-0.5 rounded bg-gray-200 text-gray-600">${escHtml(log.stepLabel)}</span>` : ''}
                ${log.reviewerRole ? `<span class="text-xs px-1.5 py-0.5 rounded text-white" style="background:${log.reviewerRole==='师傅'?'#10b981':log.reviewerRole==='徒弟'?'#3b82f6':log.reviewerRole==='主管'?'#8b5cf6':log.reviewerRole==='培训专员'?'#ec4899':'#6b7280'};">${escHtml(log.reviewerRole)}</span>` : ''}
                <span class="text-xs text-gray-500">${log.reviewTime ? log.reviewTime.replace('T',' ').slice(0,16) : ''}</span>
              </div>
              <div class="text-sm text-gray-600">${escHtml(log.reviewer || '')}</div>
              ${log.comment ? `<div class="text-sm text-gray-500 mt-0.5 bg-white rounded px-2 py-1 border border-gray-100">"${escHtml(log.comment)}"</div>` : ''}
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
  }

  let html = `
    <div class="bg-gray-50 rounded-lg p-3 mb-3">
      <div class="grid grid-cols-2 gap-2 text-sm">
        <div><span class="text-gray-500">提交人：</span><span class="font-medium">${escHtml(rec.submitterName || rec.traineeName || '—')}</span></div>
        <div><span class="text-gray-500">提交时间：</span><span class="font-medium">${rec.submitTime ? rec.submitTime.replace('T',' ').slice(0,16) : '—'}</span></div>
        <div><span class="text-gray-500">状态：</span><span class="badge ${{'已审核':'badge-green','待审核':'badge-yellow','已驳回':'badge-red','已提交':'badge-blue','逾期':'badge-red','未提交':'badge-gray'}[rec.status] || 'badge-gray'}">${escHtml(rec.status)}</span></div>
        <div><span class="text-gray-500">表单编号：</span><span class="font-medium">${rec.code}</span></div>
      </div>
      ${orgInfoHtml}
    </div>
    ${reviewInfoHtml}
    ${timelineHtml}
  `;

  // 表单字段详情
  if(rec.data && Object.keys(rec.data).length > 0) {
    html += '<div class="space-y-2">';

    // F02 评分表特殊展示
    if(rec.code==='F02' && rec.data.scores) {
      html += '<div class="font-semibold text-gray-700 text-sm mb-2">评分明细</div>';
      html += '<table class="w-full text-sm border rounded"><thead><tr class="bg-gray-50"><th class="px-2 py-1 text-left">考核项</th><th class="px-2 py-1">师傅评分</th><th class="px-2 py-1">自评</th><th class="px-2 py-1">主管评分</th></tr></thead><tbody>';
      rec.data.scores.forEach(s => {
        if(s.item) html += `<tr class="border-t"><td class="px-2 py-1">${escHtml(s.item)}</td><td class="px-2 py-1 text-center">${escHtml(s.mentor||'—')}</td><td class="px-2 py-1 text-center">${escHtml(s.self||'—')}</td><td class="px-2 py-1 text-center">${escHtml(s.supervisor||'—')}</td></tr>`;
      });
      html += '</tbody></table>';
      if(rec.data.total) html += `<div class="mt-2 text-sm"><span class="text-gray-500">综合得分：</span><span class="font-bold text-lg" style="color:#1e3a5f;">${rec.data.total}</span> <span class="badge badge-green">${rec.data.grade||''}</span></div>`;
    }
    // F03 评估表特殊展示
    else if(rec.code==='F03') {
      html += '<div class="font-semibold text-gray-700 text-sm mb-2">评估维度</div>';
      html += '<div class="grid grid-cols-3 gap-3">';
      html += '<div class="bg-blue-50 rounded p-2"><div class="text-xs text-blue-600 font-medium mb-1">维度一：行为示范</div>';
      for(let i=1;i<=4;i++) html += `<div class="text-sm">${i}. ${rec.data.d1?.[i-1]||'—'}分</div>`;
      html += `<div class="text-sm font-medium mt-1">小计：${rec.data.d1Total||'—'}</div></div>`;
      html += '<div class="bg-green-50 rounded p-2"><div class="text-xs text-green-600 font-medium mb-1">维度二：纠偏质量</div>';
      for(let i=1;i<=4;i++) html += `<div class="text-sm">${i}. ${rec.data.d2?.[i-1]||'—'}分</div>`;
      html += `<div class="text-sm font-medium mt-1">小计：${rec.data.d2Total||'—'}</div></div>`;
      html += '<div class="bg-purple-50 rounded p-2"><div class="text-xs text-purple-600 font-medium mb-1">维度三：反馈记录</div>';
      for(let i=1;i<=4;i++) html += `<div class="text-sm">${i}. ${rec.data.d3?.[i-1]||'—'}分</div>`;
      html += `<div class="text-sm font-medium mt-1">小计：${rec.data.d3Total||'—'}</div></div>`;
      html += '</div>';
      if(rec.data.total) html += `<div class="mt-2 text-sm"><span class="text-gray-500">综合得分：</span><span class="font-bold text-lg" style="color:#1e3a5f;">${rec.data.total}</span> <span class="badge ${rec.data.grade?.includes('优秀')?'badge-green':rec.data.grade?.includes('达标')?'badge-blue':rec.data.grade?.includes('预警')?'badge-yellow':'badge-red'}">${escHtml(rec.data.grade||'')}</span></div>`;
      if(rec.data.comment) html += `<div class="mt-2 text-sm"><span class="text-gray-500">本次进步：</span><span class="text-gray-700">${escHtml(rec.data.comment)}</span></div>`;
      if(rec.data.comment2) html += `<div class="mt-1 text-sm"><span class="text-gray-500">待改进：</span><span class="text-gray-700">${escHtml(rec.data.comment2)}</span></div>`;
    }
    // 通用字段展示
    else {
      const labelMap = {
        'sf-trainee':'学员姓名','sf-mentor':'师傅姓名','sf-name':'姓名','sf-date':'日期',
        'sf-supervisor':'主管姓名','sf-team':'所属队列','sf-scene':'话术场景',
        'sf-score':'评分','sf-feedback':'演练反馈','sf-week':'周次',
        'sf-times':'带教次数','sf-work':'本周重点工作','sf-problem':'存在问题',
        'sf-plan':'下周计划','sf-gain':'学习收获','sf-trouble':'困难与困惑',
        'sf-goal':'下周目标','sf-audio':'录音来源','sf-good':'优秀话术提炼',
        'sf-improve':'改进点','sf-practice':'模仿练习反馈','sf-s1':'评分项1',
        'sf-s2':'评分项2','sf-s3':'评分项3','sf-s4':'评分项4',
        'sf-comment':'评语','sf-months':'带教月数','sf-count':'带徒数量',
        'sf-level':'申请等级','sf-self':'自我评述','sf-joindate':'入职日期',
        'sf-perf':'业绩完成情况','sf-compare':'能力提升对比','sf-result':'综合评定',
        'sf-period':'汇总周期','sf-batch':'批次名称','sf-author':'汇总人',
        'sf-graduate':'出师人数','sf-avg':'平均得分','sf-note':'备注',
        'f01-name':'新员工姓名','f01-mentor':'带教师傅','f01-start':'开始日期',
        'f01-end':'结束日期','f01-joindate':'入职日期','f01-mentor-level':'师傅等级',
        'f01-supervisor':'业务主管','f01-sign1':'师傅签字','f01-sign2':'徒弟签字',
        'f01-sign3':'培训签字','f02-name':'学员姓名','f02-mentor':'师傅姓名',
        'f02-joindate':'入职时间','f12-master-target':'被核算师傅','f12-deduct-note':'扣减说明',
        'f12-trainee':'徒弟姓名','f12-masterTarget':'被核算师傅','f12-deductNote':'扣减说明',
        'f12-months':'带教月数','f12-base':'基础激励','f12-bonus':'绩效加成',
        // 通用数据键标签（submitForm 收集的 formData 键名）
        'trainee':'新员工姓名','master':'带教师傅','mentor':'核算人','date':'日期',
        'joindate':'入职日期','mentorLevel':'师傅等级','supervisor':'业务主管',
        'startDate':'开始日期','endDate':'结束日期','month':'月份','deductNote':'扣减说明',
        'masterTarget':'被核算师傅',
        // 签字和组织架构字段
        'sign1':'师傅签字','sign2':'徒弟签字','sign3':'主管签字',
        'orgCenter':'分中心','orgDept1':'一级部门','orgDept2':'二级部门',
        'orgDept':'所属部门','orgPosition':'职位','orgLevel':'职级','orgGroup':'所属队列',
        'f02Week':'考核周次','total':'综合得分','grade':'评定等级',
        'comment':'评语','comment2':'待改进',
        // 补充缺失字段标签
        'abnormal':'异常情况','abnormalContent':'异常说明',
        'autoLevel':'自动定级','d':'维度评分','f':'表单字段',
        'improvement':'待改进','level':'等级','mentorSign':'师傅签字',
        'nextPlan':'下周计划','progress':'带教进展',
        'scores':'评分明细','self':'自评','sign':'签字',
        'signDate':'签字日期','supervisorSign':'主管签字','week':'周次',
        // F08 录音评分卡英文字段
        'fluency':'沟通自然度','productKnowledge':'话术完整性',
        'objectionHandling':'异议应对','compliance':'合规要点',
        'duration':'时长达标','note':'评语/备注',
        // F09 徒弟评师傅
        'enthusiasm':'教学热情','professionalism':'专业程度','patience':'耐心程度',
        // F10 主管评师傅
        'completion':'带教完成度','growth':'学员成长',
        // F03 带教过程评估
        'dimension1':'维度一·行为示范','dimension2':'维度二·纠偏质量','dimension3':'维度三·反馈记录',
        // F04 话术演练
        'scenario':'演练场景','score':'评分','feedback':'演练反馈',
        // F06 新人周心得 (中文键，无需翻译)
        // F07 录音学习心得
        'audioId':'录音编号','goodPoints':'优秀话术提炼','improvements':'改进点','practice':'模仿练习反馈',
        // F11 师傅资格认证
        'selfAssessment':'自我评述','traineeCount':'带徒数量',
        // F12 带教激励核算
        'mentorCount':'师傅人数','qualifiedCount':'合格人数',
        // F13 60天对标报告
        'assessment':'综合评定','capability':'能力提升对比','performance':'业绩完成情况',
        // F14 汇总台账
        'inTraining':'在训人数','graduated':'出师人数','avgScore':'平均得分','batch':'批次名称',
        // F02 学习考核
        'f02Mentor':'评分师傅',
        // 通用英文字段
        'traineeName':'学员姓名','masterName':'师傅姓名',
        'supervisorName':'主管姓名','submitTime':'提交时间',
        'reviewTime':'审核时间','reviewComment':'审核意见',
        'reviewer':'审核人','traineeId':'学员编号',
        'sessionId':'会话编号','masterId':'师傅编号',
        'joinDate':'入职日期','months':'带教月数',
      };
      html += '<div class="font-semibold text-gray-700 text-sm mb-2">表单内容</div>';
      html += '<div class="space-y-2">';
      Object.entries(rec.data).forEach(([key, val]) => {
        if(['scores','d1','d2','d3','f02Week','f02Mentor','f02Joindate','f02Step','f02MentorScores','f02TraineeScores','f02ManagerScores','autoLevel','wfStep','wfRejectStep','masterId','managerId'].includes(key)) return; // 内部字段，跳过
        const label = labelMap[key] || key.replace(/^sf-/, '').replace(/^f\d+-/, '');
        let displayVal = val;
        if(typeof val==='boolean') displayVal = val ? '是' : '否';
        else if(!val || val==='') displayVal = '—';
        html += `<div class="flex text-sm border-b border-gray-100 pb-1"><span class="text-gray-500 w-32 shrink-0">${label}</span><span class="text-gray-800">${escHtml(displayVal)}</span></div>`;
      });
      html += '</div>';
    }
    html += '</div>';
  } else {
    // 旧数据：根据表单类型生成模拟详情
    html += '<div class="space-y-2">';
    html += '<div class="text-xs text-amber-600 bg-amber-50 rounded px-2 py-1 mb-2"><span class="ico ico-sm" style="color:#f59e0b;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span> 此为历史数据，展示的是模拟详情</div>';

    const mockData = {
      F01: { '新员工姓名': rec.traineeName, '带教师傅': rec.reviewer||'—', '培训专员': '—', '带教周期': rec.submitTime||'—', '师傅签字': '已签', '徒弟签字': '已签', '培训签字': '已签' },
      F02: { '学员姓名': rec.traineeName, '师傅姓名': rec.reviewer||'—', '主管姓名': '—', '综合得分': (rec.data?.total||'—')+'分', '评定等级': '—' },
      F03: { '被评师傅': rec.reviewer||'—', '徒弟姓名': rec.traineeName, '维度一（带教内容）': '—分', '维度二（带教方式）': '—分', '综合得分': '—分', '评语': '—' },
      F04: { '演练学员': rec.traineeName, '师傅姓名': rec.reviewer||'—', '演练日期': rec.submitTime, '话术场景': '—', '评分': '—分', '演练反馈': '—' },
      F05: { '师傅姓名': rec.reviewer||'—', '新员工姓名': rec.traineeName, '填写日期': rec.submitTime, '带教跟教·实际次数': '—次', '话术对练·实际次数': '—次', '录音拆解·实际次数': '—次', '本周进步': '—', '待改进': '—' },
      F06: { '新员工姓名': rec.traineeName, '本周学习收获': '—', '困难与困惑': '—', '下周目标': '—' },
      F07: { '新员工姓名': rec.traineeName, '录音编号': '—', '优秀话术提炼': '—', '改进点记录': '—' },
      F08: { '被评学员': rec.traineeName, '考核专员': rec.submitterName||'—', '综合得分': '—分' },
      F09: { '徒弟姓名': rec.traineeName, '评价师傅': rec.reviewer||'—', '总体评价': '—' },
      F10: { '主管姓名': rec.reviewer||'—', '被评师傅': '—', '综合评语': '—' },
      F11: { '申请师傅姓名': '—', '申请等级': '—', '自我评述': '—' },
      F12: { '核算人': rec.reviewer||'—', '核算月份': '—', '核算合计': '—' },
      F13: { '学员姓名': rec.traineeName, '带教师傅': rec.reviewer||'—', '30天业绩完成情况': '—', '出师综合评定': '—' },
      F14: { '汇总周期': '—', '在训人数': '—', '出师人数': '—', '平均综合得分': '—' },
    };

    const data = mockData[rec.code];
    if(data) {
      html += '<div class="font-semibold text-gray-700 text-sm mb-2">表单内容</div>';
      Object.entries(data).forEach(([label, val]) => {
        html += `<div class="flex text-sm border-b border-gray-100 pb-1"><span class="text-gray-500 w-32 shrink-0">${escHtml(label)}</span><span class="text-gray-800">${escHtml(val)}</span></div>`;
      });
    } else {
      html += '<div class="text-center text-gray-500 py-4">暂无该表单的模拟数据</div>';
    }
    html += '</div>';
  }

  body.innerHTML = html;
  
  // 动态添加按钮
  const btnContainer = document.getElementById('view-rec-footer');
  if(btnContainer) {
    let btns = `<button onclick="closeModal('modal-view-record')" class="btn btn-secondary">关闭</button>`;

    // 更正按钮：徒弟角色（提交人本人）&& (已提交 | 待审核 | 已驳回)
    const isTrainee = currentUser && !['admin','manager','trainer'].includes(currentUser.role);
    const canCorrect = isTrainee &&
                       (rec.traineeName === currentUser.displayName || rec.submitterName === currentUser.displayName) &&
                       ['已提交','待审核','已驳回'].includes(rec.status);

    if(canCorrect) {
      const correctLabel = rec.status === '已驳回' ? '<span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></span> 重新编辑' : '<span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></span> 更正此表单';
      btns = `<button onclick="closeModal('modal-view-record');correctRecord('${escJsAttr(rec.id)}')" class="btn" style="background:#f59e0b;color:#fff;">${correctLabel}</button>` + btns;
    }

    // 审核按钮：canReview + 待审核状态
    if(canReviewCode(rec.code) && rec.status === '待审核') {
      btns = `<button onclick="closeModal('modal-view-record');approveRecord('${escJsAttr(rec.id)}')" class="btn" style="background:#059669;color:#fff;"><span class="ico ico-sm" style="color:#fff;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> 通过</button>` +
             `<button onclick="closeModal('modal-view-record');rejectRecord('${escJsAttr(rec.id)}')" class="btn" style="background:#dc2626;color:#fff;"><span class="ico ico-sm" style="color:#fff;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></span> 驳回</button>` + btns;
    }

    btnContainer.innerHTML = btns;
  }
  
  openModal('modal-view-record');
}


// ── Excel 导出（SheetJS）──────────────────────────────────
const ROLE_LABELS = { admin:'系统管理员', trainee:'新员工(徒弟)', master:'带教师傅', manager:'业务主管', trainer:'培训/人才发展', candidate:'师傅候选人' };

// ── 设置列宽（根据内容自动计算）──
function _autoWidth(rows) {
  const cols = {};
  rows.forEach(r => Object.keys(r).forEach(k => { cols[k] = Math.max(cols[k]||4, k.length*2); }));
  rows.forEach(r => Object.entries(r).forEach(([k,v]) => { cols[k] = Math.max(cols[k]||4, String(v||'').length*1.2+2); }));
  return Object.entries(cols).map(([k,w]) => ({ wch: Math.min(Math.max(w, 6), 40) }));
}

async function exportExcel(type) {
  try { await loadXlsxLib(); } catch(e) { toast('Excel 导出组件加载失败，请检查网络','error'); return; }

  DB = loadData();
  const wb = XLSX.utils.book_new();
  const today = fmtDate(new Date());

  // ── Sheet 1: 带教对象 ──
  if (type === 'trainees' || type === 'all') {
    const rows = DB.trainees.map(t => {
      const session = DB.sessions.find(s => s.traineeName === t.name && s.status === 'active');
      const progress = session ? getSessionProgress(session) : { pct: 0 };
      const daysLeft = t.joinDate ? Math.max(0, 30 - Math.floor((Date.now() - new Date(t.joinDate).getTime()) / 86400000)) : '';
      return {
        '姓名': t.name, '分中心': t.center||'', '一级部门': t.dept1||'', '二级部门': t.dept2||'',
        '队列组别': t.team||'', '带教师傅': t.mentor||'', '主管': t.supervisor||'',
        '入职日期': t.joinDate||'', '当前周次': t.week||'', '综合评分': t.score||0,
        '进度': progress.pct+'%', '剩余天数': daysLeft,
        '出师日期': t.graduateDate||'', '留存确认日': t.retentionCheckDate||'', '状态': t.status||''
      };
    });
    if (rows.length) {
      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = _autoWidth(rows);
      XLSX.utils.book_append_sheet(wb, ws, '带教对象');
    }
  }

  // ── Sheet 2: 表单记录 ──
  if (type === 'records' || type === 'all') {
    const rows = DB.records.map(r => ({
      '表单编号': r.code, '表单名称': r.name||FORM_NAMES[r.code]||'',
      '提交人': r.submitterName||r.traineeName||'', '提交人分中心': r.submitterCenter||'',
      '提交人部门': [r.submitterDept1,r.submitterDept2].filter(Boolean).join('/'),
      '提交时间': r.submitTime||'', '截止日期': r.dueDate||'', '状态': r.status||'',
      '审核人': r.reviewer||'',
      '审核时间': r.reviewTime ? r.reviewTime.replace('T',' ').slice(0,16) : '',
      '审核意见': r.reviewComment||''
    }));
    if (rows.length) {
      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = _autoWidth(rows);
      XLSX.utils.book_append_sheet(wb, ws, '表单记录');
    }
  }

  // ── Sheet 3: 带教任务 ──
  if (type === 'sessions' || type === 'all') {
    const rows = DB.sessions.map(s => {
      const trainee = DB.trainees.find(t => t.name === s.traineeName);
      const progress = trainee ? getSessionProgress(s) : { pct: 0 };
      const counts = s.cycleCounts || {};
      const daysUsed = s.startDate ? Math.floor((Date.now() - new Date(s.startDate).getTime()) / 86400000) : 0;
      return {
        '学员': s.traineeName||'', '师傅': s.masterName||'', '开始日期': s.startDate||'',
        '已用天数': daysUsed, '状态': s.status==='active'?'进行中':'已完成', '总进度': progress.pct+'%',
        '里程碑完成': (progress.milestoneDone||0)+'/'+(progress.milestoneTotal||0),
        '话术演练(F04)': (counts.F04||0)+'/'+(FORM_CYCLE_CONFIG.F04?.total||12),
        '周带教复盘(F05)': (counts.F05||0)+'/'+(FORM_CYCLE_CONFIG.F05?.total||4),
        '新人心得(F06)': (counts.F06||0)+'/'+(FORM_CYCLE_CONFIG.F06?.total||4),
        '录音心得(F07)': (counts.F07||0)+'/'+(FORM_CYCLE_CONFIG.F07?.total||3),
        '过程评估(F03)': (counts.F03||0)+'/'+(FORM_CYCLE_CONFIG.F03?.total||15),
      };
    });
    if (rows.length) {
      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = _autoWidth(rows);
      XLSX.utils.book_append_sheet(wb, ws, '带教任务');
    }
  }

  // ── Sheet 4: 用户列表 ──
  if (type === 'users' || type === 'all') {
    const rows = DB.users.filter(u => u.status === 'active').map(u => ({
      '姓名': u.name, '账号': u.username, '角色': ROLE_LABELS[u.role]||u.role,
      '分中心': u.center||'', '一级部门': u.dept1||'', '二级部门': u.dept2||'',
      '队列组别': u.team||'', '职位': u.position||'', '职级': u.level||''
    }));
    if (rows.length) {
      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = _autoWidth(rows);
      XLSX.utils.book_append_sheet(wb, ws, '用户列表');
    }
  }

  // ── Sheet 5: 数据统计（仅全量导出时）──
  if (type === 'all') {
    const activeTrainees = DB.trainees.filter(t => t.status === '在训');
    const graduated = DB.trainees.filter(t => t.status === '已出师');
    const avgScore = activeTrainees.length ? Math.round(activeTrainees.reduce((s,t) => s+(t.score||0),0)/activeTrainees.length) : 0;
    const avgProgress = activeTrainees.length ? Math.round(activeTrainees.reduce((s,t) => {
      const session = DB.sessions.find(x => x.traineeName === t.name && x.status === 'active');
      return s + (session ? getSessionProgress(session).pct : 0);
    }, 0) / activeTrainees.length) : 0;
    const centerStats = {};
    DB.trainees.forEach(t => {
      const c = t.center || '未知';
      if (!centerStats[c]) centerStats[c] = { total: 0, active: 0, graduated: 0 };
      centerStats[c].total++;
      if (t.status === '在训') centerStats[c].active++;
      if (t.status === '已出师') centerStats[c].graduated++;
    });
    const summaryRows = [
      { '指标': '在训新人数', '数值': activeTrainees.length },
      { '指标': '已出师人数', '数值': graduated.length },
      { '指标': '平均综合评分', '数值': avgScore },
      { '指标': '平均带教进度', '数值': avgProgress+'%' },
      { '指标': '总表单记录数', '数值': DB.records.length },
      { '指标': '总用户数', '数值': DB.users.filter(u=>u.status==='active').length },
      { '指标': '导出时间', '数值': new Date().toLocaleString('zh-CN') },
      { '指标': '', '数值': '' },
      { '指标': '── 分中心统计 ──', '数值': '' },
    ];
    Object.entries(centerStats).forEach(([c, v]) => {
      summaryRows.push({ '指标': c, '数值': `在训${v.active}人 / 已出师${v.graduated}人 / 共${v.total}人` });
    });
    const ws = XLSX.utils.json_to_sheet(summaryRows);
    ws['!cols'] = [{ wch: 20 }, { wch: 40 }];
    XLSX.utils.book_append_sheet(wb, ws, '数据统计');
  }

  if (wb.SheetNames.length === 0) { toast('暂无数据可导出','error'); return; }

  const names = { trainees:'带教对象', records:'表单记录', sessions:'带教任务', users:'用户列表', all:'全部数据' };
  XLSX.writeFile(wb, `带教系统_${names[type]||'数据'}_${today}.xlsx`);
  toast(`✅ ${names[type]}已导出为 Excel`);
}

// ── 服务端数据分析导出（含筛选）──────────────────────
async function exportServerExcel(applyFilters) {
  const token = sessionStorage.getItem('zf_api_token') || sessionStorage.getItem('zf_token') || '';
  if (!token) { toast('请先登录', 'error'); return; }

  const params = new URLSearchParams();
  if (applyFilters) {
    const startDate = document.getElementById('export-start-date')?.value || '';
    const endDate = document.getElementById('export-end-date')?.value || '';
    const center = document.getElementById('export-center')?.value || '';
    const checkboxes = document.querySelectorAll('.export-form-cb:checked');
    const selectedForms = Array.from(checkboxes).map(cb => cb.value).join(',');
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    if (center) params.set('center', center);
    if (selectedForms) params.set('forms', selectedForms);
    if (!startDate && !endDate && !center && !selectedForms) {
      toast('请至少选择一个筛选条件，或使用"全量导出"', 'info');
      return;
    }
  }

  toast('正在生成导出文件，请稍候...', 'info');
  try {
    const url = `/api/export${params.toString() ? '?' + params.toString() : ''}`;
    const resp = await fetch(url, { headers: { 'Authorization': 'Bearer ' + token } });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      toast(err.error || '导出失败', 'error');
      return;
    }
    const blob = await resp.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const disposition = resp.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
    a.download = match ? decodeURIComponent(match[1].replace(/['"]/g, '')) : `带教系统_导出_${fmtDate(new Date())}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('✅ 数据分析报表已导出');
  } catch (e) {
    toast('导出失败：' + e.message, 'error');
  }
}

function exportBackup() {
  DB = loadData();
  const backup = {
    exportTime: fmtNow(),
    version: DATA_VERSION || 'v2.0.0',
    users:    DB.users,
    trainees: DB.trainees,
    records:  DB.records,
    sessions: DB.sessions,
  };
  const json = JSON.stringify(backup, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `带教系统备份_${fmtDate(new Date())}.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast('✅ 数据备份已导出为 JSON 文件，请妥善保存');
}

function importBackup(file) {
  if(!file) return;
  if(currentUser?.role !== 'admin') { toast('仅系统管理员可导入备份', 'error'); return; }
  const reader = new FileReader();
  reader.onload = async e => {
    try {
      const data = JSON.parse(e.target.result);
      if(!data.users || !data.trainees || !data.records) {
        toast('备份文件格式错误（缺少必要字段）', 'error'); return;
      }
      if(confirm(`确认导入备份？将覆盖当前所有数据。\n备份时间：${data.exportTime}`)) {
        try {
          localStorage.setItem('zf_users',    JSON.stringify(data.users));
          localStorage.setItem('zf_trainees', JSON.stringify(data.trainees));
          localStorage.setItem('zf_records',  JSON.stringify(data.records));
          if(data.sessions) localStorage.setItem('zf_sessions', JSON.stringify(data.sessions));
        } catch(e) { if(e.name==='QuotaExceededError'||e.code===22||e.code===1014){console.warn('[import] localStorage 满，数据仅在服务器');}else{throw e;} }
        // 同步到 API（如果可用）；服务端失败时不得提示成功并刷新覆盖本地状态。
        if(window.apiAdapter && window.apiAdapter.isAvailable) {
          try {
            const importedDB = loadData();
            await window.apiAdapter.saveDB(importedDB);
          } catch(e) {
            toast('服务器导入失败：' + (e.message || '请检查导入数据'), 'error');
            return;
          }
        }
        toast('备份导入成功，正在刷新...');
        setTimeout(() => location.reload(), 1000);
      }
    } catch(e) { toast('文件解析失败：' + e.message, 'error'); }
  };
  reader.readAsText(file);
}

// ============================================================
// 进度追踪 · 甘特图
// ============================================================
function renderGantt() {
  try {
    DB = loadData();
    const container = document.getElementById('gantt-chart');
    if(!container) return;
    const today = new Date();

    // 关键节点定义
    const milestoneDefs = [
      {day:3, label:'F-01\n协议', color:'#f59e0b'},
      {day:7, label:'W1\n结', color:'#6366f1'},
      {day:14, label:'W2\n结', color:'#6366f1'},
      {day:21, label:'W3\n结', color:'#6366f1'},
      {day:30, label:'出师\n评估', color:'#ef4444'},
    ];

    // ── 构建表头（刻度尺）──
    const headerScalePoints = [];
    for(let d = 0; d <= 30; d += 5) {
      headerScalePoints.push({ day: d, pct: (d / 30 * 100) });
    }
    let headerHtml = `
      <div class="gantt-row" style="padding:4px 12px 2px 12px;border-bottom:2px solid #e2e8f0;margin-bottom:4px;">
        <div style="width:100px;flex-shrink:0;font-size:11px;color:#94a3b8;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">成员</div>
        <div style="flex:1;position:relative;min-width:300px;height:22px;">
          ${headerScalePoints.map(p => `<span style="position:absolute;left:${p.pct}%;top:50%;transform:translate(-50%,-50%);font-size:10px;color:#94a3b8;font-weight:600;white-space:nowrap;">${p.day}天</span>`).join('')}
        </div>
        <div style="width:72px;text-align:right;flex-shrink:0;font-size:11px;color:#94a3b8;font-weight:600;">进度</div>
      </div>
    `;

    let bodyHtml = '';
    let hasData = false;

    DB.trainees.forEach((t, idx) => {
      if(!t.joinDate) return;
      hasData = true;
      const join = new Date(t.joinDate);
      const diffDays = Math.floor((today - join) / 86400000);
      const progress = Math.min(Math.max(diffDays, 0), 30);
      const progressPct = (progress / 30 * 100).toFixed(1);
      const actualDays = Math.max(diffDays, 0);
      const isComplete = t.status === '已出师';
      const barGradient = isComplete
        ? 'linear-gradient(90deg, #059669, #10b981, #34d399)'
        : diffDays > 30
          ? 'linear-gradient(90deg, #dc2626, #ef4444, #f87171)'
          : `linear-gradient(90deg, #1e3a5f 0%, #2563eb ${Math.min(progressPct, 80)}%, #60a5fa 100%)`;

      // 检查各节点完成状态
      const traineeRecords = (DB.records || []).filter(r => r.traineeName === t.name);
      const f01Done = traineeRecords.some(r => r.code==='F01' && ['已完成','已审核'].includes(r.status));
      const weekDone = [1,2,3,4].map(w => {
        return traineeRecords.filter(r => {
          if(!r.submitTime) return false;
          const submitted = new Date(r.submitTime);
          const daysSinceJoin = Math.floor((submitted - join) / 86400000);
          return daysSinceJoin <= w * 7 && ['已完成','已审核'].includes(r.status);
        }).length;
      });
      const f02Done = traineeRecords.some(r => r.code==='F02' && ['已完成','已审核'].includes(r.status));

      // 节点状态
      const milestones = milestoneDefs.map(m => ({
        ...m,
        done: m.day===3 ? f01Done : m.day===7 ? weekDone[0]>=2 : m.day===14 ? weekDone[1]>=4 : m.day===21 ? weekDone[2]>=6 : f02Done
      }));

      // 节点标记
      const markHtml = milestones.map(m => {
        const left = (m.day / 30 * 100);
        const isDone = m.done;
        const dotColor = isDone ? '#10b981' : '#d1d5db';
        const lineColor = isDone ? '#10b981' : '#e2e8f0';
        const labelColor = isDone ? '#059669' : '#6b7280';
        return `<div style="position:absolute;left:${left}%;top:-20px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;z-index:3;">
          <span style="font-size:8px;font-weight:600;color:${labelColor};white-space:nowrap;margin-bottom:1px;line-height:1.1;text-align:center;">${m.label.replace('\n','<br>')}</span>
          <div style="width:1.5px;height:16px;background:${lineColor};border-radius:1px;"></div>
          <div style="width:${isDone?'10':'6'}px;height:${isDone?'10':'6'}px;border-radius:50%;background:${dotColor};border:1.5px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,0.15);display:flex;align-items:center;justify-content:center;">
            ${isDone ? '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" style="width:5px;height:5px;"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
          </div>
        </div>`;
      }).join('');

      // 今日标记
      const todayPct = (Math.min(diffDays, 30) / 30 * 100).toFixed(1);
      const todayHtml = diffDays >= 0 && diffDays <= 30
        ? `<div style="position:absolute;left:${todayPct}%;top:-22px;bottom:-2px;width:2px;background:linear-gradient(180deg,#ef4444,#fca5a5);border-radius:1px;z-index:4;">
             <span style="position:absolute;top:-14px;left:50%;transform:translateX(-50%);font-size:8px;color:#ef4444;font-weight:700;white-space:nowrap;background:#fef2f2;padding:1px 5px;border-radius:3px;border:1px solid #fecaca;">今日</span>
           </div>`
        : '';

      // 状态徽章
      let statusHtml;
      if(isComplete) {
        statusHtml = '<span style="display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:600;color:#059669;background:#ecfdf5;padding:2px 8px;border-radius:12px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:12px;height:12px;"><path d="M20 6L9 17l-5-5"/></svg>已出师</span>';
      } else if(diffDays > 30) {
        statusHtml = `<span style="display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:600;color:#dc2626;background:#fef2f2;padding:2px 8px;border-radius:12px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:12px;height:12px;"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>超期${actualDays-30}天</span>`;
      } else {
        statusHtml = `<span style="font-size:12px;font-weight:700;color:#2563eb;">${actualDays}<span style="font-weight:400;color:#94a3b8;">/30天</span></span>`;
      }

      bodyHtml += `
        <div class="gantt-row" style="border-radius:10px;margin:2px 0;transition:all 0.2s;">
          <div style="width:100px;font-size:13px;font-weight:600;color:#1e293b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0;line-height:1.3;">
            ${escHtml(t.name)}
            <div style="font-size:10px;color:#94a3b8;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(t.team||t.dept2||'')}</div>
          </div>
          <div style="flex:1;position:relative;padding:24px 0 8px 0;min-width:300px;">
            ${markHtml}
            ${todayHtml}
            <div class="gantt-track" style="height:22px;border-radius:7px;">
              <div class="gantt-fill" style="width:${progressPct}%;background:${barGradient};border-radius:7px;">
                ${progress > 8 ? `<span class="gantt-fill-label" style="font-size:10px;">${progress}天</span>` : ''}
              </div>
            </div>
          </div>
          <div style="width:72px;text-align:right;padding-left:8px;flex-shrink:0;">
            ${statusHtml}
          </div>
        </div>
      `;
    });

    if(!hasData) {
      bodyHtml = '<div style="text-align:center;padding:24px;color:#94a3b8;font-size:13px;">暂无带教任务</div>';
    }

    const ganttHtml = '<div class="gantt-container">' + headerHtml + bodyHtml + '</div>';
    container.innerHTML = ganttHtml;
  } catch(err) {
    const container = document.getElementById('gantt-chart');
    if(container) container.innerHTML = '<div class="text-red-500 text-center py-4">加载甘特图时出错: ' + escHtml(err.message) + '</div>';
  }
}


// ============================================================
// 表单模态框
// ============================================================

// ── 表单自动填充辅助 ──────────────────────────────────
function autoFillFormFields(code) {
  const role = currentUser?.role;
  const myName = currentUser?.displayName || currentUser?.username || '';
  const today = fmtToday();

  // 徒弟角色：自动填充自己的姓名
  if (role === 'trainee') {
    const traineeFields = {
      'F01': 'f01-name', 'F02': 'f02-name', 'F03': 'f03-trainee',
      'F04': 'f04-trainee', 'F05': 'f05-trainee', 'F06': 'f06-name',
      'F07': 'f07-name', 'F08': 'f08-trainee', 'F09': 'f09-trainee',
    };
    const fid = traineeFields[code];
    if (fid) {
      const el = document.getElementById(fid);
      if (el && !el.value) el.value = myName;
    }
    // 徒弟评师傅：自动填充自己的姓名
    if (code === 'F09') {
      const el = document.getElementById('f09-trainee');
      if (el && !el.value) el.value = myName;
    }
  }

  // 师傅角色：自动填充师傅姓名
  if (role === 'master') {
    const mentorFields = {
      'F01': 'f01-mentor', 'F02': 'f02-mentor', 'F03': 'f03-mentor',
      'F04': 'f04-mentor', 'F05': 'f05-mentor', 'F08': 'f08-mentor',
    };
    const fid = mentorFields[code];
    if (fid) {
      const el = document.getElementById(fid);
      if (el && !el.value) el.value = myName;
    }
  }

  // 主管角色：自动填充主管姓名
  if (role === 'manager') {
    if (code === 'F10') {
      const el = document.getElementById('f10-supervisor');
      if (el && !el.value) el.value = myName;
    }
    if (code === 'F01') {
      const el = document.getElementById('f01-supervisor');
      if (el && !el.value) el.value = myName;
    }
  }

  // 培训专员角色：自动填充
  if (role === 'trainer') {
    if (code === 'F12') {
      const el = document.getElementById('f12-mentor');
      if (el && !el.value) el.value = myName;
    }
    if (code === 'F13') {
      // F13 is filled by trainer for trainees
    }
    if (code === 'F14') {
      const el = document.getElementById('f14-author');
      if (el && !el.value) el.value = myName;
    }
  }

  // 候选人角色：F11自动填充
  if (role === 'candidate' && code === 'F11') {
    const el = document.getElementById('f11-mentor');
    if (el && !el.value) el.value = myName;
  }

  // 日期字段自动填充今天
  const dateFields = {
    'F01': 'f01-joindate', 'F03': 'f03-date', 'F04': 'f04-date',
    'F05': 'f05-date', 'F06': 'f06-date', 'F07': 'f07-date',
    'F08': 'f08-date', 'F09': 'f09-date', 'F10': 'f10-date',
    'F11': 'f11-date', 'F13': 'f13-date',
  };
  const dfid = dateFields[code];
  if (dfid) {
    const el = document.getElementById(dfid);
    if (el && !el.value) el.value = today;
  }
}

// F01带教结束日期自动计算：开始日期 + 30天
function f01StartChangeHandler() {
  const startEl = document.getElementById('f01-start');
  const endEl = document.getElementById('f01-end');
  if(startEl && endEl && startEl.value) {
    const startDate = new Date(startEl.value);
    startDate.setDate(startDate.getDate() + 30);
    const year = startDate.getFullYear();
    const month = String(startDate.getMonth() + 1).padStart(2, '0');
    const day = String(startDate.getDate()).padStart(2, '0');
    endEl.value = `${year}-${month}-${day}`;
  } else if(endEl) {
    endEl.value = '';
  }
}

function openFormModal(code) {
  DB = loadData();

  // ── 表单解锁链检查（F-01必须先签才能开后续表单）
  if(!['F01','F11'].includes(code) && currentUser?.role==='trainee') {
    const myName = currentUser.displayName;
    const f01signed = DB.records.some(r =>
      r.code==='F01' && ['已提交','待审核','已审核','已完成','待师傅审批','待主管审批','已换师傅'].includes(r.status) &&
      r.traineeName===myName
    );
    const traineeObj = DB.trainees.find(t=>t.name===myName);
    if(!f01signed && !traineeObj?.f01Signed) {
      toast('❗ 请先完成 F-01 带教协议书签署，再提交其他表单','error'); return;
    }
  }

  // ── 循环表单进度提示（简单表单模态框顶部加一行）
  const cfg = FORM_CYCLE_CONFIG[code];
  const session = getMySession();
  let cycleHintHtml = '';
  if(cfg && cfg.type === 'cycle' && session) {
    const { done, total } = getCycleProgress(code, session);
    const remaining = Math.max(0, total - done);
    const barPct = total > 0 ? Math.round(done / total * 100) : 0;
    const isComplete = remaining === 0;
    const barColor = isComplete ? 'bg-green-500' : barPct >= 75 ? 'bg-blue-500' : barPct >= 40 ? 'bg-amber-500' : 'bg-gray-300';
    cycleHintHtml = `
    <div class="mb-3 p-2 rounded-lg ${isComplete ? 'bg-green-50 border border-green-200' : 'bg-blue-50 border border-blue-200'}">
      <div class="flex items-center justify-between mb-1.5">
        <div class="flex items-center gap-2">
          <span class="text-xs font-semibold ${isComplete ? 'text-green-700' : 'text-blue-700'}"><span class="ico ico-sm" style="color:inherit;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg></span> ${cfg.label} 进度</span>
          ${isComplete ? '<span class="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full font-medium">已完成全部' + total + '次</span>' :
            `<span class="text-xs font-bold ${done > 0 ? 'text-blue-700' : 'text-gray-500'}">第 ${done + 1} ~ ${total} 次（共 ${total} ${cfg.unit}）</span>`}
        </div>
        <span class="text-xs font-bold ${isComplete ? 'text-green-600' : 'text-blue-600'}">${done}/${total} ${cfg.unit}</span>
      </div>
      ${!isComplete ? `<div class="progress-bar h-2"><div class="progress-fill ${barColor}" style="width:${barPct}%"></div></div>` : ''}
      ${cfg.desc ? `<div class="text-xs text-gray-500 mt-1"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></span> ${cfg.desc}</div>` : ''}
      ${remaining > 0 && remaining <= 3 ? `<div class="text-xs text-amber-600 mt-1"><span class="ico ico-sm" style="color:#f59e0b;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span> 剩余 ${remaining} 次，请尽快完成</div>` : ''}
    </div>`;
  } else if(cfg && cfg.type === 'milestone') {
    // 里程碑：检查是否已提交
    const sessionId = session?.id;
    const alreadyDone = sessionId ?
      DB.records.some(r => r.sessionId === sessionId && r.code === code && ['已提交','待审核','已审核','已完成'].includes(r.status)) :
      DB.records.some(r => r.traineeName === currentUser?.displayName && r.code === code && ['已提交','待审核','已审核','已完成'].includes(r.status));
    if(alreadyDone) {
      cycleHintHtml = `<div class="mb-3 p-2 rounded-lg bg-green-50 border border-green-200">
        <div class="text-xs font-semibold text-green-700"><span class="ico ico-sm" style="color:#10b981;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> ${cfg.label} 已完成</div>
      </div>`;
    }
  }

  // F01～F14 均有专属模态框
  const forms = ['F01','F02','F03','F04','F05','F06','F07','F08','F09','F10','F11','F12','F13','F14'];
    // 清空表单字段（确保新打开时是空白表单）
    if(code === 'F01') {
      // 带教结束日期自动计算事件（无论新表单还是审批模式都绑定）
      const f01StartEl = document.getElementById('f01-start');
      const f01EndEl = document.getElementById('f01-end');
      if(f01StartEl && f01EndEl) {
        f01StartEl.removeEventListener('change', f01StartChangeHandler);
        f01StartEl.addEventListener('change', f01StartChangeHandler);
        f01EndEl.readOnly = true;
        f01EndEl.style.backgroundColor = '#f3f4f6';
      }

      // 检查是否有待审批的F01记录
      const pendingF01 = findPendingF01Record();

      if(pendingF01) {
        // 有待审批记录，加载并显示审批界面
        currentEditingRecord = pendingF01;
        loadF01ForReview(pendingF01);
      } else {
        // 检查学员是否有已完成/已提交的F01记录（用于显示历史数据）
        const myName = currentUser?.displayName || currentUser?.name || '';
        const completedF01 = currentUser?.role === 'trainee' ?
          DB.records.find(r => r.code === 'F01' && r.traineeName === myName && ['已完成','已审核','已提交'].includes(r.status)) : null;

        if(completedF01) {
          // 学员有已完成的F01，显示记录数据（只读）
          currentEditingRecord = completedF01;
          loadF01ForReview(completedF01);
          // 禁用所有输入框（只读模式）
          ['f01-name','f01-mentor','f01-start','f01-end','f01-joindate','f01-supervisor','f01-mentor-level'].forEach(id => {
            const el = document.getElementById(id);
            if(el) el.readOnly = true;
          });
          // 隐藏操作按钮
          const actionBtns = document.getElementById('f01-action-buttons');
          if(actionBtns) actionBtns.innerHTML = '<span class="text-green-600 font-semibold">✅ 协议已完成</span>';
        } else {
        // 新表单
        currentEditingRecord = null;

        // 徒弟角色自动填充自己的姓名
        if(currentUser?.role === 'trainee') {
          const traineeName = currentUser.displayName || currentUser.name || '';
          const f01NameEl = document.getElementById('f01-name');
          if(f01NameEl) f01NameEl.value = traineeName;
        }

        ['f01-mentor','f01-start','f01-end','f01-joindate','f01-supervisor','f01-mentor-level'].forEach(id => {
          const el = document.getElementById(id);
          if(el) el.value = '';
        });
        ['f01-sign1','f01-sign2','f01-sign3'].forEach(id => {
          const el = document.getElementById(id);
          if(el) el.checked = false;
        });

        // 按角色控制签字复选框：各角色只能勾选自己的
        const sign1 = document.getElementById('f01-sign1'); // 师傅
        const sign2 = document.getElementById('f01-sign2'); // 徒弟
        const sign3 = document.getElementById('f01-sign3'); // 主管
        if(currentUser?.role === 'trainee') {
          if(sign1) { sign1.disabled = true; sign1.checked = false; }
          if(sign2) { sign2.disabled = false; }
          if(sign3) { sign3.disabled = true; sign3.checked = false; }
        } else if(currentUser?.role === 'master') {
          if(sign1) { sign1.disabled = false; }
          if(sign2) { sign2.disabled = true; sign2.checked = false; }
          if(sign3) { sign3.disabled = true; sign3.checked = false; }
        } else {
          // 管理员等其他角色：全部禁用
          if(sign1) sign1.disabled = true;
          if(sign2) sign2.disabled = true;
          if(sign3) sign3.disabled = true;
        }

        // 更新步骤指示器
        updateF01StepIndicator('new');
        
        // 恢复按钮原始状态
        const modal = document.getElementById('modal-F01');
        const actionBtns = document.getElementById('f01-action-buttons');
        if(actionBtns) {
          actionBtns.innerHTML = '<button class="btn btn-primary" onclick="submitForm(\'F01\')">提交协议</button>';
          actionBtns.dataset.action = 'submit';
        }
        } // 关闭 else 分支（新表单）
      }
    } else if(code === 'F02') {

      // F02: 从API获取最新记录（异步，不阻塞UI）
      try {
        const _tok = window.apiAdapter?._token;
        if(_tok) {
          const _xhr = new XMLHttpRequest();
          _xhr.open('GET', API_BASE + '/api/records?code=F02', true);
          _xhr.setRequestHeader('Authorization', 'Bearer ' + _tok);
          _xhr.timeout = 5000; // 5秒超时
          _xhr.onload = function() {
            if(_xhr.status === 200) {
              try {
                const _fresh = JSON.parse(_xhr.responseText);
                if(Array.isArray(_fresh)) {
                  _fresh.forEach(fr => {
                    const idx = DB.records.findIndex(r => r.id === fr.id);
                    if(idx >= 0) {
                      if(fr.wfStep || fr.wf_step) {
                        DB.records[idx].wfStep = fr.wfStep || fr.wf_step;
                        DB.records[idx].f02Step = DB.records[idx].wfStep;
                      }
                      if(fr.data) {
                        if(typeof fr.data === 'string') try { fr.data = JSON.parse(fr.data); } catch { /* keep raw form data */ }
                        if(!DB.records[idx].data) DB.records[idx].data = {};
                        Object.assign(DB.records[idx].data, fr.data);
                      }
                    }
                  });
                }
              } catch(e) { /* keep original field value */ }
            }
          };
          _xhr.send();
        }
      } catch(e) { /* keep original record */ }
      // F02 多阶段协同打分：根据角色检测待处理记录
      const pendingRecord = findPendingF02Record();
      if(pendingRecord) {
        // 有待处理的记录，加载并续填（兼容 wfStep 和旧 f02Step）
        currentF02Record = pendingRecord;
        currentEditingRecord = pendingRecord; // 关键：设置此变量，submitForm 才走审批路径而非新建路径
        const wfToOldF02 = { master: 'new', trainee: 'mentor', manager: 'trainee', trainer: 'manager', completed: 'completed' };
        currentF02Step = pendingRecord.wfStep || pendingRecord.f02Step || 'master';
        // 恢复当前周次
        const savedWeek = pendingRecord.f02Week || pendingRecord.data?.f02Week;
        if(savedWeek) currentF02Week = savedWeek;
        else {
          const mentorScores = pendingRecord.data?.f02MentorScores || pendingRecord.f02MentorScores || [];
          const filledCount = mentorScores.filter(s => s !== '' && s !== undefined && s !== null).length;
          currentF02Week = Math.min(Math.floor(filledCount / 4) + 1, 4);
        }

      // 重置得分显示（在initF02ScoreTable之前，避免被覆盖）
      document.getElementById('f02-total').textContent = '--';
      document.getElementById('f02-grade').textContent = '--';
      document.getElementById('f02-grade').className = 'ml-3 badge badge-gray';

        // 填充基本信息
        document.getElementById('f02-name').value = pendingRecord.traineeName || '';
        document.getElementById('f02-mentor').value = pendingRecord.data?.f02Mentor || (currentUser?.role === 'master' ? currentUser.displayName : '');
        document.getElementById('f02-joindate').value = pendingRecord.data?.f02Joindate || '';
        
        // 初始化评分表格（传入记录数据）
        initF02ScoreTable(pendingRecord);
        
        toast(`📝 继续填写：${F02_STEPS[currentF02Step]?.label || '未知阶段'}`, 'info');
      } else {
        // 没有待处理记录，创建新记录
        currentF02Record = null;
        currentEditingRecord = null; // 清除可能残留的其他表单编辑状态，防止误入审批分支
        currentF02Step = 'master';

        ['f02-name','f02-mentor'].forEach(id => {
          const el = document.getElementById(id);
          if(el) el.value = '';
        });
        initF02ScoreTable(null);
      }
      
      // 更新阶段指示器
      updateF02StepIndicator(currentF02Step);
      updateF02TableColumns(currentF02Step);
      
      // 恢复提交按钮状态
      const modal = document.getElementById('modal-F02');
      const submitBtn = modal?.querySelector('#f02-submit-btn');
      if(submitBtn && originalBtnTexts['F02']) {
        submitBtn.textContent = originalBtnTexts['F02'];
        submitBtn.onclick = () => submitForm('F02');
      }

      // ── F02 草稿恢复：如果没有待处理记录，尝试恢复草稿 ──
      if(!pendingRecord) {
        const draft = loadF02Draft();
        if(draft && draft.savedAt) {
          const ageMs = Date.now() - new Date(draft.savedAt).getTime();
          // 草稿不超过 24 小时才恢复
          if(ageMs < 86400000) {
            if(draft.mentor) document.getElementById('f02-mentor').value = draft.mentor;
            if(draft.joindate) document.getElementById('f02-joindate').value = draft.joindate;
            // 恢复评分到输入框（initF02ScoreTable 已经创建了输入框）
            if(draft.mentorScores) {
              draft.mentorScores.forEach((v, i) => {
                const el = document.querySelectorAll('.f02-mentor')[i];
                if(el && v) el.value = v;
              });
            }
            if(draft.traineeScores) {
              draft.traineeScores.forEach((v, i) => {
                const el = document.querySelectorAll('.f02-self')[i];
                if(el && v) el.value = v;
              });
            }
            if(draft.managerScores) {
              draft.managerScores.forEach((v, i) => {
                const el = document.querySelectorAll('.f02-super')[i];
                if(el && v) el.value = v;
              });
            }
            toast('已恢复上次未提交的草稿', 'info');
          } else {
            clearF02Draft();
          }
        }
      }

      // ── F02 自动保存：输入变化时自动存草稿 ──
      modal?.removeEventListener('input', saveF02Draft);
      modal?.addEventListener('input', saveF02Draft);
    } else {
      // ── 通用表单：查找当前用户可审核的待审批记录 ──
      // F12/F13/F14 的提交人与审核人同为 trainer。直接点表单卡片时应进入“新建”，
      // 否则一旦存在本人/同角色待审记录，就会误进入审核模式，导致无法继续新增月度记录。
      const sameRoleSubmitReviewCodes = ['F12', 'F13', 'F14'];
      const shouldAutoOpenReview = !sameRoleSubmitReviewCodes.includes(code);
      const pendingRecord = shouldAutoOpenReview ? DB.records.find(r =>
        r.code === code &&
        r.wfStep && r.wfStep !== 'completed' &&
        r.status && !['已完成','已审核'].includes(r.status) &&
        canUserApproveStep(code, r.wfStep, r)
      ) : null;

      if (pendingRecord) {
        currentEditingRecord = pendingRecord;
        // 回填表单数据
        const fm = {
          F03: { trainee:'f03-trainee', mentor:'f03-mentor', date:'f03-date' },
          F04: { trainee:'f04-trainee', mentor:'f04-mentor', date:'f04-date' },
          F05: { trainee:'f05-trainee', mentor:'f05-mentor', date:'f05-date' },
          F06: { trainee:'f06-name', week:'f06-week', date:'f06-date' },
          F07: { trainee:'f07-name', audio:'f07-audio', date:'f07-date' },
          F08: { trainee:'f08-trainee', mentor:'f08-mentor', date:'f08-date' },
          F09: { trainee:'f09-trainee', mentor:'f09-mentor', date:'f09-date' },
          F10: { supervisor:'f10-supervisor', mentor:'f10-mentor', date:'f10-date' },
          F11: { mentor:'f11-mentor', team:'f11-team', date:'f11-date' },
          F12: { mentor:'f12-mentor' },
          F13: { trainee:'f13-trainee', mentor:'f13-mentor' },
          F14: { period:'f14-period' },
        }[code] || {};
        for (const [field, id] of Object.entries(fm)) {
          const el = document.getElementById(id);
          if (el) el.value = pendingRecord.data?.[field] || pendingRecord.traineeName || '';
        }
        // 回填评分字段
        if (pendingRecord.data) {
          for (let i = 1; i <= 10; i++) {
            const k = `s${i}`;
            const el = document.getElementById(`${code.toLowerCase()}-${k}`);
            if (el && pendingRecord.data[k] !== undefined) el.value = pendingRecord.data[k];
          }
        }
        // 显示审核按钮
        const modalEl = document.getElementById('modal-' + code);
        const actionArea = modalEl?.querySelector('.flex.gap-3.justify-end');
        if (actionArea) {
          actionArea.innerHTML = `
            <button class="btn btn-secondary" onclick="closeModal('modal-${code}')">取消</button>
            <button class="btn bg-green-600 text-white hover:bg-green-700" onclick="submitForm('${code}')">通过</button>
            <button class="btn bg-red-600 text-white hover:bg-red-700 ml-2" onclick="rejectRecord('${escJsAttr(pendingRecord.id)}')">驳回</button>
          `;
        }
        return;
      }

      // ── 无待审批记录：通用表单重置（F03-F14 除 F01/F02 外）──
      currentEditingRecord = null;
      const FIELD_MAP = {
        F03: { fields:['f03-trainee','f03-mentor','f03-date','f03-comment1','f03-comment2'],
               radios:'input[name^="f03-d1-"],input[name^="f03-d2-"],input[name^="f03-d3-"]',
               resets:['f03-d1-total','f03-d3-total','f03-d3-total','f03-total'],
               grade:'f03-grade' },
        F04: { fields:['f04-trainee','f04-mentor','f04-date','f04-round','f04-scene','f04-score','f04-feedback'], cycleHint:'f04-cycle-hint' },
        F05: { fields:['f05-mentor','f05-trainee','f05-date','f05-c1-actual','f05-c1-reason','f05-c1-check','f05-c1-remark','f05-c2-actual','f05-c2-reason','f05-c2-check','f05-c2-remark','f05-c3-actual','f05-c3-reason','f05-c3-check','f05-c3-remark','f05-progress','f05-improvement','f05-next-plan','f05-abnormal-content','f05-mentor-sign','f05-supervisor-sign','f05-sign-date'],
               radios:'input[name^="f05-week"],input[name^="f05-c1-"],input[name^="f05-c2-"],input[name^="f05-c3-"],input[name^="f05-abnormal"]', cycleHint:'f05-cycle-hint' },
        F06: { fields:['f06-name','f06-week','f06-date','f06-gain','f06-trouble','f06-goal'], cycleHint:'f06-cycle-hint' },
        F07: { fields:['f07-name','f07-audio','f07-date','f07-good','f07-improve','f07-practice'], cycleHint:'f07-cycle-hint' },
        F08: { fields:['f08-trainee','f08-mentor','f08-date','f08-s1','f08-s2','f08-s3','f08-s4','f08-s5','f08-s6','f08-note'],
               resets:[{id:'f08-total',text:'0'},{id:'f08-grade',text:'--',cls:'ml-1 badge badge-gray'}] },
        F09: { fields:['f09-trainee','f09-mentor','f09-date','f09-s1','f09-s2','f09-s3','f09-comment'],
               resets:[{id:'f09-total',text:'0'}] },
        F10: { fields:['f10-supervisor','f10-mentor','f10-date','f10-s1','f10-s2','f10-s3','f10-comment'],
               resets:[{id:'f10-total',text:'0'}] },
        F11: { fields:['f11-mentor','f11-team','f11-date','f11-months','f11-count','f11-level','f11-self'] },
        F12: { fields:['f12-mentor','f12-master-target','f12-month','f12-deduct-note'],
               zeros:['f12-p1','f12-p2','f12-p3','f12-r1','f12-r2','f12-deduct','f12-m1','f12-m2','f12-m3','f12-m4'],
               resets:[{id:'f12-total',text:'¥0'}], after:() => {
                 const now = new Date(); const m = document.getElementById('f12-month');
                 if(m) m.value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
                 calcF12();
               }},
        F13: { fields:['f13-trainee','f13-mentor','f13-joindate','f13-date','f13-perf','f13-compare','f13-result'] },
        F14: { fields:['f14-period','f14-batch','f14-author','f14-count','f14-graduate','f14-avg','f14-note'], after:() => {
                 const now = new Date(); const p = document.getElementById('f14-period');
                 if(p) p.value = `${now.getFullYear()}年${now.getMonth()+1}月`;
               }},
      };
      const cfg = FIELD_MAP[code];
      if(cfg) {
        // 清空文本字段
        (cfg.fields||[]).forEach(id => { const el = document.getElementById(id); if(el) el.value = ''; });
        // 清零数值字段
        (cfg.zeros||[]).forEach(id => { const el = document.getElementById(id); if(el) el.value = '0'; });
        // 重置 radio/checkbox
        if(cfg.radios) document.querySelectorAll(cfg.radios).forEach(el => el.checked = false);
        // 重置显示元素
        (cfg.resets||[]).forEach(r => { const el = document.getElementById(r.id); if(el) { el.textContent = r.text; if(r.cls) el.className = r.cls; } });
        // 重置等级显示
        if(cfg.grade) { const g = document.getElementById(cfg.grade); if(g){g.textContent='--';g.className='badge badge-gray';} }
        // 自定义后处理
        if(cfg.after) cfg.after();
        // 注入循环进度提示
        if(cfg.cycleHint && cycleHintHtml) { const h = document.getElementById(cfg.cycleHint); if(h) h.innerHTML = cycleHintHtml; }
      }
      // 恢复提交按钮
      const modal = document.getElementById('modal-'+code);
      const submitBtn = modal?.querySelector('button:last-of-type');
      if(submitBtn && originalBtnTexts[code]) {
        submitBtn.textContent = originalBtnTexts[code];
        submitBtn.onclick = () => submitForm(code);
      }
    }

    // 登录用户信息自动预填
    if(currentUser) {
      const name = currentUser.displayName;
      const role = currentUser.role;
      const fillMap = {
        master:  ['f01-mentor','f03-mentor','f04-mentor','f05-mentor','f11-mentor','f13-mentor','sf-mentor','f12-mentor'],
        trainee: ['f01-name','f02-name','f03-trainee','f04-trainee','f06-name','f07-name','f08-trainee','f09-trainee','f13-trainee','sf-name','sf-trainee'],
        manager: ['f01-supervisor','f10-supervisor','f14-author','sf-supervisor'],
        trainer: ['f08-mentor','f12-mentor','sf-trainer'],
      };
      (fillMap[role] || []).forEach(id => {
        const el = document.getElementById(id);
        if(el && !el.value) el.value = name;
      });
      // 自动填入今天日期
      ['f01-start','f03-date','f04-date','f05-date','f06-date','f07-date','f08-date','f09-date','f10-date','f11-date','f13-date','sf-date','f01-joindate'].forEach(id => {
        const el = document.getElementById(id);
        if(el && el.type === 'date' && !el.value) { el.value = fmtDate(new Date()); el.dispatchEvent(new Event('change')); }
      });

      // ── 根据带教关系自动填充关联人员 ──
      const dbUser = DB.users.find(u => u.username === currentUser.username);

      // 徒弟角色：自动关联师傅名 + 主管名
      if(role === 'trainee') {
        if(dbUser?.masterId) {
          const master = DB.users.find(u => u.id === dbUser.masterId);
          if(master) {
            ['f01-mentor','f02-mentor','f03-mentor','f04-mentor','f13-mentor','sf-mentor'].forEach(id => {
              const el = document.getElementById(id);
              if(el && !el.value) el.value = master.name;
            });
          }
        }
        if(dbUser?.managerId) {
          const mgr = DB.users.find(u => u.id === dbUser.managerId);
          if(mgr) {
            ['f01-supervisor','sf-supervisor'].forEach(id => {
              const el = document.getElementById(id);
              if(el && !el.value) el.value = mgr.name;
            });
          }
        }
      }

      // 师傅角色：自动关联徒弟名（从session）+ 主管名
      if(role === 'master') {
        const session = getMySession();
        if(session) {
          // 填充当前session的徒弟名
          ['f03-trainee','f04-trainee','f08-trainee','f09-trainee','f13-trainee','sf-trainee'].forEach(id => {
            const el = document.getElementById(id);
            if(el && !el.value) el.value = session.traineeName;
          });
        }
        // 填充主管名
        if(dbUser?.managerId) {
          const mgr = DB.users.find(u => u.id === dbUser.managerId);
          if(mgr) {
            ['f01-supervisor','sf-supervisor'].forEach(id => {
              const el = document.getElementById(id);
              if(el && !el.value) el.value = mgr.name;
            });
          }
        }
      }

      // 主管角色：自动关联师傅名（从session）
      if(role === 'manager') {
        const session = DB.sessions.find(s => s.status === 'active');
        if(session) {
          ['f10-mentor','sf-mentor'].forEach(id => {
            const el = document.getElementById(id);
            if(el && !el.value) el.value = session.masterName;
          });
          ['f10-trainee','sf-trainee'].forEach(id => {
            const el = document.getElementById(id);
            if(el && !el.value) el.value = session.traineeName;
          });
        }
      }

      // 培训专员角色：自动关联师傅名+徒弟名（从session）
      if(role === 'trainer') {
        const session = DB.sessions.find(s => s.status === 'active');
        if(session) {
          ['f12-trainee','sf-trainee'].forEach(id => {
            const el = document.getElementById(id);
            if(el && !el.value) el.value = session.traineeName;
          });
          ['f12-mentor','sf-mentor'].forEach(id => {
            const el = document.getElementById(id);
            if(el && !el.value) el.value = session.masterName;
          });
        }
      }
    }

    // 初始化组织架构下拉框
    if(code === 'F12') { populateF12OrgSelects(); }
    else if(code === 'F14') { populateF14OrgSelects(); }

    document.getElementById('modal-'+code).classList.remove('hidden');

    // F-13：自动读取已登录学员的姓名并触发评分汇总
    if(code === 'F13') {
      if(currentUser && currentUser.role === 'trainee') {
        const nameEl = document.getElementById('f13-trainee');
        if(nameEl && !nameEl.value) {
          nameEl.value = currentUser.displayName;
          setTimeout(() => autoFillF13(currentUser.displayName), 100);
        }
      }
    }

    // F-14：自动触发汇总
    if(code === 'F14') {
      setTimeout(() => autoFillF14(document.getElementById('f14-period')?.value), 100);
    }

    return;
  }

// ============================================================
// 表单更正功能
// ============================================================
function correctRecord(id) {
  DB = loadData();
  const rec = DB.records.find(r => r.id === id);
  if(!rec) { toast('记录不存在', 'error'); return; }
  const isTerminalRecord = rec.wfStep === 'completed' || ['已完成','已审核'].includes(rec.status);
  if (isTerminalRecord) {
    if (currentUser?.role !== 'admin') {
      toast('仅系统管理员可更正已完成记录', 'error');
      return;
    }
    const reason = window.prompt('请填写本次更正原因（将写入审计日志）：');
    if (!reason || !reason.trim()) {
      toast('管理员更正必须填写原因', 'error');
      return;
    }
    currentAdminCorrectionReason = reason.trim();
  } else {
    currentAdminCorrectionReason = null;
    if (!currentUser || (currentUser.role !== 'admin' && currentUser.role !== 'manager' && currentUser.role !== 'trainer' && rec.traineeName !== currentUser.displayName)) {
      toast('您没有权限更正此记录', 'error');
      return;
    }
    if (!['已提交','待审核','已驳回'].includes(rec.status)) {
      toast('只有已提交、待审核或已驳回的记录可以更正', 'error');
      return;
    }
  }
  currentCorrectId = id;
  currentEditingRecord = rec; // 同步设置，防止 openFormModal 中的 F01/F02 待审批检测干扰
  const code = rec.code;

  // ── 复杂表单：专用回填逻辑 ──
  if(code === 'F01') {
    document.getElementById('f01-name').value = rec.data?.trainee || '';
    document.getElementById('f01-mentor').value = rec.data?.master || '';
    document.getElementById('f01-joindate').value = rec.data?.joindate || '';
    document.getElementById('f01-mentor-level').value = rec.data?.mentorLevel || '';
    document.getElementById('f01-supervisor').value = rec.data?.supervisor || '';
    document.getElementById('f01-start').value = rec.data?.startDate || '';
    document.getElementById('f01-end').value = rec.data?.endDate || '';
    // BUG修复: 加载时自动计算结束日期（开始日期+30天），如果结束日期为空
    if(rec.data?.startDate && !rec.data?.endDate) { f01StartChangeHandler(); }
    document.getElementById('f01-sign1').checked = rec.data?.sign1 || false;
    document.getElementById('f01-sign2').checked = rec.data?.sign2 || false;
    document.getElementById('f01-sign3').checked = rec.data?.sign3 || false;
  } else if(code === 'F02') {
    document.getElementById('f02-name').value = rec.data?.trainee || '';
    document.getElementById('f02-mentor').value = rec.data?.master || '';
    document.getElementById('f02-joindate').value = rec.data?.joindate || '';
    if(rec.data?.scores) {
      rec.data.scores.forEach((s, i) => {
        const me = document.querySelectorAll('.f02-mentor')[i]; if(me) me.value = s.mentor || '';
        const se = document.querySelectorAll('.f02-self')[i]; if(se) se.value = s.self || '';
        const su = document.querySelectorAll('.f02-super')[i]; if(su) su.value = s.supervisor || '';
      });
      calcF02Score();
    }
  } else if(code === 'F03') {
    document.getElementById('f03-trainee').value = rec.data?.trainee || '';
    document.getElementById('f03-mentor').value = rec.data?.master || '';
    document.getElementById('f03-date').value = rec.data?.date || '';
    document.getElementById('f03-comment1').value = rec.data?.comment || '';
    document.getElementById('f03-comment2').value = rec.data?.comment2 || '';
    ['d1','d2','d3'].forEach(d => {
      if(rec.data?.[d]) rec.data[d].forEach((v,i) => { const el=document.querySelector(`input[name="f03-${d}-${i+1}"][value="${v}"]`); if(el) el.checked=true; });
    });
    calcF03();
  } else if(code === 'F05') {
    const rv = (n,v) => { if(v){ const el=document.querySelector(`input[name="${n}"][value="${v}"]`); if(el) el.checked=true; } };
    document.getElementById('f05-mentor').value = rec.data?.mentor || '';
    document.getElementById('f05-trainee').value = rec.data?.trainee || '';
    rv('f05-week',rec.data?.week); document.getElementById('f05-date').value = rec.data?.date || '';
    for(let i=1;i<=3;i++) {
      document.getElementById('f05-c'+i+'-actual').value = rec.data?.['c'+i+'actual'] || '';
      rv('f05-c'+i+'-standard',rec.data?.['c'+i+'standard']);
      document.getElementById('f05-c'+i+'-reason').value = rec.data?.['c'+i+'reason'] || '';
      rv('f05-c'+i+'-form',rec.data?.['c'+i+'form']);
      document.getElementById('f05-c'+i+'-check').value = rec.data?.['c'+i+'check'] || '';
      document.getElementById('f05-c'+i+'-remark').value = rec.data?.['c'+i+'remark'] || '';
    }
    document.getElementById('f05-progress').value = rec.data?.progress || '';
    document.getElementById('f05-improvement').value = rec.data?.improvement || '';
    document.getElementById('f05-next-plan').value = rec.data?.nextPlan || '';
    rv('f05-abnormal',rec.data?.abnormal);
    document.getElementById('f05-abnormal-content').value = rec.data?.abnormalContent || '';
    document.getElementById('f05-mentor-sign').value = rec.data?.mentorSign || '';
    document.getElementById('f05-supervisor-sign').value = rec.data?.supervisorSign || '';
    document.getElementById('f05-sign-date').value = rec.data?.signDate || '';
  } else if(code === 'F12') {
    document.getElementById('f12-mentor').value = rec.data?.mentor || '';
    document.getElementById('f12-master-target').value = rec.data?.masterTarget || '';
    document.getElementById('f12-month').value = rec.data?.month || '';
    ['f12-p1','f12-p2','f12-p3','f12-r1','f12-r2','f12-deduct','f12-m1','f12-m2','f12-m3','f12-m4'].forEach(id => { const el=document.getElementById(id); if(el) el.value=rec.data?.[id]??'0'; });
    document.getElementById('f12-deduct-note').value = rec.data?.deductNote || '';
    calcF12();
    populateF12OrgSelects();
    if(rec.data?.orgCenter) { document.getElementById('f12-org-center').value = rec.data.orgCenter; onF12CenterChange(); }
    if(rec.data?.orgDept1) { setTimeout(()=>{ document.getElementById('f12-org-dept1').value = rec.data.orgDept1; onF12Dept1Change(); },80); }
    if(rec.data?.orgDept2) { setTimeout(()=>{ document.getElementById('f12-org-dept2').value = rec.data.orgDept2; },130); }
  } else if(code === 'F14') {
    ['period','batch','author','count','graduate','avg','note'].forEach(k => { const el=document.getElementById('f14-'+k); if(el) el.value=rec.data?.[k]||rec.data?.['sf-'+k]||''; });
    populateF14OrgSelects();
    if(rec.data?.orgCenter) { document.getElementById('f14-center').value = rec.data.orgCenter; onF14CenterChange(); }
    if(rec.data?.orgDept1) { onF14Dept1Change(); setTimeout(()=>{ document.getElementById('f14-dept1').value = rec.data.orgDept1; },80); }
    if(rec.data?.orgDept2) { setTimeout(()=>{ document.getElementById('f14-dept2').value = rec.data.orgDept2; },130); }
  } else {
    // ── 简单表单：通用字段回填（复用 COLLECT_FIELD_MAP）──
    const map = COLLECT_FIELD_MAP[code];
    if(map) {
      for(const [key, elId] of Object.entries(map)) {
        const el = document.getElementById(elId);
        if(el) el.value = rec.data?.[key] || '';
      }
    }
    // 特殊回填：F13 兼容 sf- 前缀
    if(code === 'F13') {
      ['trainee','mentor','joindate','date','perf','compare','result'].forEach(k => {
        const el = document.getElementById('f13-'+k);
        if(el && !el.value) el.value = rec.data?.['sf-'+k] || '';
      });
    }
    // 评分类表单触发重算
    if(code === 'F08') calcF08Score();
    if(code === 'F09') calcF09Score();
    if(code === 'F10') calcF10Score();
  }

  // ── 通用：修改提交按钮为"提交更正" ──
  const modal = document.getElementById('modal-'+code);
  if(modal) {
    const submitBtn = modal.querySelector('button:last-of-type');
    if(submitBtn) {
      originalBtnTexts[code] = submitBtn.textContent;
      submitBtn.textContent = '提交更正';
      submitBtn.onclick = () => submitCorrection(code);
    }
    modal.classList.remove('hidden');
  }

  toast('正在更正表单，请修改后提交', 'info');
}

// ── 共享：表单数据收集（submitForm 和 submitCorrection 复用）──
// 简单表单的字段映射（formDataKey -> elementId）
const COLLECT_FIELD_MAP = {
  F04: {trainee:'f04-trainee',mentor:'f04-mentor',date:'f04-date',round:'f04-round',scene:'f04-scene',score:'f04-score',feedback:'f04-feedback'},
  F06: {trainee:'f06-name',week:'f06-week',date:'f06-date',gain:'f06-gain',trouble:'f06-trouble',goal:'f06-goal'},
  F07: {trainee:'f07-name',audio:'f07-audio',date:'f07-date',good:'f07-good',improve:'f07-improve',practice:'f07-practice'},
  F08: {trainee:'f08-trainee',mentor:'f08-mentor',date:'f08-date',s1:'f08-s1',s2:'f08-s2',s3:'f08-s3',s4:'f08-s4',s5:'f08-s5',s6:'f08-s6',note:'f08-note'},
  F09: {trainee:'f09-trainee',mentor:'f09-mentor',date:'f09-date',s1:'f09-s1',s2:'f09-s2',s3:'f09-s3',s4:'f09-s4',s5:'f09-s5',s6:'f09-s6',s7:'f09-s7',s8:'f09-s8',s9:'f09-s9',s10:'f09-s10',comment:'f09-comment'},
  F10: {supervisor:'f10-supervisor',mentor:'f10-mentor',date:'f10-date',s1:'f10-s1',s2:'f10-s2',s3:'f10-s3',s4:'f10-s4',s5:'f10-s5',s6:'f10-s6',s7:'f10-s7',comment:'f10-comment'},
  F13: {trainee:'f13-trainee',mentor:'f13-mentor',joindate:'f13-joindate',date:'f13-date',perf:'f13-perf',compare:'f13-compare',result:'f13-result'},
  F14: {period:'f14-period',batch:'f14-batch',author:'f14-author',count:'f14-count',graduate:'f14-graduate',avg:'f14-avg',note:'f14-note'},
};
// 需要读取 textContent 而非 value 的字段
const COLLECT_TEXT_MAP = {
  F08: {total:'f08-total',grade:'f08-grade'},
  F09: {total:'f09-total'},
  F10: {total:'f10-total'},
};

function collectFormData(code) {
  const formData = {};

  // ── 复杂表单：专用逻辑 ──
  if(code==='F01') {
    formData.trainee = document.getElementById('f01-name')?.value || '';
    formData.master = document.getElementById('f01-mentor')?.value || '';
    formData.joindate = document.getElementById('f01-joindate')?.value || '';
    formData.mentorLevel = document.getElementById('f01-mentor-level')?.value || '';
    formData.supervisor = document.getElementById('f01-supervisor')?.value || '';
    formData.startDate = document.getElementById('f01-start')?.value || '';
    formData.endDate = document.getElementById('f01-end')?.value || '';
    formData.sign1 = document.getElementById('f01-sign1')?.checked || false;
    formData.sign2 = document.getElementById('f01-sign2')?.checked || false;
    formData.sign3 = document.getElementById('f01-sign3')?.checked || false;
    // 自动填充组织架构信息
    const traineeName = formData.trainee;
    const mentorName = formData.master;
    let org = null;
    if(traineeName) { const t = DB.trainees.find(x => x.name === traineeName); if(t) org = {center:t.center,dept1:t.dept1,dept2:t.dept2,position:t.position,level:t.level,team:t.team}; }
    if(!org && mentorName) org = lookupOrgByName(mentorName);
    if(!org && currentUser) org = {center:currentUser.orgCenter,dept1:currentUser.orgDept1,dept2:currentUser.orgDept2,position:currentUser.orgPosition,level:currentUser.orgLevel,team:currentUser.team};
    if(org) { formData.orgCenter=org.center||''; formData.orgDept1=org.dept1||''; formData.orgDept2=org.dept2||''; formData.orgPosition=org.position||''; formData.orgLevel=org.level||''; formData.orgGroup=org.team||''; }
  } else if(code==='F02') {
    formData.trainee = document.getElementById('f02-name')?.value || '';
    formData.master = document.getElementById('f02-mentor')?.value || '';
    formData.joindate = document.getElementById('f02-joindate')?.value || '';
    formData.f02Week = currentF02Week;
    formData.scores = [];
    // 只收集当前周的评分（师傅阶段）或全部评分（其他阶段）
    const isMentorPhase = currentF02Step === 'master';
    F02_ITEMS.forEach((item, i) => {
      const weekIdx = Math.floor(i/4);
      if(isMentorPhase && weekIdx + 1 !== currentF02Week) return;
      const mentorEl = document.querySelectorAll('.f02-mentor')[i];
      const selfEl = document.querySelectorAll('.f02-self')[i];
      const superEl = document.querySelectorAll('.f02-super')[i];
      if(mentorEl) {
        formData.scores.push({ item:item[1], mentor:mentorEl.value, self:selfEl?.value||'', supervisor:superEl?.value||'', week:weekIdx+1 });
      }
    });
    formData.total = document.getElementById('f02-total')?.textContent || '';
    formData.grade = document.getElementById('f02-grade')?.textContent || '';
  } else if(code==='F03') {
    formData.trainee = document.getElementById('f03-trainee')?.value || '';
    formData.master = document.getElementById('f03-mentor')?.value || '';
    formData.date = document.getElementById('f03-date')?.value || '';
    formData.d1=[]; formData.d2=[]; formData.d3=[];
    for(let i=1;i<=4;i++) {
      const e1=document.querySelector(`input[name="f03-d1-${i}"]:checked`);
      formData.d1.push(e1?e1.value:'');
      const e2=document.querySelector(`input[name="f03-d2-${i}"]:checked`);
      formData.d2.push(e2?e2.value:'');
      const e3=document.querySelector(`input[name="f03-d3-${i}"]:checked`);
      formData.d3.push(e3?e3.value:'');
    }
    formData.d1Total=document.getElementById('f03-d1-total')?.textContent||'';
    formData.d2Total=document.getElementById('f03-d2-total')?.textContent||'';
    formData.d3Total=document.getElementById('f03-d3-total')?.textContent||'';
    formData.total=document.getElementById('f03-total')?.textContent||'';
    formData.grade=document.getElementById('f03-grade')?.textContent||'';
    formData.comment=document.getElementById('f03-comment1')?.value||'';
    formData.comment2=document.getElementById('f03-comment2')?.value||'';
  } else if(code==='F05') {
    const rv = (n) => { const el = document.querySelector(`input[name="${n}"]:checked`); return el ? el.value : ''; };
    formData.mentor=document.getElementById('f05-mentor')?.value||'';
    formData.trainee=document.getElementById('f05-trainee')?.value||'';
    formData.week=rv('f05-week'); formData.date=document.getElementById('f05-date')?.value||'';
    for(let i=1;i<=3;i++) {
      formData['c'+i+'actual']=document.getElementById('f05-c'+i+'-actual')?.value||'';
      formData['c'+i+'standard']=rv('f05-c'+i+'-standard');
      formData['c'+i+'reason']=document.getElementById('f05-c'+i+'-reason')?.value||'';
      formData['c'+i+'form']=rv('f05-c'+i+'-form');
      formData['c'+i+'check']=document.getElementById('f05-c'+i+'-check')?.value||'';
      formData['c'+i+'remark']=document.getElementById('f05-c'+i+'-remark')?.value||'';
    }
    formData.progress=document.getElementById('f05-progress')?.value||'';
    formData.improvement=document.getElementById('f05-improvement')?.value||'';
    formData.nextPlan=document.getElementById('f05-next-plan')?.value||'';
    formData.abnormal=rv('f05-abnormal');
    formData.abnormalContent=document.getElementById('f05-abnormal-content')?.value||'';
    formData.mentorSign=document.getElementById('f05-mentor-sign')?.value||'';
    formData.supervisorSign=document.getElementById('f05-supervisor-sign')?.value||'';
    formData.signDate=document.getElementById('f05-sign-date')?.value||'';
  } else if(code==='F11') {
    formData.mentor=document.getElementById('f11-mentor')?.value||'';
    formData.team=document.getElementById('f11-team')?.value||'';
    formData.date=document.getElementById('f11-date')?.value||'';
    formData.months=document.getElementById('f11-months')?.value||'';
    formData.count=document.getElementById('f11-count')?.value||'';
    formData.level=document.getElementById('f11-level')?.value||'';
    formData.self=document.getElementById('f11-self')?.value||'';
    // F11等级自动计算
    const mentorName = formData.mentor;
    const f02Recs = DB.records.filter(r => r.code==='F02' && (r.data?.mentor||'')===mentorName && ['已提交','待审核','已审核','已完成'].includes(r.status));
    const f02Score = f02Recs.length>0 ? parseScore(f02Recs[0].data?.total) : 0;
    const traineeCount = DB.sessions?.filter(s => s.masterName===mentorName).length || 0;
    let autoLevel = '<span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 016.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z"/></svg></span> 初级师傅';
    if(f02Score>=95 && traineeCount>=6) {
      const graduated = DB.sessions?.filter(s => s.masterName===mentorName && s.status==='completed').length||0;
      const retention90 = DB.records.filter(r => r.code==='F13' && (r.data?.mentor||'')===mentorName && (r.data?.retention90||'').includes('是')).length;
      const rate = graduated>0 ? retention90/graduated : 0;
      autoLevel = rate>=0.8 ? '金牌师傅' : '高级师傅';
    } else if(f02Score>=80 && traineeCount>=3) autoLevel = '高级师傅';
    else if(f02Score>=70) autoLevel = '中级师傅';
    formData.autoLevel = autoLevel;
    const ale = document.getElementById('f11-auto-level'); if(ale) ale.textContent = autoLevel;
  } else if(code==='F12') {
    formData.mentor=document.getElementById('f12-mentor')?.value||'';
    formData.masterTarget=document.getElementById('f12-master-target')?.value||'';
    formData.month=document.getElementById('f12-month')?.value||'';
    ['f12-p1','f12-p2','f12-p3','f12-r1','f12-r2','f12-deduct','f12-m1','f12-m2','f12-m3','f12-m4'].forEach(id => { formData[id]=document.getElementById(id)?.value||'0'; });
    formData.deductNote=document.getElementById('f12-deduct-note')?.value||'';
    formData.total=document.getElementById('f12-total')?.textContent||'';
  } else {
    // ── 简单表单：通用字段收集 ──
    const map = COLLECT_FIELD_MAP[code];
    if(map) {
      for(const [key, elId] of Object.entries(map)) {
        formData[key] = document.getElementById(elId)?.value || '';
      }
    }
    const textMap = COLLECT_TEXT_MAP[code];
    if(textMap) {
      for(const [key, elId] of Object.entries(textMap)) {
        formData[key] = document.getElementById(elId)?.textContent || '';
      }
    }
  }

  // 收集组织架构字段（仅 F12/F14 有手动选择器）
  const orgIdMap = { 'F12':['f12-org-center','f12-org-dept1','f12-org-dept2'], 'F14':['f14-center','f14-dept1','f14-dept2'] };
  const orgIds = orgIdMap[code];
  if(orgIds) {
    formData.orgCenter = document.getElementById(orgIds[0])?.value || '';
    formData.orgDept1 = document.getElementById(orgIds[1])?.value || '';
    formData.orgDept2 = document.getElementById(orgIds[2])?.value || '';
  }

  return formData;
}

async function submitCorrection(code) {
  if(!currentCorrectId) {
    toast('更正失败：未指定要更正的记录', 'error');
    return;
  }
  
  // 收集表单数据（使用共享函数）
  const formData = collectFormData(code);

  // 更新记录
  DB = loadData();
  const idx = DB.records.findIndex(r => r.id === currentCorrectId);
  if(idx < 0) {
    toast('更正失败：记录不存在', 'error');
    currentCorrectId = null;
    return;
  }
  
  const oldRec = DB.records[idx];
  if (currentAdminCorrectionReason) {
    try {
      const response = await window.apiAdapter._fetch('/api/records/' + currentCorrectId, {
        method: 'PUT',
        body: JSON.stringify(objectCamelToSnake({
          ...oldRec,
          data: formData,
          action: 'admin_correct',
          reason: currentAdminCorrectionReason,
        })),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.error || `HTTP ${response.status}`);
      }
      await syncFromApi();
      closeModal('modal-' + code, true);
      const modal = document.getElementById('modal-' + code);
      const submitBtn = modal?.querySelector('button:last-of-type');
      if (submitBtn && originalBtnTexts[code]) {
        submitBtn.textContent = originalBtnTexts[code];
        submitBtn.onclick = () => submitForm(code);
      }
      currentCorrectId = null;
      currentAdminCorrectionReason = null;
      toast('表单已更正，审批状态与审核轨迹已保留');
      renderFormList();
    } catch (error) {
      toast(`管理员更正失败：${error.message}`, 'error');
    }
    return;
  }
  const now = fmtDate(new Date());
  
  // 更新记录数据
  const updatedReviewLogs = oldRec.reviewLogs || [];
  updatedReviewLogs.unshift({
    action: 'resubmit',
    reviewer: currentUser.displayName,
    reviewTime: fmtNow(),
    comment: '重新提交',
  });

  // 判断是否为工作流记录
  const wf = getWorkflowConfig(oldRec.code);
  const useWorkflow = wf && oldRec.wfStep;
  const newStatus = useWorkflow
    ? (getWorkflowStep(oldRec.code, oldRec.wfRejectStep || oldRec.wfStep)?.status || '待审核')
    : '待审核';

  DB.records[idx] = {
    ...oldRec,
    data: formData,
    submitTime: now,
    status: newStatus,
    correctedAt: now,
    originalSubmitTime: oldRec.originalSubmitTime || oldRec.submitTime,
    submitterCenter: formData.orgCenter || oldRec.submitterCenter || '',
    submitterDept1: formData.orgDept1 || oldRec.submitterDept1 || '',
    submitterDept2: formData.orgDept2 || oldRec.submitterDept2 || '',
    reviewer: '',
    reviewTime: '',
    reviewComment: '',
    reviewLogs: updatedReviewLogs,
    // 工作流字段：驳回后重提恢复到驳回前的步骤
    ...(useWorkflow && { wfRejectStep: null }),
  };

  if(!persistDB(DB)) return;
  if(!(await waitForSync(5000))) {
    toast('服务器同步失败，请稍后重试', 'error');
    return;
  }

  // 关闭模态框并恢复按钮
  closeModal('modal-'+code, true);
  // 恢复原按钮
  const modal = document.getElementById('modal-'+code);
  const submitBtn = modal?.querySelector('button:last-of-type');
  if(submitBtn && originalBtnTexts[code]) {
    submitBtn.textContent = originalBtnTexts[code];
    submitBtn.onclick = () => submitForm(code);
  }

  currentCorrectId = null;
  toast('表单已更正，重新提交成功');
  renderFormList();
}

// ── 防重复提交锁 ─────────────────────────────────────────
let _submitLock = false;

// ── 表单验证器 ───────────────────────────────────────────
const _req = (id, msg) => { if(!document.getElementById(id)?.value.trim()) { toast('❌ '+msg,'error'); return false; } return true; };
const _reqDate = (id, msg) => { if(!document.getElementById(id)?.value) { toast('❌ '+msg,'error'); return false; } return true; };
const _reqRadio = (sel, msg) => { if(!document.querySelector(sel+':checked')) { toast('❌ '+msg,'error'); return false; } return true; };
const _range = (id, min, max, msg) => { const v=toInt(document.getElementById(id)?.value); if(isNaN(v)||v<min||v>max) { toast('❌ '+msg,'error'); return false; } return true; };
const _minLen = (id, n, msg) => { const v=(document.getElementById(id)?.value||'').trim(); if(v.length<n) { toast('❌ '+msg,'error'); return false; } return true; };

function validateForm(code) {
  if(code==='F01') {
    const step = document.getElementById('f01-step-indicator')?.dataset?.step || 'new';
    if(step==='new') {
      if(!_req('f01-name','请填写新员工姓名')) return false;
      if(!_req('f01-mentor','请填写带教师傅姓名')) return false;
      if(!_reqDate('f01-start','请选择带教开始日期')) return false;
      if(!_req('f01-supervisor','请填写业务主管姓名')) return false;
      if(!document.getElementById('f01-sign2')?.checked) { toast('请勾选新员工已确认协议内容','error'); return false; }
    }
    if(step==='mentor'||step==='manager') {
      const action = document.getElementById('f01-action-buttons')?.dataset?.action || 'approve';
      const comment = document.getElementById('f01-review-comment')?.value?.trim() || '';
      if(action==='reject'&&!comment) { toast('驳回时必须填写审批意见','error'); return false; }
    }
  }
  if(code==='F02') {
    if(!_req('f02-name','请填写新员工姓名')) return false;
    if(!_req('f02-mentor','请填写带教师傅姓名')) return false;
  }
  if(code==='F03') {
    if(!_req('f03-trainee','请填写新员工姓名')) return false;
    if(!_req('f03-mentor','请填写师傅姓名')) return false;
    if(!_reqDate('f03-date','请选择带教日期')) return false;
    if(!document.querySelectorAll('.f03-stage:checked').length) { toast('请至少选择一个带教阶段','error'); return false; }
    for(let d=1;d<=3;d++) { if(!document.querySelector(`input[name="f03-d${d}-1"]:checked,input[name="f03-d${d}-2"]:checked,input[name="f03-d${d}-3"]:checked,input[name="f03-d${d}-4"]:checked`)) { toast(`❌ 请完成维度${d}的评分`,'error'); return false; } }
    if(!_req('f03-comment1','请填写本次进步')) return false;
    if(!_minLen('f03-comment1',5,'本次进步描述不少于5字')) return false;
    if(!_req('f03-comment2','请填写待改进')) return false;
    if(!_minLen('f03-comment2',5,'待改进描述不少于5字')) return false;
  }
  if(code==='F04') {
    if(!_req('f04-trainee','请填写演练学员姓名')) return false;
    if(!_req('f04-mentor','请填写师傅姓名')) return false;
    if(!_reqDate('f04-date','请选择演练日期')) return false;
    if(!_range('f04-score',0,100,'评分须在0-100之间')) return false;
    if(!_req('f04-scene','请填写演练场景')) return false;
    if(!_minLen('f04-scene',2,'演练场景不少于2字')) return false;
    if(!_minLen('f04-feedback',10,'演练反馈不少于10字')) return false;
  }
  if(code==='F05') {
    if(!_req('f05-mentor','请填写师傅姓名')) return false;
    if(!_req('f05-trainee','请填写新员工姓名')) return false;
    if(!_reqDate('f05-date','请选择填写日期')) return false;
    if(!_reqRadio('input[name="f05-week"]','请选择带教周次')) return false;
    if(!_minLen('f05-progress',10,'进步记录不少于10字')) return false;
    if(!_minLen('f05-improvement',10,'待改进记录不少于10字')) return false;
  }
  if(code==='F06') {
    if(!_req('f06-name','请填写新员工姓名')) return false;
    if(!_reqDate('f06-date','请选择填写日期')) return false;
    for(const id of ['f06-gain','f06-trouble','f06-goal']) { if(!_minLen(id,10,'每项内容须具体描述（不少于10字）')) return false; }
  }
  if(code==='F07') {
    if(!_req('f07-name','请填写新员工姓名')) return false;
    if(!_req('f07-audio','请填写录音编号/来源')) return false;
    if(!_reqDate('f07-date','请选择填写日期')) return false;
    let total=0; ['f07-good','f07-improve','f07-practice'].forEach(id => { total+=(document.getElementById(id)?.value||'').replace(/\s/g,'').length; });
    if(total<100) { toast(`❌ 录音学习心得总字数需≥100字（当前 ${total} 字）`,'error'); return false; }
  }
  if(code==='F08') {
    if(!_req('f08-trainee','请填写被评测人姓名')) return false;
    if(!_req('f08-mentor','请填写考核专员姓名')) return false;
    if(!_reqDate('f08-date','请选择考核日期')) return false;
    const m={1:20,2:20,3:20,4:15,5:15,6:10};
    for(let i=1;i<=6;i++){ if(!_range('f08-s'+i,0,m[i],`录音评分卡第${i}维度须在0-${m[i]}之间`)) return false; }
  }
  if(code==='F09') {
    if(!_req('f09-trainee','请填写徒弟姓名')) return false;
    if(!_req('f09-mentor','请填写评价师傅姓名')) return false;
    if(!_reqDate('f09-date','请选择填写日期')) return false;
    for(let i=1;i<=10;i++){ if(!_range('f09-s'+i,0,10,`徒弟评师傅第${i}维度须在0-10之间`)) return false; }
  }
  if(code==='F10') {
    if(!_req('f10-supervisor','请填写主管姓名')) return false;
    if(!_req('f10-mentor','请填写被评师傅姓名')) return false;
    if(!_reqDate('f10-date','请选择评价日期')) return false;
    const m={1:20,2:15,3:15,4:10,5:10,6:10,7:20};
    for(let i=1;i<=7;i++){ if(!_range('f10-s'+i,0,m[i],`主管评师傅第${i}维度须在0-${m[i]}之间`)) return false; }
  }
  if(code==='F11') {
    if(!_req('f11-mentor','请填写申请师傅姓名')) return false;
    if(!_req('f11-level','请选择申请等级')) return false;
    if(!_reqDate('f11-date','请选择申请日期')) return false;
    if(!_range('f11-months',1,999,'请填写带教月数（≥1）')) return false;
    if(!_range('f11-count',1,999,'请填写带徒数量（≥1）')) return false;
    if(!_minLen('f11-self',10,'自我评述不少于10字')) return false;
  }
  if(code==='F12') { if(!_req('f12-mentor','请填写核算人')) return false; if(!_reqDate('f12-month','请选择核算月份')) return false; }
  if(code==='F13') {
    if(!_req('f13-trainee','请填写学员姓名')) return false;
    if(!_req('f13-mentor','请填写带教师傅姓名')) return false;
    if(!_reqDate('f13-date','请选择报告日期')) return false;
    if(!_minLen('f13-perf',10,'业绩完成情况不少于10字')) return false;
    if(!_minLen('f13-compare',10,'能力提升对比不少于10字')) return false;
    if(!_req('f13-result','请选择出师综合评定')) return false;
  }
  if(code==='F14') { if(!_req('f14-period','请填写汇总周期')) return false; if(!_req('f14-author','请填写汇总人')) return false; }
  return true;
}

async function submitForm(code) {
  if (_submitLock) return;
  if (!currentUser) { toast('请先登录', 'error'); return; }
  // 新建模式：校验当前角色是否为此表单的创建角色（与服务端 FORM_CREATE_ROLES 对齐）
  if (!currentEditingRecord) {
    const allowed = FORM_CREATE_ROLES[code];
    if (allowed && !allowed.includes(currentUser.role)) {
      toast('当前角色不可创建 ' + code, 'error');
      _submitLock = false;
      return;
    }
  }
  _submitLock = true;
  // ── 提交按钮 loading 状态：禁用按钮防止重复点击 ──
  const _modal = document.getElementById('modal-' + code);
  const _submitBtn = _modal ? Array.from(_modal.querySelectorAll('button.btn-primary')).filter(b => b.textContent.includes('提交')).pop() : null;
  let _origBtnText = '';
  if(_submitBtn) { _origBtnText = _submitBtn.textContent; _submitBtn.disabled = true; _submitBtn.textContent = '提交中...'; _submitBtn.style.opacity = '0.6'; }
  try {
  // 验证（审批模式跳过验证，因为表单字段是只读的）
  if(!currentEditingRecord && !validateForm(code)) { return; }

  // 编辑模式：检查记录状态是否允许提交
  if(currentEditingRecord) {
    const rec = DB.records.find(r => r.id === currentEditingRecord.id);
    if(rec && ['已审核','已完成'].includes(rec.status)) {
      toast('该记录已审核完成，无法再次提交', 'error');
      return;
    }
  }

  // F01/F02 审批操作 → 走 submitReview 工作流路径，不在此创建新记录
  if((code === 'F01' || code === 'F02') && currentEditingRecord) {
    const wf = getWorkflowConfig(code);
    if(wf) {
      // 对于F01审批，走专用审批流程
      if(code === 'F01') {
        const action = document.getElementById('f01-action-buttons')?.dataset?.action || 'approve';
        const comment = document.getElementById('f01-review-comment')?.value?.trim() || '';
        if(action === 'reject' && !comment) { toast('驳回时必须填写审批意见','error'); return; }
        DB = loadData();
        const rec = DB.records.find(r => r.id === currentEditingRecord.id);
        if(!rec) { toast('记录不存在','error'); return; }
        // 安全：校验当前用户是否有权审批此步骤
        // wfStep是当前所在步骤，该步骤应该被当前用户角色审批
        if(!canUserApproveStep(rec.code, rec.wfStep, rec)) {
          const _step = getWorkflowStep(rec.code, rec.wfStep);
          toast('您无权执行此操作，需要 '+getRoleLabel(_step?.role)+' 审批', 'error');
          return;
        }
        // 保存当前角色的签字状态
        if(!rec.data) rec.data = {};
        rec.data.sign1 = document.getElementById('f01-sign1')?.checked || false;
        rec.data.sign2 = document.getElementById('f01-sign2')?.checked || false;
        rec.data.sign3 = document.getElementById('f01-sign3')?.checked || false;
        advanceWorkflow(rec, comment, action);
        // F01审批通过后：仅在工作流完成时解锁后续表单 + 标记徒弟已签协议
        if(action === 'approve' && rec.wfStep === 'completed') {
          if(rec.sessionId) unlockSessionForms(rec.sessionId, rec.code);
          // 标记徒弟 f01Signed
          const traineeObj = DB.trainees.find(t => t.name === rec.traineeName);
          if(traineeObj) traineeObj.f01Signed = true;
        }
        // 直接 PUT 审批结果到服务端（不依赖同步队列，防止 syncFromApi 覆盖本地 wfStep）
        await pushWorkflowToServer(rec, action);
        persistDB(DB); await waitForSync(5000);
        closeModal('modal-F01', true);
        currentEditingRecord = null;
        renderFormList();
        updatePendingBadge();
        // toast 由 handleWorkflowComplete → createTraineeFromF01 触发，此处不重复
        if(action === 'reject') toast('已驳回', 'info');
        if(action === 'approve' && rec.traineeName) checkAndAutoGraduate(rec.traineeName, rec.sessionId);
        return;
      }
      // F02 审批：先收集表单数据，再推进工作流
      else if(code === 'F02') {
        DB = loadData();
        const rec = DB.records.find(r => r.id === currentEditingRecord.id);
        if(!rec) { toast('记录不存在','error'); return; }
        if(['已完成','已审核'].includes(rec.status)) { toast('该记录已完成','error'); return; }

        // 收集当前步骤的评分数据（所有16项，用于合并保存）
        const formData = {};
        formData.trainee = document.getElementById('f02-name')?.value || '';
        formData.master = document.getElementById('f02-mentor')?.value || '';
        formData.joindate = document.getElementById('f02-joindate')?.value || '';
        formData.f02Week = currentF02Week;
        formData.scores = [];
        const isMentorPhase = currentF02Step === 'master';
        F02_ITEMS.forEach((item, i) => {
          const weekIdx = Math.floor(i/4);
          if(isMentorPhase && weekIdx + 1 !== currentF02Week) return;
          const mentorEl = document.querySelectorAll('.f02-mentor')[i];
          const selfEl = document.querySelectorAll('.f02-self')[i];
          const superEl = document.querySelectorAll('.f02-super')[i];
          if(mentorEl) {
            formData.scores.push({ item:item[1], mentor:mentorEl.value, self:selfEl?.value||'', supervisor:superEl?.value||'', week:weekIdx+1 });
          }
        });
        formData.total = document.getElementById('f02-total')?.textContent || '';
        formData.grade = document.getElementById('f02-grade')?.textContent || '';

        // 合并数据到记录（不覆盖前序步骤的数据）
        if(!rec.data) rec.data = {};
        if(formData.trainee) rec.data.trainee = formData.trainee;
        if(formData.master) rec.data.master = formData.master;
        if(formData.joindate) rec.data.joindate = formData.joindate;
        if(formData.f02Week) rec.data.f02Week = formData.f02Week;
        // 按步骤保存评分（合并而非覆盖，保留前序周次数据）
        const _weekStart = (currentF02Week - 1) * 4;
        if(currentF02Step === 'master') {
          if(!rec.data.f02MentorScores || rec.data.f02MentorScores.length < 16) rec.data.f02MentorScores = new Array(16).fill(null);
          formData.scores.forEach((s, i) => { rec.data.f02MentorScores[_weekStart + i] = s.mentor; });
          rec.data.f02Mentor = formData.master;
        } else if(currentF02Step === 'trainee') {
          if(!rec.data.f02TraineeScores || rec.data.f02TraineeScores.length < 16) rec.data.f02TraineeScores = rec.data.f02TraineeScores || new Array(16).fill(null);
          const allSelf = [...document.querySelectorAll('.f02-self')];
          allSelf.forEach((el, i) => { if(el.value) rec.data.f02TraineeScores[i] = parseFloat(el.value); });
        } else if(currentF02Step === 'manager') {
          if(!rec.data.f02ManagerScores || rec.data.f02ManagerScores.length < 16) rec.data.f02ManagerScores = rec.data.f02ManagerScores || new Array(16).fill(null);
          const allSuper = [...document.querySelectorAll('.f02-super')];
          allSuper.forEach((el, i) => { if(el.value) rec.data.f02ManagerScores[i] = parseFloat(el.value); });
        }
        if(formData.total) rec.data.total = formData.total;
        if(formData.grade) rec.data.grade = formData.grade;

        // 校验当前用户有权推进工作流
        if(!canUserApproveStep(rec.code, rec.wfStep, rec)) {
          const _step = getWorkflowStep(rec.code, rec.wfStep);
          toast('当前步骤需要 ' + getRoleLabel(_step?.role) + ' 操作', 'error');
          return;
        }

        // 推进工作流（F02 周循环：manager完成当周后，若<4周则回到master开启下周）
        if(currentF02Step === 'manager' && currentF02Week < 4) {
          currentF02Week = currentF02Week + 1;
          rec.f02Week = currentF02Week;
          rec.data.f02Week = currentF02Week;
          rec.wfStep = 'master'; rec.status = '待师傅评分'; rec.f02Step = 'master';
          rec.data.f02Step = 'master';
          rec.reviewLogs = rec.reviewLogs || [];
          rec.reviewLogs.unshift({ action:'score', step:'manager', stepLabel:`主管评分 - 第${currentF02Week - 1}周`, reviewer:currentUser?.displayName||'', reviewerRole:'主管', reviewTime:fmtNow(), comment:'' });
          // 显式推送 wf_step=master 到服务端（跳过 advanceWorkflow 的静态流转）
          await pushWorkflowToServer(rec, 'approve');
        } else {
          advanceWorkflow(rec, '', 'approve');
          await pushWorkflowToServer(rec, 'approve');
        }
        if(!persistDB(DB)) return;
        await waitForSync(5000);
        closeModal('modal-F02', true);
        currentEditingRecord = null;
        currentF02Record = null;
        clearF02Draft();
        renderFormList();
        updatePendingBadge();
        if(rec.wfStep === 'completed') {
          toast('F-02 评分表已完成全部流程');
        } else {
          const nextStep = getWorkflowStep(rec.code, rec.wfStep);
          toast('已提交，流转至：' + (nextStep?.label || '下一步'));
        }
        if(rec.traineeName) checkAndAutoGraduate(rec.traineeName, rec.sessionId);
        return;
      }
    }
  }

  // F03-F14 审批操作 → 直接推进工作流
  if(!['F01','F02'].includes(code) && currentEditingRecord) {
    DB = loadData();
    const rec = DB.records.find(r => r.id === currentEditingRecord.id);
    if(!rec) { toast('记录不存在','error'); return; }
    if(['已完成','已审核'].includes(rec.status)) { toast('该记录已审核完成','error'); return; }

    const wf = getWorkflowConfig(code);
    if(wf && canUserApproveStep(code, rec.wfStep, rec)) {
      advanceWorkflow(rec, '', 'approve');
      rec.reviewer = currentUser?.displayName || currentUser?.name || '';
      await pushWorkflowToServer(rec, 'approve');
      persistDB(DB); await waitForSync(5000);
      toast('✅ 审核通过', 'success');
    } else if (!wf) {
      // 无工作流的表单：直接标记审核通过
      rec.status = '已审核';
      rec.reviewer = currentUser?.displayName || currentUser?.name || '';
      rec.reviewTime = fmtNow();
      persistDB(DB); await waitForSync(5000);
      toast('✅ 审核通过', 'success');
    } else {
      toast('您无权执行此操作', 'error');
      return;
    }
    closeModal('modal-' + code, true);
    currentEditingRecord = null;
    renderFormList();
    updatePendingBadge();
    return;
  }

  // 添加到记录
  DB = loadData();
  const name = FORM_NAMES[code]||code;
  const now = fmtDate(new Date());
  // F01 必须使用当前登录用户作为徒弟姓名
  let traineeName = '';
  let traineeId = '';
  if(code === 'F01' && currentUser?.role === 'trainee') {
    traineeName = currentUser.displayName || currentUser.name || '';
    const found = DB.trainees.find(t => t.name === traineeName);
    if(found) traineeId = found.id;
  } else {
    // 其他表单：从表单输入框获取
    const nameEl = document.getElementById(code==='F01'?'f01-name':code==='F02'?'f02-name':code==='F03'?'f03-trainee':code==='F04'?'f04-trainee':code==='F05'?'f05-trainee':code==='F06'?'f06-name':code==='F07'?'f07-name':code==='F08'?'f08-trainee':code==='F09'?'f09-trainee':code==='F13'?'f13-trainee':'sf-trainee')||
                   document.getElementById('sf-name')||document.getElementById('sf-trainee');
    if(nameEl) traineeName = nameEl.value.trim();
    const found = DB.trainees.find(t => t.name === traineeName);
    if(found) traineeId = found.id;
  }
  // 确保 F01 的 traineeName 不为空（回退到表单输入框）
  if(code === 'F01' && !traineeName) {
    const nameEl = document.getElementById('f01-name');
    if(nameEl) traineeName = nameEl.value.trim();
  }

  // 收集表单字段数据（使用共享函数）
  const formData = collectFormData(code);

  // 获取表单模态框中的组织架构字段
  const orgCenter = formData.orgCenter || '';
  const orgDept1 = formData.orgDept1 || '';
  const orgDept2 = formData.orgDept2 || '';

  // ── F02 周循环工作流：每周 师傅→徒弟→主管，4周后专员汇总 ──
  if(code === 'F02') {
    const scores = collectF02Scores();
    const traineeNameVal = document.getElementById('f02-name')?.value?.trim() || traineeName || '—';

    if(currentF02Record) {
      const rec = DB.records.find(r => r.id === currentF02Record.id);
      if(!rec) { toast('记录不存在', 'error'); return; }
      if(!canUserApproveStep('F02', rec.wfStep || currentF02Step || 'master', rec)) {
        toast('您无权处理当前F02步骤', 'error'); return;
      }
      rec.data = rec.data || {};
      rec.data.f02Mentor = document.getElementById('f02-mentor')?.value || '';
      rec.data.f02Joindate = document.getElementById('f02-joindate')?.value || '';

      const weekStart = (currentF02Week - 1) * 4;
      const nowWeek = fmtNow();

      // ── 师傅填当周4项 ──
      if(currentF02Step === 'master') {
        if(!rec.f02MentorScores || rec.f02MentorScores.length < 16) rec.f02MentorScores = rec.data?.f02MentorScores ? [...rec.data.f02MentorScores] : new Array(16).fill(null);
        scores.mentorScores.forEach((s, i) => { rec.f02MentorScores[weekStart + i] = s; });
        rec.data.f02MentorScores = rec.f02MentorScores;
        rec.f02Week = currentF02Week; rec.data.f02Week = currentF02Week;
        rec.reviewLogs = rec.reviewLogs || [];
        rec.reviewLogs.unshift({ action:'score', step:'master', stepLabel:`师傅评分 - 第${currentF02Week}周`, reviewer:currentUser?.displayName||'', reviewerRole:'师傅', reviewTime:nowWeek, comment:'' });
        // 当周填完，推进到徒弟自评
        rec.wfStep = 'trainee'; rec.status = '待学员自评'; rec.f02Step = 'trainee';
        rec.data.f02Step = 'trainee';
        persistDB(DB); await waitForSync(5000);
        closeModal('modal-F02', true);
        toast(`✅ 第${currentF02Week}周师傅评分已保存，等待徒弟自评`, 'success');
        renderFormList(); updatePendingBadge(); return;
      }

      // ── 徒弟填当周4项自评 ──
      if(currentF02Step === 'trainee') {
        if(!rec.f02TraineeScores || rec.f02TraineeScores.length < 16) rec.f02TraineeScores = rec.data?.f02TraineeScores ? [...rec.data.f02TraineeScores] : new Array(16).fill(null);
        scores.traineeScores.forEach((s, i) => { rec.f02TraineeScores[weekStart + i] = s; });
        rec.data.f02TraineeScores = rec.f02TraineeScores;
        rec.reviewLogs = rec.reviewLogs || [];
        rec.reviewLogs.unshift({ action:'score', step:'trainee', stepLabel:`徒弟自评 - 第${currentF02Week}周`, reviewer:currentUser?.displayName||'', reviewerRole:'徒弟', reviewTime:nowWeek, comment:'' });
        // 当周填完，推进到主管评分
        rec.wfStep = 'manager'; rec.status = '待主管评分'; rec.f02Step = 'manager';
        rec.data.f02Step = 'manager';
        persistDB(DB); await waitForSync(5000);
        closeModal('modal-F02', true);
        toast(`✅ 第${currentF02Week}周徒弟自评已保存，等待主管评分`, 'success');
        renderFormList(); updatePendingBadge(); return;
      }

      // ── 主管填当周4项评分 ──
      if(currentF02Step === 'manager') {
        if(!rec.f02ManagerScores || rec.f02ManagerScores.length < 16) rec.f02ManagerScores = rec.data?.f02ManagerScores ? [...rec.data.f02ManagerScores] : new Array(16).fill(null);
        scores.managerScores.forEach((s, i) => { rec.f02ManagerScores[weekStart + i] = s; });
        rec.data.f02ManagerScores = rec.f02ManagerScores;
        rec.reviewLogs = rec.reviewLogs || [];
        rec.reviewLogs.unshift({ action:'score', step:'manager', stepLabel:`主管评分 - 第${currentF02Week}周`, reviewer:currentUser?.displayName||'', reviewerRole:'主管', reviewTime:nowWeek, comment:'' });
        if(currentF02Week < 4) {
          // 还有下周，回到师傅评分下一周
          currentF02Week = currentF02Week + 1;
          rec.f02Week = currentF02Week; rec.data.f02Week = currentF02Week;
          rec.wfStep = 'master'; rec.status = '待师傅评分'; rec.f02Step = 'master';
          rec.data.f02Step = 'master';
          persistDB(DB); await waitForSync(5000);
          closeModal('modal-F02', true);
          toast(`✅ 第${currentF02Week - 1}周主管评分已保存，请继续第${currentF02Week}周`, 'success');
          renderFormList(); updatePendingBadge(); return;
        } else {
          // 4周全部完成，推进到专员汇总
          rec.wfStep = 'trainer'; rec.status = '待培训终审'; rec.f02Step = 'trainer';
          rec.data.f02Step = 'trainer';
          persistDB(DB); await waitForSync(5000);
          closeModal('modal-F02', true);
          toast('✅ 4周评分全部完成，等待专员汇总', 'success');
          renderFormList(); updatePendingBadge(); return;
        }
      }

      // ── 专员汇总（最终步骤）──
      if(currentF02Step === 'trainer') {
        rec.wfStep = 'completed'; rec.status = '已完成';
        const s = calcF02Score();
        if(s.finalScore !== null) { rec.data.total = s.finalScore; rec.data.grade = s.grade; rec.score = s.finalScore; rec.grade = s.grade; }
        rec.reviewLogs = rec.reviewLogs || [];
        rec.reviewLogs.unshift({ action:'approve', step:'trainer', stepLabel:'专员汇总', reviewer:currentUser?.displayName||'', reviewerRole:'培训/人才发展', reviewTime:fmtNow(), comment:'' });
        rec.reviewer = currentUser?.displayName || ''; rec.reviewTime = fmtNow();
        persistDB(DB); await waitForSync(5000);
        closeModal('modal-F02', true);
        toast('✅ F-02评分表已完成全部流程', 'success');
        renderFormList(); updatePendingBadge(); return;
      }
    } else {
      // 检查是否已有该学员的 F02 待处理记录（避免重复创建）
      // 取最新的那条待处理记录
      const existingF02List = DB.records.filter(r =>
        r.code === 'F02' &&
        r.traineeName === traineeNameVal &&
        r.wfStep !== 'completed' &&
        r.status !== '已完成' && r.status !== '已审核' && r.status !== '已驳回'
      ).sort((a, b) => (b.submitTime || '').localeCompare(a.submitTime || ''));
      const existingF02 = existingF02List[0] || null;
      // 清理多余的重复记录，只保留最新的一条
      if(existingF02List.length > 1) {
        const keepId = existingF02.id;
        DB.records = DB.records.filter(r => !(r.code === 'F02' && r.traineeName === traineeNameVal && r.id !== keepId && r.wfStep !== 'completed' && r.status !== '已完成' && r.status !== '已审核'));
        persistDB(DB); await waitForSync(5000);
      }
      if(existingF02) {
        // 已有待处理记录，加载并继续
        currentF02Record = existingF02;
        const wfToOldF02 = { master: 'new', trainee: 'mentor', manager: 'trainee', trainer: 'manager', completed: 'completed' };
        currentF02Step = existingF02.wfStep || existingF02.f02Step || 'master';
        const savedWeek = existingF02.f02Week || existingF02.data?.f02Week;
        if(savedWeek) currentF02Week = savedWeek;
        else {
          const mentorScores = existingF02.data?.f02MentorScores || existingF02.f02MentorScores || [];
          const filledCount = mentorScores.filter(s => s !== '' && s !== undefined && s !== null).length;
          currentF02Week = Math.min(Math.floor(filledCount / 4) + 1, 4);
        }
        // 更新记录
        const rec = existingF02;
        if(!canUserApproveStep('F02', rec.wfStep || currentF02Step || 'master', rec)) {
          toast('您无权处理当前F02步骤', 'error');
          return;
        }
        rec.data = rec.data || {};
        rec.data.f02Mentor = document.getElementById('f02-mentor')?.value || '';
        rec.data.f02Joindate = document.getElementById('f02-joindate')?.value || '';

        if(currentF02Step === 'master') {
          if(!rec.f02MentorScores || rec.f02MentorScores.length === 0) rec.f02MentorScores = rec.data?.f02MentorScores ? [...rec.data.f02MentorScores] : [];
          const weekStart = (currentF02Week - 1) * 4;
          scores.mentorScores.forEach((s, i) => {
            rec.f02MentorScores[weekStart + i] = s;
          });
          if(!rec.data) rec.data = {}; rec.data.f02MentorScores = rec.f02MentorScores;
          rec.f02Week = currentF02Week;
          if(!rec.data) rec.data = {}; rec.data.f02Week = rec.f02Week;

          const _ms3 = rec.data?.f02MentorScores || rec.f02MentorScores || [];
          const _filled3 = _ms3.filter(s => s !== '' && s !== undefined && s !== null).length;
          const _nextWeek3 = _filled3 < 16 ? Math.min(Math.floor(_filled3 / 4) + 1, 4) : null;
          if(_nextWeek3 && _nextWeek3 !== currentF02Week) {
            currentF02Week = _nextWeek3;
            rec.f02Week = currentF02Week;
            if(!rec.data) rec.data = {}; rec.data.f02Week = currentF02Week;
            rec.status = '待师傅评分';
            persistDB(DB); await waitForSync(5000);
            closeModal('modal-F02', true);
            toast(`✅ 第${currentF02Week - 1}周评分已保存，请继续第${_nextWeek3}周评分`, 'success');
            renderFormList();
            updatePendingBadge();
            return;
          }
          // 4周完成，进入徒弟自评
          persistDB(DB); await waitForSync(5000);
          const nextWfStep = getNextWorkflowStep('F02', rec.wfStep || 'master');
          if(nextWfStep) {
            rec.wfStep = nextWfStep.id;
            rec.status = nextWfStep.status;
          }
          rec.f02Step = rec.wfStep || 'trainee';
          if(!rec.data) rec.data = {}; rec.data.f02Step = rec.f02Step;
        } else if(currentF02Step === 'trainee') {
          // 合并而非覆盖（保留前序周次数据）
          if(!rec.data) rec.data = {};
          if(!rec.data.f02TraineeScores || rec.data.f02TraineeScores.length < 16) rec.data.f02TraineeScores = rec.data.f02TraineeScores || new Array(16).fill(null);
          const _weekStart1 = (currentF02Week - 1) * 4;
          scores.traineeScores.forEach((s, i) => { if(s !== null && s !== '') rec.data.f02TraineeScores[_weekStart1 + i] = s; });
          rec.f02TraineeScores = rec.data.f02TraineeScores;
          const nextWfStep = getNextWorkflowStep('F02', rec.wfStep);
          if(nextWfStep) { rec.wfStep = nextWfStep.id; rec.status = nextWfStep.status; }
          const wfToF02 = { master: 'new', trainee: 'mentor', manager: 'trainee', trainer: 'manager', completed: 'completed' };
          rec.f02Step = rec.wfStep || rec.f02Step;
          if(!rec.data) rec.data = {}; rec.data.f02Step = rec.f02Step;
        } else if(currentF02Step === 'manager') {
          // 合并而非覆盖（保留前序周次数据）
          if(!rec.data) rec.data = {};
          if(!rec.data.f02ManagerScores || rec.data.f02ManagerScores.length < 16) rec.data.f02ManagerScores = rec.data.f02ManagerScores || new Array(16).fill(null);
          const _weekStart2 = (currentF02Week - 1) * 4;
          scores.managerScores.forEach((s, i) => { if(s !== null && s !== '') rec.data.f02ManagerScores[_weekStart2 + i] = s; });
          rec.f02ManagerScores = rec.data.f02ManagerScores;
          // 周循环：manager完成当周后，若<4周则回到master开启下周
          if(currentF02Week < 4) {
            currentF02Week = currentF02Week + 1;
            rec.f02Week = currentF02Week; rec.data.f02Week = currentF02Week;
            rec.wfStep = 'master'; rec.status = '待师傅评分'; rec.f02Step = 'master';
            rec.data.f02Step = 'master';
          } else {
            const nextWfStep = getNextWorkflowStep('F02', rec.wfStep);
            if(nextWfStep) { rec.wfStep = nextWfStep.id; rec.status = nextWfStep.status; }
            else { rec.wfStep = 'completed'; rec.status = '已完成'; }
            rec.f02Step = rec.wfStep || rec.f02Step;
            rec.data.f02Step = rec.f02Step;
          }
        }

        // 计算综合得分（仅 completed 阶段）
        if(rec.wfStep === 'completed') {
          const s = calcF02Score();
          if(s.finalScore !== null) {
            rec.data.total = s.finalScore;
            const found = DB.trainees.find(t => t.name === traineeNameVal);
            if(found) found.score = s.finalScore;
          }
        }

        persistDB(DB); await waitForSync(5000);
        clearF02Draft();
        toast(`✅ 已提交！`, 'success');
        closeModal('modal-F02', true);
        renderFormList();
        updatePendingBadge();
        return;
      }

      // 确实没有待处理记录，创建新记录
      const newRec = {
        id: genId('r'),
        traineeId, traineeName: traineeNameVal,
        code, name,
        submitTime: now,
        status: '待师傅评分',
        data: {
          ...formData,
          f02Mentor: document.getElementById('f02-mentor')?.value || '',
          f02Joindate: document.getElementById('f02-joindate')?.value || '',
          f02Week: currentF02Week,
          f02MentorScores: scores.mentorScores,
          f02TraineeScores: [],
          f02ManagerScores: [],
        },
        f02Step: 'master',
        f02Week: currentF02Week,
        wfStep: 'master',
        f02MentorScores: scores.mentorScores,
        f02TraineeScores: [],
        f02ManagerScores: [],
        sessionId: (() => {
          // F02 由师傅创建，需要关联学员的 session（不是师傅自己的）
          const traineeSession = DB.sessions.find(s => s.traineeName === traineeNameVal && s.status === 'active');
          return traineeSession?.id || ensureSessionId();
        })(),
        submitterCenter: orgCenter || currentUser?.orgCenter || '',
        submitterDept1: orgDept1 || currentUser?.orgDept1 || '',
        submitterDept2: orgDept2 || currentUser?.orgDept2 || '',
        submitterPosition: currentUser?.orgPosition || '',
        submitterLevel: currentUser?.orgLevel || '',
        submitterName: currentUser?.displayName || '',
        reviewer: getAutoReviewer('F02', formData),
      };
      DB.records.push(newRec);
      if(!persistDB(DB)) return;
      clearF02Draft();
      toast('评分表已创建，等待师傅评分！', 'success');
      closeModal('modal-F02', true);
      renderFormList();
      return;
    }
  }

  // ── 其他表单：创建新记录 ──
  // F11 师傅资格认证自动审核；F06/F07 走 trainee→master 工作流，避免状态已审核但 wfStep 仍待处理的分裂状态。
  const autoReviewCodes = ['F11'];
  const isAutoReview = autoReviewCodes.includes(code);
  
  // 确保 F01 的 data.trainee 与 traineeName 同步
  if(code === 'F01') {
    formData.trainee = traineeName;
  }

  const newRec = {
    id: genId('r'),
    traineeId, traineeName: traineeName || '—',
    submitterName: currentUser?.displayName || currentUser?.name || '',
    code, name,
    submitTime: now,
    status: isAutoReview ? '已审核' : (code === 'F01' ? '待师傅审批' : '待审核'),
    data: formData,
    sessionId: (() => {
      // 非学员角色创建表单时，关联学员的 session
      const traineeSession = traineeName ? DB.sessions.find(s => s.traineeName === traineeName && s.status === 'active') : null;
      return traineeSession?.id || ensureSessionId();
    })(),
    submitterCenter: orgCenter || currentUser?.orgCenter || '',
    submitterDept1: orgDept1 || currentUser?.orgDept1 || '',
    submitterDept2: orgDept2 || currentUser?.orgDept2 || '',
    submitterPosition: currentUser?.orgPosition || '',
    submitterLevel: currentUser?.orgLevel || '',
    reviewer: isAutoReview ? '系统自动审核' : getAutoReviewer(code, formData),
    reviewTime: isAutoReview ? now : null,
    // 工作流引擎字段
    wfStep: (() => {
      const wf = getWorkflowConfig(code);
      return wf?.steps ? (wf.steps[0]?.id || '') : '';
    })(),
    // F01审批流程字段（向后兼容）
    ...(code === 'F01' && {
      f01Step: 'new',
      f01MentorApproval: null,
      f01ManagerApproval: null,
    }),
  };
  DB.records.push(newRec);

  // 循环表单次数只在审核完成后计入，见 handleWorkflowComplete → markCycleCompleted。

  // ── F11 自动审核提示 ──
  if(code === 'F11' && isAutoReview) {
    toast('✅ 师傅资格认证已自动审核通过！', 'success');
  }

  if(!persistDB(DB)) return;

  // ── 推进工作流（除F01/F02有特殊处理外；自动审核表单和单步表单跳过advanceWorkflow） ──
  // 单步表单由服务端自动标记完成，前端不应再推进（否则 wfStep 变为 completed 导致同步循环报错）
  const _wfSteps = getWorkflowConfig(code)?.steps || [];
  const _isSingleStep = _wfSteps.length <= 1;
  // 单步表单：直接触发完成回调（markCycleCompleted 等），不走 advanceWorkflow
  if(_isSingleStep && !['F01','F02'].includes(code)) {
    const wf = getWorkflowConfig(code);
    if(wf) handleWorkflowComplete(newRec, wf);
  }
  if(!['F01','F02'].includes(code) && !isAutoReview && !_isSingleStep) {
    const wf = getWorkflowConfig(code);
    if(wf) {
      advanceWorkflow(newRec, '', 'submit');
      // advanceWorkflow会覆盖reviewer为当前用户，需要重新设置正确的审核者
      newRec.reviewer = getAutoReviewer(code, formData);
      persistDB(DB);
      if(!(await waitForSync(5000))) {
        toast('服务器同步失败，本次提交未确认入库，请稍后重试或联系管理员', 'error');
        return;
      }
    }
  }

  // ── F-01提交后：自动设置带教计时零点，更新学员状态，并创建/更新带教任务 ──
  if(code === 'F01') {
    const startDate = document.getElementById('f01-start')?.value || fmtDate(new Date());
    const f01TraineeName = document.getElementById('f01-name')?.value?.trim();
    const masterName = document.getElementById('f01-mentor')?.value?.trim();
    const userRole = currentUser?.role;

    // 使用工作流引擎判断当前步骤
    const wf = getWorkflowConfig('F01');
    const rec = DB.records.find(r => r.id === currentEditingRecord?.id) || DB.records[DB.records.length - 1];
    const currentWfStep = rec?.wfStep || 'trainee';
    const stepConfig = wf ? getWorkflowStep('F01', currentWfStep) : null;

    // 判断操作类型
    const isTraineeSubmit = (userRole === 'trainee' && currentWfStep === 'trainee');
    const isMasterApproval = (userRole === 'master' && currentWfStep === 'master');
    const isManagerApproval = (userRole === 'manager' && currentWfStep === 'manager');

    // 如果是新表单提交（徒弟填写）
    if(isTraineeSubmit) {
      // 创建/更新带教任务 session
      if(f01TraineeName) {
        // 优先复用记录已关联的 session（避免 ensureSessionId 和此处重复创建）
        let session = (rec?.sessionId) ? DB.sessions.find(s => s.id === rec.sessionId) : null;
        if(!session) session = DB.sessions.find(s => s.traineeName === f01TraineeName && s.status === 'active');
        if(!session) {
          session = {
            id: genId('s'),
            traineeId: '',
            traineeName: f01TraineeName,
            masterName: masterName || '',
            startDate,
            status: 'active',
            cycleCounts: { F03: 0, F04: 0, F05: 0, F06: 0, F07: 0 },
          };
          DB.sessions.push(session);
        } else {
          session.startDate = startDate;
          if(masterName) session.masterName = masterName;
        }
        // 关键修复：将 session.id 链接到 record，否则完成时无法触发解锁链
        if(rec && session.id) {
          rec.sessionId = session.id;
        }
      }
      // 推进工作流：trainee → master
      if(rec && wf) {
        advanceWorkflow(rec, '', 'submit');
        persistDB(DB); await waitForSync(5000);
      }
      toast('带教协议已提交，等待师傅审批！', 'success');
      closeModal('modal-F01', true);
      renderFormList();
      return;
    }
    // 如果是师傅或主管审批 — 使用工作流引擎
    else if(isMasterApproval || isManagerApproval) {
      const action = document.getElementById('f01-action-buttons')?.dataset?.action || 'approve';
      const comment = document.getElementById('f01-review-comment')?.value?.trim() || '';

      if(action === 'reject' && !comment) {
        toast('驳回时必须填写审批意见', 'error');
        return;
      }

      if(rec) {
        // 记录审批详情（兼容旧字段）
        if(isMasterApproval) {
          rec.f01MentorApproval = { status: action, comment, time: fmtNow(), approver: currentUser?.displayName || '' };
        } else {
          rec.f01ManagerApproval = { status: action, comment, time: fmtNow(), approver: currentUser?.displayName || '' };
        }

        // 使用工作流引擎推进（单一状态源）
        advanceWorkflow(rec, comment, action);

        // 从 wfStep 同步旧 f01Step（向后兼容）
        const wfToOldF01 = { trainee: 'new', master: 'mentor', manager: 'manager', completed: 'completed' };
        rec.f01Step = wfToOldF01[rec.wfStep] || rec.f01Step;

        // 直接 PUT 审批结果到服务端
        await pushWorkflowToServer(rec, action);
        // 持久化（createTraineeFromF01 可能已修改 DB.trainees）
        persistDB(DB); await waitForSync(5000);

        if(action === 'approve') {
          if(isMasterApproval) {
            toast('师傅审批通过，等待主管审批！', 'success');
          }
          // 主管审批通过的 toast 由 handleWorkflowComplete → createTraineeFromF01 触发
        } else {
          toast(isMasterApproval ? '师傅审批驳回' : '主管审批驳回', 'error');
        }
        closeModal('modal-F01', true);
        renderFormList();
        updatePendingBadge();
      }
    }
  }

  // ── F-09/F-10提交后：触发F-02最终师傅得分重算并提示 ──
  if(code === 'F09' || code === 'F10') {
    const mentorName = document.getElementById(code==='F09'?'f09-mentor':'f10-mentor')?.value?.trim();
    const traineeName = document.getElementById(code==='F09'?'f09-trainee':'sf-trainee')?.value?.trim();
    const f02Rec = DB.records.find(r =>
      r.code === 'F02' &&
      (r.traineeName === traineeName || r.data?.trainee === traineeName) &&
      ['已提交','待审核','已审核','已完成'].includes(r.status)
    );
    if(f02Rec) {
      const f09Recs = DB.records.filter(r =>
        r.code==='F09' && ['已提交','待审核','已审核','已完成'].includes(r.status) &&
        (r.data?.trainee===traineeName || r.traineeName===traineeName)
      );
      const f10Recs = DB.records.filter(r =>
        r.code==='F10' && ['已提交','待审核','已审核','已完成'].includes(r.status) &&
        (r.data?.['sf-mentor']===mentorName || r.data?.mentor===mentorName)
      );
      if(f09Recs.length > 0) {
        const s9 = f09Recs.map(r => {
          // F09有10个维度(s1-s10)，每项满分10分，总分100
          let sum = 0;
          for(let i=1;i<=10;i++) { sum += getNumVal(r.data, `s${i}`, `sf-s${i}`); }
          return sum;
        });
        f02Rec.data = f02Rec.data || {};
        f02Rec.data.traineeScore = Math.round(s9.reduce((a,b)=>a+b,0)/s9.length * 10)/10;
      }
      if(f10Recs.length > 0) {
        const s10 = f10Recs.map(r => {
          // F10有7个维度(s1-s7)，加权总分100
          let sum = 0;
          for(let i=1;i<=7;i++) { sum += getNumVal(r.data, `s${i}`, `sf-s${i}`); }
          return sum;
        });
        f02Rec.data.supervisorScore = Math.round(s10.reduce((a,b)=>a+b,0)/s10.length * 10)/10;
      }
      if(f02Rec.data.traineeScore || f02Rec.data.supervisorScore) {
        // P0修复：base 取纯师傅均分（从 f02MentorScores 计算），而非已加权的 total
        const mentorScores = f02Rec.data?.f02MentorScores || [];
        const validScores = mentorScores.filter(v => v !== '' && v !== null && v !== undefined && !isNaN(parseFloat(v)));
        const base = validScores.length > 0
          ? Math.round(validScores.reduce((a, b) => a + parseFloat(b), 0) / validScores.length * 10) / 10
          : 0;
        const ts   = f02Rec.data.traineeScore || 0;
        const ss   = f02Rec.data.supervisorScore || 0;
        const newFinal = Math.round((base * 0.6 + ss * 0.2 + ts * 0.2) * 10) / 10;
        f02Rec.data.finalScore = newFinal;
        const trainee = DB.trainees.find(t => t.name === traineeName);
        if(trainee) trainee.score = newFinal;
        toast(`✅ 已自动更新 ${traineeName} 的师傅综合得分为 ${newFinal} 分`, 'success');
      }
    }
  }

  // F13 是出师后60天对标报告，不得在提交待审核阶段反向修改学员出师状态。

  // 关闭模态框
  closeModal('modal-'+code, true);

  // 根据表单类型显示不同的提示信息（F01/F04/F06/F07/F11 已在上方单独提示，不重复）
  const toastMessages = {
    'default': '表单已提交，等待审核'
  };
  if (!['F01','F04','F06','F07','F11'].includes(code)) {
    toast(toastMessages[code] || toastMessages['default']);
  }
  renderFormList();
  updatePendingBadge();
  closeModal('modal-' + code, true);
  // 刷新进度追踪和数据看板（如果当前可见），确保 cycleCounts 实时更新
  try {
    if(!document.getElementById('view-progress')?.classList.contains('hidden')) { renderProgressView(); renderGantt(); }
    if(!document.getElementById('view-dashboard')?.classList.contains('hidden')) renderDashboard();
  } catch(_e) { /* view refresh is best effort */ }
  } catch (e) {
    console.error('[submitForm] save failed:', e);
    _dataCache = null;
    DB = loadData();
    renderFormList();
    toast('提交未能同步到服务器，请重试', 'error');
  } finally {
    _submitLock = false;
    // 恢复提交按钮状态
    if(_submitBtn) { _submitBtn.disabled = false; _submitBtn.textContent = _origBtnText; _submitBtn.style.opacity = ''; }
  }
}

// ============================================================
// F-02 多阶段协同打分
// ============================================================
const F02_ITEMS = [
  ['第一周','产品知识了解',100],['第一周','话术基础掌握',100],['第一周','沟通礼仪规范',100],['第一周','合规意识',100],
  ['第二周','产品话术流畅度',100],['第二周','客户异议初步处理',100],['第二周','跟单实战表现',100],['第二周','录音拆解能力',100],
  ['第三周','独立话术演练',100],['第三周','客户需求挖掘',100],['第三周','业绩转化意识',100],['第三周','自我复盘质量',100],
  ['第四周','综合话术评估',100],['第四周','客户维护技巧',100],['第四周','合规实操验证',100],['第四周','出师综合表现',100],
];

let currentF02Step = 'master'; // 'new' | 'mentor' | 'trainee' | 'manager' | 'completed'
let currentF02Record = null; // 当前编辑的 F02 记录
let currentF02Week = 1; // 当前评分周次 (1-4)

// F-02 姓名变更：自动检测当前周次并刷新表格
function onF02NameChange() {
  const name = document.getElementById('f02-name')?.value?.trim();
  if(!name) return;
  // 自动填充师傅和入职日期
  const mentorEl = document.getElementById('f02-mentor');
  const joinEl = document.getElementById('f02-joindate');
  // 优先从 session 获取
  const session = DB.sessions?.find(s => s.traineeName === name && s.status === 'active');
  if(session) {
    if(mentorEl && !mentorEl.value) mentorEl.value = session.masterName || '';
    if(joinEl && !joinEl.value) joinEl.value = session.startDate || '';
  }
  // session 没有时从 trainees 表获取
  const trainee = DB.trainees?.find(t => t.name === name);
  if(trainee) {
    if(mentorEl && !mentorEl.value) mentorEl.value = trainee.mentor || '';
    if(joinEl && !joinEl.value) joinEl.value = trainee.joinDate || '';
  }
  // 自动检测当前周次
  const nextWeek = getF02NextWeek(name);
  if(nextWeek) {
    currentF02Week = nextWeek;
    initF02ScoreTable(null);
    toast(`📅 当前为第${nextWeek}周，请填写本周考核评分`, 'info');
  } else {
    toast('该学员4周考核已全部完成', 'success');
  }
}

// ── F-02 草稿自动保存/恢复 ──
function saveF02Draft() {
  const draft = {
    step: currentF02Step,
    recordId: currentF02Record?.id || null,
    mentor: document.getElementById('f02-mentor')?.value || '',
    joindate: document.getElementById('f02-joindate')?.value || '',
    mentorScores: [...document.querySelectorAll('.f02-mentor')].map(el => el.value),
    traineeScores: [...document.querySelectorAll('.f02-self')].map(el => el.value),
    managerScores: [...document.querySelectorAll('.f02-super')].map(el => el.value),
    savedAt: fmtNow(),
  };
  try {
    localStorage.setItem('F02_DRAFT', JSON.stringify(draft));
  } catch(e) { /* 静默失败 */ }
}

function loadF02Draft() {
  try {
    const raw = localStorage.getItem('F02_DRAFT');
    if(!raw) return null;
    return JSON.parse(raw);
  } catch(e) { return null; }
}

function clearF02Draft() {
  try { localStorage.removeItem('F02_DRAFT'); } catch(e) { /* 静默 */ }
}

const F02_STEPS = {
  master: { label: '师傅评分', btnText: '提交师傅评分', status: '待师傅评分', role: 'master' },
  trainee: { label: '徒弟自评', btnText: '提交徒弟自评', status: '待学员自评', role: 'trainee' },
  manager: { label: '主管评分', btnText: '提交主管评分', status: '待主管评分', role: 'manager' },
  trainer: { label: '专员汇总', btnText: '完成汇总', status: '待培训终审', role: 'trainer' },
  completed: { label: '已完成', btnText: '查看详情', status: '已完成', role: null },
};

// ── F-02 周期评分：自动检测当前带教周次 ──
function getF02CurrentWeek(traineeName) {
  // 查找该学员的 active session
  const session = DB.sessions?.find(s => s.traineeName === traineeName && s.status === 'active');
  if(!session || !session.startDate) return 1; // 默认第1周
  const start = new Date(session.startDate);
  const now = new Date();
  const daysDiff = Math.floor((now - start) / (1000 * 60 * 60 * 24));
  // 每7天为一周，最多4周
  return Math.min(Math.max(Math.ceil(daysDiff / 7), 1), 4);
}

// 获取某学员F02各周已完成状态
function getF02WeekStatus(traineeName) {
  const recs = DB.records?.filter(r => r.code === 'F02' && r.traineeName === traineeName) || [];
  const weekStatus = [false, false, false, false];
  recs.forEach(r => {
    // 已完成/已审核的记录
    if(r.status === '已完成' || r.status === '已审核') {
      const week = r.data?.f02Week || r.f02Week;
      if(week >= 1 && week <= 4) weekStatus[week - 1] = true;
    }
    // 待处理记录：通过评分数组判断已完成的周次
    const scores = r.data?.f02MentorScores || r.f02MentorScores || [];
    for(let w = 0; w < 4; w++) {
      const start = w * 4;
      const weekScores = scores.slice(start, start + 4);
      // 如果该周4项都有评分（非空），则认为该周已完成
      if(weekScores.length === 4 && weekScores.every(s => s !== '' && s !== undefined && s !== null)) {
        weekStatus[w] = true;
      }
    }
  });
  return weekStatus;
}

// 获取下一个未完成的周次
function getF02NextWeek(traineeName) {
  const status = getF02WeekStatus(traineeName);
  for(let i = 0; i < 4; i++) {
    if(!status[i]) return i + 1;
  }
  return null; // 全部完成
}

function updateF02StepIndicator(step) {
  const steps = ['step-1', 'step-2', 'step-3', 'step-4'];
  const stepOrder = ['master', 'trainee', 'manager', 'trainer', 'completed'];
  const stepIndex = stepOrder.indexOf(step);
  const labels = ['① 师傅评分', '② 徒弟自评', '③ 主管评分', '④ 专员汇总'];
  const colors = ['bg-blue-500 text-white', 'bg-green-500 text-white', 'bg-orange-500 text-white', 'bg-purple-500 text-white'];
  const inactColors = ['bg-gray-200 text-gray-500', 'bg-gray-200 text-gray-500', 'bg-gray-200 text-gray-500', 'bg-gray-200 text-gray-500'];
  
  steps.forEach((id, i) => {
    const el = document.getElementById('f02-' + id);
    if(!el) return;
    el.className = i < stepIndex ? colors[i].replace('500', '300') : 
                   i === stepIndex ? colors[i] : inactColors[i];
    el.className = el.className + ' px-2 py-1 rounded-full';
  });
  
  const label = document.getElementById('f02-current-step-label');
  if(label) label.textContent = F02_STEPS[step]?.label || '未知阶段';
  
  const submitBtn = document.getElementById('f02-submit-btn');
  if(submitBtn) submitBtn.textContent = F02_STEPS[step]?.btnText || '提交';
}

function updateF02TableColumns(step) {
  const colMentor = document.getElementById('f02-col-mentor');
  const colTrainee = document.getElementById('f02-col-trainee');
  const colManager = document.getElementById('f02-col-manager');
  const colSummary = document.getElementById('f02-col-summary');
  const headerTrainee = document.getElementById('f02-header-trainee');
  const headerManager = document.getElementById('f02-header-manager');
  const summaryHeader = document.getElementById('f02-summary-header');
  const calcRow = document.getElementById('f02-calc-row');
  
  // 重置所有列
  [colMentor, colTrainee, colManager, colSummary].forEach(el => {
    if(el) { el.style.display = 'none'; el.colSpan = 1; }
  });
  [headerTrainee, headerManager, summaryHeader].forEach(el => {
    if(el) el.style.display = 'none';
  });
  
  const showTraineeCol = step === 'trainee' || step === 'manager';
  const showManagerCol = step === 'manager';
  const isCompleted = step === 'completed' || step === 'trainer';
  
  switch(step) {
    case 'master':
      // 只显示师傅评分列
      if(colMentor) colMentor.style.display = '';
      break;
    case 'trainee':
      // 显示师傅评分（只读）和徒弟自评
      if(colMentor) colMentor.style.display = '';
      if(colTrainee) colTrainee.style.display = '';
      if(headerTrainee) headerTrainee.style.display = '';
      break;
    case 'manager':
      // 显示三列
      if(colMentor) colMentor.style.display = '';
      if(colTrainee) colTrainee.style.display = '';
      if(colManager) colManager.style.display = '';
      if(headerTrainee) headerTrainee.style.display = '';
      if(headerManager) headerManager.style.display = '';
      break;
    case 'trainer':
      // 专员汇总：同manager显示三列
      if(colMentor) colMentor.style.display = '';
      if(colTrainee) colTrainee.style.display = '';
      if(colManager) colManager.style.display = '';
      if(headerTrainee) headerTrainee.style.display = '';
      if(headerManager) headerManager.style.display = '';
      break;
    case 'completed':
      // 汇总视图：三列对比
      if(colSummary) { colSummary.style.display = ''; colSummary.colSpan = 3; }
      if(headerTrainee) headerTrainee.style.display = '';
      if(headerManager) headerManager.style.display = '';
      if(summaryHeader) { summaryHeader.style.display = ''; summaryHeader.colSpan = 3; }
      if(calcRow) calcRow.cells[1].textContent = '综合得分(师傅60%+主管20%+徒弟20%)';
      break;
  }
}

// 根据当前用户角色查找待处理的 F02 记录
// ── F01 多级审批流程相关函数 ─────────────────────────────────
var currentEditingRecord = null;

// F01审批步骤常量
const F01_STEPS = {
  new: { label: '徒弟填写', status: '待师傅审批', next: 'mentor' },
  mentor: { label: '师傅审批', status: '待主管审批', next: 'manager' },
  manager: { label: '主管审批', status: '已完成', next: 'completed' },
  completed: { label: '已完成', status: '已完成', next: null }
};

/**
 * 查找当前用户待处理的F01记录
 * 兼容 wfStep（新）和 f01Step（旧）两种字段
 */
function findPendingF01Record() {
  if(!currentUser) return null;
  const role = currentUser.role;
  const myName = currentUser.displayName;

  const myRecords = DB.records.filter(r => r.code === 'F01');

  // 辅助：判断记录是否在某个工作流步骤（兼容新旧字段）
  const isStep = (r, wfStepId) => {
    if (r.wfStep) return r.wfStep === wfStepId;
    const oldToWf = { new: 'trainee', mentor: 'master', manager: 'manager', completed: 'completed' };
    return oldToWf[r.f01Step] === wfStepId;
  };

  switch(role) {
    case 'trainee':
      return myRecords.find(r => isStep(r, 'trainee') && r.traineeName === myName);

    case 'master': {
      // 师傅查找待审批记录：记录已推进到master步骤，等待师傅审批
      return myRecords.find(r => {
        if(!isStep(r, 'master') || r.status !== '待师傅审批') return false;
        // 姓名匹配
        if(r.data?.master === myName || r.data?.f01Mentor === myName) return true;
        // 带教关系匹配：该学员的师傅是当前用户
        const trainee = DB.trainees?.find(t => t.name === r.traineeName);
        if(trainee && trainee.mentor === myName) return true;
        // 用户表中的 masterId 匹配
        const dbUser = DB.users?.find(u => u.username === currentUser.username);
        const traineeUser = DB.users?.find(u => u.displayName === r.traineeName);
        if(traineeUser?.masterId === dbUser?.id) return true;
        return false;
      });
    }

    case 'manager': {
      return myRecords.find(r => {
        if (!isStep(r, 'manager') || r.status !== '待主管审批') return false;
        // 主管审批以“当前步骤可审批人/显式 reviewer/表单指定主管”为准，不能再按当前中心部门过滤。
        // 跨中心/跨部门显式分配的 F01（如学员甲→王主管）必须能被打开并回填完整协议信息。
        if (canUserApproveStep('F01', r.wfStep || 'manager', r)) return true;
        if (r.reviewer === myName) return true;
        if (r.data?.supervisor === myName || r.data?.f01Supervisor === myName) return true;
        const trainee = DB.trainees?.find(t => t.name === r.traineeName);
        return !!(trainee && trainee.supervisor === myName);
      });
    }

    case 'trainer':
      return myRecords.find(r => isStep(r, 'completed'));

    default:
      return null;
  }
}

/**
 * 更新F01步骤指示器
 */
function updateF01StepIndicator(step) {
  const indicator = document.getElementById('f01-step-indicator');
  if(indicator) {
    indicator.dataset.step = step;
  }
  
  // 更新步骤样式
  const stepElements = {
    new: document.getElementById('f01-step-1'),
    mentor: document.getElementById('f01-step-2'),
    manager: document.getElementById('f01-step-3'),
    completed: document.getElementById('f01-step-4')
  };
  
  const labelElement = document.getElementById('f01-current-step-label');
  
  // 重置所有步骤样式
  Object.values(stepElements).forEach(el => {
    if(el) {
      el.className = 'px-2 py-1 rounded-full bg-gray-200 text-gray-500';
    }
  });
  
  // 设置当前步骤及之前步骤的样式
  const stepOrder = ['new', 'mentor', 'manager', 'completed'];
  const currentIndex = stepOrder.indexOf(step);
  
  for(let i = 0; i <= currentIndex; i++) {
    const stepEl = stepElements[stepOrder[i]];
    if(stepEl) {
      stepEl.className = 'px-2 py-1 rounded-full bg-blue-100 text-blue-600';
    }
  }
  
  // 更新标签
  if(labelElement) {
    labelElement.textContent = F01_STEPS[step]?.label || '未知状态';
  }
}

/**
 * 加载F01记录用于审批
 */
function loadF01ForReview(record) {
  if(!record) return;
  
  // 填充表单字段（兼容 master 和 f01Mentor 两种字段名）
  document.getElementById('f01-name').value = record.traineeName || '';
  document.getElementById('f01-mentor').value = record.data?.master || record.data?.f01Mentor || '';
  document.getElementById('f01-start').value = record.data?.startDate || record.data?.f01Start || '';
  document.getElementById('f01-end').value = record.data?.endDate || record.data?.f01End || '';
  document.getElementById('f01-joindate').value = record.data?.joindate || record.data?.f01Joindate || '';
  document.getElementById('f01-supervisor').value = record.data?.supervisor || record.data?.f01Supervisor || '';
  document.getElementById('f01-mentor-level').value = record.data?.mentorLevel || record.data?.f01MentorLevel || '初级';
  
  // 更新步骤指示器（兼容 wfStep 和旧 f01Step）
  const wfToOld = { trainee: 'new', master: 'mentor', manager: 'manager', completed: 'completed' };
  const currentStep = wfToOld[record.wfStep] || record.f01Step || 'new';
  updateF01StepIndicator(currentStep);
  
  // 根据当前步骤和用户角色决定显示什么按钮
  const actionBtns = document.getElementById('f01-action-buttons');
  const reviewSection = document.getElementById('f01-review-section');
  const role = currentUser?.role;
  
  if(actionBtns) {
    if(currentStep === 'new' && role === 'trainee') {
      // 徒弟填写阶段
      actionBtns.innerHTML = '<button class="btn btn-primary" onclick="submitForm(\'F01\')">提交协议</button>';
      actionBtns.dataset.action = 'submit';
      if(reviewSection) reviewSection.classList.add('hidden');
      
    } else if(currentStep === 'mentor' && role === 'master') {
      // 师傅审批阶段
      actionBtns.innerHTML = `
        <button class="btn bg-green-600 text-white hover:bg-green-700" onclick="setF01Action('approve')"><span class="ico ico-sm" style="color:#fff;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> 通过</button>
        <button class="btn bg-red-600 text-white hover:bg-red-700 ml-2" onclick="setF01Action('reject')"><span class="ico ico-sm" style="color:#fff;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></span> 驳回</button>
      `;
      actionBtns.dataset.action = 'approve';
      if(reviewSection) reviewSection.classList.remove('hidden');
      
    } else if(currentStep === 'manager' && role === 'manager') {
      // 主管审批阶段
      actionBtns.innerHTML = `
        <button class="btn bg-green-600 text-white hover:bg-green-700" onclick="setF01Action('approve')"><span class="ico ico-sm" style="color:#fff;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> 通过</button>
        <button class="btn bg-red-600 text-white hover:bg-red-700 ml-2" onclick="setF01Action('reject')"><span class="ico ico-sm" style="color:#fff;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></span> 驳回</button>
      `;
      actionBtns.dataset.action = 'approve';
      if(reviewSection) reviewSection.classList.remove('hidden');
      
    } else {
      // 其他情况（只读）
      actionBtns.innerHTML = '<button class="btn btn-secondary" onclick="closeModal(\'modal-F01\')">关闭</button>';
      if(reviewSection) reviewSection.classList.add('hidden');
    }
  }
  
  // 禁用表单字段（审批时只读）
  const formFields = ['f01-name', 'f01-mentor', 'f01-start', 'f01-end', 'f01-joindate', 'f01-supervisor', 'f01-mentor-level'];
  formFields.forEach(id => {
    const el = document.getElementById(id);
    if(el) {
      el.disabled = (currentStep !== 'new' || role !== 'trainee');
    }
  });
  
  // ── 签字复选框：按步骤和角色控制 ──
  const sign1 = document.getElementById('f01-sign1'); // 师傅签字
  const sign2 = document.getElementById('f01-sign2'); // 徒弟签字
  const sign3 = document.getElementById('f01-sign3'); // 主管签字

  // 先加载已保存的签字状态
  if(sign1) sign1.checked = record.data?.sign1 || false;
  if(sign2) sign2.checked = record.data?.sign2 || false;
  if(sign3) sign3.checked = record.data?.sign3 || false;

  if(currentStep === 'new' && role === 'trainee') {
    // 徒弟填写：只能勾选自己的签字，师傅和主管签字禁用
    if(sign1) { sign1.disabled = true; sign1.checked = false; }
    if(sign2) { sign2.disabled = false; }
    if(sign3) { sign3.disabled = true; sign3.checked = false; }
  } else if(currentStep === 'mentor' && role === 'master') {
    // 师傅预审：师傅可勾选，徒弟已签（禁用），主管禁用
    if(sign1) { sign1.disabled = false; }
    if(sign2) { sign2.disabled = true; }
    if(sign3) { sign3.disabled = true; sign3.checked = false; }
  } else if(currentStep === 'manager' && role === 'manager') {
    // 主管审批：主管可勾选，师傅和徒弟已签（禁用）
    if(sign1) { sign1.disabled = true; }
    if(sign2) { sign2.disabled = true; }
    if(sign3) { sign3.disabled = false; }
  } else {
    // 其他情况全部禁用（只读）
    if(sign1) sign1.disabled = true;
    if(sign2) sign2.disabled = true;
    if(sign3) sign3.disabled = true;
  }
}

/**
 * 设置F01审批动作
 */
function setF01Action(action) {
  const actionBtns = document.getElementById('f01-action-buttons');
  if(actionBtns) {
    actionBtns.dataset.action = action;
  }
  
  // 提交表单
  submitForm('F01');
}

function findPendingF02Record() {
  if(!currentUser) return null;
  const role = currentUser.role;
  const myName = currentUser.displayName;

  const myRecords = DB.records.filter(r => r.code === 'F02');

  // 辅助：判断记录是否在某个工作流步骤（兼容新旧字段）
  const isStep = (r, wfStepId) => {
    if (r.wfStep) return r.wfStep === wfStepId;
    const oldToWf = { new: 'master', mentor: 'trainee', trainee: 'manager', manager: 'trainer', completed: 'completed' };
    return oldToWf[r.f02Step] === wfStepId;
  };

  switch(role) {
    case 'master': {
      // 师傅只能看到处于 master 步骤的记录（排除 trainee/manager 步骤的记录）
      const matches = myRecords.filter(r =>
        isStep(r, 'master') && r.data?.f02Mentor === myName
      );
      // 返回最新的记录
      return matches.sort((a, b) => (b.submitTime || '').localeCompare(a.submitTime || ''))[0] || null;
    }

    case 'trainee': {
      const matches = myRecords.filter(r => isStep(r, 'trainee') && r.traineeName === myName);
      return matches.sort((a, b) => (b.submitTime || '').localeCompare(a.submitTime || ''))[0] || null;
    }

    case 'manager': {
      const matches = myRecords.filter(r => isStep(r, 'manager'));
      return matches.sort((a, b) => (b.submitTime || '').localeCompare(a.submitTime || ''))[0] || null;
    }

    case 'trainer': {
      const matches = myRecords.filter(r => isStep(r, 'trainer'));
      return matches.sort((a, b) => (b.submitTime || '').localeCompare(a.submitTime || ''))[0] || null;
    }

    default:
      return null;
  }
}

function initF02ScoreTable(record) {
  const tbody = document.getElementById('f02-score-body');
  if(!tbody) return;

  // 确定当前阶段（优先 wfStep，兼容旧 f02Step）
  const step = record?.wfStep || record?.f02Step || 'master';
  currentF02Step = step;
  currentF02Record = record;

  // 更新阶段指示器
  updateF02StepIndicator(step);
  updateF02TableColumns(step);

  let html = '';
  const weeks = ['第一周','第二周','第三周','第四周'];
  const mentorScores = record?.data?.f02MentorScores || record?.f02MentorScores || [];
  const traineeScores = record?.data?.f02TraineeScores || record?.f02TraineeScores || [];
  const managerScores = record?.data?.f02ManagerScores || record?.f02ManagerScores || [];

  // 根据阶段确定显示的列
  const showTraineeCol = step === 'trainee' || step === 'manager';
  const showManagerCol = step === 'manager';
  const isCompleted = step === 'completed' || step === 'trainer';
  const isMentorPhase = step === 'master';

  // 师傅评分阶段：只显示当前周次；其他阶段：显示全部
  const traineeName = document.getElementById('f02-name')?.value?.trim() || record?.traineeName || '';
  const displayWeek = isMentorPhase ? currentF02Week : null; // null = 显示全部

  // 显示周期进度提示
  if(isMentorPhase && traineeName) {
    const weekStatus = getF02WeekStatus(traineeName);
    const completedWeeks = weekStatus.filter(Boolean).length;
    html += `<tr style="background:#f0f9ff;">
      <td colspan="${3 + (showTraineeCol ? 1 : 0) + (showManagerCol ? 1 : 0)}" class="text-xs py-2 px-2">
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="color:#1e40af;font-weight:600;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;display:inline;vertical-align:-2px;" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> 带教周期评分进度</span>
          ${weekStatus.map((done, i) => `
            <span style="display:inline-flex;align-items:center;gap:3px;padding:2px 8px;border-radius:6px;font-size:11px;${i+1 === currentF02Week ? 'background:#2563eb;color:#fff;font-weight:600;' : done ? 'background:#ecfdf5;color:#059669;' : 'background:#f3f4f6;color:#9ca3af;'}">
              ${done ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:11px;height:11px;" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
              第${i+1}周
            </span>
          `).join('')}
          <span style="color:#6b7280;margin-left:auto;">${completedWeeks}/4 周已完成</span>
        </div>
      </td>
    </tr>`;
  }

  F02_ITEMS.forEach((item, i) => {
    const weekIdx = Math.floor(i/4);

    // 每周第一行加分区标题
    if(i % 4 === 0) {
      const colSpan = 3 + (showTraineeCol ? 1 : 0) + (showManagerCol ? 1 : 0);
      const isCurrentWeek = weekIdx + 1 === currentF02Week;
      const isPastWeek = weekIdx + 1 < currentF02Week;
      html += `<tr style="background:${isCurrentWeek ? '#eff6ff' : '#f0f9ff'};">
        <td colspan="${colSpan}" class="font-semibold text-xs py-1 px-2" style="color:${isCurrentWeek ? '#1e40af' : '#2563eb'};">
          <span class="ico ico-sm" style="color:inherit;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x1="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg></span> ${weeks[weekIdx]}（${weekIdx===3?'出师综合评估':'过程考核'}）
          ${isCurrentWeek ? '<span style="background:#2563eb;color:#fff;padding:1px 6px;border-radius:4px;font-size:10px;margin-left:6px;">当前评分</span>' : ''}
          ${isPastWeek ? '<span style="background:#ecfdf5;color:#059669;padding:1px 6px;border-radius:4px;font-size:10px;margin-left:6px;">已完成</span>' : ''}
          <span id="f02-week${weekIdx+1}-total" class="ml-2 font-bold" style="color:${isCurrentWeek ? '#1e40af' : '#3b82f6'};"></span>
        </td>
      </tr>`;
    }

    const mVal = mentorScores[i] ?? '';
    const tVal = traineeScores[i] ?? '';
    const gVal = managerScores[i] ?? '';
    // 当前周可编辑，非本周只读（所有角色统一限制当周填写）
    const isCurrentWeek = weekIdx + 1 === currentF02Week;
    const isPastWeek = weekIdx + 1 < currentF02Week;
    const isCurrentWeekRow = isMentorPhase && isCurrentWeek;
    const isPastWeekRow = isMentorPhase && isPastWeek;
    const mReadonly = step !== 'master' || !isCurrentWeek;
    const tReadonly = step !== 'trainee' || !isCurrentWeek;
    const gReadonly = step !== 'manager' || !isCurrentWeek;

    // 汇总模式下显示三列对比
    if(isCompleted) {
      const mScore = mVal !== '' ? mVal : '--';
      const tScore = tVal !== '' ? tVal : '--';
      const gScore = gVal !== '' ? gVal : '--';
      html += `<tr>
        <td class="text-gray-500 text-xs w-20">${item[0]}</td>
        <td>${item[1]}</td>
        <td class="text-center text-gray-500 text-xs">${item[2]}</td>
        <td class="text-center bg-blue-50 font-semibold">${mScore}</td>
        <td class="text-center bg-green-50">${tScore}</td>
        <td class="text-center bg-orange-50">${gScore}</td>
      </tr>`;
    } else {
      let rowHtml = `<tr>
        <td class="text-gray-500 text-xs w-20">${item[0]}</td>
        <td>${item[1]}</td>
        <td class="text-center text-gray-500 text-xs">${item[2]}</td>
        <td class="text-center"><input type="number" class="f02-mentor w-16 text-center border rounded px-1 ${mReadonly ? 'readonly bg-gray-100' : ''}" min="0" max="${item[2]}" value="${mVal}" ${mReadonly ? 'readonly' : ''} oninput="calcF02Score()" /></td>`;

      if(showTraineeCol) {
        rowHtml += `<td class="text-center"><input type="number" class="f02-self w-16 text-center border rounded px-1 ${tReadonly ? 'readonly bg-gray-100' : ''}" min="0" max="${item[2]}" value="${tVal}" ${tReadonly ? 'readonly' : ''} oninput="calcF02Score()" /></td>`;
      }

      if(showManagerCol) {
        rowHtml += `<td class="text-center"><input type="number" class="f02-super w-16 text-center border rounded px-1 ${gReadonly ? 'readonly bg-gray-100' : ''}" ${gReadonly ? 'readonly' : ''} min="0" max="${item[2]}" value="${gVal}" oninput="calcF02Score()" /></td>`;
      }

      rowHtml += '</tr>';
      html += rowHtml;
    }
  });

  tbody.innerHTML = html;

  // 如果是已完成阶段，重新计算并显示综合得分
  if(isCompleted) {
    calcF02Score();
  }
}

function calcF02Score() {
  const step = currentF02Step || 'master';

  const allMentorInputs = [...document.querySelectorAll('.f02-mentor')];
  const allSelfInputs   = [...document.querySelectorAll('.f02-self')];
  const allSuperInputs  = [...document.querySelectorAll('.f02-super')];

  // 按周计算（每4项为一周）
  let allMentor=[], allSelf=[], allSuper=[];

  // completed 阶段无 DOM input，从存储数据读取
  const useStoredData = (step === 'completed' || step === 'manager' || step === 'trainer') && allMentorInputs.length === 0 && currentF02Record;
  let storedMentor=[], storedSelf=[], storedSuper=[];
  if(useStoredData) {
    storedMentor = currentF02Record.data?.f02MentorScores || currentF02Record.f02MentorScores || [];
    storedSelf   = currentF02Record.data?.f02TraineeScores || currentF02Record.f02TraineeScores || [];
    storedSuper  = currentF02Record.data?.f02ManagerScores || currentF02Record.f02ManagerScores || [];
  }

  for(let w=0;w<4;w++){
    let wm=[], ws=[], wu=[];
    for(let j=0;j<4;j++){
      const idx=w*4+j;
      let mv, sv, uv;
      if(useStoredData) {
        mv = safeNum(storedMentor[idx], 0);
        sv = safeNum(storedSelf[idx], 0);
        uv = safeNum(storedSuper[idx], 0);
      } else {
        mv = safeNum(allMentorInputs[idx]?.value, 0);
        sv = safeNum(allSelfInputs[idx]?.value, 0);
        uv = safeNum(allSuperInputs[idx]?.value, 0);
      }
      wm.push(mv); ws.push(sv); wu.push(uv);
    }
    let hasData;
    if(useStoredData) {
      hasData = storedMentor.slice(w*4,w*4+4).some(v => v !== '' && v !== undefined && v !== null);
    } else {
      hasData = allMentorInputs.slice(w*4,w*4+4).some(el=>el.value!=='');
    }
    if(hasData) {
      const validM = wm.filter(v => v > 0);
      const validS = ws.filter(v => v > 0);
      const validU = wu.filter(v => v > 0);
      const avgM = validM.length > 0 ? validM.reduce((a,b)=>a+b,0)/validM.length : 0;
      const avgS = validS.length > 0 ? validS.reduce((a,b)=>a+b,0)/validS.length : 0;
      const avgU = validU.length > 0 ? validU.reduce((a,b)=>a+b,0)/validU.length : 0;
      // 根据当前阶段决定周均分显示方式
      let weekFinal;
      if(step === 'completed') {
        // 汇总阶段：三角色加权（师傅60% + 主管20% + 徒弟20%）
        weekFinal = Math.round((avgM*0.6+avgU*0.2+avgS*0.2)*10)/10;
      } else if(step === 'manager') {
        // 主管阶段：三角色加权
        weekFinal = Math.round((avgM*0.6+avgU*0.2+avgS*0.2)*10)/10;
      } else if(step === 'trainee') {
        // 徒弟阶段：只显示师傅+徒弟（主管还没评）
        weekFinal = Math.round(avgM*10)/10;
      } else {
        // 师傅阶段：只显示师傅评分
        weekFinal = Math.round(avgM*10)/10;
      }
      const subEl = document.getElementById(`f02-week${w+1}-total`);
      if(subEl) subEl.textContent = `本周均分 ${weekFinal}`;
      allMentor.push(avgM); allSelf.push(avgS); allSuper.push(avgU);
    }
  }

  if(allMentor.length===0) { return { step, finalScore: null, grade: null }; }
  const avg = arr => arr.reduce((a,b)=>a+b,0)/arr.length;

  // 计算当前阶段的得分
  let finalScore = null;
  let grade = null;

  if(step === 'completed' || step === 'manager' || step === 'trainer') {
    // 汇总/主管阶段：三角色加权（师傅60% + 主管20% + 徒弟20%）
    finalScore = Math.round((avg(allMentor)*0.6+avg(allSuper)*0.2+avg(allSelf)*0.2)*10)/10;
  } else if(step === 'trainee') {
    // 徒弟阶段：只显示师傅评分均分
    finalScore = Math.round(avg(allMentor)*10)/10;
  } else {
    // 师傅阶段(new/mentor)：只显示师傅评分均分
    finalScore = Math.round(avg(allMentor)*10)/10;
  }

  // 等级判定
  if(finalScore !== null) {
    if(finalScore>=90) { grade = '优秀（评优资格）'; }
    else if(finalScore>=70) { grade = '达标'; }
    else if(finalScore>=60) { grade = '预警（须参加强制改进培训）'; }
    else { grade = '暂停带教资格'; }
    const gradeCls = finalScore>=90 ? 'badge-green' : finalScore>=70 ? 'badge-blue' : finalScore>=60 ? 'badge-yellow' : 'badge-red';
    const gradeEl = document.getElementById('f02-grade');
    if(gradeEl) { gradeEl.textContent = grade; gradeEl.className = 'ml-3 badge ' + gradeCls; }
  }

  const totalEl = document.getElementById('f02-total');
  if(totalEl) totalEl.textContent = finalScore !== null ? String(finalScore) : '待完成';

  return { step, finalScore, grade };
}

// 收集 F02 评分数据
function collectF02Scores() {
  const mentorScores = [];
  const traineeScores = [];
  const managerScores = [];
  
  document.querySelectorAll('.f02-mentor').forEach(el => {
    mentorScores.push(el.value ? parseFloat(el.value) : null);
  });
  document.querySelectorAll('.f02-self').forEach(el => {
    traineeScores.push(el.value ? parseFloat(el.value) : null);
  });
  document.querySelectorAll('.f02-super').forEach(el => {
    managerScores.push(el.value ? parseFloat(el.value) : null);
  });
  
  return { mentorScores, traineeScores, managerScores };
}

// ============================================================
// F-03 过程评估计算
// ============================================================
function calcF03() {
  const sections = [
    { prefix: 'f03-d1-', totalId: 'f03-d1-total' },
    { prefix: 'f03-d2-', totalId: 'f03-d2-total' },
    { prefix: 'f03-d3-', totalId: 'f03-d3-total' }
  ];

  let grand = 0;

  sections.forEach(sec => {
    let sum = 0;
    let max = 0;

    // 获取所有唯一的 radio name 组
    const names = [...new Set([...document.querySelectorAll(`[name^="${sec.prefix}"]`)].map(el => el.name))];

    names.forEach(name => {
      const checked = document.querySelector(`[name="${name}"]:checked`);
      const scoreCell = document.getElementById(`${name}-score`);

      if(!checked) {
        if(scoreCell) scoreCell.textContent = '--';
        return;
      }

      const val = toInt(checked.value, 0);
      sum += val;

      const groupMax = Math.max(...[...document.querySelectorAll(`[name="${name}"]`)].map(x => toInt(x.value, 0)));
      max += groupMax;

      if(scoreCell) scoreCell.textContent = String(val);
    });

    const totalEl = document.getElementById(sec.totalId);
    if(totalEl) totalEl.textContent = max > 0 ? `${sum}/${max}` : '0/0';

    grand += sum;
  });

  const totalEl = document.getElementById('f03-total');
  const gradeEl = document.getElementById('f03-grade');
  if(totalEl) totalEl.textContent = String(grand);
  if(gradeEl) {
    let grade, cls;
    if(grand>=90){grade='优秀（评优资格）';cls='badge-green';}
    else if(grand>=70){grade='达标';cls='badge-blue';}
    else if(grand>=60){grade='预警（须参加强制改进培训）';cls='badge-yellow';}
    else{grade='暂停带教资格';cls='badge-red';}
    gradeEl.textContent = grade;
    gradeEl.className = 'badge '+cls;
  }

  return grand;
}

// ============================================================
// F-12 激励核算计算
function calcF12() {
  const p1 = toInt(document.getElementById('f12-p1')?.value, 0);
  const p2 = toInt(document.getElementById('f12-p2')?.value, 0);
  const p3 = toInt(document.getElementById('f12-p3')?.value, 0);
  const r1 = toInt(document.getElementById('f12-r1')?.value, 0);
  const r2 = toInt(document.getElementById('f12-r2')?.value, 0);
  const deduct = Math.max(0, toInt(document.getElementById('f12-deduct')?.value, 0));

  // 过程激励：跟教¥60/人 + 话术对练¥20/人 + 录音拆解¥20/人，上限¥100/人
  const p1s = p1*60, p2s = p2*20, p3s = p3*20;
  // 结果激励：新人业绩激励50元档 + 100元档，上限¥100/人
  const r1s = r1*50, r2s = r2*100;

  // 里程碑激励
  const m1 = toInt(document.getElementById('f12-m1')?.value, 0);
  const m2 = toInt(document.getElementById('f12-m2')?.value, 0);
  const m3 = toInt(document.getElementById('f12-m3')?.value, 0);
  const m4 = toInt(document.getElementById('f12-m4')?.value, 0);
  const m1s = 0; // 首通有效=勋章，无现金
  const m2s = m2 * 10;
  const m3s = m3 * 30;
  const m4s = m4 * 50;
  const milestoneSub = m1s + m2s + m3s + m4s;

  const p1sEl = document.getElementById('f12-p1-sum');
  const p2sEl = document.getElementById('f12-p2-sum');
  const p3sEl = document.getElementById('f12-p3-sum');
  const r1sEl = document.getElementById('f12-r1-sum');
  const r2sEl = document.getElementById('f12-r2-sum');
  if(p1sEl) p1sEl.textContent = `¥${p1s}`;
  if(p2sEl) p2sEl.textContent = `¥${p2s}`;
  if(p3sEl) p3sEl.textContent = `¥${p3s}`;
  if(r1sEl) r1sEl.textContent = `¥${r1s}`;
  if(r2sEl) r2sEl.textContent = `¥${r2s}`;

  // 里程碑显示
  if(document.getElementById('f12-m1-sum')) document.getElementById('f12-m1-sum').textContent = '勋章';
  if(document.getElementById('f12-m2-sum')) document.getElementById('f12-m2-sum').textContent = `¥${m2s}`;
  if(document.getElementById('f12-m3-sum')) document.getElementById('f12-m3-sum').textContent = `¥${m3s}`;
  if(document.getElementById('f12-m4-sum')) document.getElementById('f12-m4-sum').textContent = `¥${m4s}`;
  if(document.getElementById('f12-milestone-sub')) document.getElementById('f12-milestone-sub').textContent = `¥${milestoneSub}`;

  // 上限逻辑：过程激励上限¥100/人，结果激励上限¥100/人，师傅总上限¥200/人
  const processSub = Math.min(p1s+p2s+p3s, Math.max(p1, p2, p3)*100); // 上限100/人
  const resultSub  = Math.min(r1s+r2s, (r1+r2)*100); // 上限100/人（按业绩激励总人数）
  // 师傅激励（受200/人上限）
  // P0修复：上限基数取 max(p1, r1+r2)，防止有结果激励但无跟教时全部清零
  const cap = Math.max(p1, r1 + r2) * 200;
  const mentorTotal = clamp(processSub + resultSub - deduct, 0, cap);
  // 总计 = 师傅激励 + 新人里程碑（里程碑不受师傅上限限制）
  const total = mentorTotal + milestoneSub;

  const processSubEl = document.getElementById('f12-process-sub');
  const resultSubEl  = document.getElementById('f12-result-sub');
  const deductShowEl = document.getElementById('f12-deduct-show');
  const totalEl = document.getElementById('f12-total');
  if(processSubEl) processSubEl.textContent = `¥${processSub}`;
  if(resultSubEl)  resultSubEl.textContent  = `¥${resultSub}`;
  if(deductShowEl) deductShowEl.textContent = `-¥${deduct}`;
  const milestoneSub2El = document.getElementById('f12-milestone-sub2');
  if(milestoneSub2El) milestoneSub2El.textContent = `¥${milestoneSub}`;
  if(totalEl) totalEl.textContent = `¥${total}`;

  return { p1, p2, p3, r1, r2, m1, m2, m3, m4, deduct, processSub, resultSub, milestoneSub, cap, mentorTotal, total };
}

// ── F-08 录音评分卡自动汇总 ──
function calcF08Score() {
  const s1 = toInt(document.getElementById('f08-s1')?.value);
  const s2 = toInt(document.getElementById('f08-s2')?.value);
  const s3 = toInt(document.getElementById('f08-s3')?.value);
  const s4 = toInt(document.getElementById('f08-s4')?.value);
  const s5 = toInt(document.getElementById('f08-s5')?.value);
  const s6 = toInt(document.getElementById('f08-s6')?.value);
  const total = clamp(s1,0,20) + clamp(s2,0,20) + clamp(s3,0,20) + clamp(s4,0,15) + clamp(s5,0,15) + clamp(s6,0,10);
  document.getElementById('f08-total').textContent = total;
  let grade = '--';
  let gradeClass = 'ml-1 badge badge-gray';
  if(total >= 85) { grade = '优秀'; gradeClass = 'ml-1 badge badge-green'; }
  else if(total >= 60) { grade = '达标'; gradeClass = 'ml-1 badge badge-blue'; }
  else if(total > 0) { grade = '不达标'; gradeClass = 'ml-1 badge badge-red'; }
  const gradeEl = document.getElementById('f08-grade');
  if(gradeEl) { gradeEl.textContent = grade; gradeEl.className = gradeClass; }
}

// ── F-09 徒弟评师傅自动汇总 ──
function calcF09Score() {
  let total = 0;
  for(let i = 1; i <= 10; i++) {
    total += toInt(document.getElementById(`f09-s${i}`)?.value, 0);
  }
  document.getElementById('f09-total').textContent = total;
  // 评级：≥95优秀, 85-94良好, 70-84称职, 60-69欠称职, <60不称职
  let grade = '--';
  let gradeClass = 'ml-1 badge badge-gray';
  if(total >= 95) { grade = '优秀'; gradeClass = 'ml-1 badge badge-green'; }
  else if(total >= 85) { grade = '良好'; gradeClass = 'ml-1 badge badge-blue'; }
  else if(total >= 70) { grade = '称职'; gradeClass = 'ml-1 badge badge-blue'; }
  else if(total >= 60) { grade = '欠称职'; gradeClass = 'ml-1 badge badge-yellow'; }
  else if(total > 0) { grade = '不称职'; gradeClass = 'ml-1 badge badge-red'; }
  const gradeEl = document.getElementById('f09-grade');
  if(gradeEl) { gradeEl.textContent = grade; gradeEl.className = gradeClass; }
}

// ── F-10 主管评师傅自动汇总 ──
function calcF10Score() {
  // 7维度加权：工作态度20 + 职业道德15 + 创新意识15 + 培训计划执行10 + 带教频次达标10 + 徒弟学习情况跟踪10 + 业务素质20 = 100
  const maxMap = {1:20, 2:15, 3:15, 4:10, 5:10, 6:10, 7:20};
  let total = 0;
  for(let i = 1; i <= 7; i++) {
    total += clamp(toInt(document.getElementById(`f10-s${i}`)?.value, 0), 0, maxMap[i]);
  }
  document.getElementById('f10-total').textContent = total;
  // 评级
  let grade = '--';
  let gradeClass = 'ml-1 badge badge-gray';
  if(total >= 90) { grade = '优秀'; gradeClass = 'ml-1 badge badge-green'; }
  else if(total >= 70) { grade = '达标'; gradeClass = 'ml-1 badge badge-blue'; }
  else if(total >= 60) { grade = '预警'; gradeClass = 'ml-1 badge badge-yellow'; }
  else if(total > 0) { grade = '不达标'; gradeClass = 'ml-1 badge badge-red'; }
  const gradeEl = document.getElementById('f10-grade');
  if(gradeEl) { gradeEl.textContent = grade; gradeEl.className = gradeClass; }
}

// ============================================================
// 跨表单数据自动汇总
// ============================================================

// 辅助：从 record.data 中读取数值，支持多个可能的字段名
function getNumVal(data, ...keys) {
  for(const k of keys) {
    const v = parseFloat(data?.[k]);
    if(!isNaN(v)) return v;
  }
  return 0;
}

// 辅助：从 F-02 记录的 data.total 中提取数值（格式可能为 "92.5" 或 "92.5分"）
function parseScore(val) {
  return parseFloat(String(val || '0').replace(/[^\d.]/g, '')) || 0;
}

// ── F-12 自动汇总 ────────────────────────────────────────────
// 打开F-12时，按核算月份+被核算师傅，自动统计各项次数
// 因F-12由培训专员填写，这里按"被核算的师傅姓名"字段来检索记录
// 触发：核算月份或被核算师傅姓名变化时
function autoFillF12() {
  DB = loadData();
  const month = document.getElementById('f12-month')?.value || '';  // YYYY-MM
  const masterName = document.getElementById('f12-master-target')?.value?.trim() || '';
  if(!month) { toast('请先选择核算月份', 'info'); return; }

  const monthPrefix = month; // "2025-04"
  const approved = ['已审核','已完成'];

  // 过滤该师傅/该月的提交记录
  const matchRecs = DB.records.filter(r => {
    if(!approved.includes(r.status)) return false;
    const recDate = r.data?.date || r.data?.['sf-date'] || r.submitTime || '';
    const recMonth = recDate.slice(0,7);
    if(recMonth !== monthPrefix) return false;
    if(masterName) {
      // F03/F04/F05 的师傅字段：新键 mentor 或旧键 sf-mentor
      const mentor = r.data?.mentor || r.data?.['sf-mentor'] || '';
      if(mentor && mentor !== masterName) return false;
    }
    return true;
  });

  // 各项计数
  const p1 = new Set(matchRecs.filter(r => r.code === 'F03').map(r => r.traineeName)).size;  // 带教跟教（仅F03带教过程评估，去重学员数）
  const p2 = matchRecs.filter(r => r.code === 'F04').length;                 // 话术对练
  const p3 = matchRecs.filter(r => r.code === 'F07').length;                 // 录音拆解

  // 结果激励：从 F13 读出师结果
  const f13Recs = DB.records.filter(r => {
    if(r.code !== 'F13' || !approved.includes(r.status)) return false;
    const recDate = r.data?.['sf-date'] || r.submitTime || '';
    if(recDate.slice(0,7) !== monthPrefix) return false;
    if(masterName && (r.data?.['sf-mentor'] || r.data?.mentor) !== masterName) return false;
    return true;
  });
  // 结果激励：从 F13 业绩完成情况自动分配 50元档/100元档
  const r2 = f13Recs.filter(r => /100元|前50%|前60%|优秀/.test(r.data?.perf || r.data?.['sf-perf'] || '')).length;
  const r1 = f13Recs.filter(r => {
    const p = r.data?.perf || r.data?.['sf-perf'] || '';
    return (/50元|前70%|达标/.test(p) && !/100元|前50%|前60%|优秀/.test(p));
  }).length;

  document.getElementById('f12-p1').value = p1;
  document.getElementById('f12-p2').value = p2;
  document.getElementById('f12-p3').value = p3;
  document.getElementById('f12-r1').value = r1;
  document.getElementById('f12-r2').value = r2;
  calcF12();

  const hint = masterName
    ? `已自动汇入 ${masterName} ${month} 月数据：${p1} 次跟教(F03)、${p2} 次演练(F04)、${p3} 次录音拆解(F07)、业绩激励 ${r1}+${r2} 人`
    : `已汇入 ${month} 月全体数据：${p1}次跟教(F03) + ${p2}次演练(F04) + ${p3}次录音(F07)、业绩激励 ${r1}+${r2} 人`;
  toast(hint, 'info');
}

// ── F-13 加权综合评分自动计算 ────────────────────────────────
// 打开F-13时，按学员姓名自动汇聚 F02/F08/F09/F10 的评分
// 权重：F02 × 40%，F08 × 30%，(F09+F10)均值 × 30%
function autoFillF13(traineeName) {
  if(!traineeName) {
    toast('请先选择学员', 'error');
    return;
  }

  DB = loadDataSafe();
  const approved = ['已审核','已完成'];
  const recs = DB.records.filter(r => approved.includes(r.status) && r.traineeName === traineeName);

  // F02 综合得分
  const f02 = recs.find(r => r.code === 'F02');
  const f02Score = f02 ? parseScore(f02.data?.total) : null;

  // F08 六项合计
  const f08 = recs.find(r => r.code === 'F08');
  const f08Score = f08
    ? getNumVal(f08.data,'s1','sf-s1') + getNumVal(f08.data,'s2','sf-s2') +
      getNumVal(f08.data,'s3','sf-s3') + getNumVal(f08.data,'s4','sf-s4') +
      getNumVal(f08.data,'s5','sf-s5') + getNumVal(f08.data,'s6','sf-s6')
    : null;

  // F09 徒弟评师傅
  const f09 = recs.find(r => r.code === 'F09');
  const f09Score = f09
    ? Array.from({length:10}, (_, i) => getNumVal(f09.data, 's' + (i + 1), 'sf-s' + (i + 1))).reduce((a,b)=>a+b,0)
    : null;

  // F10 主管评师傅
  const f10 = recs.find(r => r.code === 'F10');
  const f10Score = f10
    ? Array.from({length:7}, (_, i) => getNumVal(f10.data, 's' + (i + 1), 'sf-s' + (i + 1))).reduce((a,b)=>a+b,0)
    : null;

  // 仅显示参考值，不自动覆盖主评分
  const ref = {
    f02: safeNum(f02Score, 0),
    f08: safeNum(f08Score, 0),
    f09: safeNum(f09Score, 0),
    f10: safeNum(f10Score, 0)
  };

  const refEl = document.getElementById('f13-ref');
  if(refEl) {
    refEl.textContent = `参考：F-02 ${ref.f02}分，F-08 ${ref.f08}分，F-09 ${Math.round(ref.f09)}分，F-10 ${Math.round(ref.f10)}分`;
  }

  // 出师评定仅供参考，不自动填入
  let suggest = '';
  const peerAvg = [f09Score, f10Score].filter(s => s !== null);
  if(peerAvg.length > 0) {
    const avg = peerAvg.reduce((a,b)=>a+b,0) / peerAvg.length;
    // 加权计算综合参考分
    let weightedSum = 0, weightTotal = 0;
    if(f02Score !== null) { weightedSum += f02Score * 0.4; weightTotal += 0.4; }
    if(f08Score !== null) { weightedSum += f08Score * 0.3; weightTotal += 0.3; }
    if(weightTotal < 1) { weightedSum += avg * (1 - weightTotal); weightTotal = 1; }
    else { weightedSum += avg * 0.3; weightTotal += 0.3; }
    const finalRef = weightTotal > 0 ? Math.round(weightedSum / weightTotal * 10) / 10 : null;
    if(finalRef !== null) {
      suggest = finalRef >= 85 ? '优秀出师' : finalRef >= 70 ? '合格出师' : finalRef >= 55 ? '延期考察' : '终止带教';
      toast(`参考评分 ${finalRef} 分，建议评定：${suggest}（仅供参考，请手动确认）`, 'info');
    }
  } else {
    toast('未找到该学员的评分记录（F02/F08/F09/F10），请手动填写', 'info');
  }

  // ── 出师4项必达条件自动判定 ──
  const session = DB.sessions?.find(s => s.traineeName === traineeName);

  // 条件1：业绩达标（同期前60%）- 需主管手动确认
  const gc1 = null; // 无法自动判定，需主管确认
  const gc1El = document.getElementById('f13-gc1');
  if(gc1El) gc1El.innerHTML = '<span class="text-gray-500"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></span> 待主管确认</span>';

  // 条件2：话术考核≥80分（F-08）
  const gc2El = document.getElementById('f13-gc2');
  let gc2 = false;
  if(gc2El) {
    if(f08Score === null || f08Score === undefined) {
      gc2El.innerHTML = '<span class="text-gray-500"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg></span> 未录入</span>';
    } else {
      gc2 = f08Score >= 80;
      gc2El.innerHTML = gc2 ? `<span class="ico ico-sm" style="color:#10b981;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> ${f08Score}分` : `<span class="ico ico-sm" style="color:#ef4444;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg></span> ${f08Score}分（需≥80）`;
    }
  }

  // 条件3：合规达标（30天违规≤1例）- 需质检数据
  const gc3 = null; // 无法自动判定，需质检数据
  const gc3El = document.getElementById('f13-gc3');
  if(gc3El) gc3El.innerHTML = '<span class="text-gray-500"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></span> 待质检确认</span>';

  // 条件4：作业完成（F-03至F-07全提交）
  const requiredForms = ['F03', 'F04', 'F05', 'F06', 'F07'];
  const submittedForms = requiredForms.filter(code => 
    recs.some(r => r.code === code && approved.includes(r.status))
  );
  const gc4 = submittedForms.length === requiredForms.length;
  const gc4El = document.getElementById('f13-gc4');
  if(gc4El) gc4El.innerHTML = gc4
    ? `<span class="ico ico-sm" style="color:#10b981;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> 已提交${submittedForms.length}/${requiredForms.length}项`
    : `<span class="ico ico-sm" style="color:#ef4444;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg></span> 仅提交${submittedForms.length}/${requiredForms.length}项（缺${requiredForms.filter(f => !submittedForms.includes(f)).join('、')}）`;

  // 综合判定（条件1和3需手动确认，仅自动检查条件2和4）
  const autoPass = gc2 && gc4;
  const resultEl = document.getElementById('f13-gc-result');
  if(resultEl) {
    if(autoPass) {
      resultEl.innerHTML = '<span class="text-green-700"><span class="ico ico-sm" style="color:#10b981;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span> 自动检查项通过（业绩和合规需主管确认）</span>';
    } else {
      resultEl.innerHTML = '<span class="text-red-700"><span class="ico ico-sm" style="color:#ef4444;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg></span> 自动检查项未通过（请补齐后重新检查）</span>';
    }
  }

  return ref;
}

// ── F-14 月度汇总台账自动聚合 ──────────────────────────────
// 打开F-14时，按批次/周期自动汇总全部学员数据
function autoFillF14(period) {
  if(!period) return;
  DB = loadData();
  const approved = ['已审核','已完成'];

  // 从 DB.trainees 统计
  const allTrainees = DB.trainees || [];
  const inTraining = allTrainees.filter(t => ['active','在训','training'].includes(t.status) || !t.status).length;

  // 从 F13 已审核记录数统计出师
  const graduatedRecs = DB.records.filter(r =>
    r.code === 'F13' && approved.includes(r.status) &&
    ['优秀出师','合格出师'].includes(r.data?.result || r.data?.['sf-result'])
  );
  const graduateCount = graduatedRecs.length;

  // 平均综合得分：从 F02 已审核记录汇总（除零保护）
  const f02Scores = DB.records
    .filter(r => r.code === 'F02' && approved.includes(r.status) && r.data?.total)
    .map(r => parseScore(r.data.total))
    .filter(s => s > 0);
  const avgScore = f02Scores.length > 0
    ? Math.round(f02Scores.reduce((a,b)=>a+b,0) / f02Scores.length * 10) / 10
    : '--';  // 防止除零，空数据显示--

  const graduateTotal = DB.trainees.length > 0
    ? Math.round(graduateCount / DB.trainees.length * 100) + '%'
    : '--';  // 出师率防除零

  // 填入表单字段
  const countEl = document.getElementById('f14-count');
  const gradEl = document.getElementById('f14-graduate');
  const avgEl = document.getElementById('f14-avg');
  const noteEl = document.getElementById('f14-note');

  if(countEl && !countEl.value) countEl.value = inTraining;
  if(gradEl && !gradEl.value) gradEl.value = graduateCount;
  if(avgEl && !avgEl.value) avgEl.value = avgScore;
  if(noteEl && !noteEl.value) {
    noteEl.value = `自动汇总：在训 ${inTraining} 人，出师 ${graduateCount} 人，` +
      `出师率 ${graduateTotal}，` +
      `F02平均得分 ${avgScore} 分（共 ${f02Scores.length} 份评分）`;
  }
  toast(`已自动汇总：在训 ${inTraining} 人，出师 ${graduateCount} 人，平均 ${avgScore} 分`, 'info');
}

// ============================================================
// 通用工具
// ============================================================
let _activeModal = null; // 当前焦点所在的模态框

function openModal(id) {
  const el = document.getElementById(id);
  if(el) {
    el.classList.remove('hidden');
    el.setAttribute('aria-hidden', 'false');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    _activeModal = el;
    document.body.style.overflow = 'hidden';
    // 焦点移到模态框内第一个可交互元素
    const firstFocusable = el.querySelector(
      'input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    if(firstFocusable) {
      setTimeout(() => firstFocusable.focus(), 50);
    }
  }
}
function closeModal(id, force) {
  const el = document.getElementById(id);
  if(!el) return;
  // 检查未保存的修改（跳过审核确认弹窗和只读查看弹窗；force=true 时也跳过）
  if(!force && !id.startsWith('modal-review') && !id.startsWith('modal-view') && hasModalChanges(el)) {
    if(!confirm('当前有未保存的修改，确定关闭吗？')) return;
  }
  el.classList.add('hidden');
  el.setAttribute('aria-hidden', 'true');
  if(_activeModal === el) _activeModal = null;
  document.body.style.overflow = '';
}

// 焦点陷阱：Tab 键在模态框内循环
document.addEventListener('keydown', function(e) {
  if(!_activeModal || _activeModal.classList.contains('hidden')) return;
  if(e.key !== 'Tab') return;

  const focusables = _activeModal.querySelectorAll(
    'input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"]), a[href]'
  );
  if(focusables.length === 0) return;

  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  if(e.shiftKey) {
    // Shift+Tab：在第一个元素上按 → 跳到最后
    if(document.activeElement === first || !_activeModal.contains(document.activeElement)) {
      e.preventDefault();
      last.focus();
    }
  } else {
    // Tab：在最后一个元素上按 → 跳到第一个
    if(document.activeElement === last || !_activeModal.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  }
});

// 检查模态框内是否有修改（用于防误关闭）
function hasModalChanges(modalEl) {
  if (!modalEl) return false;
  // 检查所有输入框是否有值
  const inputs = modalEl.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea');
  for (const input of inputs) {
    if (input.value && input.value.trim() !== '' && !input.readOnly) return true;
  }
  // 检查是否有选中的 radio/checkbox
  const checked = modalEl.querySelectorAll('input[type=checkbox]:checked, input[type=radio]:checked');
  if (checked.length > 0) return true;
  // 检查 select 是否有选择
  const selects = modalEl.querySelectorAll('select');
  for (const sel of selects) {
    if (sel.value && sel.value !== '') return true;
  }
  return false;
}

// 安全关闭模态框（有修改时提示确认）
function safeCloseModal(modalEl) {
  if (hasModalChanges(modalEl)) {
    if (!confirm('表单内容未保存，确定关闭吗？')) return;
  }
  modalEl.classList.add('hidden');
  modalEl.setAttribute('aria-hidden', 'true');
  if (_activeModal === modalEl) _activeModal = null;
}

// 点击遮罩关闭（带确认保护）
document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', function(e) {
    if(e.target === this) {
      safeCloseModal(this);
    }
  });
});

// 键盘导航：Escape 键关闭模态框（带确认保护）
document.addEventListener('keydown', function(e) {
  if(e.key === 'Escape') {
    const openModals = document.querySelectorAll('.modal-overlay:not(.hidden)');
    openModals.forEach(modal => {
      safeCloseModal(modal);
    });
  }
});

// Toast 通知
let toastTimer = null;
function toast(msg, type='success') {
  const el = document.getElementById('toast');
  const inner = document.getElementById('toast-inner');
  const icon = document.getElementById('toast-icon');
  const msgEl = document.getElementById('toast-msg');

  const styles = {
    success: {bg:'rgba(16,185,129,0.95)', icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width:20px;height:20px;"><polyline points="20 6 9 17 4 12"/></svg>'},
    error:   {bg:'rgba(239,68,68,0.95)', icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width:20px;height:20px;"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'},
    warning: {bg:'rgba(245,158,11,0.95)', icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:20px;height:20px;"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>'},
    info:    {bg:'rgba(30,58,95,0.95)', icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:20px;height:20px;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>'},
  };
  const s = styles[type]||styles.success;
  inner.style.background = s.bg;
  icon.innerHTML = s.icon;
  msgEl.innerHTML = window.emojiToSvg(msg.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'));
  
  // 入场动画
  el.style.opacity = '0';
  el.style.transform = 'translateY(12px)';
  el.classList.remove('hidden');
  requestAnimationFrame(() => {
    el.style.opacity = '1';
    el.style.transform = 'translateY(0)';
  });
  
  if(toastTimer) clearTimeout(toastTimer);
  // 根据消息长度动态调整显示时间
  const duration = Math.max(3000, Math.min(msg.length * 80, 8000));
  toastTimer = setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(12px)';
    setTimeout(() => el.classList.add('hidden'), 300);
  }, duration);
}

// ── 催办提醒 ───────────────────────────────────────────────
function sendReminder(recordId) {
  DB = loadData();
  const rec = findRecordById(recordId);
  if(!rec) { toast('记录不存在','error'); return; }

  const trainee = findTraineeById(rec.traineeId) || {};
  const user    = findUserByName(trainee.mentor) || {};
  const formName = rec.name || rec.code;

  const msg = `【催办确认】\n\n学员：${rec.traineeName || '—'}\n表单：${rec.code} ${formName}\n截止：${rec.dueDate || '—'}\n\n将向以下人员发送催办提醒：\n  · 学员：${rec.traineeName || '—'}\n  · 师傅：${trainee.mentor || '—'}\n\n是否确认发送？`;

  if(!confirm(msg)) return;

  // 记录催办日志（供后续接入消息推送时查询，限制最多 500 条）
  const logs = JSON.parse(localStorage.getItem('zf_reminder_logs') || '[]');
  if (logs.length > 500) logs.splice(0, logs.length - 500);
  logs.push({
    id: 'rm-' + Date.now(),
    recordId: recordId,
    traineeId: rec.traineeId,
    traineeName: rec.traineeName,
    masterName: trainee.mentor || '',
    code: rec.code,
    formName: formName,
    dueDate: rec.dueDate,
    sentBy: currentUser?.displayName || currentUser?.name || '系统',
    sentAt: fmtNow(),
    channel: 'in-app', // 预留：后续改为 sms / email
    status: 'sent'
  });
  try { localStorage.setItem('zf_reminder_logs', JSON.stringify(logs)); } catch(e) { /* storage is optional */ }

  toast(`✅ 已向 ${rec.traineeName} 和 ${trainee.mentor || '师傅'} 发送催办提醒`, 'success');
}

// ── FAB 浮动按钮 ─────────────────────────────────────────
function toggleFabMenu() {
  const menu = document.getElementById('fab-menu');
  if(menu) menu.classList.toggle('open');
}

function closeFabMenu() {
  const menu = document.getElementById('fab-menu');
  if(menu) menu.classList.remove('open');
}

// 点击其他地方关闭 FAB 菜单
document.addEventListener('click', (e) => {
  const fab = document.querySelector('.fab-container');
  if(fab && !fab.contains(e.target)) closeFabMenu();
});

function updatePendingBadge() {
  try {
    const db = loadDataSafe();
    const records = db.records || [];
    const myName = currentUser?.displayName || '';

    // 待审核：我需要审核的（当前步骤可审核或显式分配给我）
    const pendingReview = records.filter(r => canCurrentUserReviewRecord(r));

    // 待我提交/重提：已驳回的记录
    const pendingResubmit = records.filter(r =>
      r.status === '已驳回' && r.submitterName === myName
    );

    // 未提交/逾期
    const pendingDraft = records.filter(r => ['未提交','逾期'].includes(r.status));

    const total = pendingReview.length + pendingResubmit.length + pendingDraft.length;

    // 更新 badge 数字
    const badge = document.getElementById('pending-badge-count');
    const badgeEl = document.getElementById('pending-badge');
    if(badge) {
      if(total > 0) {
        badge.textContent = total > 99 ? '99+' : total;
        badge.style.display = 'flex';
        if(badgeEl) badgeEl.classList.add('has-pending');
      } else {
        badge.style.display = 'none';
        if(badgeEl) badgeEl.classList.remove('has-pending');
      }
    }

    // 更新侧边栏"待我审核"徽章
    const reviewBadge = document.getElementById('review-badge');
    if(reviewBadge) {
      if(pendingReview.length > 0) {
        reviewBadge.textContent = pendingReview.length;
        reviewBadge.classList.remove('hidden');
      } else {
        reviewBadge.classList.add('hidden');
      }
    }

    // 构建下拉面板内容
    const dropdown = document.getElementById('pending-dropdown');
    if(!dropdown) return;

    const categories = [
      { label: '待我审核', count: pendingReview.length, icon: '<span class="ico ico-sm" style="color:#2563eb;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg></span>', color: '#2563eb' },
      { label: '待我重提', count: pendingResubmit.length, icon: '<span class="ico ico-sm" style="color:#f59e0b;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></span>', color: '#f59e0b' },
      { label: '未提交/逾期', count: pendingDraft.length, icon: '<span class="ico ico-sm" style="color:#ef4444;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span>', color: '#ef4444' },
    ].filter(c => c.count > 0);

    if(categories.length === 0) {
      dropdown.innerHTML = `
        <div class="pd-header"><span>待办事项</span><span class="text-xs text-gray-500">0 项</span></div>
        <div style="padding:24px 16px;text-align:center;">
          <div style="width:48px;height:48px;border-radius:50%;background:#f0fdf4;display:inline-flex;align-items:center;justify-content:center;margin-bottom:10px;">
            <svg viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2" style="width:24px;height:24px;" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
          </div>
          <div style="font-size:13px;color:#374151;font-weight:500;margin-bottom:4px;">暂无待办事项</div>
          <div style="font-size:11px;color:#9ca3af;margin-bottom:12px;">所有任务已处理完毕</div>
          <div style="display:flex;justify-content:center;gap:8px;">
            <button onclick="navTo('form-list','review');togglePendingDropdown();" style="font-size:11px;padding:4px 10px;border:1px solid #e5e7eb;border-radius:6px;background:#fff;color:#374151;cursor:pointer;transition:all 0.15s;" onmouseover="this.style.borderColor='#d1d5db'" onmouseout="this.style.borderColor='#e5e7eb'">查看待审核</button>
            <button onclick="navTo('dashboard');togglePendingDropdown();" style="font-size:11px;padding:4px 10px;border:1px solid #e5e7eb;border-radius:6px;background:#fff;color:#374151;cursor:pointer;transition:all 0.15s;" onmouseover="this.style.borderColor='#d1d5db'" onmouseout="this.style.borderColor='#e5e7eb'">返回看板</button>
          </div>
        </div>`;
    } else {
      dropdown.innerHTML = `
        <div class="pd-header"><span>待办事项</span><span class="text-xs text-gray-500">${total} 项</span></div>
        ${categories.map(c => {
          const mode = c.label === '待我审核' ? 'review' : 'all';
          return `
          <div class="pd-item" onclick="navTo('form-list','${mode}');togglePendingDropdown();">
            <span>${c.icon} ${c.label}</span>
            <span class="pd-count">${c.count}</span>
          </div>`;
        }).join('')}
        <div class="pd-footer"><a onclick="navTo('form-list','review');togglePendingDropdown();">查看全部待办 →</a></div>
      `;
    }
  } catch(e) { /* pending badge rendering is best effort */ }
}

function togglePendingDropdown(e) {
  if(e) e.stopPropagation();
  const dropdown = document.getElementById('pending-dropdown');
  if(!dropdown) return;
  const isHidden = dropdown.classList.contains('hidden');
  if(isHidden) {
    // 展开前刷新数据
    updatePendingBadge();
    dropdown.classList.remove('hidden');
  } else {
    dropdown.classList.add('hidden');
  }
}
// 点击外部关闭下拉
document.addEventListener('click', e => {
  const pd = document.getElementById('pending-dropdown');
  if(pd && !e.target.closest('.pending-badge')) pd.classList.add('hidden');
  const sd = document.getElementById('sys-status-dropdown');
  if(sd && !e.target.closest('#sys-status-wrap')) sd.classList.add('hidden');
});

// ── 系统状态下拉面板 ─────────────────────────────────────
function toggleSysStatusDropdown(e) {
  if(e) e.stopPropagation();
  const dropdown = document.getElementById('sys-status-dropdown');
  if(!dropdown) return;
  const willShow = dropdown.classList.contains('hidden');
  dropdown.classList.toggle('hidden');
  if(willShow) renderSysStatusDropdown();
}

function renderSysStatusDropdown() {
  const dropdown = document.getElementById('sys-status-dropdown');
  if(!dropdown) return;

  const da = window.dataAdapter;
  const mode = da?.isOnline !== false ? '在线' : '离线';
  const isOnline = da?.isOnline !== false;

  // 计算 localStorage 数据大小
  let dataSize = 0;
  try {
    for(let key of ['zf_users','zf_trainees','zf_records','zf_sessions']) {
      dataSize += (localStorage.getItem(key) || '').length;
    }
  } catch(e) { /* storage is optional */ }
  const sizeKB = Math.round(dataSize / 1024);
  const sizeStr = sizeKB > 1024 ? (sizeKB/1024).toFixed(1) + ' MB' : sizeKB + ' KB';

  // 统计
  let userCount = 0, traineeCount = 0, recordCount = 0;
  try {
    const db = loadDataSafe();
    userCount = (db.users||[]).filter(u => u.status==='active').length;
    traineeCount = (db.trainees||[]).filter(t => t.status==='在训').length;
    recordCount = (db.records||[]).length;
  } catch(e) { /* malformed local data is ignored */ }

  // 上次备份时间
  let lastBackup = '未备份';
  try {
    const logs = JSON.parse(localStorage.getItem('zf_reminder_logs') || '[]');
    // 没有备份日志，检查是否有导出记录
    lastBackup = '请定期导出备份';
  } catch(e) { /* backup history is optional */ }

  // 版本
  const version = DATA_VERSION;

  dropdown.innerHTML = `
    <div class="pd-header">
      <span><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg></span> 系统状态</span>
      <span class="text-xs px-2 py-0.5 rounded-full ${isOnline ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}">${isOnline ? '在线' : '离线'}</span>
    </div>
    <div style="padding:12px 16px;">
      <div class="space-y-2.5 text-xs">
        <div class="flex justify-between"><span class="text-gray-500">存储模式</span><span class="font-medium text-gray-800">${mode}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">数据大小</span><span class="font-medium text-gray-800">${sizeStr}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">系统版本</span><span class="font-medium text-gray-800">${version}</span></div>
        <div class="border-t border-gray-100 pt-2 mt-2"></div>
        <div class="flex justify-between"><span class="text-gray-500"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span> 活跃用户</span><span class="font-medium text-gray-800">${userCount} 人</span></div>
        <div class="flex justify-between"><span class="text-gray-500"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg></span> 在训新人</span><span class="font-medium text-gray-800">${traineeCount} 人</span></div>
        <div class="flex justify-between"><span class="text-gray-500"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></span> 表单记录</span><span class="font-medium text-gray-800">${recordCount} 条</span></div>
      </div>
    </div>
    <div class="pd-footer" style="display:flex;gap:8px;justify-content:center;">
      <a class="text-xs text-blue-600 cursor-pointer hover:underline" onclick="exportExcel('all');toggleSysStatusDropdown();"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span> 导出数据</a>
      <span class="text-gray-300">|</span>
      <a class="text-xs text-blue-600 cursor-pointer hover:underline" onclick="navTo('settings');toggleSysStatusDropdown();"><span class="ico ico-sm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg></span> 系统设置</a>
    </div>
  `;
}

// ── 初始化入口 ─────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  // 初始化 DataAdapter（异步，不阻塞启动）
  window.dataAdapter.init().then(() => {
    window.dataAdapter._updateStatusIndicator();
  }).catch(e => {
  });

  if(localStorage.getItem('zf_auth') === '1') {
    restoreSession();
    if(currentUser) {
      document.getElementById('page-login').classList.add('hidden');
      document.getElementById('page-app').classList.remove('hidden');
      initApp();
    }
  }
});

(function(){
  // SVG 图标定义集（统一 stroke-width=2, 当前色继承）
  const I = {
    // 导航
    dashboard:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
    users:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></svg>',
    user:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
    clipboard:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>',
    zap:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
    settings:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>',
    search:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>',
    // 操作
    check:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    checkCircle:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    xCircle:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
    x:          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    edit:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
    trash:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>',
    alert:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    plus:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    refresh:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg>',
    // 其他
    bell:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg>',
    upload:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
    download:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    clock:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    calendar:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    star:       '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    briefcase:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v16"/></svg>',
    graduation: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c0 2 3 3 6 3s6-1 6-3v-5"/></svg>',
    target:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>',
    trophy:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 010-5H6"/><path d="M18 9h1.5a2.5 2.5 0 000-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20 7 22h10c0-2-0.85-3.25-2.03-3.79-.5-.23-.97-.66-.97-1.21v-2.34"/><path d="M18 2H6v7a6 6 0 0012 0V2z"/></svg>',
    lock:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>',
    link:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>',
    file:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
    barChart:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/></svg>',
    eye:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
    menu:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>',
    hardDrive:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="12" x2="2" y2="12"/><path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z"/><line x1="6" y1="16" x2="6.01" y2="16"/><line x1="10" y1="16" x2="10.01" y2="16"/></svg>',
    globe:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z"/></svg>',
    bot:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="9" cy="16" r="1"/><circle cx="15" cy="16" r="1"/><path d="M12 11V7"/><circle cx="12" cy="5" r="2"/></svg>',
    messageCircle:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z"/></svg>',
    shield:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    book:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 016.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z"/></svg>',
    send:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>',
    inbox:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z"/></svg>',
    building:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/></svg>',
  };

  // 全局暴露
  window.ICON = I;

  // ═══ 自动 emoji → SVG 替换 ═══
  const emojiMap = {
    '📊': [I.barChart,  'ico'],
    '👤': [I.user,      'ico'],
    '👥': [I.users,     'ico'],
    '📋': [I.clipboard, 'ico'],
    '📑': [I.file,      'ico'],
    '⚡': [I.zap,       'ico'],
    '⚙️': [I.settings,  'ico'],
    '🔍': [I.search,    'ico ico-sm'],
    '✏️': [I.edit,      'ico'],
    '🗑': [I.trash,     'ico'],
    '🗑️': [I.trash,     'ico'],
    '🔔': [I.bell,      'ico'],
    '🎯': [I.target,    'ico'],
    '🏆': [I.trophy,    'ico'],
    '🔒': [I.lock,      'ico'],
    '🔗': [I.link,      'ico'],
    '📎': [I.file,      'ico'],
    '📄': [I.file,      'ico'],
    '📈': [I.barChart,  'ico'],
    '📉': [I.barChart,  'ico'],
    '🚀': [I.zap,       'ico'],
    '💡': [I.star,      'ico'],
    '⏱️': [I.clock,     'ico'],
    '📥': [I.download,  'ico'],
    '📤': [I.upload,    'ico'],
    '💾': [I.hardDrive, 'ico'],
    '🤖': [I.bot,       'ico'],
    '🌐': [I.globe,     'ico'],
    '💬': [I.messageCircle,'ico'],
    '🔐': [I.shield,    'ico'],
    '📗': [I.book,      'ico'],
    '🎉': [I.trophy,    'ico'],
    '📅': [I.calendar,  'ico'],
    '📜': [I.file,      'ico'],
    '🏢': [I.building,  'ico'],
    '❗': [I.alert,     'ico'],
    '⏳': [I.clock,     'ico'],
    '✚': [I.plus,       'ico'],
    '👁': [I.eye,       'ico ico-sm'],
    '✓':  [I.check,     'ico ico-sm'],
  };

  // 角色替换映射
  const roleIconMap = {
    '🎓': [I.graduation,'ico'],
    '👔': [I.briefcase, 'ico'],
    '⭐': [I.star,      'ico'],
  };

  // ═══ 全局 emoji→SVG 字符串转换（用于 JS 模板字符串）═══
  const _allEmojiMap = {...emojiMap, ...roleIconMap,
    '✅': [I.check,  'ico ico-sm'],
    '❌': [I.xCircle,'ico ico-sm'],
    '⚠️': [I.alert, 'ico ico-sm'],
    '⚠':  [I.alert, 'ico ico-sm'],
    '🔴': [I.xCircle,'ico ico-sm'],
    '🟢': [I.checkCircle,'ico ico-sm'],
    '⛔': [I.xCircle,'ico ico-sm'],
    '✨': [I.star,   'ico ico-sm'],
    '📝': [I.edit,   'ico ico-sm'],
    '🔄': [I.refresh,'ico ico-sm'],
    '📗': [I.book,   'ico'],
    '📅': [I.calendar,'ico ico-sm'],
    '📜': [I.file,   'ico ico-sm'],
    '🎉': [I.trophy, 'ico ico-sm'],
    '🎯': [I.target, 'ico ico-sm'],
    '📋': [I.clipboard,'ico ico-sm'],
    '📊': [I.barChart,'ico ico-sm'],
    '👤': [I.user,   'ico ico-sm'],
    '👥': [I.users,  'ico ico-sm'],
    '💡': [I.star,   'ico ico-sm'],
    '🏆': [I.trophy, 'ico ico-sm'],
    '🔔': [I.bell,   'ico ico-sm'],
    '💾': [I.hardDrive,'ico ico-sm'],
    '🤖': [I.bot,    'ico ico-sm'],
    '🌐': [I.globe,  'ico ico-sm'],
    '💬': [I.messageCircle,'ico ico-sm'],
    '🔐': [I.shield, 'ico ico-sm'],
    '🔗': [I.link,   'ico ico-sm'],
    '❗': [I.alert,  'ico ico-sm'],
    '⏳': [I.clock,  'ico ico-sm'],
    '⏰': [I.clock,  'ico ico-sm'],
  };
  window._allEmojiMap = _allEmojiMap;
  window.emojiToSvg = function(str) {
    if(!str) return str;
    let r = str;
    for(const [emoji, [svg, cls]] of Object.entries(_allEmojiMap)) {
      if(r.includes(emoji)) {
        r = r.split(emoji).join(`<span class="${cls}">${svg}</span>`);
      }
    }
    return r;
  };

  function replaceEmojisInNode(node) {
    try {
      if (node.nodeType === 3) { // text node
        let text = node.textContent;
        if (!text || !text.trim()) return;
        // 用 emojiToSvg 统一替换所有 emoji → SVG 图标
        const escaped = text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        const converted = window.emojiToSvg(escaped);
        if (converted !== escaped) {
          const span = document.createElement('span');
          span.innerHTML = converted;
          node.parentNode.replaceChild(span, node);
        }
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (['SCRIPT','STYLE','SVG','PATH','CIRCLE','RECT','LINE','POLYLINE','POLYGON'].includes(tag)) return;

      // Process child nodes
      const children = Array.from(node.childNodes);
      children.forEach(child => {
        if (child.nodeType === 3) {
          let text = child.textContent;
          let replaced = false;

          // Check all emoji maps
          for (const [emoji, [svg, cls]] of Object.entries({...emojiMap, ...roleIconMap})) {
            if (text.includes(emoji)) {
              replaced = true;
              const parts = text.split(emoji);
              const frag = document.createDocumentFragment();
              parts.forEach((part, i) => {
                if (part) frag.appendChild(document.createTextNode(part));
                if (i < parts.length - 1) {
                  const span = document.createElement('span');
                  span.className = cls;
                  span.innerHTML = svg;
                  frag.appendChild(span);
                }
              });
            child.parentNode.replaceChild(frag, child);
            return;
          }
        }
      } else if (child.nodeType === 1) {
        replaceEmojisInNode(child);
      }
    });
    } catch(e) {
      // 静默处理，避免 emoji 替换错误影响页面功能
    }
  }

  // Run on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => replaceEmojisInNode(document.body));
  } else {
    replaceEmojisInNode(document.body);
  }

  // Observe for dynamic content
  const observer = new MutationObserver(mutations => {
    try {
      mutations.forEach(m => m.addedNodes.forEach(n => {
        if (n.nodeType === 1) replaceEmojisInNode(n);
      }));
    } catch(e) {
      // 静默处理，避免 emoji 替换错误影响页面功能
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();
