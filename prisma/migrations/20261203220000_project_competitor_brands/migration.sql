ALTER TABLE "VisibilityProject"
ADD COLUMN "competitorBrands" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
