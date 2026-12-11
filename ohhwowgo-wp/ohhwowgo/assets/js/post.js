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

	var MAX_PHOTOS = 4;
	var MAX_PHOTO_BYTES = 60 * 1024;
	var photoFiles = [];
	var photoUid = 0;
	var cameraBtn = document.getElementById('owg-camera-btn');
	var galleryBtn = document.getElementById('owg-gallery-btn');
	var photoStatus = document.getElementById('owg-photo-status');
	var photoCount = document.getElementById('owg-photo-count');
	var dropZone = document.getElementById('owg-drop');

	function formatBytes(bytes) {
		if (!bytes) {
			return '0 KB';
		}
		return Math.round(bytes / 1024) + ' KB';
	}

	function setPhotoStatus(message, kind) {
		if (!photoStatus) {
			return;
		}
		photoStatus.textContent = message || '';
		photoStatus.className = 'owg-up-status' + (kind ? ' ' + kind : '');
	}

	function syncPhotoInput() {
		if (!photoInput) {
			return;
		}
		var ready = photoFiles.filter(function (item) {
			return item.status === 'ready' && item.file;
		});
		try {
			var transfer = new DataTransfer();
			ready.forEach(function (item) {
				transfer.items.add(item.file);
			});
			photoInput.setAttribute('multiple', '');
			photoInput.files = transfer.files;
		} catch (e) {
			/* Older browser: keep whatever the native input already holds. */
		}
	}

	function updatePhotoStatus() {
		var ready = photoFiles.filter(function (item) { return item.status === 'ready'; });
		var pending = photoFiles.filter(function (item) { return item.status === 'optimizing'; });
		var failed = photoFiles.filter(function (item) { return item.status === 'error'; });
		if (photoCount) {
			photoCount.textContent = photoFiles.length + ' / ' + MAX_PHOTOS;
		}
		if (pending.length) {
			setPhotoStatus('Optimising ' + pending.length + ' photo' + (pending.length > 1 ? 's' : '') + '…');
			return;
		}
		if (failed.length) {
			setPhotoStatus(failed.length + ' photo' + (failed.length > 1 ? 's' : '') + ' could not be optimised. Remove and try another.', 'error');
			return;
		}
		if (ready.length) {
			var total = ready.reduce(function (sum, item) { return sum + item.file.size; }, 0);
			setPhotoStatus(ready.length + ' photo' + (ready.length > 1 ? 's' : '') + ' ready · ' + formatBytes(total) + ' total', 'ok');
			return;
		}
		setPhotoStatus('');
	}

	function renderPhotoPreview() {
		if (!photoPreview) {
			return;
		}
		photoPreview.innerHTML = '';
		photoFiles.forEach(function (item, index) {
			var card = document.createElement('div');
			card.className = 'owg-up-card' + (index === 0 ? ' cover' : '') + (item.status === 'error' ? ' failed' : '');

			var image = document.createElement('img');
			image.alt = 'Photo ' + (index + 1);
			image.src = item.url;
			card.appendChild(image);

			var meta = document.createElement('div');
			meta.className = 'owg-up-meta';
			var size = document.createElement('span');
			size.textContent = item.status === 'optimizing' ? 'Optimising…' : item.status === 'error' ? 'Failed' : formatBytes(item.file.size);
			meta.appendChild(size);
			if (index === 0 && item.status === 'ready') {
				var badge = document.createElement('span');
				badge.className = 'owg-up-badge';
				badge.textContent = 'Cover';
				meta.appendChild(badge);
			}
			card.appendChild(meta);

			if (index > 0) {
				var cover = document.createElement('button');
				cover.type = 'button';
				cover.className = 'owg-up-mini';
				cover.textContent = 'Make cover';
				cover.addEventListener('click', function () { makeCover(item.id); });
				card.appendChild(cover);
			}

			var remove = document.createElement('button');
			remove.type = 'button';
			remove.className = 'owg-up-remove';
			remove.setAttribute('aria-label', 'Remove photo');
			remove.textContent = '✕';
			remove.addEventListener('click', function () { removePhoto(item.id); });
			card.appendChild(remove);

			photoPreview.appendChild(card);
		});
	}

	function removePhoto(id) {
		photoFiles = photoFiles.filter(function (item) {
			if (item.id === id) {
				URL.revokeObjectURL(item.url);
				return false;
			}
			return true;
		});
		renderPhotoPreview();
		syncPhotoInput();
		updatePhotoStatus();
	}

	function makeCover(id) {
		var index = photoFiles.findIndex(function (item) { return item.id === id; });
		if (index > 0) {
			var picked = photoFiles.splice(index, 1)[0];
			photoFiles.unshift(picked);
			renderPhotoPreview();
			syncPhotoInput();
		}
	}

	function addPhotoFiles(list) {
		var incoming = Array.prototype.slice.call(list || []).filter(function (file) {
			return file && /^image\//.test(file.type || '');
		});
		if (!incoming.length) {
			setPhotoStatus('Please choose an image file.', 'error');
			return;
		}
		var room = MAX_PHOTOS - photoFiles.length;
		if (room <= 0) {
			setPhotoStatus('You already have 4 photos.', 'error');
			return;
		}
		if (incoming.length > room) {
			incoming = incoming.slice(0, room);
			setPhotoStatus('Only 4 photos can be added.', 'error');
		}

		incoming.forEach(function (file) {
			var item = { id: ++photoUid, file: null, url: URL.createObjectURL(file), status: 'optimizing' };
			photoFiles.push(item);
			renderPhotoPreview();

			optimizePhoto(file).then(function (optimized) {
				URL.revokeObjectURL(item.url);
				item.file = optimized;
				item.url = URL.createObjectURL(optimized);
				item.status = 'ready';
				renderPhotoPreview();
				syncPhotoInput();
				updatePhotoStatus();
			}).catch(function (error) {
				item.status = 'error';
				renderPhotoPreview();
				updatePhotoStatus();
				if (error && error.message) {
					setPhotoStatus(error.message, 'error');
				}
			});
		});
		updatePhotoStatus();
	}

	function canvasToBlob(canvas, type, quality) {
		return new Promise(function (resolve) {
			if (!canvas.toBlob) {
				resolve(null);
				return;
			}
			canvas.toBlob(function (blob) { resolve(blob); }, type, quality);
		});
	}

	function loadViaElement(file) {
		return new Promise(function (resolve, reject) {
			var image = new Image();
			var url = URL.createObjectURL(file);
			image.onload = function () { URL.revokeObjectURL(url); resolve(image); };
			image.onerror = function () { URL.revokeObjectURL(url); reject(new Error('That file is not a readable image.')); };
			image.src = url;
		});
	}

	function loadImageFile(file) {
		if (window.createImageBitmap) {
			return window.createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () {
				return loadViaElement(file);
			});
		}
		return loadViaElement(file);
	}

	function photoFileFrom(original, blob) {
		var ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
		var base = (original.name || 'photo').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40) || 'photo';
		return new File([blob], base + '.' + ext, { type: blob.type, lastModified: Date.now() });
	}

	async function optimizePhoto(file) {
		var source = await loadImageFile(file);
		var width = source.width || source.naturalWidth;
		var height = source.height || source.naturalHeight;
		var maxDimension = 1600;
		var qualities = [0.82, 0.76, 0.7, 0.65, 0.6, 0.55, 0.5, 0.46];
		var best = null;
		var canvas = null;

		for (var round = 0; round < 8; round++) {
			var scale = Math.min(1, maxDimension / Math.max(width, height));
			var targetWidth = Math.max(1, Math.round(width * scale));
			var targetHeight = Math.max(1, Math.round(height * scale));
			canvas = document.createElement('canvas');
			canvas.width = targetWidth;
			canvas.height = targetHeight;
			var context = canvas.getContext('2d');
			context.imageSmoothingEnabled = true;
			context.imageSmoothingQuality = 'high';
			context.drawImage(source, 0, 0, targetWidth, targetHeight);

			for (var i = 0; i < qualities.length; i++) {
				var blob = await canvasToBlob(canvas, 'image/webp', qualities[i]);
				if (!blob || blob.size > MAX_PHOTO_BYTES) {
					var jpeg = await canvasToBlob(canvas, 'image/jpeg', qualities[i]);
					if (jpeg && (!blob || jpeg.size < blob.size)) {
						blob = jpeg;
					}
				}
				if (blob && (!best || blob.size < best.size)) {
					best = blob;
				}
				if (blob && blob.size <= MAX_PHOTO_BYTES) {
					if (source.close) { source.close(); }
					return photoFileFrom(file, blob);
				}
			}
			if (maxDimension <= 800) {
				break;
			}
			maxDimension = Math.round(maxDimension * 0.82);
		}

		if (canvas) {
			var tiny = await canvasToBlob(canvas, 'image/webp', 0.4);
			if (!tiny || tiny.size > MAX_PHOTO_BYTES) {
				var tinyJpeg = await canvasToBlob(canvas, 'image/jpeg', 0.4);
				if (tinyJpeg && (!tiny || tinyJpeg.size < tiny.size)) {
					tiny = tinyJpeg;
				}
			}
			if (tiny && (!best || tiny.size < best.size)) {
				best = tiny;
			}
		}
		if (source.close) { source.close(); }
		if (best && best.size <= MAX_PHOTO_BYTES) {
			return photoFileFrom(file, best);
		}
		throw new Error('Could not reduce this photo below 60 KB. Try a different photo.');
	}

	if (cameraBtn && photoInput) {
		cameraBtn.addEventListener('click', function () {
			photoInput.setAttribute('capture', 'environment');
			photoInput.removeAttribute('multiple');
			photoInput.click();
		});
	}

	if (galleryBtn && photoInput) {
		galleryBtn.addEventListener('click', function () {
			photoInput.removeAttribute('capture');
			photoInput.setAttribute('multiple', '');
			photoInput.click();
		});
	}

	if (photoInput) {
		photoInput.addEventListener('change', function () {
			var chosen = Array.prototype.slice.call(photoInput.files || []);
			photoInput.value = '';
			photoInput.removeAttribute('capture');
			photoInput.setAttribute('multiple', '');
			addPhotoFiles(chosen);
		});
	}

	if (dropZone) {
		['dragenter', 'dragover'].forEach(function (eventName) {
			dropZone.addEventListener(eventName, function (event) {
				event.preventDefault();
				dropZone.classList.add('over');
			});
		});
		['dragleave', 'drop'].forEach(function (eventName) {
			dropZone.addEventListener(eventName, function (event) {
				event.preventDefault();
				dropZone.classList.remove('over');
			});
		});
		dropZone.addEventListener('drop', function (event) {
			if (event.dataTransfer && event.dataTransfer.files) {
				addPhotoFiles(event.dataTransfer.files);
			}
		});
	}

	document.addEventListener('paste', function (event) {
		if (!dropZone || !document.body.contains(dropZone)) {
			return;
		}
		var items = event.clipboardData && event.clipboardData.items;
		if (!items) {
			return;
		}
		var picked = [];
		for (var i = 0; i < items.length; i++) {
			if ((items[i].type || '').indexOf('image/') === 0) {
				var file = items[i].getAsFile();
				if (file) {
					picked.push(file);
				}
			}
		}
		if (picked.length) {
			event.preventDefault();
			addPhotoFiles(picked);
		}
	});

	var postForm = photoInput ? photoInput.closest('form') : null;
	if (postForm) {
		postForm.addEventListener('submit', function (event) {
			var pending = photoFiles.some(function (item) { return item.status === 'optimizing'; });
			if (pending) {
				event.preventDefault();
				setPhotoStatus('Please wait — photos are still being optimised.', 'error');
				return;
			}
			var ready = photoFiles.filter(function (item) { return item.status === 'ready'; }).length;
			if (photoFiles.length && !ready) {
				event.preventDefault();
				setPhotoStatus('No photo could be optimised. Remove it and try another.', 'error');
				return;
			}
			syncPhotoInput();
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
