import { PropsWithChildren, Suspense } from 'react'

export default function GroupsLayout({ children }: PropsWithChildren<{}>) {
  return (
    <Suspense>
      <main className="app-shell flex flex-1 flex-col gap-3 py-3 sm:gap-6 sm:py-8">
        {children}
      </main>
    </Suspense>
  )
}
