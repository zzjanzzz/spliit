import { hasAdminSession } from '@/lib/admin-session'
import { createGroup } from '@/lib/api'
import { groupFormSchema } from '@/lib/schemas'
import { reserveUsage } from '@/lib/security-usage'
import { baseProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

export const createGroupProcedure = baseProcedure
  .input(
    z.object({
      groupFormValues: groupFormSchema,
    }),
  )
  .mutation(async ({ input: { groupFormValues } }) => {
    if (!(await hasAdminSession()))
      throw new TRPCError({ code: 'UNAUTHORIZED' })
    if (!(await reserveUsage('groups')))
      throw new TRPCError({ code: 'TOO_MANY_REQUESTS' })
    const group = await createGroup(groupFormValues)
    return { groupId: group.id }
  })
