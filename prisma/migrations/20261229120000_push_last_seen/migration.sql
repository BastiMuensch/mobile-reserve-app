-- Active push subscriptions must not expire 400 days after their first registration.
-- Existing rows start a new period, because their last use was never recorded.
ALTER TABLE "PushSubscription" ADD COLUMN "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
