-- Daily click counters for product cards, on the blog and on copies that load the embed script.
CREATE TABLE "public"."ProductClickDaily" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "clientSiteId" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "embedded" BOOLEAN NOT NULL DEFAULT false,
    "count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "ProductClickDaily_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductClickDaily_articleId_productId_date_embedded_key" ON "public"."ProductClickDaily"("articleId", "productId", "date", "embedded");
CREATE INDEX "ProductClickDaily_clientSiteId_date_idx" ON "public"."ProductClickDaily"("clientSiteId", "date");

ALTER TABLE "public"."ProductClickDaily"
    ADD CONSTRAINT "ProductClickDaily_clientSiteId_fkey" FOREIGN KEY ("clientSiteId") REFERENCES "public"."ClientSite"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "ProductClickDaily_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "public"."Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;
