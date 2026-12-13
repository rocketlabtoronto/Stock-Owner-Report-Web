-- Independent of Stripe payment fields; only the service role can access public.users.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS access_code_expires_at timestamptz;
