-- 002_harden_grants.sql — privilege revocation from anon/authenticated.
-- Beyond RLS: without SELECT grant, PostgREST rejects queries outright
-- (permission denied) instead of transparently returning empty sets.
-- The REST API istance uses service_role (bypasses both RLS and grants),
-- and the browser NEVER receives that key — it talks only to our backend.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'roles','users','user_roles','departments','academic_sessions','semesters','sections',
    'faculty_profiles','students','subjects','faculty_subject_assignments',
    'tg_student_assignments','tg_section_assignments','eligibility_policies',
    'eligibility_policy_versions','mst_records','assignment_records','attendance_sessions',
    'attendance_records','student_subject_records','eligibility_results','tg_student_records',
    'subject_clearances','tg_clearances','hod_approvals','approval_actions','excel_imports',
    'excel_import_sheets','excel_column_mappings','excel_import_changes','remedial_records',
    'notifications','audit_logs','no_dues_certificates','system_settings','_migrations'
  ] LOOP
    EXECUTE format('REVOKE ALL ON %I FROM anon', t);
    EXECUTE format('REVOKE ALL ON %I FROM authenticated', t);
  END LOOP;
END;
$$;
