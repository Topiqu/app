CREATE TABLE "public"."ExternalPublication" (
    "id" TEXT NOT NULL,
    "clientSiteId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "language" "public"."Language" NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExternalPublication_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ExternalPublication_clientSiteId_fkey" FOREIGN KEY ("clientSiteId") REFERENCES "public"."ClientSite"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ExternalPublication_clientSiteId_url_language_key" ON "public"."ExternalPublication"("clientSiteId", "url", "language");
CREATE INDEX "ExternalPublication_clientSiteId_language_fetchedAt_idx" ON "public"."ExternalPublication"("clientSiteId", "language", "fetchedAt");
