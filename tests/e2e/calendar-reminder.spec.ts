import { expect, test, type Page } from '@playwright/test';
import type { Loan } from '../../frontend/src/services/loansApi';

test.use({ timezoneId: 'Asia/Ho_Chi_Minh' });

const openingTime = new Date('2026-12-06T02:00:00Z');
const loan = (id: string, dueOn: string, payments: Loan['payments'] = []): Loan => ({
  id, dueOn, payments, kind: 'borrow', person: id, amount: 200_000, openedOn: '2026-12-01', note: '',
});

async function mockAccount(page: Page, account: {
  id: string; loans: Loan[]; expense: number; todayExpense?: number; monthlyLimit?: number;
}) {
  await page.clock.setFixedTime(openingTime);
  await page.route('**/api/**', async route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/auth/me') {
      return route.fulfill({ json: { user: { id: account.id, name: 'An' }, profile: {} } });
    }
    if (pathname === '/api/loans') return route.fulfill({ json: { loans: account.loans } });
    if (pathname === '/api/tools/budget') {
      const value = { monthlyLimit: account.monthlyLimit ?? 5_000_000, dailyLimit: 200_000, categoryLimits: {} };
      return route.fulfill({ json: { userId: account.id, revision: 1, value } });
    }
    if (pathname === '/api/transactions/stats') {
      const expense = searchParams.get('from') === '2026-12-01' ? account.expense : 4_900_000;
      const days = account.todayExpense === undefined ? {} : {
        '2026-12-06': { income: 86_000, expense: account.todayExpense, count: 1 },
      };
      return route.fulfill({ json: { income: 0, expense, days, count: 0, noPhoto: 0, uncategorized: 0 } });
    }
    if (pathname === '/api/transactions') return route.fulfill({ json: { transactions: [], nextCursor: null } });
    if (pathname === '/api/wallets') return route.fulfill({
      json: { wallets: [{ id: 'cash', name: 'Tiền mặt', type: 'cash', balance: 0, balanceMinor: 0, currency: 'VND', color: '#7698ef' }] },
    });
    return route.fulfill({ status: 404, json: {} });
  });
}

async function dismissWelcome(page: Page) {
  await page.getByRole('dialog', { name: 'Chào mừng đến với CapMoney' }).getByRole('button', { name: 'Vào CapMoney' }).click();
}

test('opens the most urgent reminder directly on launch and shows the filtered loans', async ({ page }) => {
  await mockAccount(page, { id: 'owner', expense: 4_250_000, loans: [
    loan('Khoản quá hạn', '2026-12-04', [{ id: 'partial', amount: 50_000, date: '2026-12-04', note: '' }]),
    loan('Khoản đến hạn', '2026-12-06'),
    loan('Khoản chưa đến hạn', '2026-12-08'),
    loan('Khoản đã trả hết', '2026-12-03', [{ id: 'paid', amount: 200_000, date: '2026-12-03', note: '' }]),
  ] });

  await page.goto('/app');
  const reminder = page.getByRole('dialog', { name: 'Cần chú ý' });
  const welcome = page.locator('.cm-welcome-dialog');
  await expect(reminder).toContainText('1 khoản vay/mượn đã quá hạn.');
  await expect(welcome).toHaveCount(0);
  expect(await reminder.evaluate(element => element.matches(':modal'))).toBe(true);
  await reminder.getByRole('link', { name: 'Xem khoản vay' }).click();
  await expect(page.getByLabel('Trạng thái khoản vay')).toHaveValue('due');
  await expect(page.locator('.loans-row')).toHaveCount(2);
  await expect(page.locator('.loans-row').first()).toContainText('Khoản quá hạn');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'An' })).toBeVisible();
  await expect(reminder).toHaveCount(0);
  await expect(welcome).toHaveCount(0);
});

test('dismisses the popup for one account until the next Vietnam calendar day', async ({ page }) => {
  const account = { id: 'owner', expense: 5_100_000, loans: [loan('Khoản đến hạn', '2026-12-06')] };
  await mockAccount(page, account);
  await page.goto('/app');
  const reminder = page.getByRole('dialog', { name: 'Cần chú ý' });
  await expect(reminder).toContainText('1 khoản vay/mượn đến hạn hôm nay.');
  await reminder.getByRole('button', { name: 'Để sau' }).click();
  await expect(reminder).toHaveCount(0);

  await page.reload();
  await dismissWelcome(page);
  await expect(page.getByTitle('Đặt hạn mức chi tiêu')).toContainText('100%');
  await expect(reminder).toHaveCount(0);

  account.id = 'another-account';
  await page.reload();
  await expect(reminder).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reminder).toHaveCount(0);

  account.id = 'owner';
  await page.clock.setFixedTime(new Date('2026-12-06T17:01:00Z'));
  await page.reload();
  await expect(reminder).toContainText('1 khoản vay/mượn đã quá hạn.');
});

test('hands off to the budget dialog and only checks for new reminders at entry', async ({ page }) => {
  const account = { id: 'owner', expense: 4_250_000, loans: [] };
  await mockAccount(page, account);
  await page.goto('/app');
  const reminder = page.getByRole('dialog', { name: 'Cần chú ý' });
  await expect(reminder).toContainText('Bạn đã dùng 85% ngân sách tháng.');
  await reminder.getByRole('button', { name: 'Xem ngân sách' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ngân sách chi tiêu' });
  await expect(dialog).toBeVisible();
  await expect(reminder).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(reminder).toHaveCount(0);

  account.expense = 5_100_000;
  await page.reload();
  await expect(reminder).toContainText('Bạn đã vượt ngân sách tháng.');
  account.expense = 3_700_000;
  await page.reload();
  await dismissWelcome(page);
  await expect(page.getByTitle('Đặt hạn mức chi tiêu')).toContainText('74%');
  await expect(reminder).toHaveCount(0);

  await page.locator('.cm-month-arrow').first().click();
  await expect(page.getByTitle('Đặt hạn mức chi tiêu')).toContainText('98%');
  await expect(reminder).toHaveCount(0);
});

test('suggests recording an expense in the evening when there is no expense today', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const account = { id: 'owner', expense: 832_000, todayExpense: 0, monthlyLimit: 3_000_000, loans: [] };
  await mockAccount(page, account);
  const reminder = page.getByRole('dialog', { name: 'Nhắc ghi chi' });

  await page.goto('/app');
  await dismissWelcome(page);
  await expect(reminder).toHaveCount(0);

  await page.clock.setFixedTime(new Date('2026-12-06T11:00:00Z'));
  await page.reload();
  await expect(reminder).toContainText('Hôm nay bạn chưa ghi khoản chi nào.');
  await reminder.getByRole('button', { name: 'Ghi khoản chi' }).click();
  const capture = page.locator('.cm-capture-sheet');
  await expect(reminder).toHaveCount(0);
  await expect(capture.getByRole('button', { name: 'Hôm nay' })).toBeVisible();
  await expect(capture.locator('.cm-photo-stage.expense')).toBeVisible();
  await capture.getByRole('button', { name: 'Hủy', exact: true }).click();
  await expect(capture).toHaveCount(0);

  account.todayExpense = 40_000;
  await page.reload();
  await dismissWelcome(page);
  await expect(reminder).toHaveCount(0);
});
