-- An API key scope for reading the site's results (product clicks, AI visibility), capped by the
-- creating member's ANALYTICS_READ.
ALTER TYPE "public"."ApiKeyScope" ADD VALUE IF NOT EXISTS 'ANALYTICS';
