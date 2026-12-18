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

		prev.addEventListener('click', function () {
			track.scrollBy({ left: -pageStep(), behavior: behavior });
		});
		next.addEventListener('click', function () {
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
