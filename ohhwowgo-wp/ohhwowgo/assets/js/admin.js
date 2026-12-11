// Listing meta box: pick and remove the extra photos.
(function () {
	'use strict';

	var addButton = document.getElementById('owg-add-gallery');
	var input = document.getElementById('owg-gallery-ids');
	var preview = document.getElementById('owg-gallery-preview');

	if (!addButton || !input || !preview || !window.wp || !window.wp.media) {
		return;
	}

	var frame = null;

	function ids() {
		return (input.value || '')
			.split(',')
			.map(function (id) {
				return id.trim();
			})
			.filter(Boolean);
	}

	function writeIds(list) {
		input.value = list.slice(0, 3).join(',');
	}

	function addPreview(id, url) {
		var wrap = document.createElement('span');
		wrap.className = 'owg-gallery-item';
		wrap.setAttribute('data-id', String(id));
		wrap.style.cssText = 'position:relative;display:inline-block;';

		var image = document.createElement('img');
		image.src = url;
		image.alt = '';
		image.style.cssText = 'border-radius:6px;display:block;width:100px;height:auto;';

		var remove = document.createElement('button');
		remove.type = 'button';
		remove.className = 'button-link owg-remove-photo';
		remove.setAttribute('aria-label', 'Remove photo');
		remove.textContent = '×';
		remove.style.cssText =
			'position:absolute;top:-7px;right:-7px;background:#fff;border:1px solid #ccd0d4;border-radius:50%;width:22px;height:22px;line-height:1;cursor:pointer;';

		wrap.appendChild(image);
		wrap.appendChild(remove);
		preview.appendChild(wrap);
	}

	addButton.addEventListener('click', function (event) {
		event.preventDefault();

		if (!frame) {
			frame = window.wp.media({
				title: 'More photos',
				button: { text: 'Use photos' },
				library: { type: 'image' },
				multiple: 'add'
			});

			frame.on('select', function () {
				var selection = frame.state().get('selection');
				var current = ids();
				selection.each(function (attachment) {
					var id = String(attachment.id);
					if (current.indexOf(id) !== -1 || current.length >= 3) {
						return;
					}
					var sizes = attachment.get('sizes') || {};
					var url = sizes.thumbnail ? sizes.thumbnail.url : attachment.get('url');
					if (!url) {
						return;
					}
					current.push(id);
					addPreview(id, url);
				});
				writeIds(current);
			});
		}

		frame.open();
	});

	preview.addEventListener('click', function (event) {
		var button = event.target.closest('.owg-remove-photo');
		if (!button) {
			return;
		}
		var item = button.closest('.owg-gallery-item');
		if (!item) {
			return;
		}
		var id = item.getAttribute('data-id');
		writeIds(
			ids().filter(function (existing) {
				return existing !== id;
			})
		);
		item.remove();
	});
})();
