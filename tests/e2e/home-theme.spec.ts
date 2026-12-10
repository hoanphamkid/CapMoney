import { expect, test, type Page } from './fixtures';

async function mockAppearanceAccount(page: Page, timezone?: string) {
  const transaction = { id: 'receipt', type: 'expense', note: 'Cà phê', amount: 50000, categoryId: 'food', walletId: 'wallet', dateKey: '2026-11-28', source: 'manual' };
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') {
      return route.fulfill({ json: { user: { id: 'owner', name: 'An', email: 'owner@example.test' }, profile: { timezone } } });
    }
    if (path === '/api/transactions') return route.fulfill({ json: { transactions: [transaction] } });
    if (path === '/api/wallets') return route.fulfill({ json: { wallets: [{ id: 'wallet', name: 'Tiền mặt', balance: 100000, type: 'cash', color: '#30415a' }] } });
    if (path === '/api/loans') return route.fulfill({ json: { loans: [] } });
    return route.fulfill({ status: 404, json: {} });
  });
}

test('keeps the live clock in the screen corner when scrolling and changing pages', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.clock.install({ time: new Date('2026-11-28T23:59:00Z') });
  await page.clock.pauseAt(new Date('2026-11-28T23:59:59Z'));
  await mockAppearanceAccount(page, 'UTC');
  await page.goto('/app');

  const clock = page.getByRole('timer', { name: 'Giờ hiện tại' });
  await expect(clock).toHaveText('23:59:59');
  const position = () => clock.evaluate(element => {
    const { top, right } = element.getBoundingClientRect();
    return { top, right };
  });
  const corner = await position();
  expect(corner).toEqual({ top: 8, right: 308 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect.poll(position).toEqual(corner);

  await page.clock.runFor(1000);
  await expect(clock).toHaveText('00:00:00');
  await page.getByRole('button', { name: 'Ngày', exact: true }).click();
  await page.getByRole('button', { name: 'Chế độ lưới' }).click();
  await expect(clock).toBeInViewport({ ratio: 1 });
  await page.locator('.cm-day-view-overlay').getByRole('button', { name: 'Đóng', exact: true }).click();

  await page.getByRole('navigation', { name: 'Điều hướng chính' }).getByRole('link', { name: 'Vay & cho mượn' }).click();
  await expect(page.getByRole('heading', { name: 'Vay & cho mượn' })).toBeVisible();
  await expect(clock).toHaveText('00:00:00');
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect.poll(position).toEqual({ top: 8, right: 1268 });
});

test('applies a home theme on mobile and remembers it after reload', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await mockAppearanceAccount(page);

  await page.goto('/app');
  const home = page.locator('.cm-home-screen');
  const launcher = page.getByRole('button', { name: 'Chọn giao diện' });
  const dialog = page.getByRole('dialog', { name: 'Giao diện toàn ứng dụng' });
  const cat = page.getByRole('button', { name: /Mèo Ngủ/ });
  const classic = page.getByRole('button', { name: /Mặc định/ });

  await launcher.click();
  await expect(dialog.getByRole('group', { name: 'Các mẫu giao diện' }).getByRole('button')).toHaveCount(12);
  await expect(classic).toHaveAttribute('aria-pressed', 'true');
  await cat.click();
  await expect(cat).toHaveAttribute('aria-pressed', 'true');
  await expect(home.locator('.cm-calendar-board')).toHaveCSS('background-color', 'rgb(255, 250, 243)');
  await expect(page.locator('.cm-bottom-dock')).toHaveCSS('background-color', 'rgb(255, 250, 243)');
  await expect(classic.locator('[data-theme-sample]')).toHaveCSS('color', 'rgb(145, 187, 255)');
  await dialog.getByRole('button', { name: 'Xong' }).click();
  await expect(launcher).toBeFocused();
  await expect(page.locator('.cm-toolbar-row')).toBeInViewport({ ratio: 1 });
  await expect(launcher).toBeInViewport({ ratio: 1 });
  await page.getByRole('link', { name: 'Hũ & Chia bill' }).click();
  await expect.poll(() => page.locator('.cm-toolkit-page-cat').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  await page.goto('/app/settings');
  await expect(page.locator('.cm-app-shell')).toHaveAttribute('data-app-theme', 'sleepy-cat');
  const profileLink = page.getByRole('link', { name: /Chỉnh sửa hồ sơ/ });
  await expect(profileLink).toHaveCSS('background-color', 'rgb(149, 78, 50)');
  await expect(page.locator('.cm-settings-list').first()).toHaveCSS('background-color', 'rgb(255, 250, 243)');
  await expect(page.getByLabel('Họ tên')).toHaveCount(0);
  await expect(page.getByLabel('Mật khẩu mới')).toHaveCount(0);
  await profileLink.click();
  await expect(page.getByRole('heading', { name: 'Hồ sơ cá nhân' })).toBeFocused();
  await expect(page.getByLabel('Họ tên')).toHaveCSS('background-color', 'rgb(246, 225, 204)');
  await expect(page.getByRole('button', { name: 'Lưu hồ sơ' })).toHaveCSS('background-color', 'rgb(149, 78, 50)');
  await page.getByRole('button', { name: 'Quay lại danh sách cài đặt' }).click();
  await expect(profileLink).toBeVisible();
  await expect(page.getByLabel('Họ tên')).toHaveCount(0);
  const settingsFit = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(await settingsFit()).toBe(true);
  await page.setViewportSize({ width: 1024, height: 820 });
  expect(await settingsFit()).toBe(true);
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto('/app/dashboard');
  await expect(page.locator('.metric-card').first()).toHaveCSS('background-color', 'rgb(255, 250, 243)');
  await expect(page.locator('.cm-report').first()).toHaveCSS('background-color', 'rgb(255, 250, 243)');
  await expect(page.locator('.cm-report-flow-filter').first()).toHaveCSS('background-color', 'rgb(246, 225, 204)');
  await page.goto('/app');

  await page.reload();
  await expect(home).toHaveAttribute('data-home-theme', 'sleepy-cat');
  await launcher.click();
  await expect(cat).toHaveAttribute('aria-pressed', 'true');
  await classic.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(home).toHaveAttribute('data-home-theme', 'classic');
});

test('uses the selected light or dark mode across routes and dialogs', async ({ page }) => {
  await mockAppearanceAccount(page);
  await page.goto('/app/settings?section=appearance');
  const mode = page.getByRole('group', { name: 'Chế độ hiển thị' });
  await mode.getByRole('button', { name: 'Sáng' }).click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  const lightPanel = await page.locator('.cm-settings-detail').first().evaluate(element => getComputedStyle(element).backgroundColor);
  expect(lightPanel).not.toBe('rgb(23, 24, 29)');

  await page.goto('/app/transactions');
  await expect(page.locator('.money-page')).toHaveCSS('color-scheme', 'light');
  await expect(page.locator('.money-wallet-card')).toHaveCSS('background-color', lightPanel);
  await page.locator('.ledger-row').filter({ hasText: 'Cà phê' }).click();
  await expect(page.locator('.expense-detail')).toHaveCSS('background-color', lightPanel);
  await page.locator('.expense-detail').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
  await page.locator('.cm-skip-camera').click();
  await expect(page.locator('.cm-capture-modal')).toHaveCSS('color-scheme', 'light');
  await expect(page.locator('.cm-photo-stage')).toHaveCSS('background-color', lightPanel);
  await expect(page.getByRole('combobox', { name: 'Ví giao dịch' })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

  await page.goto('/app/sync');
  await expect(page.locator('.cm-sync-intro')).toHaveCSS('background-color', lightPanel);

  await page.goto('/app');
  await page.getByRole('button', { name: 'Chọn giao diện' }).click();
  const picker = page.getByRole('dialog', { name: 'Giao diện toàn ứng dụng' });
  await picker.getByRole('button', { name: 'Đại Dương' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'light');
  await picker.getByRole('button', { name: 'Tối', exact: true }).click();
  await picker.getByRole('button', { name: 'Xong' }).click();
  await expect(page.locator('.cm-app-shell')).toHaveAttribute('data-app-theme', 'ocean');
  await page.goto('/app/loans');
  await expect(page.locator('.loans-page')).toHaveCSS('color-scheme', 'dark');
  await page.goto('/app/dashboard');
  await expect(page.locator('.dashboard-page')).toHaveCSS('color-scheme', 'dark');
  await expect(page.locator('.metric-card').first()).not.toHaveCSS('background-color', lightPanel);
  await page.goto('/app/settings?section=appearance');
  await expect(mode.getByRole('button', { name: 'Tối', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /Chủ đề màu và ảnh nền/ })).toContainText('Đại Dương');
});

test('crops, blurs, saves and removes a wallpaper from the photo album', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAppearanceAccount(page);
  await page.goto('/app/settings?section=appearance');
  const launcher = page.getByRole('button', { name: /Chủ đề màu và ảnh nền/ });
  const picker = page.getByRole('dialog', { name: 'Giao diện toàn ứng dụng' });
  await launcher.click();
  await picker.getByRole('button', { name: 'Ảnh nền', exact: true }).click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 240;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#bf4141';
    context.fillRect(0, 0, 120, 240);
    context.fillStyle = '#3964b7';
    context.fillRect(120, 0, 240, 240);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await picker.getByLabel('Tệp ảnh nền').setInputFiles({ name: 'album.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  const crop = page.getByRole('dialog', { name: 'Cắt ảnh nền' });
  await expect(crop.getByRole('button', { name: 'Dùng ảnh này' })).toBeEnabled();
  const frame = (await crop.locator('.cm-crop-stage').boundingBox())!;
  expect(frame.width / frame.height).toBeCloseTo(390 / 844, 2);
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width / 2 + 150, frame.y + frame.height / 2, { steps: 5 });
  await page.mouse.up();
  await crop.getByRole('button', { name: 'Dùng ảnh này' }).click();
  const filters = picker.getByRole('group', { name: 'Bộ lọc ảnh nền' });
  const preview = picker.getByAltText('Xem trước ảnh nền');
  const croppedPixel = await preview.evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, image.naturalWidth / 2, image.naturalHeight / 2, 1, 1, 0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
  });
  expect(croppedPixel[0]).toBeGreaterThan(croppedPixel[2]);

  await filters.getByRole('button', { name: 'Đen trắng' }).click();
  const blur = picker.getByRole('slider', { name: 'Làm mờ ảnh nền' });
  await blur.fill('12');
  await expect(preview).toHaveCSS('filter', 'grayscale(1) blur(3px)');
  await picker.getByRole('button', { name: 'Cắt lại' }).click();
  await expect(crop).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(crop).toBeHidden();
  await expect(picker).toBeVisible();

  const wallpaper = page.locator('.cm-app-wallpaper img');
  await expect(wallpaper).toHaveCount(0);
  await picker.getByRole('button', { name: 'Áp dụng ảnh nền' }).click();
  await expect(picker.getByRole('status')).toHaveText('Đã áp dụng ảnh nền.');
  await picker.getByRole('button', { name: 'Xong' }).click();
  await expect(wallpaper).toHaveCSS('filter', 'grayscale(1) blur(12px)');
  await page.reload();
  await expect(wallpaper).toHaveCSS('filter', 'grayscale(1) blur(12px)');
  await page.getByRole('group', { name: 'Chế độ hiển thị' }).getByRole('button', { name: 'Sáng' }).click();
  await expect(wallpaper).toHaveCSS('filter', 'grayscale(1) blur(12px)');

  await page.goto('/app');
  await expect(page.locator('.cm-calendar-board')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.cm-summary-card').first()).toHaveCSS('background-image', /color\(srgb[^)]*\/ 0\.56\)/);
  await expect(page.locator('.cm-bottom-dock')).toHaveCSS('background-color', /color\(srgb.*\/ 0\.56\)/);
  await page.goto('/app/dashboard');
  await expect(page.locator('.cm-report').first()).toHaveCSS('background-color', /color\(srgb.*\/ 0\.56\)/);
  await page.goto('/app/loans');
  await expect(page.locator('.loans-journal')).toHaveCSS('background-color', /color\(srgb.*\/ 0\.56\)/);
  await page.goto('/app/transactions');
  await expect(page.locator('.money-wallet-card').first()).toHaveCSS('background-color', /color\(srgb.*\/ 0\.56\)/);
  await page.goto('/app/settings?section=appearance');
  await launcher.click();
  await picker.getByRole('button', { name: 'Ảnh nền', exact: true }).click();
  await expect(filters.getByRole('button', { name: 'Đen trắng' })).toHaveAttribute('aria-pressed', 'true');
  await expect(blur).toHaveValue('12');
  await blur.fill('0');
  await expect(preview).toHaveCSS('filter', 'grayscale(1)');
  await picker.getByRole('button', { name: 'Gỡ ảnh nền' }).click();
  await expect(picker.getByRole('status')).toHaveText('Đã gỡ ảnh nền.');
  await expect(wallpaper).toHaveCount(0);
});

test('opens a calendar day and its transaction with a wallpaper applied', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2026-11-29T12:00:00+07:00'));
  await mockAppearanceAccount(page);
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas');
    localStorage.setItem('capmoney-wallpaper-v1', JSON.stringify({ src: canvas.toDataURL('image/jpeg'), filter: 'original' }));
  });
  await page.goto('/app');
  await expect(page.locator('.cm-app-wallpaper')).toHaveCount(1);

  const board = page.locator('.cm-calendar-board');
  await board.locator('.cm-day-slot.has-events').click();
  const day = page.locator('.cm-day-view-overlay');
  await expect(day.getByRole('heading', { name: '28 thg 11, 2026' })).toBeVisible();
  await expect(board).toBeHidden();

  await day.getByRole('button', { name: /Cà phê/ }).click();
  const detail = page.locator('.expense-detail');
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: 'Đóng', exact: true }).click();

  await day.getByRole('button', { name: 'Thêm giao dịch vào ngày này' }).click();
  const camera = page.locator('.cm-camera-modal');
  await expect(camera).toBeVisible();
  await camera.getByRole('button', { name: 'Hủy', exact: true }).click();
  await day.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(board).toBeVisible();
});

test('restores a wallpaper saved with the original blur preset', async ({ page }) => {
  await mockAppearanceAccount(page);
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas');
    localStorage.setItem('capmoney-wallpaper-v1', JSON.stringify({ src: canvas.toDataURL('image/jpeg'), filter: 'blur' }));
  });
  await page.goto('/app');
  await expect(page.locator('.cm-app-wallpaper img')).toHaveCSS('filter', 'blur(8px)');
  await page.getByRole('button', { name: 'Chọn giao diện' }).click();
  const picker = page.getByRole('dialog', { name: 'Giao diện toàn ứng dụng' });
  await picker.getByRole('button', { name: 'Ảnh nền', exact: true }).click();
  await expect(picker.getByRole('slider', { name: 'Làm mờ ảnh nền' })).toHaveValue('8');
  await expect(picker.getByRole('button', { name: 'Ảnh gốc' })).toHaveAttribute('aria-pressed', 'true');
});

test('walks the calendar border with the chosen pets and remembers the selection', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAppearanceAccount(page);
  await page.goto('/app');

  const walkway = page.locator('.cm-pet-walkway');
  const pets = walkway.locator('[data-pet]');
  await expect(pets).toHaveCount(2);
  await expect(walkway).toHaveCSS('pointer-events', 'none');
  const board = page.locator('.cm-calendar-board');
  await expect(board.locator('.cm-days-grid')).toBeVisible();
  await expect(board.locator('[data-pet="cat"]')).toHaveCSS('animation-name', 'cmCalendarPetWalk');
  const circuit = await board.locator('[data-pet="cat"]').evaluate(pet => {
    const animation = pet.getAnimations()[0];
    const { duration, delay } = animation.effect!.getTiming();
    const frame = pet.closest('.cm-calendar-board')!.getBoundingClientRect();
    animation.pause();
    return Array.from({ length: 32 }, (_, index) => {
      animation.currentTime = Number(duration) * (1 + index / 32) + delay;
      const bounds = pet.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2;
      const y = bounds.top + bounds.height / 2;
      return [Math.abs(y - frame.top), Math.abs(x - frame.right), Math.abs(y - frame.bottom), Math.abs(x - frame.left)];
    });
  });
  for (const step of circuit) expect(Math.min(...step)).toBeLessThan(15);
  for (let edge = 0; edge < 4; edge++) expect(circuit.some(step => step[edge] < 9)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.getByRole('link', { name: 'Thống kê' }).click();
  await expect(page.locator('.dashboard-page')).toHaveCSS('animation-name', 'cmPageEnter');
  await expect(pets).toHaveCount(2);
  await expect(walkway).toHaveAttribute('data-track', 'screen');

  await page.goto('/app/settings?section=appearance');
  const launcher = page.getByRole('button', { name: /Chủ đề màu và ảnh nền/ });
  const picker = page.getByRole('dialog', { name: 'Giao diện toàn ứng dụng' });
  const choices = picker.getByRole('group', { name: 'Thú cưng đi dạo' });
  const cat = choices.getByRole('button', { name: 'Mèo', exact: true });
  const dog = choices.getByRole('button', { name: 'Cún', exact: true });
  const off = choices.getByRole('button', { name: 'Tắt', exact: true });
  await launcher.click();
  await picker.getByRole('button', { name: 'Hiệu ứng' }).click();
  await expect(choices.getByRole('button', { name: 'Mèo và cún' })).toHaveAttribute('aria-pressed', 'true');
  await cat.click();
  await expect(pets).toHaveCount(1);
  await expect(pets).toHaveAttribute('data-pet', 'cat');
  await page.reload();
  await expect(pets).toHaveAttribute('data-pet', 'cat');

  await launcher.click();
  await picker.getByRole('button', { name: 'Hiệu ứng' }).click();
  await expect(cat).toHaveAttribute('aria-pressed', 'true');
  await off.click();
  await expect(walkway).toHaveCount(0);
  await page.reload();
  await expect(walkway).toHaveCount(0);

  await launcher.click();
  await picker.getByRole('button', { name: 'Hiệu ứng' }).click();
  await expect(off).toHaveAttribute('aria-pressed', 'true');
  await dog.click();
  await picker.getByRole('button', { name: 'Xong' }).click();
  await page.getByRole('link', { name: 'Trang chủ' }).click();
  await expect(board.locator('[data-pet="dog"]')).toBeVisible();
  await expect(pets).toHaveCount(1);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(walkway).toBeHidden();
  await expect(page.locator('.cm-home-screen')).toHaveCSS('animation-name', 'none');
});

test('previews weather effects and saves them independently of the expanded pet choices', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await mockAppearanceAccount(page);
  await page.goto('/app/settings?section=appearance');

  const picker = page.getByRole('dialog', { name: 'Giao diện toàn ứng dụng' });
  const pets = picker.getByRole('group', { name: 'Thú cưng đi dạo' });
  const choices = picker.getByRole('group', { name: 'Thời tiết và hiệu ứng' });
  const overlay = page.locator('.cm-weather-overlay');
  const previews = picker.locator('.cm-weather-preview');
  const walkers = page.locator('.cm-pet-walkway [data-pet]');
  const openEffects = async () => {
    await page.getByRole('button', { name: /Chủ đề màu và ảnh nền/ }).click();
    await picker.getByRole('button', { name: 'Hiệu ứng' }).click();
  };

  await openEffects();
  await expect(overlay).toHaveCount(0);
  await pets.getByRole('button', { name: 'Cả đàn' }).click();
  await expect(walkers).toHaveCount(8);
  await expect(walkers.filter({ visible: true })).toHaveCount(8);
  await pets.getByRole('button', { name: 'Thỏ' }).click();
  await expect(walkers).toHaveAttribute('data-pet', 'rabbit');

  for (const [label, effect] of [
    ['Mây trôi', 'clouds'], ['Nắng', 'sun'], ['Mưa', 'rain'], ['Sương mù', 'fog'],
    ['Đêm sao', 'stars'], ['Lá rơi', 'leaves'], ['Cầu vồng', 'rainbow'], ['Tuyết rơi', 'snow'],
  ]) {
    await choices.getByRole('button', { name: label, exact: true }).click();
    await expect(previews).toHaveAttribute('data-weather', effect);
    await expect(overlay).toHaveAttribute('data-weather', effect);
  }
  await expect(overlay).toHaveCSS('pointer-events', 'none');
  expect(await picker.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

  await picker.getByRole('button', { name: 'Xong' }).click();
  await page.getByRole('link', { name: 'Trang chủ' }).click();
  await page.reload();
  await expect(page.locator('.cm-calendar-board [data-pet="rabbit"]')).toBeVisible();
  await expect(overlay).toHaveAttribute('data-weather', 'snow');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(overlay).toBeHidden();
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await page.goto('/app/settings?section=appearance');
  await openEffects();
  await expect(choices.getByRole('button', { name: 'Tuyết rơi' })).toHaveAttribute('aria-pressed', 'true');
  await choices.getByRole('button', { name: 'Tắt', exact: true }).click();
  await expect(overlay).toHaveCount(0);
  await expect(walkers).toHaveAttribute('data-pet', 'rabbit');
});

test('reaches each dock tab with the frog tongue on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await mockAppearanceAccount(page);
  await page.goto('/app');
  await page.addStyleTag({ content: '.cm-dock-tongue { animation-play-state: paused; }' });

  const dock = page.getByRole('navigation', { name: 'Điều hướng chính' });
  const tongue = dock.locator('.cm-dock-tongue');
  const frog = dock.locator('.cm-dock-frog-sprite');
  await expect(frog).toBeVisible();
  await expect.poll(() => frog.evaluate((sprite: HTMLImageElement) => sprite.naturalWidth)).toBeGreaterThan(0);
  await expect(tongue).toHaveCount(0);

  for (const name of ['Thống kê', 'Hũ & Chia bill', 'Vay & cho mượn', 'Cá nhân', 'Trang chủ']) {
    const tab = dock.getByRole('link', { name });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    const end = await tongue.evaluate(element => {
      element.getAnimations()[0].currentTime = 240;
      return element.getBoundingClientRect().right;
    });
    const target = (await tab.boundingBox())!;
    expect(Math.abs(end - target.x - target.width / 2)).toBeLessThan(1);
  }

  const lastReach = await tongue.elementHandle();
  await dock.getByRole('link', { name: 'Trang chủ' }).press('Enter');
  expect(await lastReach.evaluate(element => element.isConnected)).toBe(false);
  await tongue.evaluate(element => element.getAnimations()[0].finish());
  await expect(tongue).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await dock.getByRole('link', { name: 'Thống kê' }).click();
  await expect(dock.getByRole('link', { name: 'Thống kê' })).toHaveAttribute('aria-current', 'page');
  await expect(tongue).toHaveCount(0);
});
