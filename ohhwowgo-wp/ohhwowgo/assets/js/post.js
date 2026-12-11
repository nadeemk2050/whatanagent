// Posting page: market → city options, photo count check, AI draft.
(function () {
	'use strict';

	var marketSelect = document.getElementById('owg-market');
	var citySelect = document.getElementById('owg-city');
	var photoInput = document.getElementById('owg-photos');
	var photoPreview = document.getElementById('owg-photo-preview');
	var aiButton = document.getElementById('owg-ai');
	var aiStatus = document.getElementById('owg-ai-status');
	var aiDraft = document.getElementById('owg-ai-draft');
	var aiHeading = document.getElementById('owg-ai-heading');
	var aiPreview = document.getElementById('owg-ai-preview');
	var aiUse = document.getElementById('owg-ai-use');
	var aiDismiss = document.getElementById('owg-ai-dismiss');

	if (!marketSelect || !citySelect || typeof window.OWG === 'undefined') {
		return;
	}

	var markets = window.OWG.markets || {};
	var strings = window.OWG.i18n || {};
	var draft = null;

	function setCityOptions() {
		var market = marketSelect.value;
		var wanted = citySelect.getAttribute('data-selected') || citySelect.value;
		var cities = (markets[market] && markets[market].cities) || {};
		var current = market === marketSelect.value ? wanted : '';

		while (citySelect.firstChild) {
			citySelect.removeChild(citySelect.firstChild);
		}
		var placeholder = document.createElement('option');
		placeholder.value = '';
		placeholder.textContent = market ? 'Choose a city' : 'Choose a market first';
		citySelect.appendChild(placeholder);

		Object.keys(cities).forEach(function (slug) {
			var option = document.createElement('option');
			option.value = slug;
			option.textContent = cities[slug];
			if (slug === current) {
				option.selected = true;
			}
			citySelect.appendChild(option);
		});

		citySelect.disabled = !market;
	}

	marketSelect.addEventListener('change', function () {
		citySelect.setAttribute('data-selected', '');
		setCityOptions();
	});
	setCityOptions();

	if (photoInput) {
		photoInput.addEventListener('change', function () {
			var files = Array.prototype.slice.call(photoInput.files || []);
			var error = '';
			if (files.length > 4) {
				error = strings.photoMax || 'Up to 4 photos.';
				photoInput.value = '';
				files = [];
			} else {
				files.forEach(function (file) {
					if (file.size > 6 * 1024 * 1024) {
						error = strings.photoBig || 'Each photo must be under 6 MB.';
					}
				});
				if (error) {
					photoInput.value = '';
					files = [];
				}
			}
			renderPhotoPreview(files);
			if (photoPreview) {
				var existing = document.getElementById('owg-photo-error');
				if (existing) {
					existing.remove();
				}
				if (error) {
					var note = document.createElement('p');
					note.id = 'owg-photo-error';
					note.className = 'notice error';
					note.textContent = error;
					photoPreview.parentNode.insertBefore(note, photoPreview);
				}
			}
		});
	}

	function renderPhotoPreview(files) {
		if (!photoPreview) {
			return;
		}
		while (photoPreview.firstChild) {
			photoPreview.removeChild(photoPreview.firstChild);
		}
		files.slice(0, 4).forEach(function (file) {
			var image = document.createElement('img');
			image.alt = file.name;
			image.src = URL.createObjectURL(file);
			image.onload = function () {
				URL.revokeObjectURL(image.src);
			};
			photoPreview.appendChild(image);
		});
	}

	function formValue(id) {
		var el = document.getElementById(id);
		return el ? el.value : '';
	}

	function setStatus(message) {
		if (aiStatus) {
			aiStatus.textContent = message || '';
		}
	}

	if (aiButton && aiDraft && aiPreview) {
		aiButton.addEventListener('click', function () {
			if (aiButton.disabled) {
				return;
			}
			aiButton.disabled = true;
			setStatus(strings.aiBusy || 'Writing your draft…');

			var body = new URLSearchParams();
			body.set('action', 'owg_ai_draft');
			body.set('nonce', window.OWG.aiNonce || '');
			body.set('market', formValue('owg-market'));
			body.set('category', formValue('owg-category'));
			body.set('type', formValue('owg-type'));
			body.set('title', formValue('owg-title'));
			body.set('notes', formValue('owg-description'));
			body.set('price', formValue('owg-price'));
			body.set('city', formValue('owg-city'));
			body.set('condition', formValue('owg-condition'));

			fetch(window.OWG.ajaxUrl, {
				method: 'POST',
				credentials: 'same-origin',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
				body: body.toString()
			})
				.then(function (response) {
					return response.json().catch(function () {
						return { success: false, data: { message: strings.aiError } };
					});
				})
				.then(function (data) {
					if (!data || !data.success || !data.data) {
						setStatus((data && data.data && data.data.message) || strings.aiError || '');
						return;
					}
					draft = data.data;
					aiHeading.textContent =
						draft.source === 'template'
							? strings.aiTemplate || 'Starter draft'
							: '✨ Draft ready — edit anything before posting';
					while (aiPreview.firstChild) {
						aiPreview.removeChild(aiPreview.firstChild);
					}
					var title = document.createElement('p');
					title.className = 'ai-preview-title';
					title.textContent = draft.title;
					var description = document.createElement('p');
					description.className = 'ai-preview-text';
					description.textContent = draft.description;
					aiPreview.appendChild(title);
					aiPreview.appendChild(description);
					aiDraft.hidden = false;
					setStatus(strings.aiDone || 'Draft ready.');
				})
				.catch(function () {
					setStatus(strings.aiError || 'The optimiser is busy.');
				})
				.finally(function () {
					aiButton.disabled = false;
				});
		});

		aiUse.addEventListener('click', function () {
			if (!draft) {
				return;
			}
			var title = document.getElementById('owg-title');
			var description = document.getElementById('owg-description');
			if (title) {
				title.value = draft.title;
			}
			if (description) {
				description.value = draft.description;
			}
			aiDraft.hidden = true;
			setStatus('');
			if (title) {
				title.focus();
			}
		});

		aiDismiss.addEventListener('click', function () {
			aiDraft.hidden = true;
			draft = null;
			setStatus('');
		});
	}
})();
