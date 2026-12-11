-- AlterTable
ALTER TABLE "spec_versions" ADD COLUMN "appliedDelta" TEXT;

-- AlterTable
ALTER TABLE "sprint_reports" ADD COLUMN "includeRisks" BOOLEAN;

-- CreateTable
CREATE TABLE "test_cases" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'AUTOMATED',
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "criterionIndex" INTEGER,
    "criterionText" TEXT NOT NULL DEFAULT '',
    "requirementCodes" TEXT NOT NULL DEFAULT '[]',
    "preconditions" TEXT NOT NULL DEFAULT '',
    "steps" TEXT NOT NULL DEFAULT '[]',
    "expected" TEXT NOT NULL,
    "testData" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "source" TEXT NOT NULL DEFAULT 'AI',
    "seenAt" DATETIME,
    "needsReview" BOOLEAN NOT NULL DEFAULT false,
    "reviewNote" TEXT,
    "result" TEXT NOT NULL DEFAULT 'NOT_RUN',
    "resultNote" TEXT,
    "defectKey" TEXT,
    "resultSprint" INTEGER,
    "resultAt" DATETIME,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "test_cases_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "test_cases_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "risks" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "signalKey" TEXT,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "cause" TEXT NOT NULL DEFAULT '',
    "consequence" TEXT NOT NULL DEFAULT '',
    "evidence" TEXT NOT NULL DEFAULT '',
    "probability" INTEGER NOT NULL,
    "impact" INTEGER NOT NULL,
    "userScored" BOOLEAN NOT NULL DEFAULT false,
    "residualProbability" INTEGER,
    "residualImpact" INTEGER,
    "strategy" TEXT NOT NULL DEFAULT 'REDUCE',
    "contingency" TEXT NOT NULL DEFAULT '',
    "owner" TEXT NOT NULL,
    "ownerName" TEXT NOT NULL DEFAULT '',
    "indicator" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "clientVisible" BOOLEAN NOT NULL DEFAULT true,
    "relatedCodes" TEXT NOT NULL DEFAULT '[]',
    "relatedItemIds" TEXT NOT NULL DEFAULT '[]',
    "reviewedAt" DATETIME,
    "needsReview" BOOLEAN NOT NULL DEFAULT false,
    "reviewNote" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "risks_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "risk_actions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "riskId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TASK',
    "dueDate" TEXT,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "itemId" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "risk_actions_riskId_fkey" FOREIGN KEY ("riskId") REFERENCES "risks" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "risk_actions_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "risk_snapshots" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "sprintIndex" INTEGER,
    "date" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "risksJson" TEXT NOT NULL,
    "docJson" TEXT,
    "takenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "risk_snapshots_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_jira_connections" (
    "projectId" TEXT NOT NULL PRIMARY KEY,
    "siteUrl" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "apiToken" TEXT NOT NULL,
    "accountName" TEXT,
    "jiraProjectKey" TEXT,
    "jiraProjectName" TEXT,
    "boardId" INTEGER,
    "boardName" TEXT,
    "epicTypeId" TEXT,
    "storyTypeId" TEXT,
    "taskTypeId" TEXT,
    "storyPointsFieldId" TEXT,
    "lastPush" TEXT,
    "pushTestCases" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "jira_connections_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_jira_connections" ("accountName", "apiToken", "boardId", "boardName", "email", "epicTypeId", "jiraProjectKey", "jiraProjectName", "lastPush", "projectId", "siteUrl", "storyPointsFieldId", "storyTypeId", "taskTypeId", "updatedAt") SELECT "accountName", "apiToken", "boardId", "boardName", "email", "epicTypeId", "jiraProjectKey", "jiraProjectName", "lastPush", "projectId", "siteUrl", "storyPointsFieldId", "storyTypeId", "taskTypeId", "updatedAt" FROM "jira_connections";
DROP TABLE "jira_connections";
ALTER TABLE "new_jira_connections" RENAME TO "jira_connections";
CREATE TABLE "new_projects" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "clientName" TEXT,
    "context" TEXT NOT NULL DEFAULT '',
    "rolesJson" TEXT NOT NULL DEFAULT '["backend","frontend","qa"]',
    "dayRate" REAL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "logoFile" TEXT,
    "accentColor" TEXT,
    "dodJson" TEXT,
    "testCaseSeq" INTEGER NOT NULL DEFAULT 0,
    "riskSeq" INTEGER NOT NULL DEFAULT 0,
    "dismissedSignalsJson" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_projects" ("accentColor", "clientName", "context", "createdAt", "currency", "dayRate", "id", "logoFile", "name", "rolesJson", "updatedAt") SELECT "accentColor", "clientName", "context", "createdAt", "currency", "dayRate", "id", "logoFile", "name", "rolesJson", "updatedAt" FROM "projects";
DROP TABLE "projects";
ALTER TABLE "new_projects" RENAME TO "projects";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "test_cases_itemId_position_idx" ON "test_cases"("itemId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "test_cases_projectId_code_key" ON "test_cases"("projectId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "risks_projectId_code_key" ON "risks"("projectId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "risks_projectId_signalKey_key" ON "risks"("projectId", "signalKey");

-- CreateIndex
CREATE UNIQUE INDEX "risk_actions_itemId_key" ON "risk_actions"("itemId");

-- CreateIndex
CREATE INDEX "risk_snapshots_projectId_date_idx" ON "risk_snapshots"("projectId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "risk_snapshots_projectId_key_key" ON "risk_snapshots"("projectId", "key");
