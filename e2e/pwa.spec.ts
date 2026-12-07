import { Page } from '@playwright/test'
import { addExpense, createGroup, uniqueSuffix } from './app'
import { expect, test } from './fixtures'

/**
 * The worker registers only in a production build (see
 * service-worker-registration.tsx), which is what scripts/e2e.sh serves. It
 * would never register against `next dev`.
 *
 * Each test gets its own browser context, so each installs the worker from
 * scratch and none can see another's caches.
 */

/** Resolves once the worker is active *and* has claimed this page. */
async function waitForServiceWorker(page: Page): Promise<void> {
  await page.waitForFunction(
    () => !!navigator.serviceWorker?.controller,
    null,
    {
      timeout: 30_000,
    },
  )
}

/** Every URL held in every cache, as pathnames. */
async function cachedPaths(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const paths: string[] = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        paths.push(new URL(request.url).pathname)
      }
    }
    return paths
  })
}

test('registers a service worker that takes control of the page', async ({
  page,
}) => {
  await page.goto('/')
  await waitForServiceWorker(page)

  const scriptURL = await page.evaluate(
    () => navigator.serviceWorker.controller?.scriptURL ?? '',
  )
  expect(new URL(scriptURL).pathname).toBe('/sw.js')
})

test('serves the offline page when a navigation cannot reach the network', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await waitForServiceWorker(page)

  await context.setOffline(true)
  try {
    // A group id this context has never visited, so the runtime cache cannot
    // satisfy it and the worker has to fall through to /offline.html.
    await page.goto(`/groups/${uniqueSuffix()}/expenses`)
    await expect(
      page.getByRole('heading', { name: "You're offline" }),
    ).toBeVisible()
  } finally {
    await context.setOffline(false)
  }
})

test('caches static assets but never API responses', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E PWA ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  // Real tRPC traffic, so there is something the worker could wrongly cache.
  await addExpense(page, groupId, {
    title: 'Coffee',
    amount: '10',
    paidBy: 'Alice',
  })

  await page.goto(`/groups/${groupId}/expenses`)
  await waitForServiceWorker(page)
  // The worker claims the page mid-load, so assets requested before it took
  // control land in the cache only on a second pass.
  await page.reload()

  const paths = await cachedPaths(page)

  // Non-vacuous: the assertion below is only meaningful if caching happened.
  expect(paths.some((path) => path.startsWith('/_next/static/'))).toBe(true)
  expect(paths.filter((path) => path.startsWith('/api/'))).toEqual([])
})

test('shows saved transactions and captures an expense offline without creating a duplicate on replay', async ({
  page,
  context,
}) => {
  const groupId = await createGroup(page, {
    name: `Offline ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  const expenses = `/groups/${groupId}/expenses`
  await addExpense(page, groupId, {
    title: 'Already booked',
    amount: '9.25',
    paidBy: 'Alice',
  })
  await page.evaluate(
    (id) => localStorage.setItem(`${id}-activeUser`, 'None'),
    groupId,
  )
  await page.goto(expenses)
  await waitForServiceWorker(page)

  await page.getByRole('link', { name: 'Offline capture' }).click()
  await page.getByRole('button', { name: 'Enable on this device' }).click()
  await expect(page.getByText('Group data saved on this device.')).toBeVisible()

  let submission: string
  await context.setOffline(true)
  try {
    await page.goto(expenses)
    const transaction = page
      .locator('#history-list li')
      .filter({ hasText: 'Already booked' })
    await expect(transaction).toBeVisible()
    await expect(transaction).toContainText('$9.25')
    await expect(transaction).toContainText('Paid by Alice')
    await page.goto('/')
    await expect(
      page.getByText('Already booked', { exact: true }),
    ).toBeVisible()
    await page.getByLabel('Description').fill('Offline lunch')
    await page.getByRole('textbox', { name: /^Amount/ }).fill('12.50')
    await page.getByRole('button', { name: 'Save on this device' }).click()
    await expect(page.getByText('Waiting to sync')).toBeVisible()
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Clear saved transactions' }).click()
    await expect(page.getByText('Already booked', { exact: true })).toHaveCount(
      0,
    )
    await page.reload()
    await expect(page.getByText('Already booked', { exact: true })).toHaveCount(
      0,
    )
    await expect(page.getByText('Waiting to sync')).toBeVisible()
    submission = await page.evaluate(async () => {
      const { SpliitOffline } = window as Window & {
        SpliitOffline?: { readAll: (name: string) => Promise<object[]> }
      }
      if (!SpliitOffline) throw new Error('Offline capture did not load.')
      const [draft] = await SpliitOffline.readAll('drafts')
      return JSON.stringify(draft)
    })
  } finally {
    await context.setOffline(false)
  }

  await page.goto(expenses)
  const entry = page.getByText('Offline lunch', { exact: true })
  await expect(entry).toHaveCount(1)
  const response = await page.request.post(`/api/offline-expenses/${groupId}`, {
    data: submission,
    headers: {
      'Content-Type': 'application/json',
      Origin: new URL(page.url()).origin,
    },
  })
  expect(response.ok()).toBe(true)
  await page.reload()
  await expect(entry).toHaveCount(1)
})
