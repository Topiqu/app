-- STARTER sits between the free plan and PRO: AI articles and a custom domain on a smaller allowance.
ALTER TYPE "public"."ClientPlan" ADD VALUE 'STARTER' AFTER 'BASIC';
