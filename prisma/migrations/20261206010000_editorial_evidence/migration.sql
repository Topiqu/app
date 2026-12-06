ALTER TABLE "public"."ExternalPublication" ADD COLUMN "coverage" JSONB;

CREATE TABLE "public"."ArticleFactCheck" (
    "id" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "editVersion" INTEGER NOT NULL,
    "analyzedAt" TIMESTAMP(3) NOT NULL,
    "hasKnowledge" BOOLEAN NOT NULL DEFAULT false,
    "result" JSONB NOT NULL,
    CONSTRAINT "ArticleFactCheck_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ArticleFactCheck_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "public"."Article"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ArticleFactCheck_articleId_analyzedAt_id_idx" ON "public"."ArticleFactCheck"("articleId", "analyzedAt", "id");
