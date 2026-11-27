-- Self-serve plans store their included seats plus the ones bought on top, so STARTER (1 included)
-- with one extra seat stores 2. Managed CUSTOM still starts at 3; every existing row stays valid.
ALTER TABLE "ClientSite"
    DROP CONSTRAINT "ClientSite_paidTeamSeats_check",
    ADD CONSTRAINT "ClientSite_paidTeamSeats_check" CHECK ("paidTeamSeats" IS NULL OR "paidTeamSeats" BETWEEN 2 AND 1000);
