-- CreateTable
CREATE TABLE "jira_connections" (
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
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "jira_connections_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "jira_mappings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "localType" TEXT NOT NULL,
    "localId" TEXT NOT NULL,
    "jiraKey" TEXT NOT NULL,
    "lastPushedHash" TEXT NOT NULL,
    "jiraSprintId" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "jira_mappings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "jira_connections" ("projectId") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "jira_mappings_projectId_localType_localId_key" ON "jira_mappings"("projectId", "localType", "localId");
