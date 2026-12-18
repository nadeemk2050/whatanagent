// OhhWowGo front end. No dependencies, no jQuery.
(function () {
	'use strict';
	document.documentElement.classList.add('js');

	// Cookie consent. GA4 is loaded with consent mode defaulting to denied, so
	// nothing is stored until the visitor accepts. The choice is remembered for
	// one year; clearing site data shows the banner again.
	var banner = document.getElementById('owg-cookie');
	if (banner) {
		var KEY = 'owg_consent';
		var stored = null;
		try {
			stored = window.localStorage.getItem(KEY);
		} catch (error) {
			stored = null;
		}

		if (!stored) {
			banner.hidden = false;
		}

		banner.addEventListener('click', function (event) {
			var button = event.target.closest('[data-consent]');
			if (!button) {
				return;
			}
			var choice = button.getAttribute('data-consent');
			try {
				window.localStorage.setItem(KEY, choice);
			} catch (error) {
				/* storage may be blocked; the banner still closes for this page */
			}
			if (choice === 'granted' && typeof window.gtag === 'function') {
				window.gtag('consent', 'update', {
					analytics_storage: 'granted'
				});
			}
			banner.hidden = true;
		});
	}

	// Horizontal latest-ads slider. Buttons advance one visible page; touch
	// devices can swipe the same track directly.
	var sliders = document.querySelectorAll('[data-slider]');
	Array.prototype.forEach.call(sliders, function (slider) {
		var track = slider.querySelector('.ad-slider-track');
		var prev = slider.querySelector('[data-slide-prev]');
		var next = slider.querySelector('[data-slide-next]');
		if (!track || !prev || !next) {
			return;
		}

		var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		var behavior = reduceMotion ? 'auto' : 'smooth';

		function pageStep() {
			var card = track.querySelector('.ad-slide');
			if (!card) {
				return track.clientWidth;
			}
			var styles = window.getComputedStyle(track);
			var gap = parseFloat(styles.columnGap || styles.gap || '0') || 0;
			var cardWidth = card.getBoundingClientRect().width;
			if (!cardWidth) {
				return track.clientWidth;
			}
			var visible = Math.max(1, Math.round(track.clientWidth / (cardWidth + gap)));
			return (cardWidth + gap) * visible;
		}

		var autoSlow = slider.getAttribute('data-auto-scroll') === 'slow' && !reduceMotion;
		var pausedUntil = 0;
		var hovering = false;
		var touching = false;

		if (autoSlow) {
			track.style.scrollSnapType = 'none';
			var maxInit = track.scrollWidth - track.clientWidth;
			if (maxInit > 4) {
				track.scrollLeft = maxInit;
			}
			var lastTs = 0;
			var speedPxPerSec = 22; // very slow left-to-right glide

			function tick(ts) {
				if (lastTs && !hovering && !touching && ts > pausedUntil) {
					var dt = Math.min(0.05, (ts - lastTs) / 1000);
					var maxScroll = track.scrollWidth - track.clientWidth;
					if (maxScroll > 4) {
						track.scrollLeft -= speedPxPerSec * dt;
						if (track.scrollLeft <= 1) {
							track.scrollLeft = maxScroll;
						}
					}
				}
				lastTs = ts;
				window.requestAnimationFrame(tick);
			}
			window.requestAnimationFrame(tick);

			slider.addEventListener('mouseenter', function () { hovering = true; });
			slider.addEventListener('mouseleave', function () { hovering = false; });
			slider.addEventListener('focusin', function () { hovering = true; });
			slider.addEventListener('focusout', function () { hovering = false; });
			track.addEventListener('touchstart', function () { touching = true; }, { passive: true });
			track.addEventListener('touchend', function () {
				touching = false;
				pausedUntil = performance.now() + 3000;
			}, { passive: true });
		}

		prev.addEventListener('click', function () {
			pausedUntil = performance.now() + 3500;
			track.scrollBy({ left: -pageStep(), behavior: behavior });
		});
		next.addEventListener('click', function () {
			pausedUntil = performance.now() + 3500;
			track.scrollBy({ left: pageStep(), behavior: behavior });
		});
	});

	// Top-bar category dropdown navigation.
	var catNav = document.querySelector('[data-category-nav]');
	if (catNav) {
		catNav.addEventListener('change', function () {
			if (catNav.value) {
				window.location.assign(catNav.value);
			}
		});
	}
})();
