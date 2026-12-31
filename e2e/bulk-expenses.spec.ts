import {
  addExpense,
  createGroup,
  expectBalance,
  openTab,
  uniqueSuffix,
} from './app'
import { expect, test } from './fixtures'
import { money } from './ui'

test('saves multiple custom splits in one step and logs only changed expenses', async ({
  page,
}) => {
  const groupId = await createGroup(page, {
    name: `Bulk ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob', 'Carol'],
  })
  await addExpense(page, groupId, {
    title: 'Already shared',
    amount: '30',
    paidBy: 'Alice',
  })
  await addExpense(page, groupId, {
    title: 'Train',
    amount: '60',
    paidBy: 'Alice',
    paidFor: ['Alice', 'Bob'],
  })
  await addExpense(page, groupId, {
    title: 'Taxi',
    amount: '60',
    paidBy: 'Alice',
    paidFor: ['Alice', 'Bob'],
    splitMode: 'BY_SHARES',
    shares: { Alice: '2', Bob: '1' },
  })
  await addExpense(page, groupId, {
    title: 'Lunch',
    amount: '30',
    paidBy: 'Alice',
    paidFor: ['Alice', 'Bob'],
    splitMode: 'BY_AMOUNT',
    shares: { Alice: '15', Bob: '15' },
  })
  await page.setViewportSize({ width: 360, height: 640 })
  await page.getByRole('button', { name: 'Edit multiple' }).click()
  for (const name of ['Train', 'Taxi', 'Lunch', 'Already shared'])
    await page.getByRole('checkbox', { name }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: 'Carol' }).click()
  await expect(dialog).toContainText('Already shared stays unchanged')
  const train = dialog.locator('section').filter({ hasText: 'Train' })
  await expect(train).toContainText(money(30))
  await expect(train).toContainText(money(20))
  const save = dialog.getByRole('button', { name: 'Save 3 expenses' })
  await expect(save).toBeEnabled()
  await expect(dialog.locator('section').getByRole('checkbox')).toHaveCount(0)
  const lunch = dialog.locator('section').filter({ hasText: 'Lunch' })
  await expect(lunch).toContainText(money(10))
  const taxi = dialog.locator('section').filter({ hasText: 'Taxi' })
  const carol = taxi.getByRole('textbox', { name: 'Carol in shares' })
  await carol.fill('0')
  await expect(save).toBeDisabled()
  await dialog.getByRole('button', { name: /One split is invalid/ }).click()
  await expect(taxi).toBeFocused()
  await taxi.getByRole('button', { name: 'Skip' }).click()
  await expect(
    dialog.getByRole('button', { name: 'Save 2 expenses' }),
  ).toBeEnabled()
  await taxi.getByRole('button', { name: 'Include again' }).click()
  await expect(save).toBeDisabled()
  await carol.fill('3')
  await expect(save).toBeEnabled()
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  )
  await save.click()
  await expect(dialog).not.toBeVisible()
  await expect(
    page.getByTestId('expense-card').filter({ hasText: 'Train' }),
  ).toContainText('Carol')
  await page.setViewportSize({ width: 1280, height: 900 })
  await openTab(page, 'Balances')
  await expectBalance(page, 'Carol', -70)
  await expectBalance(page, 'Bob', -50)
  await openTab(page, 'Activity')
  await expect(page.locator('details')).toHaveCount(3)
  await page
    .locator('details')
    .filter({ hasText: 'Carol (300)' })
    .locator('summary')
    .click()
  await expect(page.getByText(/Carol \(300\)/)).toBeVisible()
})

test('rejects the entire selection if another editor changes one expense after preview', async ({
  page,
}) => {
  const groupId = await createGroup(page, {
    name: `Stale ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob', 'Carol', 'Drew'],
  })
  for (const title of ['Train', 'Taxi']) {
    await addExpense(page, groupId, {
      title,
      amount: '60',
      paidBy: 'Alice',
      paidFor: ['Alice', 'Bob'],
    })
  }
  const other = await page.context().newPage()
  await other.addInitScript(() =>
    localStorage.setItem('newGroup-activeUser', 'None'),
  )
  await other.goto(page.url())
  await page.getByRole('button', { name: 'Edit multiple' }).click()
  await page.getByRole('button', { name: 'Select all', exact: true }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: 'Carol' }).click()
  await dialog.getByRole('checkbox', { name: 'Drew' }).click()
  await expect(dialog).toContainText(money(15))
  await other.getByRole('button', { name: 'Edit multiple' }).click()
  await other.getByRole('checkbox', { name: 'Train' }).click()
  await other.getByRole('button', { name: 'Edit', exact: true }).click()
  await other.getByRole('checkbox', { name: 'Drew' }).click()
  await other.getByRole('button', { name: 'Save one expense' }).click()
  await expect(other.getByRole('dialog')).not.toBeVisible()
  await other.close()
  await dialog.getByRole('button', { name: 'Save 2 expenses' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Nothing was saved')
  await page.reload()
  const cards = page.getByTestId('expense-card')
  await expect(cards).toHaveCount(2)
  await expect(cards.filter({ hasText: 'Carol' })).toHaveCount(0)
  await expect(cards.filter({ hasText: 'Drew' })).toHaveCount(1)
  await expect(cards.filter({ hasText: 'Taxi' })).not.toContainText('Drew')
})

test('selects every matching page, keeps exclusions and saves beyond the first 50 expenses', async ({
  page,
}) => {
  const groupId = await createGroup(page, {
    name: `Pages ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  // Seed three pages through the same endpoint as the expense form.
  const group = await page.request.get('/api/trpc/groups.get', {
    params: { input: JSON.stringify({ json: { groupId } }) },
  })
  const { participants } = (await group.json()).result.data.json.group
  const payer = participants.find(
    (p: { name: string }) => p.name === 'Alice',
  ).id
  for (let i = 0; i < 53; i++) {
    const response = await page.request.post(
      '/api/trpc/groups.expenses.create',
      {
        data: {
          json: {
            groupId,
            expenseFormValues: {
              title: i === 52 ? 'Hotel' : `Train ${i}`,
              expenseDate: '2026-03-02',
              amount: 200,
              paidBy: payer,
              paidFor: [{ participant: payer, shares: 100 }],
              saveDefaultSplittingOptions: false,
              isReimbursement: false,
            },
          },
        },
      },
    )
    expect(response.ok()).toBe(true)
  }
  await page.reload()
  const cards = page.getByTestId('expense-card')
  await expect(cards.filter({ hasText: 'Hotel' })).toHaveCount(1)
  await page.getByRole('searchbox').fill('Train')
  await expect(cards.filter({ hasText: 'Hotel' })).toHaveCount(0)
  await expect(cards).toHaveCount(20)
  await page.getByRole('button', { name: 'Edit multiple' }).click()
  await page.getByRole('button', { name: 'Select all', exact: true }).click()
  await expect(page.getByText('52 selected', { exact: true })).toBeVisible()
  const last = page.getByRole('checkbox', { name: 'Train 0', exact: true })
  await expect(last).toBeChecked()
  await last.click()
  await expect(page.getByText('51 selected', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: 'Bob' }).click()
  await expect(dialog.locator('section')).toHaveCount(51)
  await dialog.getByRole('button', { name: 'Save 51 expenses' }).click()
  await expect(dialog).not.toBeVisible()
  await openTab(page, 'Balances')
  await expectBalance(page, 'Bob', -51)
})
