# daijiao-admin — AGENTS.md

> 带教管理系统。单文件HTML应用 + Node.js后端代理。
> Harness Engineering 原则：地图而非手册，≤60行入口。

## 项目结构

```
daijiao-admin/
├── index.html          ← 主应用（单文件，~8500行）
├── server.js           ← Node.js后端（企业微信智能表格代理）
├── package.json        ← 依赖（无外部依赖）
├── AGENTS.md           ← 你在这里
├── QUALITY_SCORE.md    ← 质量评分（熵管理）
├── DECISIONS.md        ← 关键决策日志
├── docs/               ← PRD、架构、审计文档
│   ├── PRD-wecom-integration.md
│   ├── ARCHITECTURE-wecom-integration.md
│   ├── audit-standard-vs-code.md
│   └── ...
├── policy/             ← 政策原文（只读参考）
└── .workbuddy-memory/  ← 历史记忆
```

## 技术约束（不可违反）

- **单文件架构**：所有前端代码在 `index.html` 中，无构建工具
- **纯JS**：无框架（React/Vue），无TypeScript
- **密码系统**：SHA-256 + salt，纯JS fallback（HTTP环境）
- **部署目标**：公司内网 HTTP（非HTTPS），静态文件 + Node.js服务（≥18.0）
- **修改 index.html 后必须验证语法**：`new Function(script)` 通过才可保存

## 表单地图（F01-F14）

| 表单 | 类型 | 评分维度 | 模态框ID |
|------|------|----------|----------|
| F01 | 入职登记 | — | modal-F01 |
| F02 | 带教评分 | 16项 | modal-F02 |
| F03 | 阶段评估 | 3维度 | modal-F03 |
| F04 | 话术对练 | ×12轮 | modal-F04 |
| F05 | 带教跟教 | ×14项 | modal-F05 |
| F06 | 新人心得 | ×4周 | modal-F06 |
| F07 | 录音拆解 | ×3段 | modal-F07 |
| F08 | 综合评分 | 6维度100分 | modal-F08 |
| F09 | 月度评估 | 3×10=30分 | modal-F09 |
| F10 | 转正评估 | 3×10=30分 | modal-F10 |
| F11-F14 | 其他 | — | modal-F11~F14 |

## 数据层

- **DataAdapter框架**：适配器+策略模式
- **混合模式**：MCP直连 → server.js代理 → localStorage降级
- **4子表Schema**：users / trainees / records / sessions

## 深层文档

- 政策依据 → `policy/` 目录
- 架构设计 → `docs/ARCHITECTURE-*.md`
- 产品需求 → `docs/PRD-*.md`
- 审计报告 → `docs/audit-*.md`
- 质量评分 → `QUALITY_SCORE.md`
- 决策日志 → `DECISIONS.md`
