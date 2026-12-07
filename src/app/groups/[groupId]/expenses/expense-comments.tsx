'use client'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { EXPENSE_COMMENT_MAX } from '@/lib/schemas'
import { cn } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { Send } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

export function ExpenseComments({
  groupId,
  expenseId,
  signedIn,
  groupClosed,
  active,
}: {
  groupId: string
  expenseId: string
  signedIn: boolean
  groupClosed: boolean
  active: boolean
}) {
  const t = useTranslations('ExpenseComments')
  const format = useFormatter()
  const scope = { groupId, expenseId }
  const utils = trpc.useUtils()
  const [message, setMessage] = useState('')
  const thread = useRef<HTMLDivElement>(null)
  const stickToLatest = useRef(true)
  const endOfThread = useRef<HTMLSpanElement>(null)
  const lastMarkedId = useRef<string>(null)
  const history = trpc.groups.expenses.comments.list.useInfiniteQuery(scope, {
    enabled: active,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    // Preserve the polling budget when older pages are loaded.
    refetchInterval: active
      ? (query) => 5000 * (query.state.data?.pages.length ?? 1)
      : false,
    refetchIntervalInBackground: false,
  })
  const post = trpc.groups.expenses.comments.post.useMutation({
    onSuccess: async () => {
      setMessage('')
      stickToLatest.current = true
      await Promise.all([
        history.refetch(),
        utils.groups.expenses.list.invalidate({ groupId }),
      ])
    },
  })
  const { mutate: markRead } =
    trpc.groups.expenses.comments.markRead.useMutation({
      onSuccess: ({ updated }) => {
        if (updated) void utils.groups.expenses.list.invalidate({ groupId })
      },
      onError: (_, { commentId }) => {
        if (lastMarkedId.current === commentId) lastMarkedId.current = null
      },
    })
  const comments =
    history.data?.pages.flatMap(({ comments }) => comments).reverse() ?? []
  const latestId = comments.at(-1)?.id
  const canPost =
    signedIn && !groupClosed && post.error?.data?.code !== 'UNAUTHORIZED'
  const signInHref = `/account?${new URLSearchParams({ group: groupId, expense: expenseId })}`

  useEffect(() => {
    if (active && thread.current && stickToLatest.current)
      thread.current.scrollTop = thread.current.scrollHeight
  }, [active, latestId])

  useEffect(() => {
    const marker = endOfThread.current
    if (!active || !signedIn || !latestId || !marker) return

    let intersects = false
    const markVisible = () => {
      if (
        !intersects ||
        document.visibilityState !== 'visible' ||
        lastMarkedId.current === latestId
      )
        return
      lastMarkedId.current = latestId
      markRead({ groupId, expenseId, commentId: latestId })
    }
    const observer = new IntersectionObserver(([entry]) => {
      intersects = entry.isIntersecting
      markVisible()
    })
    observer.observe(marker)
    document.addEventListener('visibilitychange', markVisible)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', markVisible)
    }
  }, [active, expenseId, groupId, latestId, markRead, signedIn])

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {history.isLoading && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('loading')}
          </p>
        )}
        {history.isError && (
          <div
            className="flex flex-wrap items-center gap-2 text-sm"
            role="alert"
          >
            <p className="text-destructive">{t('loadError')}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void history.refetch()}
            >
              {t('retry')}
            </Button>
          </div>
        )}
        {history.data && comments.length === 0 && (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        )}
        {comments.length > 0 && (
          <div
            ref={thread}
            role="log"
            aria-label={t('title')}
            tabIndex={0}
            className="max-h-[45dvh] space-y-3 overflow-y-auto overscroll-contain rounded-xl border bg-background/70 p-3 focus-visible:outline-2 focus-visible:outline-ring"
            onScroll={(event) => {
              const { scrollHeight, scrollTop, clientHeight } =
                event.currentTarget
              stickToLatest.current =
                scrollHeight - scrollTop - clientHeight < 48
            }}
          >
            {history.hasNextPage && (
              <Button
                type="button"
                variant="ghost"
                className="min-h-11 w-full"
                disabled={history.isFetching}
                onClick={() =>
                  void history.fetchNextPage({ cancelRefetch: false })
                }
              >
                {t('older')}
              </Button>
            )}
            <ol className="space-y-3">
              {comments.map((comment) => (
                <li
                  key={comment.id}
                  className={cn(
                    'w-fit max-w-[90%] space-y-1 rounded-xl border px-3 py-2',
                    comment.isMine
                      ? 'ms-auto border-primary/25 bg-primary/10'
                      : 'bg-muted/50',
                  )}
                >
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-semibold wrap-anywhere">
                      {comment.authorName}
                    </span>
                    <time
                      dateTime={comment.createdAt.toISOString()}
                      className="text-xs text-muted-foreground"
                    >
                      {format.dateTime(comment.createdAt, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </time>
                  </div>
                  <p className="text-sm whitespace-pre-wrap wrap-anywhere">
                    {comment.body}
                  </p>
                </li>
              ))}
            </ol>
            <span ref={endOfThread} aria-hidden className="block h-px" />
          </div>
        )}

        {canPost ? (
          <form
            className="space-y-2 border-t pt-3"
            onSubmit={(event) => {
              event.preventDefault()
              const body = message.trim()
              if (body && !post.isPending) post.mutate({ ...scope, body })
            }}
          >
            <Label htmlFor="expense-comment-body">{t('message')}</Label>
            <Textarea
              id="expense-comment-body"
              className="text-base sm:text-sm"
              rows={3}
              maxLength={EXPENSE_COMMENT_MAX}
              value={message}
              disabled={post.isPending}
              onChange={(event) => setMessage(event.target.value)}
              required
            />
            {post.isError && (
              <p role="alert" className="text-sm text-destructive">
                {t(
                  post.error.data?.code === 'TOO_MANY_REQUESTS'
                    ? 'limited'
                    : 'postError',
                )}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">{t('visibility')}</p>
              <Button
                type="submit"
                className="min-h-11 gap-2"
                disabled={!message.trim() || post.isPending}
              >
                <Send aria-hidden className="size-4" />
                {t(post.isPending ? 'sending' : 'send')}
              </Button>
            </div>
          </form>
        ) : groupClosed ? (
          <p className="text-sm text-muted-foreground">{t('readOnly')}</p>
        ) : (
          <Button asChild variant="outline" className="min-h-11">
            <Link href={signInHref}>{t('signIn')}</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
