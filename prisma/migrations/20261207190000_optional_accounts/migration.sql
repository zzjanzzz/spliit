CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "iban" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AccountSession" (
    "tokenHash" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AccountSession_pkey" PRIMARY KEY ("tokenHash"),
    CONSTRAINT "AccountSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "AccountMembership" (
    "participantId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    CONSTRAINT "AccountMembership_pkey" PRIMARY KEY ("participantId", "groupId"),
    CONSTRAINT "AccountMembership_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "Account_username_key" ON "Account"("username");
CREATE INDEX "AccountSession_accountId_idx" ON "AccountSession"("accountId");
CREATE INDEX "AccountSession_expiresAt_idx" ON "AccountSession"("expiresAt");
CREATE UNIQUE INDEX "Participant_id_groupId_key" ON "Participant"("id", "groupId");
CREATE UNIQUE INDEX "AccountMembership_groupId_accountId_key" ON "AccountMembership"("groupId", "accountId");
CREATE INDEX "AccountMembership_accountId_idx" ON "AccountMembership"("accountId");
ALTER TABLE "AccountMembership" ADD CONSTRAINT "AccountMembership_participantId_groupId_fkey" FOREIGN KEY ("participantId", "groupId") REFERENCES "Participant"("id", "groupId") ON DELETE CASCADE ON UPDATE CASCADE;
