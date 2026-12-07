-- The writer gets the assignment and the materials without format, structure or style rules; the desk checks only facts.
ALTER TABLE "public"."ClientSite" ADD COLUMN "freeWriting" BOOLEAN NOT NULL DEFAULT false;
