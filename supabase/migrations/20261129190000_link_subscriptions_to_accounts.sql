-- Subscriptions now belong to the account a user signs in with (Google, Microsoft or LinkedIn),
-- matched by email. Idempotent: safe to run on Prod, Dev and local.

BEGIN;

-- Set only by the Stripe webhook. A row without it has never paid, and a renewal is matched to
-- its account by this id even if the customer's Stripe email changes later.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS stripe_customer_id text;

CREATE UNIQUE INDEX IF NOT EXISTS users_stripe_customer_id_uk
  ON public.users (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

-- Creating an account is not a payment: stop stamping last_payment_at on first sign-in, which
-- restarted the paid period of a subscriber whose account was created after they paid.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.users (email)
  VALUES (NEW.email)
  ON CONFLICT (email) DO NOTHING;

  RETURN NEW;
END;
$$;

COMMIT;
