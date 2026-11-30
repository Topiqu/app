-- The change log behind GET /api/v1/events and the webhook fan-out, the new webhook events and the API scope
-- that manages webhooks. Everything is additive; existing endpoints keep their concrete event lists.
ALTER TYPE "public"."WebhookEvent" ADD VALUE IF NOT EXISTS 'TRANSLATION_PUBLISHED';
ALTER TYPE "public"."WebhookEvent" ADD VALUE IF NOT EXISTS 'TRANSLATION_UPDATED';
ALTER TYPE "public"."WebhookEvent" ADD VALUE IF NOT EXISTS 'TRANSLATION_UNPUBLISHED';
ALTER TYPE "public"."WebhookEvent" ADD VALUE IF NOT EXISTS 'ARTICLE_SCHEDULED';
ALTER TYPE "public"."WebhookEvent" ADD VALUE IF NOT EXISTS 'ARTICLE_HELD';
ALTER TYPE "public"."WebhookEvent" ADD VALUE IF NOT EXISTS 'COMMENT_CREATED';
ALTER TYPE "public"."WebhookEvent" ADD VALUE IF NOT EXISTS 'CREDITS_LOW';
ALTER TYPE "public"."ApiKeyScope" ADD VALUE IF NOT EXISTS 'WEBHOOKS';

CREATE TABLE "public"."ApiEvent" (
    "seq" BIGSERIAL NOT NULL,
    "id" TEXT NOT NULL,
    "clientSiteId" TEXT NOT NULL,
    "type" "public"."WebhookEvent" NOT NULL,
    "subjectId" TEXT,
    "data" JSONB NOT NULL,
    -- Sequence values are taken at insert, commits land in any order. The feed only returns rows of
    -- transactions older than every running one and orders by (xid, seq), so none is ever skipped.
    "xid" xid8 NOT NULL DEFAULT pg_current_xact_id(),
    "fannedOutAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApiEvent_pkey" PRIMARY KEY ("seq")
);

CREATE UNIQUE INDEX "ApiEvent_id_key" ON "public"."ApiEvent"("id");
CREATE INDEX "ApiEvent_clientSiteId_xid_seq_idx" ON "public"."ApiEvent"("clientSiteId", "xid", "seq");
CREATE INDEX "ApiEvent_createdAt_idx" ON "public"."ApiEvent"("createdAt");
CREATE INDEX "ApiEvent_unfanned_idx" ON "public"."ApiEvent"("createdAt") WHERE "fannedOutAt" IS NULL;

ALTER TABLE "public"."ApiEvent"
    ADD CONSTRAINT "ApiEvent_clientSiteId_fkey" FOREIGN KEY ("clientSiteId") REFERENCES "public"."ClientSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."WebhookDelivery" ADD COLUMN "eventId" TEXT;
CREATE INDEX "WebhookDelivery_webhookId_eventId_idx" ON "public"."WebhookDelivery"("webhookId", "eventId");

ALTER TABLE "public"."Webhook"
    ADD COLUMN "previousSecret" TEXT,
    ADD COLUMN "previousSecretExpiresAt" TIMESTAMP(3),
    ADD COLUMN "eventGroups" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "public"."ClientSite" ADD COLUMN "creditsLowAt" TIMESTAMP(3);
