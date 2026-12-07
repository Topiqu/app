-- Publishing without review is Pro and above: below it every article waits as a draft for approval.
UPDATE "public"."ClientSite"
SET "autoRelease" = false
WHERE "autoRelease" = true AND "plan" NOT IN ('PRO', 'PREMIUM', 'CUSTOM');
