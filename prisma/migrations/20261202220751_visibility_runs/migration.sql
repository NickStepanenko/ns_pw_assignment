-- CreateTable
CREATE TABLE "VisibilityRun" (
    "id" TEXT NOT NULL,
    "brandName" VARCHAR(400) NOT NULL,
    "brandUrl" VARCHAR(400) NOT NULL,
    "input" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "analysis" JSONB,
    "error" TEXT,
    "providerDurations" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VisibilityRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "ProviderResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteSnapshot" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsiteSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisibilityClaim" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "override" TEXT,

    CONSTRAINT "VisibilityClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClaimMention" (
    "id" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "responseId" TEXT NOT NULL,
    "brandName" VARCHAR(400) NOT NULL,
    "brandUrl" VARCHAR(400) NOT NULL,
    "citedUrl" TEXT NOT NULL DEFAULT '',
    "provider" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "quote" TEXT NOT NULL,

    CONSTRAINT "ClaimMention_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VisibilityRun_createdAt_idx" ON "VisibilityRun"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "VisibilityRun_status_createdAt_idx" ON "VisibilityRun"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ProviderResult_runId_idx" ON "ProviderResult"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "WebsiteSnapshot_runId_url_key" ON "WebsiteSnapshot"("runId", "url");

-- CreateIndex
CREATE INDEX "VisibilityClaim_runId_idx" ON "VisibilityClaim"("runId");

-- CreateIndex
CREATE INDEX "ClaimMention_brandName_provider_idx" ON "ClaimMention"("brandName", "provider");

-- CreateIndex
CREATE INDEX "ClaimMention_claimId_idx" ON "ClaimMention"("claimId");

-- CreateIndex
CREATE UNIQUE INDEX "ClaimMention_claimId_responseId_citedUrl_quote_key" ON "ClaimMention"("claimId", "responseId", "citedUrl", "quote");

-- AddForeignKey
ALTER TABLE "ProviderResult" ADD CONSTRAINT "ProviderResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "VisibilityRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteSnapshot" ADD CONSTRAINT "WebsiteSnapshot_runId_fkey" FOREIGN KEY ("runId") REFERENCES "VisibilityRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilityClaim" ADD CONSTRAINT "VisibilityClaim_runId_fkey" FOREIGN KEY ("runId") REFERENCES "VisibilityRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimMention" ADD CONSTRAINT "ClaimMention_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "VisibilityClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimMention" ADD CONSTRAINT "ClaimMention_responseId_fkey" FOREIGN KEY ("responseId") REFERENCES "ProviderResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;
