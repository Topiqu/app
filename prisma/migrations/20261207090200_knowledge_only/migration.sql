-- A blog that writes only from its own knowledge base: no web research, news or outside facts.
ALTER TABLE "public"."ClientSite" ADD COLUMN "knowledgeOnly" BOOLEAN NOT NULL DEFAULT false;
