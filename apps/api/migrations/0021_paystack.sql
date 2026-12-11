-- Payments move from Flutterwave to Paystack (Qrono's own business on the Paystack dashboard).
-- Provider-specific names become provider-neutral; history is kept.

ALTER TABLE plans RENAME COLUMN flw_plan_id_monthly TO provider_plan_monthly;
ALTER TABLE plans RENAME COLUMN flw_plan_id_annual TO provider_plan_annual;
-- These were Flutterwave payment plans. Qrono creates its Paystack plans the first time they're needed.
UPDATE plans SET provider_plan_monthly = NULL, provider_plan_annual = NULL;

ALTER TABLE subscriptions RENAME COLUMN flw_customer_email TO payer_email;
ALTER TABLE subscriptions RENAME COLUMN flw_subscription_id TO provider_subscription_id;
-- A card set up on Flutterwave can't renew on Paystack: those teams get a payment link before renewal instead.
UPDATE subscriptions SET payment_method = 'pay_link' WHERE payment_method = 'card_auto';

-- Earlier payments keep their Flutterwave transaction IDs; Paystack ones are stored as "paystack:<id>".
ALTER TABLE payments RENAME COLUMN flw_transaction_id TO provider_transaction_id;

-- Every webhook received, from either provider.
ALTER TABLE flutterwave_events RENAME TO payment_events;
ALTER TABLE payment_events ADD COLUMN provider TEXT NOT NULL DEFAULT 'flutterwave';
