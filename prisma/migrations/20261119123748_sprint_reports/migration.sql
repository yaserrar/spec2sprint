-- AlterTable
ALTER TABLE "projects" ADD COLUMN "accentColor" TEXT;
ALTER TABLE "projects" ADD COLUMN "logoFile" TEXT;

-- CreateTable
CREATE TABLE "sprint_reports" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "sprintIndex" INTEGER NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'fr',
    "demoUrl" TEXT,
    "stagingUrl" TEXT,
    "accounts" TEXT NOT NULL DEFAULT '',
    "links" TEXT NOT NULL DEFAULT '[]',
    "notes" TEXT NOT NULL DEFAULT '',
    "knownIssues" TEXT NOT NULL DEFAULT '',
    "doneJson" TEXT NOT NULL DEFAULT '{}',
    "summary" TEXT,
    "snapshot" TEXT,
    "generatedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "sprint_reports_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "sprint_reports_projectId_sprintIndex_key" ON "sprint_reports"("projectId", "sprintIndex");
