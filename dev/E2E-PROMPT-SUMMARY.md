# 标准带教系统 — 全流程E2E测试提示词总结

## 📋 原始需求

```
帮我根据现有系统的workflow链和表单工具逻辑以及任务流转逻辑，
模拟真实用户UI系统操作，从头到尾完整测试一遍流程，
需要真实地在系统内进行操作，分析和解决现有系统功能和界面以及代码问题，
详细进行修复。保证每个用户角色在使用过程上的顺畅和功能正常。
```

## 🏗️ 系统架构概要

### 核心文件
| 文件 | 作用 | 规模 |
|------|------|------|
| `index.html` | 全部前端逻辑（单文件架构） | ~12,366行 |
| `server.js` | Express后端 + MySQL | JWT认证 + REST API |
| `dev/full-e2e-test.py` | Playwright E2E测试 | 64项测试用例 |

### 6个用户角色
| 角色 | 账号 | 密码 | 职责 |
|------|------|------|------|
| admin | admin | 123456 | 系统管理 |
| trainee | fanghangyu | 123456 | 徒弟（房航宇） |
| master | lijianguo | 123456 | 师傅（李建国） |
| manager | liuxia | 123456 | 主管（刘霞） |
| trainer | xiaoli | 123456 | 专员（小李） |
| candidate | sunli | 123456 | 候选人（孙丽） |

### 14个表单 (F01-F14)
| 编号 | 名称 | 工作流 | 审核方式 |
|------|------|--------|---------|
| F01 | 带教协议书 | 徒弟→师傅→主管 | 三级审批 |
| F02 | 综合评分 | 师傅→徒弟→主管→专员 | 四级评分 |
| F03 | 日常带教记录 | 提交→专员审核 | 单级审核 |
| F04 | 话术演练 | 徒弟提交→师傅审核 | 单级审核 |
| F05 | 周度反馈 | 徒弟提交→师傅审核 | 单级审核 |
| F06 | 周工作心得 | 徒弟提交 | **自动审核** |
| F07 | 录音学习心得 | 徒弟提交 | **自动审核** |
| F08 | 话术评分卡 | 专员提交 | 无工作流 |
| F09 | 徒弟评师傅 | 师傅提交→专员审核 | 单级审核 |
| F10 | 主管评师傅 | 主管提交→专员审核 | 单级审核 |
| F11 | 师傅资格认证 | 提交 | **自动审核** |
| F12 | 带教激励核算 | 专员提交 | 无工作流 |
| F13 | 60天对标报告 | 专员提交→专员审核 | 单级审核 |
| F14 | 汇总台账 | 专员提交→专员审核 | 单级审核 |

---

## 🔧 发现并修复的Bug清单

### 1. F06/F07/F11 自动审核被覆盖 (index.html)
**现象**: F06/F07提交后状态显示"待师傅审批"而非"已审核"
**原因**: `autoReviewCodes`正确设置了"已审核"，但`advanceWorkflow`在之后被调用，覆盖了状态
**修复**:
```javascript
// 第10327行附近
// 修复前:
if(!['F01','F02'].includes(code)) {
// 修复后:
if(!['F01','F02'].includes(code) && !isAutoReview) {
```

### 2. MySQL异步同步并发冲突 (index.html)
**现象**: 多个表单快速提交时，后提交的记录在MySQL中丢失
**原因**: `_syncIncrementalToApi`被fire-and-forget调用，多个同步操作并发执行导致竞态
**修复**: 添加同步队列机制
```javascript
let _syncQueue = [];
let _syncRunning = false;

async function _processSyncQueue() {
  if (_syncRunning) return;
  _syncRunning = true;
  while (_syncQueue.length > 0) {
    const DB = _syncQueue.shift();
    try { await _doSyncToApi(DB); } catch(e) {}
  }
  _syncRunning = false;
}

function _syncIncrementalToApi(DB) {
  const snapshot = JSON.parse(JSON.stringify(DB));
  _syncQueue.push(snapshot);
  _processSyncQueue();
}
```

### 3. 服务端解锁链不生效 (server.js + index.html)
**现象**: F01审批完成后，F02-F10未解锁
**原因**: PUT请求未包含`session_id`，服务端无法找到对应session
**修复**: 
- `index.html`: PUT请求体添加`session_id: rec.sessionId || ''`
- `server.js`: 服务端PUT包含完整字段 + 解锁链逻辑

### 4. F04徒弟提交后状态为"已完成"而非"待师傅审批"
**原因**: 测试环境MySQL中残留旧数据，新提交的记录未及时同步
**修复**: 测试前清理MySQL旧数据 + 使用`waitForSync`等待同步完成

---

## 🧪 E2E测试架构

### 测试工具
- **Playwright** headless Chromium
- **MySQL** 直接查询验证持久化
- **浏览器缓存禁用**: `--disable-application-cache --disable-cache` + 唯一时间戳URL

### 关键测试函数
```python
def login(pg, u, p):
    """登录：设置缓存头 + 唯一时间戳URL + 重试验证页面加载"""
    
def logout(pg):
    """登出：清除localStorage/sessionStorage + 重新加载"""

def js(pg, c):
    """执行JS：自动检测arrow函数并用IIFE包装执行"""
    
def jsa(pg, c):
    """异步执行JS：支持await"""

def waitForSync(timeout):
    """等待前端同步队列排空（新增函数）"""
    
def wait_for_record(code, timeout):
    """轮询MySQL等待指定记录出现（精确匹配）"""

def cleanup_db():
    """清理MySQL所有旧测试数据"""
```

### 测试用例清单 (64项)
| # | 测试组 | 用例数 | 验证内容 |
|---|--------|--------|---------|
| 01 | 登录 | 6 | 6个角色全部可登录 |
| 02 | F01审批流 | 7 | 徒弟提交→师傅审批→主管完成→创建学员→创建session |
| 03 | 解锁链 | 10 | F01完成后F02-F10全部解锁 |
| 04 | F04话术对练 | 3 | 徒弟提交→师傅看到记录→师傅审核 |
| 05 | F06/F07自动审核 | 3 | 提交后自动变为"已审核" |
| 06 | F08评分卡 | 3 | 评分计算→提交 |
| 07 | F09/F10评分 | 5 | 徒弟评师傅+主管评师傅 |
| 08 | F12激励核算 | 3 | 激励计算→提交 |
| 09 | 管理员导航 | 6 | 看板/用户/带教/表单/进度/设置 |
| 10 | 数据持久化 | 10 | MySQL records/trainees/sessions表 |
| 11 | 角色可见性 | 4 | 4个角色看到对应表单 |

---

## 🔄 完整测试流程

```
1. cleanup_db()          — 清理MySQL旧数据
2. t01_login             — 6个角色登录验证
3. t02_f01               — F01完整审批流（徒弟→师傅→主管）
4. t03_unlock            — 验证解锁链生效
5. t04_f04               — F04话术对练（徒弟提交→师傅审核）
6. t05_f06f07            — F06/F07自动审核
7. t06_f08               — F08评分卡
8. t07_f09f10            — F09/F10评分
9. t08_f12               — F12激励核算
10. t09_admin            — 管理员6个视图导航
11. t10_persist           — MySQL数据持久化验证
12. t11_roles             — 4个角色表单可见性
```

---

## 📊 测试结果演进

| 版本 | 通过率 | 主要修复 |
|------|--------|---------|
| v1 初始 | 62% (38/61) | 基础测试框架 |
| v2 | 79% (48/61) | F01解锁链修复 |
| v3 | 91% (55/60) | F06/F07自动审核修复 |
| v4 | 94% (60/64) | 测试缓存+角色可见性修复 |
| v5 | 95% (61/64) | 同步队列+测试清理 |
| **v6 最终** | **100% (64/64)** | **waitForSync+全量清理** |

---

## 💡 关键经验教训

### 1. 单文件架构的调试挑战
- `const`声明的变量不在`window`上，不能通过`window.VAR`访问
- 所有函数在同一个作用域，命名冲突风险高
- 修改一处可能影响多处，需要全局理解

### 2. 异步同步的陷阱
- `fire-and-forget`异步调用在快速连续操作时会竞态
- 解决方案：队列化 + 显式等待完成
- 测试中需要`waitForSync`确保数据已持久化

### 3. 测试环境隔离
- MySQL数据跨测试运行残留会导致假阳性/假阴性
- 每次测试前必须清理旧数据
- 浏览器缓存会导致加载旧版代码

### 4. Playwright + 单文件应用
- Arrow函数需要IIFE包装才能执行
- `page.evaluate`的返回值需要正确处理
- 缓存头 + 唯一URL时间戳是必要的

---

## 🚀 后续可优化方向

1. **`persistDB`改为`await`**: 当前异步fire-and-forget，可改为返回Promise供调用方await
2. **测试数据工厂**: 用工厂模式生成测试数据，避免硬编码
3. **并行测试**: 多个浏览器上下文并行执行不同角色的测试
4. **视觉回归测试**: 添加截图对比检测UI变化
5. **API层测试**: 单独测试server.js的REST API

---

*生成时间: 2026-06-22*
*测试框架: Playwright + Python + MySQL*
*最终结果: 64/64 通过 (100%)*
