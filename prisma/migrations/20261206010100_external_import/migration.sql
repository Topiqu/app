CREATE TYPE "public"."ExternalPublicationImportStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'STOPPED');
CREATE TABLE "public"."ExternalPublicationImport" (
    "id" TEXT NOT NULL,
    "clientSiteId" TEXT NOT NULL,
    "language" "public"."Language" NOT NULL,
    "urls" TEXT[] NOT NULL,
    "cursor" INTEGER NOT NULL DEFAULT 0,
    "imported" INTEGER NOT NULL DEFAULT 0,
    "failedUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" "public"."ExternalPublicationImportStatus" NOT NULL DEFAULT 'PENDING',
    "errorCode" TEXT,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExternalPublicationImport_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ExternalPublicationImport_clientSiteId_fkey" FOREIGN KEY ("clientSiteId") REFERENCES "public"."ClientSite"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ExternalPublicationImport_clientSiteId_key" ON "public"."ExternalPublicationImport"("clientSiteId");
CREATE INDEX "ExternalPublicationImport_status_leaseUntil_idx" ON "public"."ExternalPublicationImport"("status", "leaseUntil");
