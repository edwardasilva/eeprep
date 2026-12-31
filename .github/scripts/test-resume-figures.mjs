// Verifies that no pin or callout text inside ExamplePage or DraftFigure
// clips or overlaps its callout or figure border at 1280px and 390px in light
// and dark mode. Run `npm run build` first.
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
	{ stdio: 'ignore' },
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

	const errors = [];
	const cases = [
		{ url: '/advice/resume/', selector: 'figure.eep-example' },
		{ url: '/advice/resume/walkthrough/', selector: 'figure.eep-draft' },
	];

	for (const width of [1280, 390]) {
		for (const theme of ['light', 'dark']) {
			const ctx = await browser.newContext({
				viewport: { width, height: 900 },
				colorScheme: theme,
			});
			await ctx.addInitScript((t) => {
				localStorage.setItem('starlight-theme', t);
			}, theme);
			const page = await ctx.newPage();

			for (const c of cases) {
				await page.goto(baseUrl + c.url, { waitUntil: 'load' });
				await page.evaluate(() => document.fonts.ready);
				const found = await page.evaluate((selector) => {
					const problems = [];
					const fig = document.querySelector(selector);
					if (!fig) return [`Missing ${selector}`];
					const figId = fig.id || selector;
					const figRect = fig.getBoundingClientRect();

					// Every pin must stay inside the figure card.
					for (const pin of fig.querySelectorAll('.eep-pin')) {
						const r = pin.getBoundingClientRect();
						if (r.left < figRect.left - 0.5 || r.right > figRect.right + 0.5) {
							problems.push(
								`#${figId} pin ${pin.getAttribute('data-pin')} clips figure border (pin ${r.left.toFixed(1)}..${r.right.toFixed(1)}, fig ${figRect.left.toFixed(1)}..${figRect.right.toFixed(1)})`,
							);
						}
					}

					// Contact text inside callout 1 must not overflow its box.
					const contact = fig.querySelector('.eep-example-contact');
					const head = fig.querySelector('.eep-example-head');
					if (contact && head) {
						if (contact.scrollWidth > head.clientWidth + 0.5) {
							problems.push(
								`#${figId} .eep-example-contact overflows .eep-example-head (${contact.scrollWidth} > ${head.clientWidth})`,
							);
						}
					}

					// Inline callout 4 must not overlap the project title before it.
					const inlineMark = fig.querySelector('.eep-draft-mark-inline');
					if (inlineMark && inlineMark.previousElementSibling) {
						const prevRect =
							inlineMark.previousElementSibling.getBoundingClientRect();
						const markRect = inlineMark.getBoundingClientRect();
						const sameLine =
							Math.abs(prevRect.top - markRect.top) < prevRect.height;
						// Account for 2px outline-offset + 1px outline = 3px.
						if (sameLine && markRect.left - 3 < prevRect.right) {
							problems.push(
								`#${figId} .eep-draft-mark-inline outline overlaps title (prev right ${prevRect.right.toFixed(1)}, mark outline left ${(markRect.left - 3).toFixed(1)})`,
							);
						}
					}

					return problems;
				}, c.selector);

				for (const msg of found) {
					errors.push(`@${width}px ${theme}: ${msg}`);
				}
			}
			await ctx.close();
		}
	}

	await browser.close();
	if (errors.length) {
		for (const e of errors) console.error(e);
		process.exit(1);
	}
	console.log(
		'Resume figure callout bounding-box checks passed (1280px & 390px, light & dark).',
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
				resolve(typeof addr === 'object' && addr ? addr.port : 4332),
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
