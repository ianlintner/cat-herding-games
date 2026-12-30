// Hub adapter for the Gnome Rangers export, loaded before its start script.
//
// The engine's loader never settles when the WASM request fails: it leaves the
// loading screen up and an unhandled rejection behind. The export is vendored
// byte for byte, so the failure is caught here, on the request itself.
(function () {
	'use strict';
	const ATTEMPTS = 4; // the engine's own count, a second apart
	const nextFetch = window.fetch.bind(window);

	// The start script holds on to the loading screen's elements and keeps
	// painting download progress on them. Swapping in a copy leaves it painting
	// the detached originals, so the error stays.
	function showError(reason) {
		const old = document.getElementById('loading');
		const screen = old.cloneNode(true);
		screen.hidden = false;
		screen.querySelector('#note').textContent = 'The forest could not be loaded: ' + reason;
		// Hidden, not removed: the start script looks the bar up on every frame.
		screen.querySelector('#bar').hidden = true;
		const retry = screen.querySelector('#retry');
		retry.hidden = false;
		retry.addEventListener('click', () => window.location.reload());
		old.replaceWith(screen);
		console.warn('index.wasm: ' + reason);
	}

	async function engine(input, init) {
		for (let attempt = 1; ; attempt += 1) {
			let reason;
			try {
				const response = await nextFetch(input, init);
				if (response.ok) {
					return response;
				}
				reason = 'HTTP ' + response.status;
				// A timeout or rate limit can clear; don't retry missing or forbidden files.
				if (response.status < 500 && response.status !== 408 && response.status !== 429) {
					attempt = ATTEMPTS;
				}
			} catch (error) {
				reason = error.message || String(error);
			}
			if (attempt >= ATTEMPTS) {
				showError(reason);
				// Never settles: the loader has no handler for a failure.
				return new Promise(() => {});
			}
			await new Promise((done) => setTimeout(done, 1000));
		}
	}

	window.fetch = function (input, init) {
		const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
		return /\/index\.wasm(\.gz)?$/.test(url.pathname) ? engine(input, init) : nextFetch(input, init);
	};
}());
