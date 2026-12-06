-- Shop questions and product citations in AI visibility. Stored citations keep the `owned` they
-- were written with: which hosts are a tenant's own is inferred, and a wrong inference could not be
-- told apart from a right one afterwards. Weekly checks write the new rows.
ALTER TYPE "public"."AiPromptSource" ADD VALUE IF NOT EXISTS 'PRODUCT';
ALTER TABLE "public"."AiCitation" ADD COLUMN "productName" TEXT;
