-- Wrapstore: READ-ONLY live security check
-- Run in Supabase Dashboard > SQL Editor (project ppwpedkqlgjvdosxabtf).
-- It only reads system catalogs. It changes nothing and returns no customer data.
-- Export the result grid as CSV and send it back.

WITH t AS (
  SELECT c.oid, n.nspname AS schema, c.relname AS name, c.relrowsecurity AS rls_on
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r','p','v') AND n.nspname IN ('public','private')
)
SELECT 'table' AS kind, schema||'.'||name AS object,
       CASE WHEN rls_on THEN 'RLS ON' ELSE 'RLS OFF' END AS detail,
       (SELECT string_agg(DISTINCT grantee||':'||privilege_type, ', ')
          FROM information_schema.role_table_grants g
         WHERE g.table_schema = t.schema AND g.table_name = t.name
           AND grantee IN ('anon','authenticated','PUBLIC')) AS grants
FROM t
UNION ALL
SELECT 'policy', schemaname||'.'||tablename||' / '||policyname,
       cmd||' to '||array_to_string(roles, ','),
       'USING: '||coalesce(qual,'-')||' | CHECK: '||coalesce(with_check,'-')
FROM pg_policies WHERE schemaname IN ('public','storage')
UNION ALL
SELECT 'function', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
       CASE WHEN p.prosecdef THEN 'SECURITY DEFINER' ELSE 'invoker' END,
       'anon exec: '||has_function_privilege('anon', p.oid, 'EXECUTE')||
       ' | auth exec: '||has_function_privilege('authenticated', p.oid, 'EXECUTE')
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public','private')
UNION ALL
SELECT 'bucket', id, CASE WHEN public THEN 'PUBLIC' ELSE 'private' END, NULL
FROM storage.buckets
UNION ALL
SELECT 'trigger', event_object_schema||'.'||event_object_table||' / '||trigger_name, action_timing||' '||event_manipulation, NULL
FROM information_schema.triggers WHERE event_object_schema IN ('public','auth')
ORDER BY 1, 2;
