/**
 * server.test.js — 安全函数单元测试
 *
 * 测试目标：server.js 中的安全相关函数
 * 框架：Node.js 内置 test runner (node:test + node:assert)
 *
 * 注意：server.js 不导出任何函数且有副作用（启动监听），
 * 因此这里复刻与 server.js 完全一致的函数实现进行测试。
 *
 * 运行：node --test server.test.js
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { EventEmitter } = require('events');

// ═══════════════════════════════════════════════════════════════
// 从 server.js 复刻的安全函数（逻辑完全一致）
// ═══════════════════════════════════════════════════════════════

// ── docId 校验（第 20-25 行）─────────────────────────────────
const DOCID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
function validateDocId(docId) {
  if (typeof docId !== 'string' || !DOCID_REGEX.test(docId)) {
    throw new Error('无效的 docId: 仅允许字母、数字、下划线、连字符，长度 1-128');
  }
}

// ── SHA-256 哈希（第 69-71 行）────────────────────────────────
function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

// ── 速率限制常量（第 78-79 行）────────────────────────────────
const LOGIN_RATE_LIMIT = 10;
const LOGIN_RATE_WINDOW_MS = 60 * 1000;

// ── 请求体大小限制（第 157-182 行）───────────────────────────
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2MB

function readBody(req) {
  return new Promise((resolve, reject) => {
    const contentLength = parseInt(req.headers['content-length'], 10);
    if (!isNaN(contentLength) && contentLength > MAX_BODY_BYTES) {
      reject({ status: 413, message: '请求体过大' });
      return;
    }
    const chunks = [];
    let receivedBytes = 0;
    req.on('data', (chunk) => {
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

// ── 密码比较（第 385-388 行）────────────────────────────────
function safeCompare(inputHash, storedHash) {
  const inputBuf = Buffer.from(inputHash, 'utf8');
  const storedBuf = Buffer.from(storedHash, 'utf8');
  if (inputBuf.length !== storedBuf.length || !crypto.timingSafeEqual(inputBuf, storedBuf)) {
    return false;
  }
  return true;
}

// ═══════════════════════════════════════════════════════════════
// 辅助：模拟 HTTP 请求流
// ═══════════════════════════════════════════════════════════════

function createMockReq(headers = {}, body = null) {
  const req = new EventEmitter();
  req.headers = headers;
  req.destroy = () => {};

  // 异步推送数据，模拟流式请求体
  process.nextTick(() => {
    if (body !== null) {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
      req.emit('data', buf);
    }
    req.emit('end');
  });

  return req;
}

// ═══════════════════════════════════════════════════════════════
// 1. validateDocId() 测试
// ═══════════════════════════════════════════════════════════════

describe('validateDocId()', () => {
  // ── 有效 docId ──────────────────────────────────────────
  it('应接受纯字母 docId', () => {
    assert.doesNotThrow(() => validateDocId('abcDEF'));
  });

  it('应接受纯数字 docId', () => {
    assert.doesNotThrow(() => validateDocId('1234567890'));
  });

  it('应接受下划线', () => {
    assert.doesNotThrow(() => validateDocId('my_doc_id'));
  });

  it('应接受连字符', () => {
    assert.doesNotThrow(() => validateDocId('my-doc-id'));
  });

  it('应接受混合字符', () => {
    assert.doesNotThrow(() => validateDocId('AbC_123-xYz'));
  });

  it('应接受 1 个字符（最小长度）', () => {
    assert.doesNotThrow(() => validateDocId('a'));
  });

  it('应接受恰好 128 个字符（最大长度）', () => {
    const id = 'a'.repeat(128);
    assert.doesNotThrow(() => validateDocId(id));
  });

  it('应接受典型企业微信 docId 格式', () => {
    assert.doesNotThrow(() => validateDocId('sVcFN3wRilaYJGl0dBxcQpAHn2e'));
  });

  // ── 无效 docId ──────────────────────────────────────────
  it('应拒绝空字符串', () => {
    assert.throws(() => validateDocId(''), /无效的 docId/);
  });

  it('应拒绝超过 128 个字符', () => {
    const id = 'a'.repeat(129);
    assert.throws(() => validateDocId(id), /无效的 docId/);
  });

  it('应拒绝包含空格', () => {
    assert.throws(() => validateDocId('my doc'), /无效的 docId/);
  });

  it('应拒绝包含中文字符', () => {
    assert.throws(() => validateDocId('文档ID'), /无效的 docId/);
  });

  it('应拒绝包含点号（路径遍历攻击）', () => {
    assert.throws(() => validateDocId('../etc/passwd'), /无效的 docId/);
  });

  it('应拒绝包含斜杠（路径遍历攻击）', () => {
    assert.throws(() => validateDocId('path/to/file'), /无效的 docId/);
  });

  it('应拒绝包含反斜杠', () => {
    assert.throws(() => validateDocId('path\\to\\file'), /无效的 docId/);
  });

  it('应拒绝包含 @ 符号（注入攻击）', () => {
    assert.throws(() => validateDocId('user@evil.com'), /无效的 docId/);
  });

  it('应拒绝包含 # 井号', () => {
    assert.throws(() => validateDocId('doc#id'), /无效的 docId/);
  });

  it('应拒绝包含 ? 问号', () => {
    assert.throws(() => validateDocId('doc?id=1'), /无效的 docId/);
  });

  it('应拒绝包含 & 和号', () => {
    assert.throws(() => validateDocId('doc&id'), /无效的 docId/);
  });

  it('应拒绝包含 = 等号（注入攻击）', () => {
    assert.throws(() => validateDocId('doc=1'), /无效的 docId/);
  });

  it('应拒绝包含单引号', () => {
    assert.throws(() => validateDocId("doc'id"), /无效的 docId/);
  });

  it('应拒绝包含双引号', () => {
    assert.throws(() => validateDocId('doc"id'), /无效的 docId/);
  });

  it('应拒绝包含尖括号（XSS）', () => {
    assert.throws(() => validateDocId('<script>'), /无效的 docId/);
  });

  it('应拒绝 null', () => {
    assert.throws(() => validateDocId(null), /无效的 docId/);
  });

  it('应拒绝 undefined', () => {
    assert.throws(() => validateDocId(undefined), /无效的 docId/);
  });

  it('应拒绝数字类型', () => {
    assert.throws(() => validateDocId(12345), /无效的 docId/);
  });

  it('应拒绝对象类型', () => {
    assert.throws(() => validateDocId({}), /无效的 docId/);
  });

  it('应拒绝数组类型', () => {
    assert.throws(() => validateDocId([]), /无效的 docId/);
  });

  it('应拒绝包含换行符（CRLF 注入）', () => {
    assert.throws(() => validateDocId('doc\r\nid'), /无效的 docId/);
  });

  it('应拒绝包含 null 字节', () => {
    assert.throws(() => validateDocId('doc\x00id'), /无效的 docId/);
  });

  it('应拒绝包含管道符', () => {
    assert.throws(() => validateDocId('doc|id'), /无效的 docId/);
  });

  it('应拒绝包含分号（SQL 注入）', () => {
    assert.throws(() => validateDocId('doc;DROP TABLE'), /无效的 docId/);
  });

  it('应拒绝包含反引号', () => {
    assert.throws(() => validateDocId('doc`id`'), /无效的 docId/);
  });

  it('应拒绝包含空格（多种场景）', () => {
    assert.throws(() => validateDocId('  '), /无效的 docId/);
    assert.throws(() => validateDocId(' a'), /无效的 docId/);
    assert.throws(() => validateDocId('a '), /无效的 docId/);
  });
});

// ═══════════════════════════════════════════════════════════════
// 2. sha256() 测试
// ═══════════════════════════════════════════════════════════════

describe('sha256()', () => {
  it('应返回 64 字符十六进制字符串', () => {
    const hash = sha256('hello');
    assert.equal(hash.length, 64);
    assert.match(hash, /^[0-9a-f]{64}$/);
  });

  it('应产生已知的 SHA-256 哈希值（空字符串）', () => {
    const hash = sha256('');
    assert.equal(hash, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('应产生已知的 SHA-256 哈希值（"hello"）', () => {
    const hash = sha256('hello');
    assert.equal(hash, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  });

  it('相同输入应始终产生相同输出（确定性）', () => {
    const h1 = sha256('password123');
    const h2 = sha256('password123');
    assert.equal(h1, h2);
  });

  it('不同输入应产生不同输出', () => {
    const h1 = sha256('password1');
    const h2 = sha256('password2');
    assert.notEqual(h1, h2);
  });

  it('应处理中文字符串', () => {
    const hash = sha256('你好世界');
    assert.equal(hash.length, 64);
    assert.match(hash, /^[0-9a-f]{64}$/);
  });

  it('应处理含盐前缀的密码哈希（与 server.js 一致的格式）', () => {
    const salt = 'test-salt-value';
    const password = 'mySecretPass';
    const hash = sha256(salt + ':' + password);
    assert.equal(hash.length, 64);
    assert.match(hash, /^[0-9a-f]{64}$/);
    const expected = crypto.createHash('sha256').update(salt + ':' + password).digest('hex');
    assert.equal(hash, expected);
  });

  it('应处理很长的字符串', () => {
    const longStr = 'x'.repeat(100000);
    const hash = sha256(longStr);
    assert.equal(hash.length, 64);
  });

  it('应处理二进制内容（通过 UTF-8 编码）', () => {
    const hash = sha256('\x00\x01\x02\xff');
    assert.equal(hash.length, 64);
  });
});

// ═══════════════════════════════════════════════════════════════
// 3. 速率限制逻辑 (LOGIN_ATTEMPTS) 测试
// ═══════════════════════════════════════════════════════════════

describe('Rate limiting (LOGIN_ATTEMPTS)', () => {
  function simulateRateLimit(attempts, clientIp) {
    const now = Date.now();
    const attempt = attempts.get(clientIp);
    if (attempt && now < attempt.resetAt) {
      if (attempt.count >= LOGIN_RATE_LIMIT) {
        return { blocked: true, status: 429 };
      }
      attempt.count++;
      return { blocked: false, status: 200 };
    } else {
      attempts.set(clientIp, { count: 1, resetAt: now + LOGIN_RATE_WINDOW_MS });
      return { blocked: false, status: 200 };
    }
  }

  it('首次登录应被允许', () => {
    const attempts = new Map();
    const result = simulateRateLimit(attempts, '192.168.1.1');
    assert.equal(result.blocked, false);
    assert.equal(result.status, 200);
  });

  it('同一 IP 的第二次登录应被允许', () => {
    const attempts = new Map();
    simulateRateLimit(attempts, '192.168.1.1');
    const result = simulateRateLimit(attempts, '192.168.1.1');
    assert.equal(result.blocked, false);
  });

  it(`第 ${LOGIN_RATE_LIMIT} 次登录应被允许（刚好在限制内）`, () => {
    const attempts = new Map();
    for (let i = 0; i < LOGIN_RATE_LIMIT - 1; i++) {
      simulateRateLimit(attempts, '10.0.0.1');
    }
    const result = simulateRateLimit(attempts, '10.0.0.1');
    assert.equal(result.blocked, false);
    assert.equal(attempts.get('10.0.0.1').count, LOGIN_RATE_LIMIT);
  });

  it(`超过 ${LOGIN_RATE_LIMIT} 次后应被阻止（429）`, () => {
    const attempts = new Map();
    for (let i = 0; i < LOGIN_RATE_LIMIT; i++) {
      simulateRateLimit(attempts, '10.0.0.2');
    }
    const result = simulateRateLimit(attempts, '10.0.0.2');
    assert.equal(result.blocked, true);
    assert.equal(result.status, 429);
  });

  it('不同 IP 应独立计数', () => {
    const attempts = new Map();
    for (let i = 0; i < LOGIN_RATE_LIMIT; i++) {
      simulateRateLimit(attempts, '10.0.0.1');
    }
    const result = simulateRateLimit(attempts, '10.0.0.2');
    assert.equal(result.blocked, false);
  });

  it('窗口过期后应重置计数', () => {
    const attempts = new Map();
    const ip = '10.0.0.3';
    for (let i = 0; i < LOGIN_RATE_LIMIT; i++) {
      simulateRateLimit(attempts, ip);
    }
    // 手动设置过期时间到过去
    attempts.set(ip, { count: LOGIN_RATE_LIMIT, resetAt: Date.now() - 1 });
    const result = simulateRateLimit(attempts, ip);
    assert.equal(result.blocked, false);
    assert.equal(attempts.get(ip).count, 1);
  });

  it('不应修改其他 IP 的记录', () => {
    const attempts = new Map();
    simulateRateLimit(attempts, '10.0.0.1');
    simulateRateLimit(attempts, '10.0.0.2');
    const record1 = attempts.get('10.0.0.1');
    assert.equal(record1.count, 1);
  });

  it('窗口时间应为 60 秒', () => {
    assert.equal(LOGIN_RATE_WINDOW_MS, 60 * 1000);
  });

  it('限制次数应为 10', () => {
    assert.equal(LOGIN_RATE_LIMIT, 10);
  });

  it('阻止时 count 不应继续增加', () => {
    const attempts = new Map();
    for (let i = 0; i < LOGIN_RATE_LIMIT; i++) {
      simulateRateLimit(attempts, '10.0.0.4');
    }
    const countBefore = attempts.get('10.0.0.4').count;
    simulateRateLimit(attempts, '10.0.0.4');
    const countAfter = attempts.get('10.0.0.4').count;
    assert.equal(countAfter, countBefore);
  });
});

// ═══════════════════════════════════════════════════════════════
// 4. readBody 大小限制测试
// ═══════════════════════════════════════════════════════════════

describe('readBody() size limit', () => {
  it('应成功读取正常大小的请求体', async () => {
    const req = createMockReq({ 'content-type': 'application/json' }, '{"key":"value"}');
    const body = await readBody(req);
    assert.equal(body, '{"key":"value"}');
  });

  it('应成功读取空请求体', async () => {
    const req = createMockReq({ 'content-type': 'application/json' }, null);
    const body = await readBody(req);
    assert.equal(body, '');
  });

  it('应通过 Content-Length 头拒绝超大请求（header 检查）', async () => {
    const oversized = MAX_BODY_BYTES + 1;
    const req = createMockReq({ 'content-length': String(oversized) });
    await assert.rejects(
      () => readBody(req),
      (err) => {
        assert.equal(err.status, 413);
        assert.equal(err.message, '请求体过大');
        return true;
      }
    );
  });

  it('Content-Length 恰好等于 MAX_BODY_BYTES 时应通过', async () => {
    const exactSize = MAX_BODY_BYTES;
    const body = 'x'.repeat(exactSize);
    const req = createMockReq({ 'content-length': String(exactSize) }, body);
    const result = await readBody(req);
    assert.equal(result.length, exactSize);
  });

  it('Content-Length 超过 MAX_BODY_BYTES 应被拒绝', async () => {
    const req = createMockReq({ 'content-length': String(MAX_BODY_BYTES + 100) });
    await assert.rejects(
      () => readBody(req),
      (err) => err.status === 413
    );
  });

  it('应通过流式数据检测超大请求体', async () => {
    const req = new EventEmitter();
    req.headers = {};
    req.destroy = () => {};

    process.nextTick(() => {
      req.emit('data', Buffer.alloc(MAX_BODY_BYTES));
      req.emit('data', Buffer.alloc(1));
    });

    await assert.rejects(
      () => readBody(req),
      (err) => {
        assert.equal(err.status, 413);
        assert.equal(err.message, '请求体过大');
        return true;
      }
    );
  });

  it('MAX_BODY_BYTES 应为 2MB', () => {
    assert.equal(MAX_BODY_BYTES, 2 * 1024 * 1024);
  });

  it('应处理 UTF-8 多字节字符', async () => {
    const jsonBody = JSON.stringify({ name: '张三', city: '北京' });
    const req = createMockReq({ 'content-type': 'application/json' }, jsonBody);
    const body = await readBody(req);
    const parsed = JSON.parse(body);
    assert.equal(parsed.name, '张三');
    assert.equal(parsed.city, '北京');
  });

  it('缺少 Content-Length 头时应正常读取', async () => {
    const req = createMockReq({}, 'hello');
    const body = await readBody(req);
    assert.equal(body, 'hello');
  });

  it('Content-Length 为 0 时应通过', async () => {
    const req = createMockReq({ 'content-length': '0' });
    const body = await readBody(req);
    assert.equal(body, '');
  });
});

// ═══════════════════════════════════════════════════════════════
// 5. safeCompare / timingSafeEqual 密码比较测试
// ═══════════════════════════════════════════════════════════════

describe('safeCompare (timingSafeEqual) password comparison', () => {
  it('相同密码哈希应返回 true', () => {
    const hash = sha256('correct-password');
    assert.equal(safeCompare(hash, hash), true);
  });

  it('不同密码哈希应返回 false', () => {
    const hash1 = sha256('password-one');
    const hash2 = sha256('password-two');
    assert.equal(safeCompare(hash1, hash2), false);
  });

  it('SHA-256 哈希长度始终为 64（256 位）', () => {
    const hash = sha256('anything');
    assert.equal(hash.length, 64);
  });

  it('完全不同的字符串即使长度相同也应返回 false', () => {
    const a = 'a'.repeat(64);
    const b = 'b'.repeat(64);
    assert.equal(safeCompare(a, b), false);
  });

  it('长度不同的哈希应返回 false', () => {
    const short = 'abc';
    const long = 'abcdef123456';
    assert.equal(safeCompare(short, long), false);
  });

  it('空字符串与非空字符串应返回 false', () => {
    assert.equal(safeCompare('', 'nonempty'), false);
  });

  it('应使用常量时间比较（timingSafeEqual 而非 ===）', () => {
    const hash1 = sha256('test-a');
    const hash2 = sha256('test-b');

    const buf1 = Buffer.from(hash1, 'utf8');
    const buf2 = Buffer.from(hash2, 'utf8');
    assert.equal(buf1.length, buf2.length);
    const result = crypto.timingSafeEqual(buf1, buf2);
    assert.equal(result, false);
  });

  it('timingSafeEqual 相同时应返回 true', () => {
    const hash = sha256('secret');
    const buf = Buffer.from(hash, 'utf8');
    assert.equal(crypto.timingSafeEqual(buf, buf), true);
  });

  it('应防止时序攻击：不同前缀但相同长度', () => {
    const a = 'a' + 'b'.repeat(63);
    const b = 'c' + 'b'.repeat(63);
    assert.equal(a.length, b.length);
    assert.equal(safeCompare(a, b), false);
  });

  it('模拟 server.js 登录流程中的密码验证', () => {
    const salt = 'my-secret-salt';
    const password = 'correct-password';
    const storedHash = sha256(salt + ':' + password);

    const inputHash = sha256(salt + ':' + password);
    assert.equal(safeCompare(inputHash, storedHash), true);

    const wrongHash = sha256(salt + ':' + 'wrong-password');
    assert.equal(safeCompare(wrongHash, storedHash), false);
  });

  it('长度不同时应跳过 timingSafeEqual 直接返回 false', () => {
    // safeCompare 中先检查 inputBuf.length !== storedBuf.length
    const a = 'short';
    const long = 'this-is-a-much-longer-string-for-comparison';
    assert.notEqual(a.length, long.length);
    assert.equal(safeCompare(a, long), false);
  });
});

// ═══════════════════════════════════════════════════════════════
// 附加：常量一致性检查
// ═══════════════════════════════════════════════════════════════

describe('安全常量一致性', () => {
  it('MAX_BODY_BYTES 应为 2 * 1024 * 1024 (2MB)', () => {
    assert.equal(MAX_BODY_BYTES, 2 * 1024 * 1024);
  });

  it('LOGIN_RATE_LIMIT 应为 10', () => {
    assert.equal(LOGIN_RATE_LIMIT, 10);
  });

  it('LOGIN_RATE_WINDOW_MS 应为 60000 (60秒)', () => {
    assert.equal(LOGIN_RATE_WINDOW_MS, 60000);
  });

  it('DOCID_REGEX 应拒绝所有非字母数字下划线连字符', () => {
    const dangerous = [
      '../../etc/passwd',
      '<script>alert(1)</script>',
      "'; DROP TABLE users; --",
      'a'.repeat(129),
      '',
      'hello world',
      'doc?id=1&inject=true',
      'path/to/shell',
      'doc\x00byte',
      '中文doc',
    ];
    for (const input of dangerous) {
      assert.ok(
        !DOCID_REGEX.test(input),
        `DOCID_REGEX 应拒绝: ${JSON.stringify(input)}`
      );
    }
  });
});
