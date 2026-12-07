-- Free writing held up on the sample blogs, so every blog writes that way; the full prompt stays as a per-blog fallback.
ALTER TABLE "public"."ClientSite" ALTER COLUMN "freeWriting" SET DEFAULT true;
UPDATE "public"."ClientSite" SET "freeWriting" = true;
