-- CreateTable
CREATE TABLE "searches" (
    "id" TEXT NOT NULL,
    "cacheKey" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "request" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "providerTaskId" TEXT,
    "result" JSONB,
    "costUsd" DECIMAL(10,6) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_daily" (
    "date" DATE NOT NULL,
    "provider" TEXT NOT NULL,
    "searches" INTEGER NOT NULL DEFAULT 0,
    "cacheHits" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(10,6) NOT NULL DEFAULT 0,

    CONSTRAINT "usage_daily_pkey" PRIMARY KEY ("date","provider")
);

-- CreateTable
CREATE TABLE "filter_rules" (
    "domain" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,

    CONSTRAINT "filter_rules_pkey" PRIMARY KEY ("domain")
);

-- CreateIndex
CREATE INDEX "searches_cacheKey_idx" ON "searches"("cacheKey");

-- CreateIndex
CREATE INDEX "searches_providerTaskId_idx" ON "searches"("providerTaskId");
