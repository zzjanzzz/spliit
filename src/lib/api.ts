import {
  ActivityType,
  Expense,
  RecurrenceRule,
  RecurringExpenseLink,
  type Prisma,
} from '@/generated/prisma/client'
import {
  accountRequired,
  authorizeGroupActor,
  expensePayerId,
  lockGroupMemberships,
  participantNameKey,
  type GroupActor,
} from '@/lib/account-membership'
import { claimDocumentAttachments, lockDocuments } from '@/lib/document-access'
import {
  logExpenseChanges,
  readExpenseChangesSnapshot,
} from '@/lib/expense-activity'
import {
  documentUploadPath,
  parseDocumentUrl,
} from '@/lib/expense-document-url'
import {
  getExpenseReceipt,
  lockExpenseForReceipt,
  requireMatchingReceipt,
  saveExpenseReceipt,
} from '@/lib/expense-receipt'
import { availableGroupWhere } from '@/lib/group-availability'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { lockReceiptScanForExpense } from '@/lib/receipt-queue'
import { moveReceiptTranslations } from '@/lib/receipt-translation-queue'
import { nextRecurringDate, usesAnchorDay } from '@/lib/recurrence'
import { ExpenseFormValues, GroupFormValues } from '@/lib/schemas'
import { requireExpenseWrite } from '@/lib/security-usage'
import { TRPCError } from '@trpc/server'

export async function createGroup(groupFormValues: GroupFormValues) {
  return prisma.group.create({
    data: {
      id: randomId(),

      name: groupFormValues.name,
      information: groupFormValues.information,
      currency: groupFormValues.currency,
      currencyCode: groupFormValues.currencyCode,
      participants: {
        createMany: {
          data: groupFormValues.participants.map(({ name }) => ({
            id: randomId(),
            name,
          })),
        },
      },
    },
    include: { participants: true },
  })
}

function validateDocumentGroups(
  documents: ExpenseFormValues['documents'],
  groupId: string,
) {
  for (const { url } of documents) {
    const localDocument = parseDocumentUrl(url)
    if (localDocument?.groupId !== groupId) {
      throw new Error('New attachments must be uploaded to this group')
    }
  }
}

export async function createExpense(
  expenseFormValues: ExpenseFormValues,
  groupId: string,
  {
    participantId,
    accountId,
    // The form can seed the split preview with the id it saves.
    expenseId = randomId(),
    receiptScanId,
    receiptDraftId,
    database,
  }: {
    participantId?: string
    accountId?: string
    expenseId?: string
    receiptScanId?: string
    receiptDraftId?: string
    database?: Prisma.TransactionClient
  } = {},
): Promise<Expense> {
  validateDocumentGroups(expenseFormValues.documents, groupId)

  const isCreateRecurrence =
    expenseFormValues.recurrenceRule !== RecurrenceRule.NONE
  const recurringExpenseLinkPayload = createPayloadForNewRecurringExpenseLink(
    expenseFormValues.recurrenceRule as RecurrenceRule,
    expenseFormValues.expenseDate,
    groupId,
  )

  const writeExpense = async (tx: Prisma.TransactionClient) => {
    const lockedGroup = await lockGroupMemberships(tx, groupId)
    if (!lockedGroup || lockedGroup.deleteAt)
      throw new TRPCError({ code: 'NOT_FOUND' })
    const group = await getGroup(groupId, tx)
    if (!group) throw new Error(`Invalid group ID: ${groupId}`)

    for (const participant of [
      expenseFormValues.paidBy,
      ...expenseFormValues.paidFor.map((p) => p.participant),
    ]) {
      if (!group.participants.some((p) => p.id === participant))
        throw new Error(`Invalid participant ID: ${participant}`)
    }

    const actor = await authorizeGroupActor(tx, groupId, {
      accountId,
      participantId,
    })
    await requireExpenseWrite(tx, groupId)
    await claimDocumentAttachments(tx, groupId, expenseFormValues.documents)
    const scan = receiptScanId
      ? await lockReceiptScanForExpense(tx, {
          groupId,
          id: receiptScanId,
          draftId: receiptDraftId,
        })
      : null
    const receiptItems = scan?.items
    const scannedDocumentUrl = `${documentUploadPath(groupId)}/${receiptScanId}`
    if (receiptItems)
      requireMatchingReceipt(
        receiptItems,
        group.participants.map(({ id }) => id),
        expenseFormValues,
      )
    await tx.activity.create({
      data: {
        id: randomId(),
        groupId,
        activityType: ActivityType.CREATE_EXPENSE,
        participantId: actor,
        expenseId,
        data: expenseFormValues.title,
      },
    })
    const expense = await tx.expense.create({
      data: {
        id: expenseId,
        groupId,
        expenseDate: expenseFormValues.expenseDate,
        categoryId: expenseFormValues.category,
        amount: expenseFormValues.amount,
        originalAmount: expenseFormValues.originalAmount,
        originalCurrency: expenseFormValues.originalCurrency,
        conversionRate: expenseFormValues.conversionRate,
        title: expenseFormValues.title,
        paidById: expenseFormValues.paidBy,
        splitMode: expenseFormValues.splitMode,
        recurrenceRule: expenseFormValues.recurrenceRule,
        recurringExpenseLink: {
          ...(isCreateRecurrence
            ? {
                create: recurringExpenseLinkPayload,
              }
            : {}),
        },
        paidFor: {
          createMany: {
            data: expenseFormValues.paidFor.map((paidFor) => ({
              participantId: paidFor.participant,
              shares: paidFor.shares,
            })),
          },
        },
        isReimbursement: expenseFormValues.isReimbursement,
        documents: {
          createMany: {
            data: expenseFormValues.documents.map((doc) => ({
              id: randomId(),
              url: doc.url,
              width: doc.width,
              height: doc.height,
              ...(scan &&
                doc.url === scannedDocumentUrl && {
                  ocrText: scan.ocrText,
                }),
            })),
          },
        },
        notes: expenseFormValues.notes,
      },
    })
    if (receiptItems) {
      await saveExpenseReceipt(tx, expense.id, receiptItems)
      if (scan && receiptScanId) {
        await moveReceiptTranslations(tx, {
          groupId,
          scanId: receiptScanId,
          expenseId: expense.id,
          targetLocale: scan.translationLocale,
          automatic: scan.translations,
        })
      }
    }
    if (receiptScanId)
      await tx.receiptScan.delete({ where: { id: receiptScanId, groupId } })
    return expense
  }
  return database ? writeExpense(database) : prisma.$transaction(writeExpense)
}

export async function deleteExpense(
  groupId: string,
  expenseId: string,
  actor: GroupActor = {},
) {
  return prisma.$transaction(async (transaction) => {
    const group = await lockGroupMemberships(transaction, groupId)
    if (!group || group.deleteAt) return false
    await requireExpenseWrite(transaction, groupId)
    const payer = await expensePayerId(transaction, groupId, expenseId)
    if (!payer) return false
    const participantId = await authorizeGroupActor(
      transaction,
      groupId,
      actor,
      [payer],
    )
    const [trashed] = await transaction.$queryRaw<{ title: string }[]>`
      UPDATE "Expense" e SET "trashedAt" = CURRENT_TIMESTAMP
      FROM "Group" g
      WHERE e.id = ${expenseId} AND e."groupId" = ${groupId} AND e."trashedAt" IS NULL
        AND g.id = e."groupId" AND g."deleteAt" IS NULL
      RETURNING e.title
    `
    if (!trashed) return false
    await transaction.$executeRaw`
      UPDATE "ReceiptTranslationJob" SET status = 'CANCELLED'
      WHERE "expenseId" = ${expenseId} AND "groupId" = ${groupId} AND status IN ('QUEUED', 'RUNNING')
    `
    await transaction.activity.create({
      data: {
        id: randomId(),
        groupId,
        participantId,
        expenseId,
        activityType: ActivityType.TRASH_EXPENSE,
        data: trashed.title,
      },
    })
    return true
  })
}

// Instead of deleting a group and all its data right away, it is scheduled for
// deletion, and can be restored during this grace period. Once it is over, the
// group is purged by src/lib/group-deletion.ts.
const GROUP_DELETION_GRACE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000

export function scheduleGroupDeletion(
  groupId: string,
  groupName: string,
  actor: GroupActor = {},
  isAdmin = false,
) {
  return prisma.$transaction(async (tx) => {
    const group = await lockGroupMemberships(tx, groupId, true)
    if (!group || group.deleteAt) throw new TRPCError({ code: 'NOT_FOUND' })
    if (
      !isAdmin &&
      (await tx.accountMembership.findFirst({
        where: { groupId },
        select: { participantId: true },
      }))
    )
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'Only an admin can delete a group with linked accounts.',
      })
    const participantId = await authorizeGroupActor(tx, groupId, actor)
    const { count } = await tx.group.updateMany({
      where: { id: groupId, name: groupName, deleteAt: null },
      data: { deleteAt: new Date(Date.now() + GROUP_DELETION_GRACE_PERIOD_MS) },
    })
    if (!count)
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Group name does not match',
      })
    await logActivity(
      groupId,
      ActivityType.SCHEDULE_GROUP_DELETION,
      { participantId },
      tx,
    )
  })
}

export function restoreGroup(groupId: string, actor: GroupActor = {}) {
  return prisma.$transaction(async (tx) => {
    const group = await lockGroupMemberships(tx, groupId, true)
    if (!group?.deleteAt || group.deleteAt <= new Date())
      throw new TRPCError({ code: 'NOT_FOUND' })
    const participantId = await authorizeGroupActor(tx, groupId, actor)
    await tx.group.update({ where: { id: groupId }, data: { deleteAt: null } })
    await logActivity(
      groupId,
      ActivityType.RESTORE_GROUP,
      { participantId },
      tx,
    )
  })
}

export async function getGroupExpensesParticipants(groupId: string) {
  const expense = { groupId, group: availableGroupWhere() }
  const [payers, paidFor] = await Promise.all([
    prisma.expense.findMany({
      where: expense,
      distinct: ['paidById'],
      select: { paidById: true },
    }),
    prisma.expensePaidFor.findMany({
      where: { expense },
      distinct: ['participantId'],
      select: { participantId: true },
    }),
  ])

  return Array.from(
    new Set([
      ...payers.map((expense) => expense.paidById),
      ...paidFor.map((row) => row.participantId),
    ]),
  )
}

export async function getGroups(groupIds: string[]) {
  return (
    await prisma.group.findMany({
      where: { id: { in: groupIds }, ...availableGroupWhere() },
      include: { _count: { select: { participants: true } } },
    })
  ).map((group) => ({
    ...group,
    createdAt: group.createdAt.toISOString(),
  }))
}

export async function updateExpense(
  groupId: string,
  expenseId: string,
  expenseFormValues: ExpenseFormValues,
  actor: GroupActor = {},
  transaction?: Prisma.TransactionClient,
): Promise<Expense> {
  if (!transaction)
    return prisma.$transaction((tx) =>
      updateExpense(groupId, expenseId, expenseFormValues, actor, tx),
    )
  const lockedGroup = await lockGroupMemberships(transaction, groupId)
  if (!lockedGroup || lockedGroup.deleteAt)
    throw new TRPCError({ code: 'NOT_FOUND' })
  const database = transaction
  const group = await getGroup(groupId, database)
  if (!group) throw new Error(`Invalid group ID: ${groupId}`)

  await requireExpenseWrite(transaction, groupId)
  await lockExpenseForReceipt(transaction, groupId, expenseId)
  const existingExpense = await getExpense(groupId, expenseId, database)
  if (!existingExpense) throw new Error(`Invalid expense ID: ${expenseId}`)
  const participantId = await authorizeGroupActor(transaction, groupId, actor)

  for (const participant of [
    expenseFormValues.paidBy,
    ...expenseFormValues.paidFor.map((p) => p.participant),
  ]) {
    if (!group.participants.some((p) => p.id === participant))
      throw new Error(`Invalid participant ID: ${participant}`)
  }

  const existingDocumentIds = new Set(
    existingExpense.documents.map(({ id }) => id),
  )
  const newDocuments = expenseFormValues.documents.filter(
    ({ id }) => !existingDocumentIds.has(id),
  )
  validateDocumentGroups(newDocuments, groupId)
  if (newDocuments.length) {
    await claimDocumentAttachments(transaction, groupId, newDocuments)
  }
  const receipt = await getExpenseReceipt(groupId, expenseId, transaction)
  if (receipt)
    requireMatchingReceipt(
      receipt.items,
      group.participants.map(({ id }) => id),
      expenseFormValues,
    )
  const before = await readExpenseChangesSnapshot(
    transaction,
    groupId,
    expenseId,
  )

  const isDeleteRecurrenceExpenseLink =
    existingExpense.recurrenceRule !== RecurrenceRule.NONE &&
    expenseFormValues.recurrenceRule === RecurrenceRule.NONE &&
    // Delete the existing RecurrenceExpenseLink only if it has not been acted upon yet
    existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null

  const expenseDateChanged =
    existingExpense.expenseDate.getUTCFullYear() !==
      expenseFormValues.expenseDate.getUTCFullYear() ||
    existingExpense.expenseDate.getUTCMonth() !==
      expenseFormValues.expenseDate.getUTCMonth() ||
    existingExpense.expenseDate.getUTCDate() !==
      expenseFormValues.expenseDate.getUTCDate()
  const isUpdateRecurrenceExpenseLink =
    existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null &&
    expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
    (existingExpense.recurrenceRule !== expenseFormValues.recurrenceRule ||
      expenseDateChanged)
  const isCreateRecurrenceExpenseLink =
    existingExpense.recurrenceRule === RecurrenceRule.NONE &&
    expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
    // Create a new RecurrenceExpenseLink only if one does not already exist for the expense
    existingExpense.recurringExpenseLink === null

  const newRecurringExpenseLink = createPayloadForNewRecurringExpenseLink(
    expenseFormValues.recurrenceRule as RecurrenceRule,
    expenseFormValues.expenseDate,
    groupId,
  )

  const updatedAnchorDay = usesAnchorDay(expenseFormValues.recurrenceRule)
    ? expenseFormValues.expenseDate.getUTCDate()
    : null
  const updatedRecurrenceExpenseLinkNextExpenseDate = nextRecurringDate(
    expenseFormValues.recurrenceRule,
    expenseFormValues.expenseDate,
    updatedAnchorDay,
  )

  const updated = await database.expense.update({
    where: { id: expenseId, groupId },
    data: {
      expenseDate: expenseFormValues.expenseDate,
      amount: expenseFormValues.amount,
      originalAmount: expenseFormValues.originalAmount,
      originalCurrency: expenseFormValues.originalCurrency,
      conversionRate: expenseFormValues.conversionRate,
      title: expenseFormValues.title,
      categoryId: expenseFormValues.category,
      paidById: expenseFormValues.paidBy,
      splitMode: expenseFormValues.splitMode,
      recurrenceRule: expenseFormValues.recurrenceRule,
      paidFor: {
        create: expenseFormValues.paidFor
          .filter(
            (p) =>
              !existingExpense.paidFor.some(
                (pp) => pp.participantId === p.participant,
              ),
          )
          .map((paidFor) => ({
            participantId: paidFor.participant,
            shares: paidFor.shares,
          })),
        update: expenseFormValues.paidFor.map((paidFor) => ({
          where: {
            expenseId_participantId: {
              expenseId,
              participantId: paidFor.participant,
            },
          },
          data: {
            shares: paidFor.shares,
          },
        })),
        deleteMany: existingExpense.paidFor.filter(
          (paidFor) =>
            !expenseFormValues.paidFor.some(
              (pf) => pf.participant === paidFor.participantId,
            ),
        ),
      },
      recurringExpenseLink: {
        ...(isCreateRecurrenceExpenseLink
          ? {
              create: newRecurringExpenseLink,
            }
          : {}),
        ...(isUpdateRecurrenceExpenseLink
          ? {
              update: {
                nextExpenseDate: updatedRecurrenceExpenseLinkNextExpenseDate,
                anchorDay: updatedAnchorDay,
              },
            }
          : {}),
        delete: isDeleteRecurrenceExpenseLink,
      },
      isReimbursement: expenseFormValues.isReimbursement,
      documents: {
        createMany: {
          data: newDocuments.map(({ url, width, height }) => ({
            id: randomId(),
            url,
            width,
            height,
          })),
        },
        deleteMany: existingExpense.documents
          .filter(
            (existingDoc) =>
              !expenseFormValues.documents.some(
                (doc) => doc.id === existingDoc.id,
              ),
          )
          .map((doc) => ({
            id: doc.id,
          })),
      },
      notes: expenseFormValues.notes,
    },
  })
  await logExpenseChanges(transaction, {
    groupId,
    expenseId,
    participantId,
    title: updated.title,
    before,
  })
  return updated
}

export async function updateGroup(
  groupId: string,
  groupFormValues: GroupFormValues,
  actor: GroupActor = {},
) {
  return prisma.$transaction(async (tx) => {
    if (!(await lockGroupMemberships(tx, groupId, true)))
      throw new TRPCError({ code: 'NOT_FOUND' })
    const participantId = await authorizeGroupActor(tx, groupId, actor)
    const existingGroup = await getGroup(groupId, tx)
    if (!existingGroup) throw new Error('Invalid group ID')
    const protectedParticipants = await tx.accountMembership.findMany({
      where: { groupId },
      select: { participant: { select: { id: true, name: true } } },
    })
    for (const { participant } of protectedParticipants) {
      const proposed = groupFormValues.participants.find(
        ({ id }) => id === participant.id,
      )
      if (proposed?.name !== participant.name) accountRequired()
      if (
        groupFormValues.participants.some(
          ({ id, name }) =>
            id !== participant.id &&
            participantNameKey(name) === participantNameKey(participant.name),
        )
      )
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'This name belongs to a linked participant.',
        })
    }
    const removed = existingGroup.participants.filter(
      (participant) =>
        !groupFormValues.participants.some(({ id }) => id === participant.id),
    )
    if (removed.length) {
      const ids = removed.map(({ id }) => id)
      await tx.$queryRaw`SELECT id FROM "Participant" WHERE "groupId" = ${groupId} AND id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`
      const inUse = await tx.participant.findFirst({
        where: {
          groupId,
          id: { in: ids },
          OR: [
            { expensesPaidBy: { some: {} } },
            { expensesPaidFor: { some: {} } },
          ],
        },
        select: { id: true },
      })
      if (inUse)
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'A participant is linked to an expense.',
        })
    }
    await tx.activity.create({
      data: {
        id: randomId(),
        groupId,
        participantId,
        activityType: ActivityType.UPDATE_GROUP,
      },
    })
    return tx.group.update({
      where: { id: groupId },
      data: {
        name: groupFormValues.name,
        information: groupFormValues.information,
        currency: groupFormValues.currency,
        currencyCode: groupFormValues.currencyCode,
        participants: {
          deleteMany: removed.map(({ id }) => ({ id })),
          updateMany: groupFormValues.participants
            .filter((participant) => participant.id !== undefined)
            .map((participant) => ({
              where: { id: participant.id },
              data: {
                name: participant.name,
              },
            })),
          createMany: {
            data: groupFormValues.participants
              .filter((participant) => participant.id === undefined)
              .map((participant) => ({
                id: randomId(),
                name: participant.name,
              })),
          },
        },
      },
    })
  })
}

export async function getGroup(
  groupId: string,
  database: Prisma.TransactionClient = prisma,
) {
  return database.group.findUnique({
    where: { id: groupId, ...availableGroupWhere() },
    include: { participants: true },
  })
}

export async function getCategories() {
  return prisma.category.findMany()
}

export async function getGroupExpenses(
  groupId: string,
  options?: {
    offset?: number
    length?: number
    filter?: string
    payerId?: string
    isReimbursement?: boolean
    from?: string
    to?: string
  },
) {
  await createRecurringExpenses(groupId)

  return prisma.expense.findMany({
    select: {
      amount: true,
      category: true,
      createdAt: true,
      expenseDate: true,
      id: true,
      isReimbursement: true,
      originalAmount: true,
      originalCurrency: true,
      paidBy: { select: { id: true, name: true } },
      paidFor: {
        select: {
          participant: { select: { id: true, name: true } },
          shares: true,
        },
      },
      splitMode: true,
      recurrenceRule: true,
      title: true,
      _count: { select: { documents: true } },
    },
    where: {
      groupId,
      group: availableGroupWhere(),
      trashedAt: null,
      paidById: options?.payerId,
      isReimbursement: options?.isReimbursement,
      expenseDate:
        options?.from || options?.to
          ? {
              gte: options.from ? new Date(options.from) : undefined,
              lte: options.to ? new Date(options.to) : undefined,
            }
          : undefined,
      // Search matches the title or the notes (#601).
      OR: options?.filter
        ? [
            { title: { contains: options.filter, mode: 'insensitive' } },
            { notes: { contains: options.filter, mode: 'insensitive' } },
          ]
        : undefined,
    },
    orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    skip: options && options.offset,
    take: options && options.length,
  })
}

/**
 * Returns the currently active recurring expenses of a group: the latest frame
 * of every ongoing recurring series. Each materialized frame keeps its own
 * `recurringExpenseLink`, but only the current frame's link is still "open"
 * (`nextExpenseCreatedAt` is null) — past frames have it set once their
 * successor is created (see `createRecurringExpenses`). Filtering on the open
 * link ensures a single subscription is counted only once. Used for recurring
 * stats (#508).
 */
export async function getActiveRecurringExpenses(groupId: string) {
  await createRecurringExpenses(groupId)

  return prisma.expense.findMany({
    select: {
      id: true,
      title: true,
      amount: true,
      category: true,
      recurrenceRule: true,
      isReimbursement: true,
    },
    where: {
      groupId,
      group: availableGroupWhere(),
      trashedAt: null,
      isReimbursement: false,
      recurrenceRule: { not: RecurrenceRule.NONE },
      recurringExpenseLink: { is: { nextExpenseCreatedAt: null } },
    },
    orderBy: { amount: 'desc' },
  })
}

export async function getExpense(
  groupId: string,
  expenseId: string,
  database: Prisma.TransactionClient = prisma,
) {
  return database.expense.findUnique({
    where: {
      id: expenseId,
      groupId,
      trashedAt: null,
      group: availableGroupWhere(),
    },
    include: {
      paidBy: true,
      paidFor: true,
      category: true,
      documents: true,
      recurringExpenseLink: true,
    },
  })
}

export async function getActivities(
  groupId: string,
  options?: { offset?: number; length?: number },
) {
  const activities = await prisma.activity.findMany({
    where: { groupId, group: availableGroupWhere() },
    orderBy: [{ time: 'desc' }],
    skip: options?.offset,
    take: options?.length,
  })

  const expenseIds = activities
    .map((activity) => activity.expenseId)
    .filter(Boolean)
  const expenses = await prisma.expense.findMany({
    where: {
      groupId,
      group: availableGroupWhere(),
      trashedAt: null,
      id: { in: expenseIds },
    },
  })

  return activities.map((activity) => ({
    ...activity,
    expense:
      activity.expenseId !== null
        ? expenses.find((expense) => expense.id === activity.expenseId)
        : undefined,
  }))
}

export async function logActivity(
  groupId: string,
  activityType: ActivityType,
  extra?: {
    participantId?: string
    expenseId?: string
    data?: string
  },
  database: Prisma.TransactionClient = prisma,
) {
  return database.activity.create({
    data: {
      id: randomId(),
      groupId,
      activityType,
      ...extra,
    },
  })
}

const MAX_RECURRING_WRITES_PER_GROUP_READ = 100

async function createRecurringExpenses(groupId: string) {
  const localDate = new Date() // Current local date
  const utcDateFromLocal = new Date(
    Date.UTC(
      localDate.getUTCFullYear(),
      localDate.getUTCMonth(),
      localDate.getUTCDate(),
      // More precision beyond date is required to ensure that recurring Expenses are created within <most precises unit> of when expected
      localDate.getUTCHours(),
      localDate.getUTCMinutes(),
    ),
  )

  const recurringExpenseLinksWithExpensesToCreate =
    await prisma.recurringExpenseLink.findMany({
      where: {
        groupId,
        currentFrameExpense: { trashedAt: null, group: availableGroupWhere() },
        nextExpenseCreatedAt: null,
        nextExpenseDate: {
          lte: utcDateFromLocal,
        },
      },
      orderBy: { nextExpenseDate: 'asc' },
      take: MAX_RECURRING_WRITES_PER_GROUP_READ,
      include: {
        currentFrameExpense: {
          include: {
            paidBy: true,
            paidFor: true,
            category: true,
            documents: true,
          },
        },
      },
    })

  let remaining = MAX_RECURRING_WRITES_PER_GROUP_READ
  for (const recurringExpenseLink of recurringExpenseLinksWithExpensesToCreate) {
    let newExpenseDate = recurringExpenseLink.nextExpenseDate

    let currentExpenseRecord = recurringExpenseLink.currentFrameExpense
    let currentReccuringExpenseLinkId = recurringExpenseLink.id
    const anchorDay =
      recurringExpenseLink.anchorDay ??
      (usesAnchorDay(currentExpenseRecord.recurrenceRule)
        ? currentExpenseRecord.expenseDate.getUTCDate()
        : null)

    while (newExpenseDate < utcDateFromLocal) {
      if (remaining-- === 0) return
      const recurrenceRule = currentExpenseRecord.recurrenceRule

      if (recurrenceRule === null || recurrenceRule === RecurrenceRule.NONE)
        break

      const newExpenseId = randomId()
      const newRecurringExpenseLinkId = randomId()

      const newRecurringExpenseNextExpenseDate = nextRecurringDate(
        recurrenceRule,
        newExpenseDate,
        anchorDay,
      )

      const {
        category,
        paidBy,
        paidFor,
        documents,
        ...destructeredCurrentExpenseRecord
      } = currentExpenseRecord

      // Use a transacton to ensure that the only one expense is created for the RecurringExpenseLink
      // just in case two clients are processing the same RecurringExpenseLink at the same time
      const newExpense = await prisma
        .$transaction(async (transaction) => {
          const lockedGroup = await lockGroupMemberships(transaction, groupId)
          if (!lockedGroup) throw new TRPCError({ code: 'NOT_FOUND' })
          await requireExpenseWrite(transaction, groupId)
          await lockExpenseForReceipt(
            transaction,
            groupId,
            currentExpenseRecord.id,
          )
          // A participant merge may have moved shares after the recurrence
          // was fetched. Copy the allocation protected by the expense lock.
          const currentAllocation = await transaction.expense.findUniqueOrThrow(
            {
              where: { id: currentExpenseRecord.id, groupId },
              select: {
                amount: true,
                originalAmount: true,
                originalCurrency: true,
                conversionRate: true,
                paidById: true,
                splitMode: true,
                paidFor: true,
              },
            },
          )
          if (documents.length) await lockDocuments(transaction)
          const currentDocuments = documents.length
            ? await transaction.expenseDocument.findMany({
                where: { expenseId: currentExpenseRecord.id },
              })
            : []
          const newExpense = await transaction.expense.create({
            data: {
              ...destructeredCurrentExpenseRecord,
              categoryId: currentExpenseRecord.categoryId,
              amount: currentAllocation.amount,
              originalAmount: currentAllocation.originalAmount,
              originalCurrency: currentAllocation.originalCurrency,
              conversionRate: currentAllocation.conversionRate,
              paidById: currentAllocation.paidById,
              splitMode: currentAllocation.splitMode,
              paidFor: {
                createMany: {
                  data: currentAllocation.paidFor.map((paidFor) => ({
                    participantId: paidFor.participantId,
                    shares: paidFor.shares,
                  })),
                },
              },
              documents: {
                createMany: {
                  data: currentDocuments.map((documentRecord) => ({
                    id: randomId(),
                    url: documentRecord.url,
                    width: documentRecord.width,
                    height: documentRecord.height,
                    ocrText: documentRecord.ocrText,
                  })),
                },
              },
              id: newExpenseId,
              expenseDate: newExpenseDate,
              recurringExpenseLink: {
                create: {
                  groupId: currentExpenseRecord.groupId,
                  id: newRecurringExpenseLinkId,
                  nextExpenseDate: newRecurringExpenseNextExpenseDate,
                  anchorDay,
                },
              },
            },
            // Ensure that the same information is available on the returned record that was created
            include: {
              paidFor: true,
              documents: true,
              category: true,
              paidBy: true,
            },
          })

          // Mark the RecurringExpenseLink as being "completed" since the new Expense was created
          // if an expense hasn't been created for this RecurringExpenseLink yet
          await transaction.recurringExpenseLink.update({
            where: {
              id: currentReccuringExpenseLinkId,
              nextExpenseCreatedAt: null,
            },
            data: {
              nextExpenseCreatedAt: newExpense.createdAt,
              anchorDay,
            },
          })

          return newExpense
        })
        .catch((error: unknown) => {
          if (error instanceof TRPCError && error.code === 'TOO_MANY_REQUESTS')
            return 'quotaReached' as const
          console.error(
            'Failed to created recurringExpense for expenseId: %s',
            currentExpenseRecord.id,
          )
          return null
        })

      if (newExpense === 'quotaReached') return

      // If the new expense failed to be created, break out of the while-loop
      if (newExpense === null) break

      // Set the values for the next iteration of the for-loop in case multiple recurring Expenses need to be created
      currentExpenseRecord = newExpense
      currentReccuringExpenseLinkId = newRecurringExpenseLinkId
      newExpenseDate = newRecurringExpenseNextExpenseDate
    }
  }
}

function createPayloadForNewRecurringExpenseLink(
  recurrenceRule: RecurrenceRule,
  priorDateToNextRecurrence: Date,
  groupId: String,
): RecurringExpenseLink {
  const anchorDay = usesAnchorDay(recurrenceRule)
    ? priorDateToNextRecurrence.getUTCDate()
    : null
  const nextExpenseDate = nextRecurringDate(
    recurrenceRule,
    priorDateToNextRecurrence,
    anchorDay,
  )

  const recurringExpenseLinkId = randomId()
  const recurringExpenseLinkPayload = {
    id: recurringExpenseLinkId,
    groupId: groupId,
    nextExpenseDate: nextExpenseDate,
    anchorDay,
  }

  return recurringExpenseLinkPayload as RecurringExpenseLink
}
