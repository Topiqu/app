ALTER TYPE "public"."TenantScope" ADD VALUE 'ARTICLE_REVIEW' AFTER 'ARTICLE_PUBLISH';
CREATE TYPE "public"."ArticleApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'RETURNED');
CREATE TABLE "public"."ArticleApproval" (
    "id" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "editVersion" INTEGER NOT NULL,
    "status" "public"."ArticleApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requesterId" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewerId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "note" TEXT,
    CONSTRAINT "ArticleApproval_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ArticleApproval_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "public"."Article"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ArticleApproval_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ArticleApproval_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ArticleApproval_articleId_editVersion_key" ON "public"."ArticleApproval"("articleId", "editVersion");
CREATE INDEX "ArticleApproval_requesterId_idx" ON "public"."ArticleApproval"("requesterId");
CREATE INDEX "ArticleApproval_reviewerId_idx" ON "public"."ArticleApproval"("reviewerId");
