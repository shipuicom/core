import { expect, test } from '@playwright/test';

test('reopens a closing tooltip and survives its original cleanup deadline', async ({ page }, testInfo) => {
  await page.goto('/tooltips');
  const trigger = page.getByRole('button', { name: 'Basic Button', exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    () => (window as any).ng?.getDirectives(document.querySelector('app-basic-tooltip button'))?.length > 0
  );
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));

  await trigger.hover();
  await page.clock.runFor(16);
  const wrapper = page.locator('sh-tooltip-wrapper');
  const open = page.locator('sh-tooltip-wrapper:popover-open');
  await expect(open).toHaveText('Click me for more information');

  await page.mouse.move(0, 0);
  await page.clock.runFor(60);
  // Closing has started, but the wrapper has not yet been destroyed.
  await expect(wrapper).toHaveCount(1);
  await expect(open).toHaveCount(0);
  await expect(trigger).not.toHaveClass(/active/);

  await trigger.hover();
  await page.clock.runFor(16);
  await page.clock.runFor(150);
  await page.screenshot({ path: testInfo.outputPath('reentered.png') });
  await testInfo.attach('Tooltip after re-entry', {
    path: testInfo.outputPath('reentered.png'),
    contentType: 'image/png',
  });
  await expect(open).toHaveText('Click me for more information');
  await expect(trigger).toHaveClass(/active/);

  await page.mouse.move(0, 0);
  await page.clock.runFor(150);
  await expect(wrapper).toHaveCount(0);
});
