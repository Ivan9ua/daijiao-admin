#!/usr/bin/env python3
"""标准带教系统 API层测试 v2 — 独立测试REST接口（无需浏览器）"""
import json, sys, time, urllib.request, urllib.error

BASE = "http://localhost:3000"
PASS = FAIL = 0
TOKEN = None
ADMIN_USER_ID = None

def req(method, path, data=None, token=None):
    """发送HTTP请求，返回(status, body)"""
    url = BASE + path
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

def ok(name, condition, detail=""):
    global PASS, FAIL
    if condition:
        PASS += 1; print(f"  \033[32m[PASS]\033[0m {name} {detail}")
    else:
        FAIL += 1; print(f"  \033[31m[FAIL]\033[0m {name} {detail}")

# ── 健康检查 ──
def test_health():
    print("\n── 健康检查 ──")
    s, b = req("GET", "/api/health")
    ok("GET /api/health → 200", s == 200)
    ok("health.dbConnected", b.get("dbConnected") == True)
    ok("health.uptime", "uptime" in b)

# ── 认证 ──
def test_auth():
    global TOKEN, ADMIN_USER_ID
    print("\n── 认证 ──")
    s, b = req("POST", "/api/auth/login", {"username": "admin", "password": "wrong"})
    ok("login wrong pw → 401", s == 401)

    s, b = req("POST", "/api/auth/login", {"username": "admin"})
    ok("login missing pw → 400", s == 400)

    s, b = req("POST", "/api/auth/login", {"username": "admin", "password": "123456"})
    ok("login success → 200", s == 200)
    ok("returns token", "token" in b)
    ok("returns user obj", "user" in b and isinstance(b["user"], dict))
    TOKEN = b.get("token")
    ADMIN_USER_ID = b.get("user", {}).get("id")
    ok("role=admin", b.get("user", {}).get("role") == "admin")

    s, b = req("GET", "/api/auth/verify", token=TOKEN)
    ok("verify → 200", s == 200)
    ok("verify returns user", "user" in b)

    s, _ = req("GET", "/api/auth/verify", token="bad-token")
    ok("bad token → 401", s == 401)

    s, b = req("POST", "/api/auth/refresh", token=TOKEN)
    ok("refresh → 200", s == 200)
    ok("refresh returns token", "token" in b)

# ── 用户管理 ──
def test_users():
    print("\n── 用户管理 ──")
    s, b = req("GET", "/api/users", token=TOKEN)
    ok("GET /api/users → 200", s == 200)
    ok("users is array", isinstance(b, list))
    ok("has admin", any(u.get("username") == "admin" for u in b))

    ts = str(int(time.time()))[-6:]
    uid = f"u-{ts}"
    s, b = req("POST", "/api/users", {
        "id": uid, "username": f"testapi_{ts}", "name": "API测试",
        "role": "trainee", "password": "test123456", "center": "太原"
    }, token=TOKEN)
    ok("POST /api/users → 200", s == 200, f"status={s}")

    s2, _ = req("POST", "/api/users", {
        "id": uid, "username": f"testapi_{ts}", "name": "dup",
        "role": "trainee", "password": "test123456"
    }, token=TOKEN)
    ok("dup username → 409", s2 == 409)

    s, _ = req("PUT", f"/api/users/{uid}", {"name": "改名"}, token=TOKEN)
    ok("PUT /api/users/:id → 200", s == 200)

    s, _ = req("PUT", f"/api/users/{uid}/password", {"newPassword": "newpass123456"}, token=TOKEN)
    ok("PUT password → 200", s == 200)

    s, _ = req("DELETE", f"/api/users/{uid}", token=TOKEN)
    ok("DELETE (disable) → 200", s == 200)

    s, _ = req("GET", "/api/users")
    ok("no token → 401", s == 401)

# ── 学员管理 ──
def test_trainees():
    print("\n── 学员管理 ──")
    s, b = req("GET", "/api/trainees", token=TOKEN)
    ok("GET /api/trainees → 200", s == 200)
    ok("is array", isinstance(b, list))

    ts = str(int(time.time()))[-6:]
    tid = f"t-{int(time.time())}"
    s, _ = req("POST", "/api/trainees", {
        "id": tid, f"name": f"API学员_{ts}", "mentor": "师傅A", "center": "太原"
    }, token=TOKEN)
    ok("POST /api/trainees → 200", s == 200)

    s, _ = req("PUT", f"/api/trainees/{tid}", {"mentor": "师傅B"}, token=TOKEN)
    ok("PUT /api/trainees/:id → 200", s == 200)

# ── 记录管理 ──
def test_records():
    print("\n── 记录管理 ──")
    s, b = req("GET", "/api/records", token=TOKEN)
    ok("GET /api/records → 200", s == 200)
    ok("is array", isinstance(b, list))

    rid = f"api-rec-{int(time.time())}"
    s, _ = req("POST", "/api/records", {
        "id": rid, "code": "F01", f"trainee_name": f"API学员_{int(time.time())%100000}",
        "status": "待审核", "data": {}
    }, token=TOKEN)
    ok("POST /api/records → 200", s == 200)

    s, _ = req("PUT", f"/api/records/{rid}", {
        "status": "已审核", "reviewer": "admin"
    }, token=TOKEN)
    ok("PUT /api/records/:id → 200", s == 200)

    # upsert
    s, _ = req("POST", "/api/records", {
        "id": rid, "code": "F01", "status": "已审核", "data": {"score": 90}
    }, token=TOKEN)
    ok("POST dup ID → upsert 200", s == 200)

# ── 会话管理 ──
def test_sessions():
    print("\n── 会话管理 ──")
    s, b = req("GET", "/api/sessions", token=TOKEN)
    ok("GET /api/sessions → 200", s == 200)

    sid = f"api-sess-{int(time.time())}"
    s, _ = req("POST", "/api/sessions", {
        "id": sid, f"trainee_name": f"API学员_{int(time.time())%100000}", "master_name": "师傅A"
    }, token=TOKEN)
    ok("POST /api/sessions → 200", s == 200)

    s, _ = req("PUT", f"/api/sessions/{sid}", {
        "unlocked": {"F01": True}
    }, token=TOKEN)
    ok("PUT /api/sessions/:id (partial) → 200", s == 200)

    s, _ = req("PUT", f"/api/sessions/{sid}", {
        f"trainee_name": f"API学员_{int(time.time())%100000}", "master_name": "师傅B",
        "status": "completed"
    }, token=TOKEN)
    ok("PUT /api/sessions/:id (full) → 200", s == 200)

# ── 角色配置 ──
def test_role_config():
    print("\n── 角色配置 ──")
    s, b = req("GET", "/api/role-config", token=TOKEN)
    ok("GET /api/role-config → 200", s == 200)
    ok("is dict", isinstance(b, dict))

# ── 全量数据库 ──
def test_db():
    print("\n── 全量数据库 ──")
    s, b = req("GET", "/api/db", token=TOKEN)
    ok("GET /api/db → 200", s == 200)
    ok("has users", "users" in b)
    ok("has records", "records" in b)
    ok("has sessions", "sessions" in b)
    ok("has trainees", "trainees" in b)

    # POST /api/db — 需要清理日期格式
    for t in b.get("trainees", []):
        if t.get("join_date") and "T" in str(t["join_date"]):
            t["join_date"] = str(t["join_date"])[:10]
    s, _ = req("POST", "/api/db", b, token=TOKEN)
    ok("POST /api/db → 200", s == 200)

# ── 404 ──
def test_not_found():
    print("\n── 404 ──")
    s, _ = req("GET", "/api/nonexistent")
    ok("unknown route → 404", s == 404)

if __name__ == "__main__":
    print("═══ 标准带教系统 API层测试 v2 ═══")
    test_health()
    test_auth()
    test_users()
    test_trainees()
    test_records()
    test_sessions()
    test_role_config()
    test_db()
    test_not_found()
    total = PASS + FAIL
    print(f"\n═══ 结果: {PASS}/{total} 通过 ═══")
    if FAIL > 0: print(f"  {FAIL} 项失败")
    sys.exit(0 if FAIL == 0 else 1)
