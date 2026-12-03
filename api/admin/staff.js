import { serverSupabase } from '../_lib/supabase.js';

const ALLOWED_STAFF_ROLES = new Set(['super_admin', 'store_manager', 'admin']);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeRole(role) {
  return String(role || '').trim().toLowerCase();
}

const LAST_SUPER_ADMIN_MARKERS = [
  'last_super_admin_required',
  'last_super_admin_conflict',
  'last active super_admin',
  'trg_profiles_protect_last_super_admin',
  'profiles_super_admin_guard',
];

/**
 * Determines whether a PostgreSQL/PostgREST error came from the last-super-admin guard
 * (either explicit P0001 invariant error or SQLSTATE 40001 serialization conflict in guard context).
 */
export function isLastSuperAdminConflictError(err, { isSuperAdminReduction = false } = {}) {
  if (!err) return false;

  const code = String(err.code || '').trim();
  const messageText = String(err.message || '').toLowerCase();
  const detailText = [err.details, err.detail, err.hint, err.context, err.where]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const combinedText = `${messageText} ${detailText}`.trim();

  if (LAST_SUPER_ADMIN_MARKERS.some((marker) => combinedText.includes(marker))) {
    return true;
  }

  if (code !== '40001') {
    return false;
  }

  // Only interpret generic SQLSTATE 40001 as last-super-admin protection when the operation
  // actually removes an active super_admin and DB error details do not point elsewhere.
  if (!isSuperAdminReduction) {
    return false;
  }

  if (detailText.length > 0) {
    return LAST_SUPER_ADMIN_MARKERS.some((marker) => detailText.includes(marker));
  }

  return (
    messageText === '' ||
    messageText.includes('could not serialize access') ||
    messageText.includes('serialization failure')
  );
}

/**
 * Factory for server-side staff management handler (testable with injected Supabase client).
 * Always authenticates the caller JWT and verifies active 'super_admin' role in public.profiles
 * using service_role — never trusting role/privilege claims supplied by the browser.
 */
export function createStaffHandler({
  supabaseClient = serverSupabase,
  hasServiceRole = () => Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
} = {}) {
  return async function handler(req, res) {
    if (!['GET', 'POST', 'PATCH'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST, PATCH');
      return res.status(405).json({ error: 'Method not allowed.' });
    }

    if (!hasServiceRole()) {
      console.error('[API admin/staff] SUPABASE_SERVICE_ROLE_KEY is missing.');
      return res.status(500).json({ error: 'Server is not configured for privileged staff management.' });
    }

    try {
      // 1. Authenticate caller session token via Supabase Auth (never trust client body/headers for role)
      const authHeader = req.headers.authorization || req.headers.Authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      const token = authHeader.slice(7).trim();
      if (!token) {
        return res.status(401).json({ error: 'Invalid authorization token.' });
      }

      const { data: authData, error: authErr } = await supabaseClient.auth.getUser(token);
      const caller = authData?.user;
      if (authErr || !caller?.id) {
        return res.status(401).json({ error: 'Invalid or expired session.' });
      }

      // 2. Verify caller is an active super_admin strictly from server-side public.profiles
      const { data: callerProfile, error: profErr } = await supabaseClient
        .from('profiles')
        .select('id, email, role, is_active')
        .eq('id', caller.id)
        .maybeSingle();

      if (profErr || !callerProfile) {
        return res.status(403).json({ error: 'Forbidden: no admin profile found.' });
      }

      if (callerProfile.is_active !== true || normalizeRole(callerProfile.role) !== 'super_admin') {
        return res.status(403).json({ error: 'Forbidden: active super_admin privilege required.' });
      }

      // 3. GET: List staff profiles safely
      if (req.method === 'GET') {
        const { data: staff, error: listErr } = await supabaseClient
          .from('profiles')
          .select('id, email, full_name, role, avatar_url, is_active, updated_at')
          .order('email', { ascending: true });

        if (listErr) {
          throw new Error(listErr.message);
        }
        return res.status(200).json({ success: true, staff: staff || [] });
      }

      // 4. POST: Create new staff member (Auth user + public.profiles row)
      if (req.method === 'POST') {
        const { email, password, full_name, role } = req.body || {};
        const cleanEmail = String(email || '').trim().toLowerCase();
        const cleanRole = normalizeRole(role);
        const cleanName = String(full_name || '').trim();

        if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
          return res.status(400).json({ error: 'Valid staff email is required.' });
        }
        if (!password || String(password).length < 8) {
          return res.status(400).json({ error: 'Password must be at least 8 characters.' });
        }
        if (cleanName.length > 120) {
          return res.status(400).json({ error: 'full_name must be 120 characters or fewer.' });
        }
        if (!ALLOWED_STAFF_ROLES.has(cleanRole)) {
          return res.status(400).json({ error: 'Invalid staff role specified.' });
        }

        // Prevent duplicate staff profile by email before creating Auth identity
        const { data: existingProfile, error: existingErr } = await supabaseClient
          .from('profiles')
          .select('id, email')
          .eq('email', cleanEmail)
          .maybeSingle();

        if (existingErr) {
          throw new Error(existingErr.message);
        }
        if (existingProfile) {
          return res.status(409).json({ error: 'A staff profile with this email already exists.' });
        }

        const { data: created, error: createUserErr } = await supabaseClient.auth.admin.createUser({
          email: cleanEmail,
          password: String(password),
          email_confirm: true,
          app_metadata: { role: cleanRole },
          user_metadata: { full_name: cleanName || cleanEmail.split('@')[0] },
        });

        if (createUserErr || !created?.user?.id) {
          return res.status(400).json({ error: createUserErr?.message || 'Failed to create Auth user.' });
        }

        const newProfilePayload = {
          id: created.user.id,
          email: cleanEmail,
          full_name: cleanName || cleanEmail.split('@')[0],
          role: cleanRole,
          is_active: true,
          updated_at: new Date().toISOString(),
        };

        const { data: savedProfile, error: upsertErr } = await supabaseClient
          .from('profiles')
          .upsert(newProfilePayload, { onConflict: 'id' })
          .select('id, email, full_name, role, avatar_url, is_active, updated_at')
          .single();

        if (upsertErr) {
          try {
            const { error: delErr } = await supabaseClient.auth.admin.deleteUser(created.user.id);
            if (delErr) {
              console.error('[API admin/staff] Rollback deleteUser failed:', delErr.message);
            }
          } catch (delEx) {
            console.error('[API admin/staff] Rollback deleteUser threw:', delEx.message);
          }
          throw new Error(upsertErr.message);
        }

        return res.status(201).json({ success: true, profile: savedProfile });
      }

      // 5. PATCH: Update staff role, active status, or name
      const { userId, role, is_active, full_name } = req.body || {};
      const cleanUserId = String(userId || '').trim();
      if (!cleanUserId || !UUID_REGEX.test(cleanUserId)) {
        return res.status(400).json({ error: 'Valid UUID userId is required.' });
      }

      const updates = { updated_at: new Date().toISOString() };

      if (role !== undefined) {
        const cleanRole = normalizeRole(role);
        if (!ALLOWED_STAFF_ROLES.has(cleanRole)) {
          return res.status(400).json({ error: 'Invalid target role.' });
        }
        updates.role = cleanRole;
      }

      if (is_active !== undefined) {
        if (typeof is_active !== 'boolean') {
          return res.status(400).json({ error: 'is_active must be a boolean.' });
        }
        updates.is_active = is_active;
      }

      if (full_name !== undefined) {
        const cleanName = String(full_name || '').trim();
        if (!cleanName || cleanName.length > 120) {
          return res.status(400).json({ error: 'full_name must be between 1 and 120 characters.' });
        }
        updates.full_name = cleanName;
      }

      if (Object.keys(updates).length <= 1) {
        return res.status(400).json({ error: 'No valid profile fields provided for update.' });
      }

      // Fetch target profile & check if operation would remove the last active super_admin
      const { data: targetProfile, error: targetErr } = await supabaseClient
        .from('profiles')
        .select('id, email, full_name, role, is_active')
        .eq('id', cleanUserId)
        .maybeSingle();

      if (targetErr) {
        throw new Error(targetErr.message);
      }
      if (!targetProfile) {
        return res.status(404).json({ error: 'Target staff profile not found.' });
      }

      const targetWasActiveSuper =
        normalizeRole(targetProfile.role) === 'super_admin' && targetProfile.is_active === true;
      const nextRole = updates.role !== undefined ? updates.role : normalizeRole(targetProfile.role);
      const nextActive = updates.is_active !== undefined ? updates.is_active : targetProfile.is_active === true;
      const isSuperAdminReduction = targetWasActiveSuper && (nextRole !== 'super_admin' || nextActive !== true);

      if (isSuperAdminReduction) {
        const { data: activeSupers, error: countErr } = await supabaseClient
          .from('profiles')
          .select('id')
          .eq('role', 'super_admin')
          .eq('is_active', true);

        if (countErr) {
          throw new Error(countErr.message);
        }
        const remainingOtherSupers = (activeSupers || []).filter((p) => p.id !== cleanUserId);
        if (remainingOtherSupers.length === 0) {
          return res.status(409).json({
            error: 'Conflict: Cannot demote or deactivate the last active super_admin account.',
          });
        }
      }

      if (cleanUserId === caller.id && updates.role !== undefined && updates.role !== 'super_admin') {
        return res.status(400).json({ error: 'You cannot demote your own super_admin role.' });
      }
      if (cleanUserId === caller.id && updates.is_active === false) {
        return res.status(400).json({ error: 'You cannot deactivate your own active super_admin account.' });
      }

      const { data: updatedProfile, error: updateErr } = await supabaseClient
        .from('profiles')
        .update(updates)
        .eq('id', cleanUserId)
        .select('id, email, full_name, role, avatar_url, is_active, updated_at')
        .maybeSingle();

      if (updateErr) {
        if (isLastSuperAdminConflictError(updateErr, { isSuperAdminReduction })) {
          return res.status(409).json({
            error:
              String(updateErr.code || '').trim() === '40001'
                ? 'Conflict: Concurrent modification blocked by last active super_admin protection. Verify remaining active super_admins before retrying.'
                : 'Conflict: Cannot demote or deactivate the last active super_admin account.',
          });
        }
        throw new Error(updateErr.message);
      }
      if (!updatedProfile) {
        return res.status(404).json({ error: 'Target staff profile not found.' });
      }

      // Sync app_metadata.role if role changed; roll back profile update if Auth metadata sync fails
      if (updates.role) {
        let metaErr = null;
        try {
          const syncRes = await supabaseClient.auth.admin.updateUserById(cleanUserId, {
            app_metadata: { role: updates.role },
          });
          if (syncRes?.error) {
            metaErr = syncRes.error;
          }
        } catch (syncEx) {
          metaErr = syncEx;
        }

        if (metaErr) {
          const authSyncErrorMessage = metaErr?.message || String(metaErr) || 'Unknown error';
          console.error('[API admin/staff] Auth role metadata sync failed; attempting profile rollback:', {
            userId: cleanUserId,
            attemptedRole: updates.role,
            authSyncError: authSyncErrorMessage,
          });

          let rollbackConfirmed = false;
          let rollbackFailureError = null;
          try {
            const rollbackRes = await supabaseClient
              .from('profiles')
              .update({
                role: targetProfile.role,
                is_active: targetProfile.is_active,
                full_name: targetProfile.full_name,
                updated_at: new Date().toISOString(),
              })
              .eq('id', cleanUserId);

            if (rollbackRes?.error) {
              rollbackFailureError = rollbackRes.error;
              console.error('[API admin/staff] Profile rollback returned database error:', {
                userId: cleanUserId,
                rollbackError: rollbackRes.error?.message || rollbackRes.error,
                originalAuthSyncError: authSyncErrorMessage,
              });
            } else {
              rollbackConfirmed = true;
            }
          } catch (rollbackEx) {
            rollbackFailureError = rollbackEx;
            console.error('[API admin/staff] Profile rollback threw unexpected error:', {
              userId: cleanUserId,
              rollbackError: rollbackEx?.message || String(rollbackEx),
              originalAuthSyncError: authSyncErrorMessage,
            });
          }

          if (!rollbackConfirmed) {
            return res.status(500).json({
              error: `CRITICAL: Auth role metadata sync failed and public.profiles rollback failed; manual attention required (${rollbackFailureError?.message || 'Unknown rollback error'}).`,
            });
          }

          return res.status(500).json({
            error: `Failed to synchronize Auth role metadata (public.profiles changes rolled back): ${authSyncErrorMessage}`,
          });
        }
      }

      return res.status(200).json({ success: true, profile: updatedProfile });
    } catch (err) {
      console.error('[API admin/staff] Error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error.' });
    }
  };
}

export default createStaffHandler();
