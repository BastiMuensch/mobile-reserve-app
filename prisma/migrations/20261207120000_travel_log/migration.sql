-- CreateTable
CREATE TABLE "TravelLogSettings" (
    "userId" TEXT NOT NULL,
    "startLat" DOUBLE PRECISION NOT NULL,
    "startLng" DOUBLE PRECISION NOT NULL,
    "consentVersion" TEXT NOT NULL,
    "consentText" TEXT NOT NULL,
    "consentedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TravelLogSettings_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "TravelDistance" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "locationId" TEXT,
    "siteKey" TEXT NOT NULL,
    "routedMeters" INTEGER,
    "routedFrom" TEXT,
    "routedAt" TIMESTAMP(3),
    "manualKm" INTEGER,
    "manualNote" TEXT,
    "manualAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TravelDistance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TravelDistance_schoolId_idx" ON "TravelDistance"("schoolId");

-- CreateIndex
CREATE INDEX "TravelDistance_locationId_idx" ON "TravelDistance"("locationId");

-- CreateIndex
CREATE UNIQUE INDEX "TravelDistance_userId_siteKey_key" ON "TravelDistance"("userId", "siteKey");

-- AddForeignKey
ALTER TABLE "TravelLogSettings" ADD CONSTRAINT "TravelLogSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TravelDistance" ADD CONSTRAINT "TravelDistance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TravelDistance" ADD CONSTRAINT "TravelDistance_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TravelDistance" ADD CONSTRAINT "TravelDistance_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "SchoolLocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

