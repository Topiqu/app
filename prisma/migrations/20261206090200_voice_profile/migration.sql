-- Passages of the publisher's own writing that the article writer imitates, and when its pages were last read for them.
ALTER TABLE "public"."ClientSite"
    ADD COLUMN "voiceProfile" JSONB,
    ADD COLUMN "voiceProfileAt" TIMESTAMP(3);
