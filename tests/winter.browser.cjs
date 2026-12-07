'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const base = process.env.SITE_URL || 'http://127.0.0.1:8090/';
const toggleName = 'Новогоднее оформление';
const firstDay = new Date('2026-12-01T12:00:00Z');
const lastDay = new Date('2027-01-14T12:00:00Z');

async function openPage(browser, viewport) {
    const page = await browser.newPage({ viewport, timezoneId: 'Europe/Moscow' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
        if (new URL(route.request().url()).hostname !== new URL(base).hostname) return route.abort();
        return route.continue();
    });
    await page.addInitScript(() => {
        window.winterFrames = 0;
        const clear = CanvasRenderingContext2D.prototype.clearRect;
        CanvasRenderingContext2D.prototype.clearRect = function (...args) {
            if (this.canvas.classList.contains('winter-snow')) window.winterFrames++;
            return clear.apply(this, args);
        };
    });
    return { page, errors };
}

async function main() {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium' });
    try {
        const { page, errors } = await openPage(browser, { width: 1440, height: 1000 });
        const toggle = page.getByRole('button', { name: toggleName });
        await page.clock.setFixedTime(firstDay);
        await page.goto(base);
        await page.locator('#analyticsDecline').click();
        await toggle.waitFor();
        assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
        await page.waitForFunction(() => window.winterFrames >= 3);

        for (const width of [1920, 1440, 1024, 430, 390, 375, 360, 320]) {
            await page.setViewportSize({ width, height: 844 });
            const geometry = await page.evaluate(() => {
                const box = (selector) => document.querySelector(selector).getBoundingClientRect();
                const button = box('.winter-toggle');
                const logo = box('.navbar-brand');
                const menu = box(getComputedStyle(document.querySelector('.navbar-toggler')).display === 'none'
                    ? '.navbar-nav' : '.navbar-toggler');
                const bulbs = [...document.querySelectorAll('.winter-bulb')];
                const lamps = bulbs.map(bulb => bulb.querySelector('.winter-glass').getBoundingClientRect());
                return {
                    inViewport: document.documentElement.scrollWidth <= innerWidth && button.right <= innerWidth,
                    sameRow: Math.abs(button.y + button.height / 2 - logo.y - logo.height / 2) < 2,
                    buttonClear: logo.right <= button.left && (menu.right <= button.left || menu.left >= button.right),
                    shapedLamps: lamps.length > 0 && lamps.every(lamp => lamp.height > lamp.width),
                    bulbsClear: bulbs.length > 0 && bulbs.every(bulb => bulb.getBoundingClientRect().bottom <= Math.min(button.top, logo.top, menu.top)),
                };
            });
            for (const [check, passed] of Object.entries(geometry)) assert.ok(passed, `${width}px: ${check}`);
        }

        const menu = page.locator('.navbar-toggler');
        await menu.click();
        await page.locator('#navbarNav.show').waitFor();
        await menu.click();
        await page.locator('#navbarNav').waitFor({ state: 'hidden' });
        await page.locator('.mobile-request').click();
        await page.locator('#callbackModal').waitFor();
        assert.equal(await page.locator('.winter-snow').isVisible(), false);
        await page.locator('#callbackModal').getByRole('button', { name: 'Закрыть' }).click();
        await page.locator('#callbackModal').waitFor({ state: 'hidden' });

        await page.evaluate(() => {
            Object.defineProperty(document, 'hidden', { configurable: true, value: true });
            document.dispatchEvent(new Event('visibilitychange'));
        });
        let frames = await page.evaluate(() => window.winterFrames);
        await page.waitForTimeout(200);
        assert.equal(await page.evaluate(() => window.winterFrames), frames, 'hidden page must stop drawing');
        await page.evaluate(() => {
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForFunction(count => window.winterFrames > count, frames);

        await page.emulateMedia({ reducedMotion: 'reduce' });
        assert.equal(await page.locator('.winter-snow').isVisible(), false);
        assert.equal(await page.locator('.winter-glass').first().evaluate(bulb => getComputedStyle(bulb).animationName), 'none');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.locator('.winter-snow').waitFor();

        for (const [name, viewport] of [
            ['desktop', { width: 1440, height: 1000 }],
            ['mobile', { width: 390, height: 844 }],
        ]) {
            await page.setViewportSize(viewport);
            await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
            await page.evaluate(() => document.fonts.ready);
            await page.waitForTimeout(550);
            if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `${name}-winter-on.png`) });

            await toggle.click();
            assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
            await page.locator('.winter-garland').waitFor({ state: 'hidden' });
            frames = await page.evaluate(() => window.winterFrames);
            await page.waitForTimeout(200);
            assert.equal(await page.evaluate(() => window.winterFrames), frames, 'disabled theme must stop drawing');
            if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `${name}-winter-off.png`) });

            await page.reload();
            assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
            await toggle.click();
            assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
        }

        for (const [date, active] of [
            [new Date('2026-11-30T12:00:00Z'), false],
            [lastDay, true],
            [new Date('2027-01-15T12:00:00Z'), false],
            [new Date('2027-12-01T12:00:00Z'), true],
        ]) {
            await page.clock.setFixedTime(date);
            await page.reload();
            assert.equal(await toggle.isVisible(), active, date.toISOString());
            assert.equal(await page.locator('.winter-garland').isVisible(), active, date.toISOString());
        }

        await page.route(base, async route => {
            const response = await route.fetch();
            await route.fulfill({ response, body: (await response.text()).replace('data-winter-enabled="true"', 'data-winter-enabled="false"') });
        });
        await page.reload();
        assert.equal(await page.locator('.winter-toggle').count(), 0);
        assert.deepEqual(errors, []);
        console.log('Winter theme: 8 viewport widths, menu, modal layering, reload, seasonal boundaries, owner override, reduced motion and stopped animation.');
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
