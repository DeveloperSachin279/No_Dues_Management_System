-- 005_tg_role_alignment.sql
-- Align TG role grants with real TG authority rows.
-- FAC005 (section B) and FAC007 (explicit students) hold authority but were
-- seeded without the TG role; FAC001/FAC003 had the role but no TG authority.
-- Roles are identity only — authority remains in tg_* assignment tables.

INSERT INTO user_roles (id, user_id, role_id, is_primary)
SELECT gen_random_uuid(), u.id, r.id, FALSE
  FROM users u
  JOIN faculty_profiles fp ON fp.user_id = u.id
  JOIN roles r ON r.name = 'TG'
 WHERE fp.employee_id IN ('FAC005','FAC007')
ON CONFLICT (user_id, role_id) DO NOTHING;

DELETE FROM user_roles ur
 USING users u, faculty_profiles fp, roles r
 WHERE ur.user_id = u.id
   AND fp.user_id = u.id
   AND ur.role_id = r.id
   AND r.name = 'TG'
   AND fp.employee_id IN ('FAC001','FAC003');
