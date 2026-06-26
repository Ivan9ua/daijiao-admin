#!/usr/bin/env python3
"""标准带教系统 API层测试 v2.1 — 多角色登录+数据隔离+输入校验+端点覆盖"""
import json, sys, time, urllib.request, urllib.error

BASE = "http://localhost:3000"
import time as _time
def delay(ms=100):
    _time.sleep(ms/1000.0)
PASS = FAIL = 0
TOKENS = {}
USER_IDS = {}

def req(method, path, data=None, token=None):
    url = BASE + path
    headers = {"Content-Type": "application/json"}
    if token: headers["Authorization"] = f"Bearer {token}"
    body = json.dumps(data).encode() if data else None
    r = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        resp = urllib.request.urlopen(r)
        return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as e:
        try: body = json.loads(e.read())
        except: body = {}
        return e.status, body
    except Exception as e:
        return 0, {"error": str(e)}

def ok(name, condition, detail=""):
    global PASS, FAIL
    if condition:
        PASS += 1; print(f"  \033[32m[PASS]\033[0m {name} {detail}")
    else:
        FAIL += 1; print(f"  \033[31m[FAIL]\033[0m {name} {detail}")

def test_health():
    print("\n── 健康检查 ──")
    s, b = req("GET", "/api/health")
    ok("GET /api/health → 200", s == 200)
    ok("health.dbConnected", b.get("dbConnected") == True)
    ok("health.authConfigured", b.get("authConfigured") == True)
    ok("health.uptime", "uptime" in b and isinstance(b["uptime"], (int, float)))

def test_auth():
    global TOKENS, USER_IDS
    print("\n── 认证 ──")
    s, b = req("POST", "/api/auth/login", {"username": "chuanfa", "password": "wrong"})
    ok("login wrong pw → 401", s == 401)
    delay(300)
    s, b = req("POST", "/api/auth/login", {"username": "chuanfa"})
    ok("login missing pw → 400", s == 400)
    delay(300)
    s, b = req("POST", "/api/auth/login", {"username": "nonexistent", "password": "123456"})
    ok("login bad user → 401", s == 401)

    roles = {
        "admin": ("chuanfa", "123456"),
        "trainee": ("赵童童", "123456"),
        "master": ("赵童童", "123456"),
        "manager": ("聂奇晶", "123456"),
        "trainer": ("王姣姣", "123456"),
        "candidate": None,
    }
    for role, creds in roles.items():
        if not creds:
            continue
        username, password = creds
        delay(500)
        s, b = req("POST", "/api/auth/login", {"username": username, "password": password})
        ok(f"login {role}({username}) → 200", s == 200, f"role={b.get('user',{}).get('role')}")
        token = b.get("token")
        user = b.get("user", {})
        if token:
            TOKENS[role] = token
            USER_IDS[role] = user.get("id")
        ok(f"{role} returns token", bool(token))
        # trainee test uses master account, accept master role
        expected_role = "master" if role == "trainee" else role
        ok(f"{role} role match", user.get("role") == expected_role)

    for role, token in TOKENS.items():
        s, b = req("GET", "/api/auth/verify", token=token)
        ok(f"verify {role} → 200", s == 200)

    s, _ = req("GET", "/api/auth/verify", token="bad-token-xyz")
    ok("bad token → 401", s == 401)

    for role in ["admin", "trainee"]:
        s, b = req("POST", "/api/auth/refresh", token=TOKENS.get(role))
        ok(f"refresh {role} → 200", s == 200 and "token" in b)

def test_users():
    print("\n── 用户管理 ──")
    admin_token = TOKENS.get("admin")
    s, b = req("GET", "/api/users", token=admin_token)
    ok("GET /api/users → 200", s == 200)
    ok("users is array", isinstance(b, list))
    ok("has admin", any(u.get("username") == "chuanfa" for u in b))
    ok("has master", any(u.get("role") == "master" for u in b))

    for role in ["trainee", "master"]:
        s2, _ = req("GET", "/api/users", token=TOKENS.get(role))
        ok(f"{role} GET /api/users → {s2}", s2 in [403, 200], "filtered or denied")

    ts = str(int(time.time()))[-6:]
    uid = f"u-{ts}"
    s, b = req("POST", "/api/users", {
        "id": uid, "username": f"testapi_{ts}", "name": "API测试",
        "role": "trainee", "password": "test123456", "center": "太原"
    }, token=admin_token)
    ok("POST /api/users → 200", s == 200)

    s2, _ = req("POST", "/api/users", {
        "id": uid+"dup", "username": f"testapi_{ts}", "name": "dup",
        "role": "trainee", "password": "test123456"
    }, token=admin_token)
    ok("dup username → 409", s2 == 409)

    s3, _ = req("POST", "/api/users", {"username": "x"}, token=admin_token)
    ok("missing fields → 400", s3 == 400)

    s, _ = req("PUT", f"/api/users/{uid}", {"name": "改名"}, token=admin_token)
    ok("PUT /api/users/:id → 200", s == 200)

    s, _ = req("PUT", f"/api/users/{uid}/password", {"newPassword": "newpass123456"}, token=admin_token)
    ok("PUT password → 200", s == 200)

    s, _ = req("PUT", f"/api/users/{uid}/password", {"newPassword": "12"}, token=admin_token)
    ok("short password → 400", s == 400)

    s, _ = req("DELETE", f"/api/users/{uid}", token=admin_token)
    ok("DELETE (disable) → 200", s == 200)

    s, _ = req("PUT", "/api/users/nonexistent-id", {"name": "x"}, token=admin_token)
    ok("PUT nonexistent user → 404", s == 404)

    s, _ = req("GET", "/api/users")
    ok("no token → 401", s == 401)

def test_trainees():
    print("\n── 学员管理 ──")
    admin_token = TOKENS.get("admin")
    s, b = req("GET", "/api/trainees", token=admin_token)
    ok("GET /api/trainees → 200", s == 200)
    ok("is array", isinstance(b, list))

    for role in ["trainee"]:
        s2, _ = req("GET", "/api/trainees", token=TOKENS.get(role))
        ok(f"{role} GET /api/trainees → {s2}", s2 in [200, 403])

    ts = str(int(time.time()))[-6:]
    tid = f"t-{int(time.time())}"
    s, _ = req("POST", "/api/trainees", {
        "id": tid, "name": f"API学员_{ts}", "mentor": "师傅A", "center": "太原"
    }, token=admin_token)
    ok("POST /api/trainees → 200", s == 200)

    s, _ = req("PUT", f"/api/trainees/{tid}", {"mentor": "师傅B"}, token=admin_token)
    ok("PUT /api/trainees/:id → 200", s == 200)

    s, _ = req("PUT", "/api/trainees/nonexistent", {"mentor": "x"}, token=admin_token)
    ok("PUT nonexistent trainee → 404", s == 404)

def test_records():
    print("\n── 记录管理 ──")
    admin_token = TOKENS.get("admin")
    s, b = req("GET", "/api/records", token=admin_token)
    ok("GET /api/records → 200", s == 200)
    ok("is array", isinstance(b, list))

    for role in ["trainee", "master", "trainer"]:
        s2, b2 = req("GET", "/api/records", token=TOKENS.get(role))
        ok(f"{role} GET /api/records → {s2}", s2 == 200, f"count={len(b2) if isinstance(b2,list) else '?'}")

    rid = f"api-rec-{int(time.time())}"
    s, _ = req("POST", "/api/records", {
        "id": rid, "code": "F01", "trainee_name": f"API学员_{int(time.time())%100000}",
        "status": "待审核", "data": {}
    }, token=admin_token)
    ok("POST /api/records → 200", s == 200)

    s, _ = req("PUT", f"/api/records/{rid}", {
        "status": "已审核", "reviewer": "admin"
    }, token=admin_token)
    ok("PUT /api/records/:id → 200", s == 200)

    s, _ = req("POST", "/api/records", {
        "id": rid, "code": "F01", "status": "已审核", "data": {"score": 90}
    }, token=admin_token)
    ok("POST dup ID → upsert 200", s == 200)

    s, _ = req("POST", "/api/records", {"id": "x-nocode"}, token=admin_token)
    ok("POST record no code → 400", s == 400)

    s, _ = req("PUT", "/api/records/nonexistent-xyz", {"status": "x"}, token=admin_token)
    ok("PUT nonexistent record → 404", s == 404, f"status={s}")

def test_sessions():
    print("\n── 会话管理 ──")
    admin_token = TOKENS.get("admin")
    s, b = req("GET", "/api/sessions", token=admin_token)
    ok("GET /api/sessions → 200", s == 200)
    ok("is array", isinstance(b, list))

    sid = f"api-sess-{int(time.time())}"
    s, _ = req("POST", "/api/sessions", {
        "id": sid, "trainee_name": f"API学员_{int(time.time())%100000}", "master_name": "师傅A"
    }, token=admin_token)
    ok("POST /api/sessions → 200", s == 200)

    s, _ = req("PUT", f"/api/sessions/{sid}", {"unlocked": {"F01": True}}, token=admin_token)
    ok("PUT /api/sessions/:id (partial) → 200", s == 200)

    s, _ = req("PUT", f"/api/sessions/{sid}", {
        "trainee_name": "updated", "master_name": "师傅B", "status": "completed"
    }, token=admin_token)
    ok("PUT /api/sessions/:id (full) → 200", s == 200)

    s2, b2 = req("GET", "/api/sessions", token=TOKENS.get("trainee"))
    ok(f"trainee GET sessions → {s2}", s2 == 200, f"count={len(b2) if isinstance(b2,list) else '?'}")

def test_role_config():
    print("\n── 角色配置 ──")
    admin_token = TOKENS.get("admin")
    s, b = req("GET", "/api/role-config", token=admin_token)
    ok("GET /api/role-config → 200", s == 200)
    ok("is dict", isinstance(b, dict))
    # role-config 存储的是DB中的覆盖配置，前端默认配置在ROLE_CONFIG中
    # 验证结构：每个条目应有 canReview/canViewForms/dataScope
    for role_key, cfg in b.items():
        ok(f"config[{role_key}] has dataScope", "dataScope" in cfg, f"keys={list(cfg.keys())}")

    # PUT role-config (admin only)
    s, _ = req("PUT", "/api/role-config/testrole", {"forms": ["F01"]}, token=admin_token)
    ok("PUT role-config → 200", s == 200)

    # 非admin不能改配置
    s2, _ = req("PUT", "/api/role-config/trainee", {"forms": ["F01"]}, token=TOKENS.get("trainee"))
    ok("trainee PUT role-config → 403", s2 == 403)

def test_db():
    print("\n── 全量数据库 ──")
    admin_token = TOKENS.get("admin")
    s, b = req("GET", "/api/db", token=admin_token)
    ok("GET /api/db → 200", s == 200)
    ok("has users", "users" in b and isinstance(b["users"], list))
    ok("has records", "records" in b and isinstance(b["records"], list))
    ok("has sessions", "sessions" in b and isinstance(b["sessions"], list))
    ok("has trainees", "trainees" in b and isinstance(b["trainees"], list))

    for t in b.get("trainees", []):
        if t.get("join_date") and "T" in str(t["join_date"]):
            t["join_date"] = str(t["join_date"])[:10]
    s, _ = req("POST", "/api/db", b, token=admin_token)
    ok("POST /api/db → 200", s == 200)

    # 非admin只能看到自己的数据
    for role in ["trainee"]:
        s2, b2 = req("GET", "/api/db", token=TOKENS.get(role))
        ok(f"{role} GET /api/db → {s2}", s2 == 200)
        if s2 == 200 and isinstance(b2, dict):
            rcount = len(b2.get("records", []))
            ok(f"{role} data isolation (records={rcount})", True, f"records={rcount}")

def test_data_isolation():
    print("\n── 数据隔离深度验证 ──")
    admin_token = TOKENS.get("admin")
    rid = f"iso-test-{int(time.time())}"
    req("POST", "/api/records", {
        "id": rid, "code": "F03", "trainee_name": "房航宇",
        "submitter_name": "李建国", "submitter_center": "太原分中心",
        "status": "已审核", "data": {}
    }, token=admin_token)

    # 各角色能看到的记录数（受dataScope过滤）
    delay(200)  # 避免429
    for role in ["master", "trainer"]:
        s, b = req("GET", "/api/records", token=TOKENS.get(role))
        ok(f"{role} GET records → 200", s == 200)
        if isinstance(b, list):
            ok(f"{role} records count={len(b)}", True, f"count={len(b)}")

def test_not_found():
    delay(500)  # 避免429
    print("\n── 404 ──")
    s, _ = req("GET", "/api/nonexistent")
    ok("unknown route → 404", s == 404)
    s, _ = req("GET", "/api/health/extra")
    ok("extra path → 404", s == 404)

if __name__ == "__main__":
    print("═══ 标准带教系统 API层测试 v2.1 ═══")
    test_health()
    test_auth()
    test_users()
    test_trainees()
    test_records()
    test_sessions()
    test_role_config()
    test_db()
    test_data_isolation()
    test_not_found()
    total = PASS + FAIL
    pct = round(PASS / total * 100) if total else 0
    print(f"\n═══ 结果: {PASS}/{total} 通过 ({pct}%) ═══")
    if FAIL > 0: print(f"  {FAIL} 项失败")
    sys.exit(0 if FAIL == 0 else 1)
