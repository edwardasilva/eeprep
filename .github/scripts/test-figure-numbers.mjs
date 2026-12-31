// Checks every built page in Chromium and confirms every .eep-fignum and
// .home-cover-fignum renders real DOM text matching "Figure N" in strictly
// increasing site-wide order that matches /sitemap/contents/.
// Run `npm run build` first.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';

/* global document */

const dist = path.resolve('dist');
if (!fs.existsSync(dist)) {
	console.error('dist/ is missing. Run npm run build first.');
	process.exit(1);
}

const port = await freePort();
const baseUrl = `http://localhost:${port}`;
const preview = spawn(
	process.execPath,
	[
		path.resolve('node_modules/astro/bin/astro.mjs'),
		'preview',
		'--port',
		String(port),
		'--ignore-lock',
	],
	{ stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' } },
);

try {
	await waitReady(baseUrl);
	const executablePath = fs.existsSync('/usr/bin/google-chrome')
		? '/usr/bin/google-chrome'
		: undefined;
	const browser = await chromium.launch({
		...(executablePath ? { executablePath } : {}),
		args: ['--no-sandbox', '--disable-gpu'],
	});
	const page = await browser.newPage({
		viewport: { width: 1280, height: 900 },
	});

	// 1. Read expected figure order and numbers from /sitemap/contents/.
	await page.goto(`${baseUrl}/sitemap/contents/`, { waitUntil: 'networkidle' });
	const expected = await page.evaluate(() => {
		const out = [];
		for (const item of document.querySelectorAll('li[data-kind="figure"]')) {
			const a = item.querySelector('a');
			const tag = item.querySelector('.tag, [data-tag]') ?? item;
			const match = /Figure\s+([1-9][0-9]*)/.exec(tag.textContent ?? '');
			if (a && match) {
				const url = new URL(a.href);
				out.push({
					path: url.pathname,
					hash: url.hash,
					label: `Figure ${match[1]}`,
					num: Number(match[1]),
				});
			}
		}
		return out;
	});

	if (expected.length === 0) {
		throw new Error('Found zero figures on /sitemap/contents/');
	}

	const byPage = new Map();
	for (const item of expected) {
		const list = byPage.get(item.path) ?? [];
		list.push(item);
		byPage.set(item.path, list);
	}

	const errors = [];

	// 2. Check the home page cover figure.
	await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
	const homeNums = await page.evaluate(() =>
		[...document.querySelectorAll('.home-cover-fignum')].map((el) =>
			el.innerText.trim(),
		),
	);
	if (homeNums.length !== 1 || homeNums[0] !== 'Figure 1') {
		errors.push(
			`/: expected .home-cover-fignum "Figure 1", got ${JSON.stringify(homeNums)}`,
		);
	}

	// 3. Check every page that has figures, in /sitemap/contents/ order.
	let prev = 0;
	for (const [pagePath, items] of byPage) {
		await page.goto(`${baseUrl}${pagePath}`, { waitUntil: 'networkidle' });
		const actual = await page.evaluate(() =>
			[...document.querySelectorAll('.eep-fignum')].map((el) => ({
				text: el.innerText.trim(),
				id: el.closest('figure')?.id ?? '',
			})),
		);
		if (actual.length !== items.length) {
			errors.push(
				`${pagePath}: expected ${items.length} .eep-fignum elements, got ${actual.length}`,
			);
			continue;
		}
		for (let i = 0; i < items.length; i++) {
			const got = actual[i];
			const exp = items[i];
			if (!/^Figure [1-9][0-9]*$/.test(got.text)) {
				errors.push(
					`${pagePath} #${got.id}: bad .eep-fignum text "${got.text}"`,
				);
			}
			if (got.text !== exp.label) {
				errors.push(
					`${pagePath} #${got.id}: expected "${exp.label}", got "${got.text}"`,
				);
			}
			const num = Number(got.text.replace('Figure ', ''));
			if (num !== prev + 1) {
				errors.push(
					`${pagePath} #${got.id}: expected Figure ${prev + 1}, got ${got.text}`,
				);
			}
			prev = num;
		}
	}

	await browser.close();
	if (errors.length) {
		for (const e of errors) console.error(e);
		process.exit(1);
	}
	console.log(
		`Verified ${expected.length} site-wide figures (Figure 1 to Figure ${prev}) plus home cover Figure 1.`,
	);
} finally {
	preview.kill('SIGTERM');
}

function freePort() {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.listen(0, () => {
			const addr = srv.address();
			srv.close(() =>
				resolve(typeof addr === 'object' && addr ? addr.port : 4330),
			);
		});
		srv.on('error', reject);
	});
}

async function waitReady(url) {
	for (let i = 0; i < 60; i++) {
		try {
			const r = await fetch(url);
			if (r.ok) return;
		} catch {
			// Preview server is still starting.
		}
		await new Promise((r) => setTimeout(r, 250));
	}
	throw new Error('Preview server did not start');
}
