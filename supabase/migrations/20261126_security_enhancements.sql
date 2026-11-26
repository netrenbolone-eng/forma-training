-- FORMA Security Enhancement Migration
-- Adds admin audit log, missing RLS policies, and security tables

-- Admin audit log table
CREATE TABLE IF NOT EXISTS public.admin_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  target_link_id UUID REFERENCES public.access_links(id) ON DELETE SET NULL,
  details JSONB,
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS admin_audit_log_admin_idx ON public.admin_audit_log(admin_user_id);
CREATE INDEX IF NOT EXISTS admin_audit_log_action_idx ON public.admin_audit_log(action);
CREATE INDEX IF NOT EXISTS admin_audit_log_created_idx ON public.admin_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_log_target_user_idx ON public.admin_audit_log(target_user_id);
CREATE INDEX IF NOT EXISTS admin_audit_log_target_link_idx ON public.admin_audit_log(target_link_id);

-- Enable RLS on audit log
ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;

-- Only owners can read audit logs
CREATE POLICY admin_audit_log_read ON public.admin_audit_log
  FOR SELECT TO authenticated
  USING (
    public.app_access_is_valid() 
    AND public.app_current_role() = 'owner'
  );

-- Service role can insert (via Edge Functions)
REVOKE ALL ON public.admin_audit_log FROM anon, authenticated;
GRANT INSERT ON public.admin_audit_log TO service_role;

-- Add missing RLS policies for access_links
CREATE POLICY access_links_owner_read ON public.access_links
  FOR SELECT TO authenticated
  USING (
    public.app_access_is_valid() 
    AND public.app_current_role() = 'owner'
  );

CREATE POLICY access_links_user_read ON public.access_links
  FOR SELECT TO authenticated
  USING (
    public.app_access_is_valid() 
    AND public.app_current_role() IN ('user', 'client')
    AND owner_id = public.app_current_link_id()
  );

-- Add missing RLS policies for devices
CREATE POLICY devices_owner_read ON public.devices
  FOR SELECT TO authenticated
  USING (
    public.app_access_is_valid() 
    AND public.app_current_role() = 'owner'
    AND EXISTS (
      SELECT 1 FROM public.access_links al 
      WHERE al.id = devices.access_link_id 
      AND al.owner_id = public.app_current_link_id()
    )
  );

CREATE POLICY devices_user_read ON public.devices
  FOR SELECT TO authenticated
  USING (
    public.app_access_is_valid() 
    AND public.app_current_role() IN ('user', 'client')
    AND EXISTS (
      SELECT 1 FROM public.access_links al 
      WHERE al.id = devices.access_link_id 
      AND al.id = public.app_current_link_id()
    )
  );

-- Add missing RLS policies for app_sessions
CREATE POLICY app_sessions_owner_read ON public.app_sessions
  FOR SELECT TO authenticated
  USING (
    public.app_access_is_valid() 
    AND public.app_current_role() = 'owner'
    AND EXISTS (
      SELECT 1 FROM public.access_links al 
      WHERE al.id = app_sessions.access_link_id 
      AND al.owner_id = public.app_current_link_id()
    )
  );

CREATE POLICY app_sessions_user_read ON public.app_sessions
  FOR SELECT TO authenticated
  USING (
    public.app_access_is_valid() 
    AND public.app_current_role() IN ('user', 'client')
    AND app_sessions.access_link_id = public.app_current_link_id()
  );

-- Add missing RLS policies for agent_cache
CREATE POLICY agent_cache_write ON public.agent_cache
  FOR INSERT TO authenticated
  WITH CHECK (public.app_access_is_valid());

-- Rate limiting tracking table
CREATE TABLE IF NOT EXISTS public.rate_limit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_address INET NOT NULL,
  endpoint TEXT NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  success BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS rate_limit_log_ip_idx ON public.rate_limit_log(ip_address);
CREATE INDEX IF NOT EXISTS rate_limit_log_created_idx ON public.rate_limit_log(created_at DESC);

ALTER TABLE public.rate_limit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_log FROM anon, authenticated;
GRANT INSERT ON public.rate_limit_log TO service_role;
GRANT SELECT ON public.rate_limit_log TO service_role;

-- Turnstile challenge log
CREATE TABLE IF NOT EXISTS public.turnstile_challenge (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_address INET NOT NULL,
  token_hash TEXT NOT NULL,
  success BOOLEAN NOT NULL,
  endpoint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS turnstile_challenge_ip_idx ON public.turnstile_challenge(ip_address);
CREATE INDEX IF NOT EXISTS turnstile_challenge_created_idx ON public.turnstile_challenge(created_at DESC);

ALTER TABLE public.turnstile_challenge ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.turnstile_challenge FROM anon, authenticated;
GRANT INSERT ON public.turnstile_challenge TO service_role;

-- Device reset log
CREATE TABLE IF NOT EXISTS public.device_reset_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  target_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_link_id UUID NOT NULL REFERENCES public.access_links(id) ON DELETE CASCADE,
  device_count INTEGER NOT NULL DEFAULT 0,
  turnstile_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS device_reset_log_admin_idx ON public.device_reset_log(admin_user_id);
CREATE INDEX IF NOT EXISTS device_reset_log_target_idx ON public.device_reset_log(target_user_id);

ALTER TABLE public.device_reset_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.device_reset_log FROM anon, authenticated;
GRANT INSERT ON public.device_reset_log TO service_role;
GRANT SELECT ON public.device_reset_log TO service_role;

-- Add updated_at trigger for new tables
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END $$;

-- Apply updated_at trigger to new tables
DROP TRIGGER IF EXISTS admin_audit_log_touch_updated_at ON public.admin_audit_log;
CREATE TRIGGER admin_audit_log_touch_updated_at BEFORE UPDATE ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS device_reset_log_touch_updated_at ON public.device_reset_log;
CREATE TRIGGER device_reset_log_touch_updated_at BEFORE UPDATE ON public.device_reset_log FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Add updated_at column to new tables
ALTER TABLE public.admin_audit_log ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.device_reset_log ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();