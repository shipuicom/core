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

test('opens on keyboard focus, describes the trigger and closes on Escape', async ({ page }, testInfo) => {
  await page.goto('/tooltips');
  const trigger = page.getByRole('button', { name: 'Basic Button', exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    () => (window as any).ng?.getDirectives(document.querySelector('app-basic-tooltip button'))?.length > 0
  );
  const open = page.locator('sh-tooltip-wrapper:popover-open');

  // A mouse click focuses the button without :focus-visible: no tooltip.
  await trigger.click();
  await page.mouse.move(0, 0);
  await expect(page.locator('sh-tooltip-wrapper')).toHaveCount(0);

  // Keyboard focus: blur, then Tab back onto the trigger.
  await trigger.evaluate(el => (el as HTMLElement).blur());
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();
  await expect(open).toHaveText('Click me for more information');
  await expect(open).toHaveAttribute('role', 'tooltip');
  const id = await open.getAttribute('id');
  expect(id).toMatch(/^sh-tooltip-/);
  await expect(trigger).toHaveAttribute('aria-describedby', id!);
  await expect(trigger).toHaveAccessibleDescription('Click me for more information');

  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const node = nodes.find(n => n.name?.value === 'Basic Button' && n.role?.value === 'button');
  expect(node?.description?.value).toBe('Click me for more information');
  await testInfo.attach('AX node', { body: JSON.stringify(node, null, 2), contentType: 'application/json' });

  await open.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished)));
  await page.screenshot({ path: testInfo.outputPath('keyboard-focus.png') });
  await testInfo.attach('Tooltip on keyboard focus', {
    path: testInfo.outputPath('keyboard-focus.png'),
    contentType: 'image/png',
  });

  await page.keyboard.press('Escape');
  await expect(page.locator('sh-tooltip-wrapper')).toHaveCount(0);
  await expect(trigger).not.toHaveAttribute('aria-describedby');
  await expect(trigger).toBeFocused();
});
