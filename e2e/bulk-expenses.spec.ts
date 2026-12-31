import {
  addExpense,
  createGroup,
  expectBalance,
  openTab,
  uniqueSuffix,
} from './app'
import { expect, test } from './fixtures'
import { money } from './ui'

test('adds a participant once, reviews a custom split and logs only changed expenses', async ({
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
  await page.setViewportSize({ width: 360, height: 640 })
  await page.getByRole('button', { name: 'Edit multiple' }).click()
  for (const name of ['Train', 'Taxi', 'Already shared'])
    await page.getByRole('checkbox', { name }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: 'Carol' }).click()
  await expect(dialog).toContainText('Already shared stays unchanged')
  const train = dialog.locator('section').filter({ hasText: 'Train' })
  await expect(train).toContainText(money(30))
  await expect(train).toContainText(money(20))
  const save = dialog.getByRole('button', { name: 'Save 2 expenses' })
  await expect(save).toBeDisabled()
  const reviewed = dialog.getByRole('checkbox', { name: 'Split reviewed' })
  await reviewed.click()
  await expect(save).toBeEnabled()
  const carol = dialog.getByRole('textbox', { name: 'Carol in shares' })
  await carol.fill('0')
  await expect(reviewed).toBeDisabled()
  await carol.fill('3')
  await expect(save).toBeDisabled()
  await reviewed.click()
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
  await expectBalance(page, 'Carol', -60)
  await expectBalance(page, 'Bob', -40)
  await openTab(page, 'Activity')
  await expect(page.locator('details')).toHaveCount(2)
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
  await page.getByRole('button', { name: 'Select all loaded' }).click()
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
