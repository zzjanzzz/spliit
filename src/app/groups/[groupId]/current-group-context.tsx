import { AppRouterOutput } from '@/trpc/routers/_app'
import {
  createContext,
  PropsWithChildren,
  useContext,
  useEffect,
  useState,
} from 'react'

type Group = NonNullable<AppRouterOutput['groups']['get']['group']>

type GroupContext =
  | { isLoading: false; groupId: string; group: Group }
  | { isLoading: true; groupId: string; group: undefined }

const CurrentGroupContext = createContext<GroupContext | null>(null)

export const useCurrentGroup = () => {
  const context = useContext(CurrentGroupContext)
  if (!context)
    throw new Error(
      'Missing context. Should be called inside a CurrentGroupProvider.',
    )
  return context
}

export const CurrentGroupProvider = ({
  children,
  ...props
}: PropsWithChildren<GroupContext>) => {
  return (
    <CurrentGroupContext.Provider value={props}>
      {children}
    </CurrentGroupContext.Provider>
  )
}

export function canActAsPayer(group: Group, participantId: string) {
  return group.participants.some(
    ({ id, accountProtected }) =>
      id === participantId &&
      (!accountProtected || group.viewerParticipantId === id),
  )
}

export function useActiveUser(groupId?: string) {
  const context = useContext(CurrentGroupContext)
  const group = context?.group?.id === groupId ? context?.group : undefined
  const [stored, setStored] = useState<{
    groupId: string
    participantId: string | null
  }>()
  useEffect(() => {
    if (groupId)
      setStored({
        groupId,
        participantId: localStorage.getItem(`${groupId}-activeUser`),
      })
  }, [groupId])
  const participant = stored?.groupId === groupId ? stored?.participantId : null
  return (
    group?.viewerParticipantId ??
    (group && participant && canActAsPayer(group, participant)
      ? participant
      : null)
  )
}
