-- Lets customers sign up with only a mobile number (SMS code login).
--
-- Before this, a phone-only signup failed: online_user.email is NOT NULL, and the
-- signup trigger inserts the (missing) email. The unique index and the format check on
-- email both already ignore NULL.

begin;

alter table public.online_user alter column email drop not null;

-- Same function as live on 22 Dec 2026, with two changes:
--   * a missing or blank email is stored as NULL
--   * an Indian mobile number is stored as its bare 10 digits. Supabase Auth keeps
--     "919876543210", while checkout, orders and POS customers use "9876543210".
create or replace function public.handle_auth_user_router()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'auth'
as $function$
DECLARE
    protected_role TEXT;
    clean_email TEXT;
    extracted_full_name TEXT;
    extracted_avatar TEXT;
    extracted_phone TEXT;
    extracted_provider TEXT;
    is_verified BOOLEAN;
BEGIN
    protected_role := LOWER(TRIM(COALESCE(NEW.raw_app_meta_data->>'role', '')));
    clean_email := NULLIF(LOWER(TRIM(NEW.email)), '');

    extracted_full_name := COALESCE(
        NEW.raw_user_meta_data->>'full_name',
        NEW.raw_user_meta_data->>'name',
        TRIM(CONCAT(NEW.raw_user_meta_data->>'first_name', ' ', NEW.raw_user_meta_data->>'last_name')),
        ''
    );
    extracted_avatar := COALESCE(
        NEW.raw_user_meta_data->>'avatar_url',
        NEW.raw_user_meta_data->>'picture',
        ''
    );
    extracted_phone := NULLIF(TRIM(COALESCE(NULLIF(NEW.phone, ''), NEW.raw_user_meta_data->>'phone')), '');
    IF extracted_phone ~ '^\+?91[6-9][0-9]{9}$' THEN
        extracted_phone := RIGHT(extracted_phone, 10);
    END IF;
    extracted_provider := COALESCE(NEW.raw_app_meta_data->>'provider', 'email');
    is_verified := COALESCE((NEW.email_confirmed_at IS NOT NULL), false);

    -- ROUTE A: Administrator Provisioning
    IF protected_role IN ('super_admin', 'store_manager') THEN
        INSERT INTO public.profiles (
            id, email, full_name, role, avatar_url, is_active, updated_at
        ) VALUES (
            NEW.id, clean_email, extracted_full_name, protected_role, extracted_avatar, true, NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
            email = EXCLUDED.email,
            role = EXCLUDED.role,
            is_active = true,
            updated_at = NOW();

    -- ROUTE B: Customer Registration
    ELSIF protected_role = '' OR protected_role = 'customer' THEN
        INSERT INTO public.online_user (
            id, email, full_name, phone, avatar_url, default_shipping_address,
            email_verified, auth_provider, is_active, last_login_at, created_at, updated_at
        ) VALUES (
            NEW.id, clean_email, extracted_full_name, extracted_phone, extracted_avatar, '{}'::jsonb,
            is_verified, extracted_provider, true, NULL, NOW(), NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
            email = EXCLUDED.email,
            full_name = CASE WHEN online_user.full_name IS NULL OR online_user.full_name = '' THEN EXCLUDED.full_name ELSE online_user.full_name END,
            avatar_url = CASE WHEN online_user.avatar_url IS NULL OR online_user.avatar_url = '' THEN EXCLUDED.avatar_url ELSE online_user.avatar_url END,
            email_verified = EXCLUDED.email_verified,
            updated_at = NOW();

    -- ROUTE C: Unknown / Unrecognized Role
    ELSE
        INSERT INTO public._auth_migration_audit (
            batch_id, profile_id, auth_user_id, email, role_at_migration, migration_status, notes
        ) VALUES (
            'LIVE_ROUTER_QUARANTINE', NEW.id, NEW.id, clean_email, protected_role,
            'UNRECOGNIZED_ROLE_QUARANTINED',
            'Auth user created with unrecognized role. Excluded from online_user and profiles.'
        );
    END IF;

    RETURN NEW;
END;
$function$;

-- The guard on online_user compared emails with "<>", which never fires when one side is
-- NULL. Emails can now be NULL, so compare NULL-safely.
create or replace function public.trg_online_user_protect_fields()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
BEGIN
    IF NEW.id <> OLD.id THEN
        RAISE EXCEPTION 'Modification of account ID is strictly prohibited.'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.email IS DISTINCT FROM OLD.email THEN
        RAISE EXCEPTION 'Direct modification of email is prohibited. Use Supabase Auth verification.'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.email_verified <> OLD.email_verified THEN
        RAISE EXCEPTION 'Modification of email_verified status is restricted to auth triggers.'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.auth_provider <> OLD.auth_provider THEN
        RAISE EXCEPTION 'Modification of auth_provider is prohibited.'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.is_active <> OLD.is_active THEN
        RAISE EXCEPTION 'Modification of account active status is restricted to administrators.'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'Modification of created_at timestamp is prohibited.'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.last_login_at IS DISTINCT FROM OLD.last_login_at THEN
        IF current_setting('wrapstore.allow_login_timestamp_update', true) IS DISTINCT FROM 'true' THEN
            RAISE EXCEPTION 'Modification of last_login_at is restricted to system login tracking.'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
    END IF;

    NEW.updated_at = NOW();
    RETURN NEW;
END;
$function$;

commit;
