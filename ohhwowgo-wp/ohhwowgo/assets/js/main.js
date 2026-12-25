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

	// Helper: click-and-drag horizontal scroll for any strip/slider track.
	function attachDragScroll(track, opts) {
		opts = opts || {};
		var dragging = false;
		var pointerDown = false;
		var startX = 0;
		var startScroll = 0;
		var moved = false;
		var suppressClickUntil = 0;
		var longPressTimer = 0;

		track.classList.add('is-draggable');

		track.addEventListener('dragstart', function (event) {
			event.preventDefault();
		});

		track.addEventListener('click', function (event) {
			if (Date.now() < suppressClickUntil) {
				event.preventDefault();
				event.stopPropagation();
			}
		}, true);

		track.addEventListener('pointerdown', function (event) {
			if (event.button && event.button !== 0) {
				return;
			}
			// Do not hijack clicks on the floating pull arrows themselves.
			if (event.target.closest('.owg-drag-arrow')) {
				return;
			}
			pointerDown = true;
			dragging = false;
			moved = false;
			startX = event.clientX;
			startScroll = track.scrollLeft;

			if (typeof opts.onPressStart === 'function') {
				opts.onPressStart();
			}

			window.clearTimeout(longPressTimer);
			longPressTimer = window.setTimeout(function () {
				if (pointerDown && typeof opts.onLongPress === 'function') {
					opts.onLongPress();
				}
			}, 260);
		});

		window.addEventListener('pointermove', function (event) {
			if (!pointerDown) {
				return;
			}
			var dx = event.clientX - startX;
			if (!dragging && Math.abs(dx) > 6) {
				dragging = true;
				moved = true;
				track.classList.add('is-dragging');
				if (typeof opts.onDragStart === 'function') {
					opts.onDragStart();
				}
			}
			if (dragging) {
				track.scrollLeft = startScroll - dx;
			}
		});

		function endPointer() {
			if (!pointerDown) {
				return;
			}
			pointerDown = false;
			window.clearTimeout(longPressTimer);
			if (dragging || moved) {
				suppressClickUntil = Date.now() + 260;
			}
			dragging = false;
			track.classList.remove('is-dragging');
			if (typeof opts.onPressEnd === 'function') {
				opts.onPressEnd(moved);
			}
		}

		window.addEventListener('pointerup', endPointer);
		window.addEventListener('pointercancel', endPointer);
	}

	// Horizontal listing sliders:
	// - "Latest listings" gently auto-scrolls right-to-left (data-auto-scroll="slow").
	// - Every slider can be clicked and dragged left/right.
	// - Long-press (or pulling) shows dynamic left/right arrows to confirm pull mode.
	var sliders = document.querySelectorAll('[data-slider]');
	Array.prototype.forEach.call(sliders, function (slider) {
		var track = slider.querySelector('.ad-slider-track');
		if (!track) {
			return;
		}

		var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		var behavior = reduceMotion ? 'auto' : 'smooth';

		// Inject dynamic floating arrows (hidden at rest, shown on long-press / pull).
		var prev = slider.querySelector('.owg-drag-arrow.is-prev');
		var next = slider.querySelector('.owg-drag-arrow.is-next');
		if (!prev) {
			prev = document.createElement('button');
			prev.type = 'button';
			prev.className = 'owg-drag-arrow is-prev';
			prev.setAttribute('aria-label', 'Scroll left');
			prev.textContent = '←';
			slider.appendChild(prev);
		}
		if (!next) {
			next = document.createElement('button');
			next.type = 'button';
			next.className = 'owg-drag-arrow is-next';
			next.setAttribute('aria-label', 'Scroll right');
			next.textContent = '→';
			slider.appendChild(next);
		}

		var hideArrowsTimer = 0;
		function updateArrowState() {
			var maxScroll = track.scrollWidth - track.clientWidth;
			var canScroll = maxScroll > 2;
			prev.disabled = !canScroll || track.scrollLeft <= 2;
			next.disabled = !canScroll || track.scrollLeft >= maxScroll - 2;
			slider.classList.toggle('can-scroll', canScroll);
		}
		function showPullArrows() {
			window.clearTimeout(hideArrowsTimer);
			updateArrowState();
			if (slider.classList.contains('can-scroll')) {
				slider.classList.add('is-pull-active');
			}
		}
		function scheduleHideArrows(delayMs) {
			window.clearTimeout(hideArrowsTimer);
			hideArrowsTimer = window.setTimeout(function () {
				slider.classList.remove('is-pull-active');
			}, delayMs || 1800);
		}

		function cardStep() {
			var card = track.querySelector('.ad-slide');
			if (!card) {
				return Math.max(240, track.clientWidth * 0.75);
			}
			var styles = window.getComputedStyle(track);
			var gap = parseFloat(styles.columnGap || styles.gap || '0') || 0;
			var cardWidth = card.getBoundingClientRect().width;
			if (!cardWidth) {
				return Math.max(240, track.clientWidth * 0.75);
			}
			var visible = Math.max(1, Math.floor(track.clientWidth / (cardWidth + gap)));
			return (cardWidth + gap) * Math.max(1, visible > 2 ? 2 : 1);
		}

		function singleCardStep() {
			var card = track.querySelector('.ad-slide');
			if (!card) {
				return Math.max(220, Math.round(track.clientWidth * 0.5));
			}
			var styles = window.getComputedStyle(track);
			var gap = parseFloat(styles.columnGap || styles.gap || '0') || 0;
			var cardWidth = card.getBoundingClientRect().width;
			if (!cardWidth) {
				return Math.max(220, Math.round(track.clientWidth * 0.5));
			}
			return Math.round(cardWidth + gap);
		}

		var autoSlow = slider.getAttribute('data-auto-scroll') === 'slow';
		var pausedUntil = 0;
		var hovering = false;
		var touching = false;
		var pulling = false;

		if (autoSlow) {
			track.style.scrollSnapType = 'none';
			track.scrollLeft = 0;

			// Advance one card right-to-left roughly every 3 seconds (immune to
			// subpixel scrollLeft rounding bugs in desktop browsers).
			window.setInterval(function () {
				if (document.hidden || hovering || touching || pulling || performance.now() < pausedUntil) {
					return;
				}
				var maxScroll = track.scrollWidth - track.clientWidth;
				if (maxScroll <= 2) {
					return;
				}
				if (track.scrollLeft >= maxScroll - 4) {
					track.scrollTo({ left: 0, behavior: behavior });
				} else {
					var step = singleCardStep();
					var nextLeft = Math.min(maxScroll, track.scrollLeft + step);
					track.scrollTo({ left: nextLeft, behavior: behavior });
				}
			}, 3000);

			slider.addEventListener('mouseenter', function () { hovering = true; });
			slider.addEventListener('mouseleave', function () { hovering = false; });
			slider.addEventListener('focusin', function () { hovering = true; });
			slider.addEventListener('focusout', function () { hovering = false; });
		}

		track.addEventListener('scroll', updateArrowState, { passive: true });
		window.addEventListener('resize', updateArrowState);
		updateArrowState();

		attachDragScroll(track, {
			onPressStart: function () {
				touching = true;
				track.style.scrollSnapType = 'none';
			},
			onLongPress: function () {
				pulling = true;
				showPullArrows();
			},
			onDragStart: function () {
				pulling = true;
				showPullArrows();
			},
			onPressEnd: function (didMove) {
				touching = false;
				pulling = false;
				if (!autoSlow) {
					track.style.scrollSnapType = '';
				}
				if (didMove) {
					pausedUntil = performance.now() + 2800;
					scheduleHideArrows(1800);
				} else if (slider.classList.contains('is-pull-active')) {
					pausedUntil = performance.now() + 2200;
					scheduleHideArrows(2000);
				}
			}
		});

		prev.addEventListener('click', function (event) {
			event.stopPropagation();
			pausedUntil = performance.now() + 3000;
			showPullArrows();
			track.scrollBy({ left: -cardStep(), behavior: behavior });
			scheduleHideArrows(2200);
		});
		next.addEventListener('click', function (event) {
			event.stopPropagation();
			pausedUntil = performance.now() + 3000;
			showPullArrows();
			track.scrollBy({ left: cardStep(), behavior: behavior });
			scheduleHideArrows(2200);
		});
	});

	// Also allow click-and-drag scrolling on the quick category pills bar.
	var pillsBar = document.querySelector('.cat-pills-bar');
	if (pillsBar) {
		attachDragScroll(pillsBar);
	}

	// Top-bar category dropdown navigation.
	var catNav = document.querySelector('[data-category-nav]');
	if (catNav) {
		catNav.addEventListener('change', function () {
			if (catNav.value) {
				window.location.assign(catNav.value);
			}
		});
	}

	// Single-listing photo gallery: dynamic left/right arrows, thumbnails, swipe & keyboard.
	var galleries = document.querySelectorAll('[data-gallery]');
	Array.prototype.forEach.call(galleries, function (gallery) {
		var mainImg = gallery.querySelector('[data-gallery-main]');
		var thumbs = Array.prototype.slice.call(gallery.querySelectorAll('[data-gallery-thumb]'));
		var prevBtn = gallery.querySelector('[data-gallery-prev]');
		var nextBtn = gallery.querySelector('[data-gallery-next]');
		var counter = gallery.querySelector('[data-gallery-counter]');
		if (!mainImg || thumbs.length < 2) {
			return;
		}
		var index = 0;

		function showSlide(nextIdx) {
			index = (nextIdx + thumbs.length) % thumbs.length;
			var thumb = thumbs[index];
			var src = thumb.getAttribute('data-src') || thumb.getAttribute('href') || '';
			var alt = thumb.getAttribute('data-alt') || mainImg.alt || '';
			if (src) {
				mainImg.removeAttribute('srcset');
				mainImg.removeAttribute('sizes');
				mainImg.src = src;
			}
			mainImg.alt = alt;
			thumbs.forEach(function (el, i) {
				el.classList.toggle('is-active', i === index);
			});
			if (counter) {
				counter.textContent = (index + 1) + ' / ' + thumbs.length;
			}
		}

		if (prevBtn) {
			prevBtn.addEventListener('click', function (e) {
				e.preventDefault();
				e.stopPropagation();
				showSlide(index - 1);
			});
		}
		if (nextBtn) {
			nextBtn.addEventListener('click', function (e) {
				e.preventDefault();
				e.stopPropagation();
				showSlide(index + 1);
			});
		}
		thumbs.forEach(function (thumb, i) {
			thumb.addEventListener('click', function (e) {
				e.preventDefault();
				showSlide(i);
			});
		});

		// Touch swipe support on the main image stage.
		var stage = gallery.querySelector('.gallery-stage') || mainImg;
		var touchX = 0;
		stage.addEventListener('touchstart', function (e) {
			if (e.touches && e.touches.length === 1) {
				touchX = e.touches[0].clientX;
			}
		}, { passive: true });
		stage.addEventListener('touchend', function (e) {
			if (!touchX || !e.changedTouches || !e.changedTouches.length) {
				return;
			}
			var dx = e.changedTouches[0].clientX - touchX;
			touchX = 0;
			if (Math.abs(dx) > 40) {
				showSlide(dx < 0 ? index + 1 : index - 1);
			}
		}, { passive: true });

		// Left/right arrow key support when focused inside the gallery or viewing the listing.
		gallery.setAttribute('tabindex', '0');
		gallery.addEventListener('keydown', function (e) {
			if (e.key === 'ArrowLeft') {
				e.preventDefault();
				showSlide(index - 1);
			} else if (e.key === 'ArrowRight') {
				e.preventDefault();
				showSlide(index + 1);
			}
		});
	});
})();
