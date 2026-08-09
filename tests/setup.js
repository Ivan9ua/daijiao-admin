// tests/setup.js — 测试共享配置和工具函数
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const fs = require('fs');

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
const TEST_ACCOUNT_PASSWORD = process.env.TEST_ACCOUNT_PASSWORD || '';

// 从 .env 文件读取 JWT_SECRET
function getJwtSecret() {
  const envContent = fs.readFileSync(__dirname + '/../.env', 'utf8');
  const match = envContent.match(/JWT_SECRET=(.+)/);
  if (!match) throw new Error('JWT_SECRET not found in .env');
  return match[1].trim();
}

const JWT_SECRET = getJwtSecret();

// 6个角色的测试账号
const TEST_ACCOUNTS = {
  admin: {
    username: 'admin',
    password: TEST_ACCOUNT_PASSWORD,
    role: 'admin',
    name: '系统管理员',
    id: 'admin1',
  },
  trainee: {
    username: 'trainee_demo',
    password: TEST_ACCOUNT_PASSWORD,
    role: 'trainee',
    name: '张三',
    id: 'trainee1',
  },
  master: {
    username: '王师傅',
    password: TEST_ACCOUNT_PASSWORD,
    role: 'master',
    name: '王师傅',
    id: 'mentor1',
  },
  manager: {
    username: '刘主管',
    password: TEST_ACCOUNT_PASSWORD,
    role: 'manager',
    name: '刘主管',
    id: 'm100',
  },
  trainer: {
    username: '王姣姣',
    password: TEST_ACCOUNT_PASSWORD,
    role: 'trainer',
    name: '王姣姣',
    id: 'm108',
  },
  candidate: {
    username: 'test_candidate',
    password: TEST_ACCOUNT_PASSWORD,
    role: 'candidate',
    name: '测试候选人',
    id: 'candidate_test_1',
  },
};

// F01-F14 表单定义
const FORMS = {
  F01: { name: '带教协议', createRoles: ['trainee'], workflow: ['trainee', 'master', 'manager'] },
  F02: {
    name: '综合评分表',
    createRoles: ['master'],
    workflow: ['master', 'trainee', 'manager', 'trainer'],
  },
  F03: { name: '跟师带教记录', createRoles: ['master'], workflow: ['submitter', 'trainer'] },
  F04: { name: '话术演练记录表', createRoles: ['master'], workflow: ['submitter', 'trainer'] },
  F05: { name: '周带教工作复盘', createRoles: ['master'], workflow: ['master', 'trainer'] },
  F06: { name: '通关日志', createRoles: ['trainee'], workflow: ['submitter'] },
  F07: { name: '录音学习心得', createRoles: ['trainee'], workflow: ['submitter'] },
  F08: { name: '录音评分卡', createRoles: ['trainer'], workflow: ['submitter'] },
  F09: { name: '30天述职', createRoles: ['trainee'], workflow: ['trainee', 'reviewer'] },
  F10: { name: '主管评师傅', createRoles: ['manager'], workflow: ['manager', 'reviewer'] },
  F11: { name: '师傅资格认证申请', createRoles: ['candidate'], workflow: ['submitter'] },
  F12: { name: '带教激励核算', createRoles: ['trainer'], workflow: ['submitter', 'reviewer'] },
  F13: { name: '60天对标报告', createRoles: ['trainer'], workflow: ['submitter', 'reviewer'] },
  F14: { name: '带教总结', createRoles: ['trainer'], workflow: ['submitter', 'reviewer'] },
};

// 直接用 JWT_SECRET 生成 token（绕过 login API rate limit）
const tokenCache = {};

function login(role) {
  if (tokenCache[role]) return Promise.resolve(tokenCache[role]);
  const account = TEST_ACCOUNTS[role];
  if (!account) throw new Error('未知角色: ' + role);
  const token = jwt.sign(
    { id: account.id, username: account.username, role: role, name: account.name },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  tokenCache[role] = token;
  return Promise.resolve(token);
}

// 预登录所有角色（同步生成 JWT token）
function preloginAll() {
  Object.keys(TEST_ACCOUNTS).forEach(function (role) {
    login(role);
  });
  return Promise.resolve();
}

function sleep(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

async function api(method, path, opts) {
  opts = opts || {};
  var url = new URL(BASE_URL + path);
  if (opts.query)
    Object.entries(opts.query).forEach(function (kv) {
      url.searchParams.set(kv[0], kv[1]);
    });

  var headers = { 'Content-Type': 'application/json' };
  if (opts.role) {
    headers['Authorization'] = 'Bearer ' + (await login(opts.role));
  }

  var fetchOpts = { method: method, headers: headers };
  if (opts.body && method !== 'GET') fetchOpts.body = JSON.stringify(opts.body);

  var resp = await fetch(url.toString(), fetchOpts);
  var text = await resp.text();
  var data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = text;
  }
  return { status: resp.status, data: data, ok: resp.ok };
}

function genId(prefix) {
  prefix = prefix || 'TEST';
  return prefix + '_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
}

function genRecordData(code, overrides) {
  overrides = overrides || {};
  return Object.assign(
    {
      id: genId(code),
      code: code,
      trainee_name: '测试学员',
      data: JSON.stringify({ test: true, timestamp: Date.now() }),
      status: '待审核',
    },
    overrides
  );
}

async function cleanup() {
  await login('admin');
  await api('POST', '/api/db', {
    role: 'admin',
    body: { sql: "DELETE FROM records WHERE id LIKE 'TEST_%'" },
  });
}

module.exports = {
  BASE_URL: BASE_URL,
  TEST_ACCOUNTS: TEST_ACCOUNTS,
  FORMS: FORMS,
  login: login,
  api: api,
  genId: genId,
  genRecordData: genRecordData,
  cleanup: cleanup,
  preloginAll: preloginAll,
  sleep: sleep,
};
