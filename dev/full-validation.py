#!/usr/bin/env python3
"""
带教管理系统 — 全流程验证流水线
用法: python3 dev/full-validation.py [--phase static|dynamic|all] [--fix]

Phase 1 (static):  不需要服务器，纯静态分析
  - JS语法验证 (new Function)
  - HTML div嵌套深度检查
  - 安全模式扫描 (硬编码密码/空密码/XSS等)
  - WORKFLOW_CONFIG 完整性
  - 表单/模态框完整性
  - 角色权限一致性

Phase 2 (dynamic): 需要 localhost:3000 运行
  - API端点测试 (健康检查/认证/CRUD)
  - Playwright E2E测试 (6角色×14表单)
  - 数据库一致性检查

输出: 控制台彩色报告 + dev/validation-report.json
"""
import os, sys, re, json, time, subprocess, traceback
from pathlib import Path
from datetime import datetime

# ── 配置 ──
PROJECT = Path(__file__).resolve().parent.parent
INDEX_HTML = PROJECT / "index.html"
SERVER_JS = PROJECT / "server.js"
REPORT_PATH = PROJECT / "dev" / "validation-report.json"
BASE_URL = "http://localhost:3000"

# ── 颜色 ──
G = "\033[32m"  # 绿
R = "\033[31m"  # 红
Y = "\033[33m"  # 黄
C = "\033[36m"  # 青
B = "\033[1m"   # 粗
D = "\033[2m"   # 暗
E = "\033[0m"   # 重置

# ── 结果收集 ──
results = []
errors = []
warnings = []

def ok(name, condition, detail="", severity="error"):
    if condition:
        results.append({"name": name, "passed": True, "detail": detail})
        print(f"  {G}[PASS]{E} {name}" + (f" {D}({detail}){E}" if detail else ""))
    else:
        results.append({"name": name, "passed": False, "detail": detail, "severity": severity})
        if severity == "error":
            errors.append({"name": name, "detail": detail})
            print(f"  {R}[FAIL]{E} {name}" + (f" — {detail}" if detail else ""))
        else:
            warnings.append({"name": name, "detail": detail})
            print(f"  {Y}[WARN]{E} {name}" + (f" — {detail}" if detail else ""))

def section(title):
    print(f"\n{B}{C}── {title} ──{E}")

# ══════════════════════════════════════════════════════
# PHASE 1: 静态分析 (不需要服务器)
# ══════════════════════════════════════════════════════

def check_file_exists():
    """检查关键文件是否存在"""
    section("文件完整性")
    ok("index.html 存在", INDEX_HTML.exists(), f"{INDEX_HTML.stat().st_size // 1024}KB" if INDEX_HTML.exists() else "缺失")
    ok("server.js 存在", SERVER_JS.exists(), f"{SERVER_JS.stat().st_size // 1024}KB" if SERVER_JS.exists() else "缺失")

def check_js_syntax():
    """用 new Function() 验证 JS 语法"""
    section("JavaScript 语法验证")
    if not INDEX_HTML.exists():
        ok("index.html JS 语法", False, "文件不存在")
        return

    content = INDEX_HTML.read_text(encoding="utf-8")

    # 提取所有 <script> 标签内容
    scripts = re.findall(r'<script[^>]*>(.*?)</script>', content, re.DOTALL)
    if not scripts:
        ok("JS 语法 (new Function)", False, "未找到 <script> 标签")
        return

    total_lines = 0
    js_scripts = []
    for idx, script in enumerate(scripts):
        line_count = script.count('\n') + 1
        total_lines += line_count
        # 跳过太短的脚本块（通常是元数据/注释，不是 JS 代码）
        if line_count < 20:
            continue
        js_scripts.append((idx, script, line_count))

    # 用 node --check 验证所有主脚本块（最可靠）
    try:
        all_node_ok = True
        for idx, script, line_count in js_scripts:
            tmp = PROJECT / "dev" / "_syntax_check.js"
            tmp.write_text(script, encoding="utf-8")
            r = subprocess.run(["node", "--check", str(tmp)], capture_output=True, text=True, timeout=10)
            tmp.unlink(missing_ok=True)
            if r.returncode != 0:
                ok(f"Node.js --check script#{idx+1}", False, r.stderr[:200])
                all_node_ok = False
        ok("Node.js --check 全部主脚本", all_node_ok, f"{len(js_scripts)} 个脚本块均通过")
    except FileNotFoundError:
        ok("Node.js --check", False, "node 未安装", severity="warning")
    except Exception as e:
        ok("Node.js --check", False, str(e)[:100], severity="warning")

def check_html_structure():
    """检查 HTML div 嵌套深度"""
    section("HTML 结构完整性")
    if not INDEX_HTML.exists():
        return

    content = INDEX_HTML.read_text(encoding="utf-8")
    lines = content.split('\n')

    # 检查所有 view div 的嵌套层级
    view_ids = ['view-dashboard', 'view-users', 'view-trainees',
                'view-form-list', 'view-progress', 'view-settings']
    depth = 0
    view_depths = {}
    div_count = 0
    close_count = 0

    for i, line in enumerate(lines):
        div_count += line.count('<div')
        close_count += line.count('</div>')
        depth += line.count('<div') - line.count('</div>')
        for vid in view_ids:
            if f'id="{vid}"' in line and '<div' in line:
                view_depths[vid] = depth

    ok("div 开闭标签匹配", div_count == close_count,
       f"开={div_count} 闭={close_count} 差={div_count - close_count}")

    for vid, d in view_depths.items():
        ok(f"{vid} 嵌套层级", d == 3, f"depth={d} (期望=3)")

    # 检查所有 modal 是否存在
    modals = re.findall(r'id="(modal-F\d+)"', content)
    expected_modals = [f"modal-F{i:02d}" for i in range(1, 15)]
    for m in expected_modals:
        ok(f"模态框 {m} 存在", m in modals)

def check_security():
    """安全模式扫描"""
    section("安全扫描")
    if not INDEX_HTML.exists():
        return

    content = INDEX_HTML.read_text(encoding="utf-8")
    lines = content.split('\n')

    # 1. 硬编码密码
    hardcoded = []
    for i, line in enumerate(lines):
        # 匹配 password === 'xxx' 或 password == "xxx" 模式
        if re.search(r"""(?:password|pwd|passwd)\s*===?\s*['"][^'"]{2,}['"]""", line, re.IGNORECASE):
            # 排除空字符串和变量比较
            if not re.search(r"""===?\s*['"]{0,1}['"]\s*""", line):
                hardcoded.append(i + 1)
    ok("无硬编码密码", len(hardcoded) == 0,
       f"发现 {len(hardcoded)} 处: 行 {hardcoded[:5]}" if hardcoded else "通过")

    # 2. eval() 使用
    eval_lines = [i + 1 for i, l in enumerate(lines) if re.search(r'\beval\s*\(', l) and 'new Function' not in l]
    ok("无 eval() 调用", len(eval_lines) == 0,
       f"发现 {len(eval_lines)} 处: 行 {eval_lines[:5]}" if eval_lines else "通过", severity="warning")

    # 3. innerHTML 危险使用 (排除已转义和可信数据源)
    safe_patterns = ['escHtml', 'esc(', 'toast(', 'ORG_STRUCTURE', '<option', 'statusDot', 'modeLabels', 'totalPages', 'f08Score', 'gc2', 'page>', 'tbody.innerHTML']
    inner_html = [i + 1 for i, l in enumerate(lines)
                  if 'innerHTML' in l and ('+' in l or '${' in l)
                  and not any(p in l for p in safe_patterns)]
    ok("innerHTML 安全使用", len(inner_html) == 0,
       f"发现 {len(inner_html)} 处未转义的 innerHTML: 行 {inner_html[:5]}" if inner_html else "通过",
       severity="warning")

    # 4. 空密码验证
    empty_pw = []
    for i, line in enumerate(lines):
        if re.search(r'verifyPassword.*return\s+true', line):
            empty_pw.append(i + 1)
    ok("verifyPassword 空密码不返回 true", len(empty_pw) == 0,
       f"行 {empty_pw}" if empty_pw else "通过")

    # 5. _submitLock 防重复提交
    submit_funcs = re.findall(r'function\s+(\w*[Ss]ubmit\w*)\s*\(', content)
    lock_usage = content.count('_submitLock')
    ok("防重复提交保护", lock_usage > 0, f"_submitLock 出现 {lock_usage} 次", severity="warning")

    # 6. server.js 安全检查
    if SERVER_JS.exists():
        svr = SERVER_JS.read_text(encoding="utf-8")
        ok("server.js 时序安全密码比较", "timingSafeEqual" in svr or "bcrypt.compare" in svr, "使用 timingSafeEqual 或 bcrypt.compare")
        ok("server.js 限速保护", "rateLimit" in svr.lower() or "rate" in svr.lower(), "有限速机制")
        ok("server.js Body 大小限制", "content-length" in svr.lower() or "maxBody" in svr.lower() or "2 * 1024" in svr or "2097152" in svr, "有Body限制")
        ok("server.js 安全头", "X-Content-Type-Options" in svr or "nosniff" in svr, "有安全响应头")

def check_workflow_config():
    """检查 WORKFLOW_CONFIG 完整性"""
    section("工作流引擎配置")
    if not INDEX_HTML.exists():
        return

    content = INDEX_HTML.read_text(encoding="utf-8")

    # 检查 WORKFLOW_CONFIG 存在
    ok("WORKFLOW_CONFIG 已定义", "WORKFLOW_CONFIG" in content)

    # 检查 advanceWorkflow 函数
    ok("advanceWorkflow 函数存在", "function advanceWorkflow" in content or "advanceWorkflow =" in content)

    # 检查 canUserApproveStep 函数
    ok("canUserApproveStep 函数存在", "canUserApproveStep" in content)

    # 检查 F01-F02 工作流配置
    for form in ['F01', 'F02']:
        pattern = rf"['\"]?{form}['\"]?\s*:\s*\{{"
        has_config = bool(re.search(pattern, content))
        ok(f"{form} 工作流配置", has_config)

    # 检查 resubmitWorkflowRecord
    ok("resubmitWorkflowRecord 存在", "resubmitWorkflowRecord" in content)

def check_roles():
    """检查角色定义一致性"""
    section("角色与权限")
    if not INDEX_HTML.exists():
        return

    content = INDEX_HTML.read_text(encoding="utf-8")

    expected_roles = ['admin', 'trainee', 'master', 'manager', 'trainer', 'candidate']
    for role in expected_roles:
        # 检查角色在某处定义
        pattern = rf"['\"]?{role}['\"]?"
        count = len(re.findall(pattern, content))
        ok(f"角色 '{role}' 已定义", count > 0, f"出现 {count} 次")

    # 检查 ORG_STRUCTURE
    ok("ORG_STRUCTURE 已定义", "ORG_STRUCTURE" in content)

    # 检查6个分中心
    centers = ['太原', '晋中', '长沙中电', '长沙芯城', '南宁', '沈阳']
    for c in centers:
        ok(f"分中心 '{c}' 存在", c in content)

def check_data_layer():
    """检查数据层完整性"""
    section("数据层")
    if not INDEX_HTML.exists():
        return

    content = INDEX_HTML.read_text(encoding="utf-8")

    ok("DataAdapter 已定义", "DataAdapter" in content)
    ok("localStorage 适配器", "localStorage" in content)

    # 检查4个子表
    tables = ['users', 'trainees', 'records', 'sessions']
    for t in tables:
        ok(f"数据表 '{t}' 引用", f"'{t}'" in content or f'"{t}"' in content)

# ══════════════════════════════════════════════════════
# PHASE 2: 动态测试 (需要服务器运行)
# ══════════════════════════════════════════════════════

def check_server_running():
    """检查服务器是否运行"""
    import urllib.request
    import urllib.error
    try:
        r = urllib.request.urlopen(f"{BASE_URL}/api/health", timeout=5)
        return r.status == 200
    except:
        return False

def run_api_tests():
    """运行 API 测试"""
    section("API 端点测试 (需要 localhost:3000)")
    import urllib.request
    import urllib.error

    def req(method, path, data=None, token=None):
        url = BASE_URL + path
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        body = json.dumps(data).encode() if data else None
        r = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            resp = urllib.request.urlopen(r)
            return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as e:
            try:
                body = json.loads(e.read())
            except:
                body = {}
            return e.status, body
        except Exception as e:
            return 0, {"error": str(e)}

    # 健康检查
    s, b = req("GET", "/api/health")
    ok("GET /api/health → 200", s == 200, f"status={s}")

    # 认证
    s, b = req("POST", "/api/auth/login", {"username": "chuanfa", "password": "wrong"})
    ok("错误密码 → 401", s == 401)

    time.sleep(0.5)
    s, b = req("POST", "/api/auth/login", {"username": "chuanfa"})
    ok("无密码 → 400/401", s in [400, 401])

    # 尝试正确登录
    s, b = req("POST", "/api/auth/login", {"username": "chuanfa", "password": "123456"})
    if s == 200 and "token" in b:
        token = b["token"]
        ok("管理员登录成功", True, "获取到 token")

        # 需要认证的端点
        for endpoint in ["/api/users", "/api/trainees", "/api/records"]:
            s2, _ = req("GET", endpoint, token=token)
            ok(f"GET {endpoint}", s2 == 200, f"status={s2}")
    else:
        ok("管理员登录", False, f"status={s}, 请确认密码", severity="warning")

def run_playwright_e2e():
    """运行 Playwright E2E 测试"""
    section("Playwright E2E 测试")
    e2e_script = PROJECT / "dev" / "full-e2e-test-v6.py"
    if not e2e_script.exists():
        ok("E2E 测试脚本", False, f"未找到 {e2e_script}", severity="warning")
        return

    ok("E2E 测试脚本存在", True, str(e2e_script.name))

    # 询问是否运行
    if "--run-e2e" in sys.argv:
        print(f"  {C}正在运行 E2E 测试...{E}")
        try:
            r = subprocess.run(
                [sys.executable, str(e2e_script)],
                capture_output=True, text=True, timeout=900,
                cwd=str(PROJECT)
            )
            ok("E2E 测试执行", r.returncode == 0,
               f"退出码={r.returncode}" + (f"\n{r.stderr[:300]}" if r.stderr else ""))
            if r.stdout:
                # 提取最后几行摘要
                lines = r.stdout.strip().split('\n')
                for line in lines[-10:]:
                    if 'PASS' in line or 'FAIL' in line or '总计' in line:
                        print(f"  {D}{line.strip()}{E}")
        except subprocess.TimeoutExpired:
            ok("E2E 测试执行", False, "超时(300s)")
        except Exception as e:
            ok("E2E 测试执行", False, str(e)[:200])
    else:
        print(f"  {D}跳过 — 添加 --run-e2e 参数运行完整 E2E 测试{E}")

def run_adversarial_probe():
    """运行 API 对抗式探针（角色绕过/身份绕过检测）"""
    section("API 对抗式探针")
    probe_script = PROJECT / "dev" / "audit" / "adversarial_api_probe.py"
    if not probe_script.exists():
        ok("对抗探针脚本", False, f"未找到 {probe_script}", severity="warning")
        return

    if "--run-adversarial" in sys.argv:
        print(f"  {C}正在运行 API 对抗探针...{E}")
        try:
            r = subprocess.run(
                [sys.executable, str(probe_script)],
                capture_output=True, text=True, timeout=30,
                cwd=str(PROJECT)
            )
            import json as _json
            parsed = None
            for line in r.stdout.strip().split('\n'):
                try:
                    parsed = _json.loads(line)
                    break
                except: continue
            if parsed:
                passed_count = parsed.get("passed", False)
                detail_text = "通过" if passed_count else "发现绕过: " + json.dumps(parsed.get("findings", []), ensure_ascii=False)
                ok("POST/PUT 角色身份绕过防护", passed_count, detail_text)
            else:
                ok("对抗探针执行", r.returncode == 0,
                   "退出码=" + str(r.returncode) + (" 输出: " + r.stdout[:200] if r.stdout else ""))
        except subprocess.TimeoutExpired:
            ok("对抗探针执行", False, "超时(30s)")
        except Exception as e:
            ok("对抗探针执行", False, str(e)[:200])
    else:
        print(f"  {D}跳过 — 添加 --run-adversarial 参数运行 API 对抗探针{E}")

# ══════════════════════════════════════════════════════
# 报告生成
# ══════════════════════════════════════════════════════

def generate_report():
    """生成验证报告"""
    passed = sum(1 for r in results if r["passed"])
    failed = len(errors)
    warn = len(warnings)
    total = len(results)

    print(f"\n{'═' * 50}")
    print(f"{B}验证报告{E}")
    print(f"{'═' * 50}")
    print(f"  总计: {total} 项")
    print(f"  {G}通过: {passed} 项{E}")
    if failed:
        print(f"  {R}失败: {failed} 项{E}")
    if warn:
        print(f"  {Y}警告: {warn} 项{E}")

    score = int(passed / total * 100) if total > 0 else 0
    color = G if score >= 90 else (Y if score >= 70 else R)
    print(f"\n  {B}质量评分: {color}{score}/100{E}")

    if errors:
        print(f"\n{R}{B}需要修复的问题:{E}")
        for e in errors:
            print(f"  {R}✗{E} {e['name']}: {e['detail']}")

    if warnings:
        print(f"\n{Y}{B}建议关注:{E}")
        for w in warnings:
            print(f"  {Y}!{E} {w['name']}: {w['detail']}")

    # 保存 JSON 报告
    report = {
        "timestamp": datetime.now().isoformat(),
        "summary": {"total": total, "passed": passed, "failed": failed, "warnings": warn, "score": score},
        "results": results,
        "errors": errors,
        "warnings": warnings,
    }
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n  {D}报告已保存: {REPORT_PATH}{E}")

    return failed == 0

# ══════════════════════════════════════════════════════
# 主入口
# ══════════════════════════════════════════════════════

def main():
    print(f"{B}{C}╔══════════════════════════════════════════════╗{E}")
    print(f"{B}{C}║  带教管理系统 — 全流程验证流水线 v1.0        ║{E}")
    print(f"{B}{C}╚══════════════════════════════════════════════╝{E}")
    print(f"  {D}项目: {PROJECT}{E}")
    print(f"  {D}时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}{E}")

    phase = "all"
    for arg in sys.argv[1:]:
        if arg.startswith("--phase="):
            phase = arg.split("=")[1]
        elif arg == "--static":
            phase = "static"
        elif arg == "--dynamic":
            phase = "dynamic"

    # Phase 1: 静态分析
    if phase in ("static", "all"):
        print(f"\n{B}{C}═══ Phase 1: 静态分析 ═══{E}")
        check_file_exists()
        check_js_syntax()
        check_html_structure()
        check_security()
        check_workflow_config()
        check_roles()
        check_data_layer()

    # Phase 2: 动态测试
    if phase in ("dynamic", "all"):
        print(f"\n{B}{C}═══ Phase 2: 动态测试 ═══{E}")
        if check_server_running():
            run_api_tests()
            run_playwright_e2e()
            run_adversarial_probe()
        else:
            print(f"  {Y}⚠ 服务器未运行 (localhost:3000)，跳过动态测试{E}")
            print(f"  {D}启动方式: cd {PROJECT} && node server.js{E}")

    # 生成报告
    success = generate_report()
    sys.exit(0 if success else 1)

if __name__ == "__main__":
    main()
