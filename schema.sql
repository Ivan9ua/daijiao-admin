-- ============================================================
-- Mentoring Admin System — MySQL Schema
-- 版本: v1.0 | 2026-06-19
-- ============================================================

CREATE DATABASE IF NOT EXISTS daijiao_admin
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_unicode_ci;

USE daijiao_admin;

-- ── 用户表 ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id          VARCHAR(50)   PRIMARY KEY,
  username    VARCHAR(50)   NOT NULL UNIQUE,
  password    VARCHAR(100)  NOT NULL COMMENT 'bcrypt hash',
  name        VARCHAR(50)   NOT NULL,
  role        ENUM('admin','trainee','master','manager','trainer','candidate') NOT NULL,
  team        VARCHAR(50)   DEFAULT '',
  status      ENUM('active','disabled') DEFAULT 'active',
  center      VARCHAR(50)   DEFAULT '' COMMENT '分中心',
  dept1       VARCHAR(50)   DEFAULT '' COMMENT '一级部门',
  dept2       VARCHAR(50)   DEFAULT '' COMMENT '二级部门',
  position    VARCHAR(50)   DEFAULT '',
  level       VARCHAR(20)   DEFAULT '',
  master_id   VARCHAR(50)   DEFAULT '' COMMENT '关联师傅ID',
  manager_id  VARCHAR(50)   DEFAULT '' COMMENT '关联主管ID',
  last_login  DATETIME      DEFAULT NULL,
  pwd_changed BOOLEAN       DEFAULT FALSE COMMENT '是否已修改过密码(首次登录检测)',
  created_at  DATETIME      DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME      DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_role (role),
  INDEX idx_status (status),
  INDEX idx_center_dept (center, dept1),
) ENGINE=InnoDB;

-- ── 学员表 ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS trainees (
  id            VARCHAR(50)   PRIMARY KEY,
  name          VARCHAR(50)   NOT NULL,
  team          VARCHAR(50)   DEFAULT '',
  mentor        VARCHAR(50)   DEFAULT '' COMMENT '带教师傅',
  supervisor    VARCHAR(50)   DEFAULT '' COMMENT '业务主管',
  join_date     DATE          DEFAULT NULL,
  score         DECIMAL(5,1)  DEFAULT 0,
  status        ENUM('在训','已出师','已离职') DEFAULT '在训',
  week          INT           DEFAULT 1,
  center        VARCHAR(50)   DEFAULT '',
  dept1         VARCHAR(50)   DEFAULT '',
  dept2         VARCHAR(50)   DEFAULT '',
  position      VARCHAR(50)   DEFAULT '',
  level         VARCHAR(20)   DEFAULT '',
  f01_signed    BOOLEAN       DEFAULT FALSE,
  f01_sign_date DATE          DEFAULT NULL,
  created_at    DATETIME      DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME      DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_status (status),
  INDEX idx_center (center, dept1),
  INDEX idx_mentor (mentor),
  INDEX idx_name (name)
) ENGINE=InnoDB;

-- ── 表单记录表 (核心) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS records (
  id                VARCHAR(30)   PRIMARY KEY,
  code              VARCHAR(5)    NOT NULL COMMENT 'F01-F14',
  name              VARCHAR(50)   DEFAULT '',
  trainee_id        VARCHAR(50)   DEFAULT '',
  trainee_name      VARCHAR(50)   DEFAULT '',
  submitter_name    VARCHAR(50)   DEFAULT '',
  submitter_center  VARCHAR(50)   DEFAULT '',
  submitter_dept1   VARCHAR(50)   DEFAULT '',
  submitter_dept2   VARCHAR(50)   DEFAULT '',
  submitter_position VARCHAR(50)  DEFAULT '',
  submitter_level   VARCHAR(20)   DEFAULT '',
  session_id        VARCHAR(30)   DEFAULT '',
  status            VARCHAR(30)   NOT NULL DEFAULT '未提交',
  data              JSON          DEFAULT NULL COMMENT '表单数据',
  score             DECIMAL(5,1)  DEFAULT NULL COMMENT '表单评分(F02/F03/F04/F08/F09/F10)',
  grade             VARCHAR(20)   DEFAULT NULL COMMENT '评级(优秀/达标/预警/不达标)',
  mentor_name       VARCHAR(50)   DEFAULT NULL COMMENT '师傅/评分人姓名',
  form_date         DATE          DEFAULT NULL COMMENT '表单内日期字段',
  wf_step           VARCHAR(20)   DEFAULT '' COMMENT '工作流当前步骤',
  wf_reject_step    VARCHAR(20)   DEFAULT '' COMMENT '驳回步骤',
  reviewer          VARCHAR(50)   DEFAULT '',
  review_time       DATETIME      DEFAULT NULL,
  review_comment    TEXT          DEFAULT NULL,
  review_logs       JSON          DEFAULT NULL COMMENT '审核日志',
  submit_time       DATETIME      DEFAULT CURRENT_TIMESTAMP,
  created_at        DATETIME      DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_code (code),
  INDEX idx_trainee (trainee_name),
  INDEX idx_status (status),
  INDEX idx_session (session_id),
  INDEX idx_submitter (submitter_center, submitter_dept1),
  INDEX idx_wf_step (wf_step),
  INDEX idx_reviewer (reviewer),
  INDEX idx_submit_time (submit_time),
  INDEX idx_score (score),
  INDEX idx_mentor_name (mentor_name),
  INDEX idx_form_date (form_date)
) ENGINE=InnoDB;

-- ── 带教任务表 ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sessions (
  id            VARCHAR(30)   PRIMARY KEY,
  trainee_name  VARCHAR(50)   NOT NULL,
  master_name   VARCHAR(50)   DEFAULT '',
  start_date    DATE          DEFAULT NULL,
  status        ENUM('active','completed') DEFAULT 'active',
  unlocked      JSON          DEFAULT NULL COMMENT '已解锁表单 ["F01","F02",...]',
  cycle_counts  JSON          DEFAULT NULL COMMENT '循环次数 {"F03":3,...}',
  created_at    DATETIME      DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME      DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_trainee (trainee_name),
  INDEX idx_master (master_name),
  INDEX idx_status (status)
) ENGINE=InnoDB;

-- ── 权限配置表 (可选, 覆盖 ROLE_CONFIG 默认值) ─────────
CREATE TABLE IF NOT EXISTS role_config (
  role          VARCHAR(20)   PRIMARY KEY,
  can_review    JSON          DEFAULT NULL COMMENT '可审核表单',
  can_view_forms JSON         DEFAULT NULL COMMENT '可查看表单',
  data_scope    VARCHAR(20)   DEFAULT 'self',
  updated_at    DATETIME      DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ── 操作日志表 ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGINT        AUTO_INCREMENT PRIMARY KEY,
  user_name   VARCHAR(50)   NOT NULL,
  user_role   VARCHAR(20)   NOT NULL,
  action      VARCHAR(50)   NOT NULL COMMENT 'login/create/update/delete/approve/reject',
  target_type VARCHAR(20)   DEFAULT '' COMMENT 'user/trainee/record/session',
  target_id   VARCHAR(30)   DEFAULT '',
  detail      JSON          DEFAULT NULL,
  ip          VARCHAR(45)   DEFAULT '',
  created_at  DATETIME      DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user (user_name),
  INDEX idx_action (action),
  INDEX idx_time (created_at),
  INDEX idx_user_time (user_name, created_at)
) ENGINE=InnoDB;


-- ── 登录速率限制表 ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS rate_limits (
  ip          VARCHAR(45)   PRIMARY KEY COMMENT '客户端IP',
  count       INT           DEFAULT 0 COMMENT '窗口内尝试次数',
  reset_at    BIGINT        NOT NULL COMMENT '窗口过期时间戳(ms)',
  updated_at  DATETIME      DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_reset (reset_at)
) ENGINE=InnoDB;

-- ── 默认管理员账号 ──────────────────────────────────────
-- 密码: 123456 (bcrypt hash, 部署后应立即修改)
INSERT IGNORE INTO users (id, username, password, name, role, status, center, dept1, dept2, position, level)
VALUES ('admin1', 'admin', '$2b$10$UKQc1mBlPO0NvYV/j5qtYOgMRmtrNyBDpTsvysZGA.zyK98khE4dy', '系统管理员', 'admin', 'active', '', '', '', '系统管理员', '管理员');
