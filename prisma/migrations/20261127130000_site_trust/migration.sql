-- An operator's verdict on a blog. AUTO keeps today's behaviour for every existing row.
CREATE TYPE "SiteTrust" AS ENUM ('AUTO', 'TRUSTED', 'SUSPENDED');

ALTER TABLE "ClientSite" ADD COLUMN "trust" "SiteTrust" NOT NULL DEFAULT 'AUTO';
