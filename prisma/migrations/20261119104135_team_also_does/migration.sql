-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_plan_settings" (
    "projectId" TEXT NOT NULL PRIMARY KEY,
    "sprintWeeks" INTEGER NOT NULL DEFAULT 1,
    "startDate" TEXT NOT NULL,
    "focusFactor" REAL NOT NULL DEFAULT 0.8,
    "deadline" TEXT,
    "nonWorkingDays" TEXT NOT NULL DEFAULT '[]',
    "sprintNames" TEXT NOT NULL DEFAULT '{}',
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "plan_settings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_plan_settings" ("deadline", "focusFactor", "nonWorkingDays", "projectId", "sprintNames", "sprintWeeks", "startDate", "updatedAt") SELECT "deadline", "focusFactor", "nonWorkingDays", "projectId", "sprintNames", "sprintWeeks", "startDate", "updatedAt" FROM "plan_settings";
DROP TABLE "plan_settings";
ALTER TABLE "new_plan_settings" RENAME TO "plan_settings";
CREATE TABLE "new_team_roles" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "people" INTEGER NOT NULL,
    "velocity" INTEGER NOT NULL,
    "alsoDoes" TEXT NOT NULL DEFAULT '[]',
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "team_roles_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_team_roles" ("id", "people", "position", "projectId", "role", "velocity") SELECT "id", "people", "position", "projectId", "role", "velocity" FROM "team_roles";
DROP TABLE "team_roles";
ALTER TABLE "new_team_roles" RENAME TO "team_roles";
CREATE UNIQUE INDEX "team_roles_projectId_role_key" ON "team_roles"("projectId", "role");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
