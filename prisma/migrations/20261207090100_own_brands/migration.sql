-- The tenant's own brands: backlink discovery searches pages and shops that name them without a link.
ALTER TYPE "public"."BacklinkOpportunityKind" ADD VALUE IF NOT EXISTS 'RESELLER';
ALTER TABLE "public"."ClientSite" ADD COLUMN "ownBrands" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
