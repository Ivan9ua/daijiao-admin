-- ============================================================
-- MentoringApp · Mentoring Admin System — Demo User Data
-- Version: v3.3.5 | Sanitized for public release
-- Note: All names and data are fictional demo data.
--
-- The password column below contains an unguessable bcrypt placeholder,
-- not a shared demo password. Run init-admin.js for the administrator and
-- reset other test accounts through the administrator before using them.
-- Usage: mysql -u root -p daijiao_admin < seed-users.sql
-- ============================================================

USE daijiao_admin;

SET @DEMO_PASSWORD_HASH = '$2b$10$qS1Lf.Fz4EpPm6PZfiHwLOVAYIepAQp48GlQTpQI3l.Trr77yJcHu';

INSERT IGNORE INTO users
  (id, username, password, name, role, team, status, center, dept1, dept2, position, level)
VALUES
  ('admin1', 'admin', @DEMO_PASSWORD_HASH, '系统管理员', 'admin', '系统管理', 'active', '', '', '', '系统管理员', '管理员'),
  ('trainee1', 'trainee_demo', @DEMO_PASSWORD_HASH, '张三', 'trainee', '', 'active', '太原中心', '太原', '客服管理', '', ''),
  ('trainee2', 'trainee2', @DEMO_PASSWORD_HASH, '李四', 'trainee', '', 'active', '长沙中电', '长沙', '资产保全管理', '', ''),
  ('mentor1', '王师傅', @DEMO_PASSWORD_HASH, '王师傅', 'master', '易贷再借离线-电销一组', 'active', '太原中心', '太原', '电销管理', '带教师傅', '师傅'),
  ('mentor2', 'liwei', @DEMO_PASSWORD_HASH, '李伟', 'master', '太原小赢混合S1A', 'active', '太原中心', '太原', '资产保全管理', '带教师傅', '师傅'),
  ('mentor3', 'zhangmin', @DEMO_PASSWORD_HASH, '张敏', 'master', '字节跳动M6-M8J', 'active', '长沙中电', '长沙', '资产保全管理', '带教师傅', '师傅'),
  ('mentor4', 'chenlu', @DEMO_PASSWORD_HASH, '陈露', 'master', '小赢一手2A', 'active', '长沙芯城', '长沙', '资产保全管理', '带教师傅', '师傅'),
  ('mentor5', 'zhaoyang', @DEMO_PASSWORD_HASH, '赵阳', 'master', '后端-交行消费贷-一手A组', 'active', '南宁中心', '南宁', '资产保全管理', '带教师傅', '师傅'),
  ('m100', '刘主管', @DEMO_PASSWORD_HASH, '刘主管', 'manager', '电销一组', 'active', '太原中心', '太原', '电销管理', '电销主管', '主管'),
  ('m101', 'sunhao', @DEMO_PASSWORD_HASH, '孙浩', 'manager', '字节跳动M6-M8J', 'active', '长沙中电', '长沙', '资产保全管理', '资产保全主管', '主管'),
  ('m102', 'huanglei', @DEMO_PASSWORD_HASH, '黄磊', 'manager', '后端-交行消费贷-一手A组', 'active', '南宁中心', '南宁', '资产保全管理', '资产保全主管', '主管'),
  ('m103', 'zhouyi', @DEMO_PASSWORD_HASH, '周毅', 'manager', '小赢混合M2C', 'active', '南昌中心', '南昌', '资产保全管理', '资产保全主管', '主管'),
  ('m108', '王姣姣', @DEMO_PASSWORD_HASH, '王姣姣', 'trainer', '培训', 'active', '太原中心', '太原', '组织人才发展', '培训专员', '专员'),
  ('candidate_test_1', 'test_candidate', @DEMO_PASSWORD_HASH, '测试候选人', 'candidate', '培训', 'active', '太原中心', '太原', '组织人才发展', '候选师傅', '候选人'),
  ('trainer2', 'trainer2', @DEMO_PASSWORD_HASH, '李明', 'trainer', '培训', 'active', '长沙中电', '长沙', '组织人才发展', '培训专员', '专员'),
  ('trainer3', 'trainer3', @DEMO_PASSWORD_HASH, '陈静', 'trainer', '培训', 'active', '南宁中心', '南宁', '组织人才发展', '培训专员', '专员'),
  ('trainer4', 'trainer4', @DEMO_PASSWORD_HASH, '赵丽', 'trainer', '培训', 'active', '南昌中心', '南昌', '组织人才发展', '培训专员', '专员');

-- Verify import result
-- SELECT role, COUNT(*) FROM users GROUP BY role;
