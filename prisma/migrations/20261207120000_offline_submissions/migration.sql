CREATE TABLE "OfflineSubmission" (
    "groupId" TEXT NOT NULL,
    "id" UUID NOT NULL,
    CONSTRAINT "OfflineSubmission_pkey" PRIMARY KEY ("groupId", "id"),
    CONSTRAINT "OfflineSubmission_groupId_fkey" FOREIGN KEY ("groupId")
        REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
