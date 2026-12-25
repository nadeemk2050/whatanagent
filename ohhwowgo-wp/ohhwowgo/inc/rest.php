<?php
/**
 * Admin-only REST helpers used during launch.
 *
 * The demo import endpoint exists so the site can be seeded from the admin
 * dashboard or an authenticated REST call without WP-CLI. It requires
 * manage_options; the public status endpoint exposes only counts and versions.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

add_action( 'rest_api_init', 'owg_register_rest_routes' );

function owg_register_rest_routes(): void {
	register_rest_route(
		'owg/v1',
		'/demo-import',
		array(
			'methods'             => 'POST',
			'callback'            => 'owg_rest_demo_import',
			'permission_callback' => static function () {
				return current_user_can( 'manage_options' );
			},
			'args'                => array(
				'fresh'  => array(
					'type'    => 'boolean',
					'default' => false,
				),
				'remove' => array(
					'type'    => 'boolean',
					'default' => false,
				),
			),
		)
	);

	register_rest_route(
		'owg/v1',
		'/demo-sanitize',
		array(
			'methods'             => 'POST',
			'callback'            => 'owg_rest_demo_sanitize',
			'permission_callback' => static function () {
				return current_user_can( 'manage_options' );
			},
		)
	);

	register_rest_route(
		'owg/v1',
		'/seo-settings',
		array(
			array(
				'methods'             => 'GET',
				'callback'            => 'owg_rest_get_seo_settings',
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
			),
			array(
				'methods'             => 'POST',
				'callback'            => 'owg_rest_set_seo_settings',
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
			),
		)
	);

	register_rest_route(
		'owg/v1',
		'/indexnow-submit',
		array(
			'methods'             => 'POST',
			'callback'            => 'owg_rest_indexnow_submit',
			'permission_callback' => static function () {
				return current_user_can( 'manage_options' );
			},
		)
	);

	register_rest_route(
		'owg/v1',
		'/status',
		array(
			'methods'             => 'GET',
			'callback'            => 'owg_rest_status',
			'permission_callback' => '__return_true',
		)
	);

	// Public form schema: markets, cities, categories, types and options.
	// The Websites Workshop reads this so its manager form never drifts from
	// the front-end posting form.
	register_rest_route(
		'owg/v1',
		'/post-form',
		array(
			'methods'             => 'GET',
			'callback'            => 'owg_rest_post_form',
			'permission_callback' => '__return_true',
		)
	);

	// Manager-side posting. Authenticated with a WordPress application password
	// (the workshop account), so a manager can publish for a friend or client.
	register_rest_route(
		'owg/v1',
		'/admin-listing',
		array(
			'methods'             => 'POST',
			'callback'            => 'owg_rest_admin_listing',
			'permission_callback' => static function () {
				return current_user_can( 'edit_posts' );
			},
		)
	);

	register_rest_route(
		'owg/v1',
		'/admin-listings',
		array(
			'methods'             => 'GET',
			'callback'            => 'owg_rest_admin_listings',
			'permission_callback' => static function () {
				return current_user_can( 'edit_posts' );
			},
		)
	);

	register_rest_route(
		'owg/v1',
		'/admin-media',
		array(
			'methods'             => 'POST',
			'callback'            => 'owg_rest_admin_media',
			'permission_callback' => static function () {
				return current_user_can( 'upload_files' );
			},
		)
	);

	register_rest_route(
		'owg/v1',
		'/admin-listing/(?P<id>\d+)',
		array(
			'methods'             => 'POST',
			'callback'            => 'owg_rest_admin_listing_update',
			'permission_callback' => static function () {
				return current_user_can( 'edit_posts' );
			},
		)
	);

	register_rest_route(
		'owg/v1',
		'/admin-listing/(?P<id>\d+)/action',
		array(
			'methods'             => 'POST',
			'callback'            => 'owg_rest_admin_listing_action',
			'permission_callback' => static function () {
				return current_user_can( 'edit_posts' );
			},
		)
	);
}

/**
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response
 */
function owg_rest_demo_import( WP_REST_Request $request ): WP_REST_Response {
	$result = owg_import_demo_listings(
		array(
			'fresh'  => (bool) $request->get_param( 'fresh' ),
			'remove' => (bool) $request->get_param( 'remove' ),
		)
	);
	return new WP_REST_Response(
		array(
			'ok'     => true,
			'result' => $result,
		),
		200
	);
}

/**
 * Replace demo WhatsApp numbers with an invalid placeholder. Demo sellers are
 * fictional; a plausible number could belong to a real person.
 *
 * @return WP_REST_Response
 */
function owg_rest_demo_sanitize(): WP_REST_Response {
	$ids = get_posts(
		array(
			'post_type'      => 'listing',
			'post_status'    => 'any',
			'posts_per_page' => -1,
			'fields'         => 'ids',
			'meta_key'       => '_owg_demo_id',
		)
	);
	$updated = 0;
	foreach ( $ids as $post_id ) {
		$market = owg_listing_market( (int) $post_id );
		$number = 'oman' === $market ? '96800000000' : '971000000000';
		update_post_meta( (int) $post_id, '_owg_whatsapp', $number );
		$updated++;
	}

	// Keep the shipped demo file consistent, so a later --fresh import cannot
	// reintroduce plausible phone numbers.
	$json_updated = false;
	$file         = get_template_directory() . '/inc/data/demo-listings.json';
	if ( is_writable( $file ) ) {
		$data = json_decode( (string) file_get_contents( $file ), true );
		if ( is_array( $data ) && ! empty( $data['listings'] ) ) {
			foreach ( $data['listings'] as &$item ) {
				$item['seller']['whatsapp'] = 'oman' === ( $item['country'] ?? '' ) ? '96800000000' : '971000000000';
			}
			unset( $item );
			$json_updated = false !== file_put_contents( $file, wp_json_encode( $data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) . "\n" );
		}
	}

	return new WP_REST_Response( array( 'ok' => true, 'updated' => $updated, 'json_updated' => $json_updated ), 200 );
}

/**
 * Current verification, analytics and IndexNow settings.
 *
 * @return WP_REST_Response
 */
function owg_rest_get_seo_settings(): WP_REST_Response {
	$key = owg_indexnow_key();
	return new WP_REST_Response(
		array(
			'ok'               => true,
			'gsc_verify'       => owg_gsc_verify(),
			'bing_verify'      => owg_bing_verify(),
			'ga4_id'           => owg_ga4_id(),
			'indexnow_key'     => $key,
			'indexnow_key_url' => home_url( '/' . $key . '.txt' ),
			'sitemap'          => home_url( '/sitemap.xml' ),
			'robots'           => home_url( '/robots.txt' ),
		),
		200
	);
}

/**
 * Save owner-supplied verification and analytics values.
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error
 */
function owg_rest_set_seo_settings( WP_REST_Request $request ) {
	$fields = array(
		'gsc_verify'  => array( 'option' => 'owg_gsc_verify', 'pattern' => '/^[A-Za-z0-9_-]{10,200}$/', 'label' => 'Google Search Console verification token' ),
		'bing_verify' => array( 'option' => 'owg_bing_verify', 'pattern' => '/^[A-Za-z0-9]{8,64}$/', 'label' => 'Bing verification token' ),
		'ga4_id'      => array( 'option' => 'owg_ga4_id', 'pattern' => '/^G-[A-Z0-9]{4,20}$/', 'label' => 'GA4 measurement id (G-XXXXXXXXXX)' ),
	);

	foreach ( $fields as $param => $field ) {
		if ( ! $request->has_param( $param ) ) {
			continue;
		}
		$value = trim( (string) $request->get_param( $param ) );
		if ( 'ga4_id' === $param ) {
			$value = strtoupper( $value );
		}
		if ( '' === $value ) {
			delete_option( $field['option'] );
			continue;
		}
		if ( ! preg_match( $field['pattern'], $value ) ) {
			return new WP_Error( 'owg_seo_invalid', sprintf( 'That %s does not look valid.', $field['label'] ), array( 'status' => 400 ) );
		}
		update_option( $field['option'], $value, false );
	}

	if ( $request->has_param( 'indexnow_key' ) ) {
		$key = trim( (string) $request->get_param( 'indexnow_key' ) );
		if ( '' !== $key && ! preg_match( '/^[A-Za-z0-9-]{8,128}$/', $key ) ) {
			return new WP_Error( 'owg_seo_invalid', 'The IndexNow key must be 8–128 letters, numbers or hyphens.', array( 'status' => 400 ) );
		}
		if ( '' === $key ) {
			delete_option( 'owg_indexnow_key' );
		} else {
			update_option( 'owg_indexnow_key', $key, false );
		}
	}

	if ( $request->get_param( 'rotate_indexnow' ) ) {
		delete_option( 'owg_indexnow_key' );
		owg_indexnow_key();
	}

	return owg_rest_get_seo_settings();
}

/**
 * Submit the homepage, hubs and live listings to IndexNow.
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error
 */
function owg_rest_indexnow_submit( WP_REST_Request $request ) {
	$urls = $request->get_param( 'urls' );
	if ( ! is_array( $urls ) || ! $urls ) {
		$urls   = array( home_url( '/' ) );
		$urls[] = home_url( '/uae/' );
		$urls[] = home_url( '/oman/' );
		$query  = owg_query_listings( array( 'posts_per_page' => 200 ) );
		foreach ( $query->posts as $post ) {
			$urls[] = get_permalink( $post );
		}
	}
	$urls = array_values( array_filter( array_map( 'esc_url_raw', $urls ) ) );
	$key  = owg_indexnow_key();
	$host = wp_parse_url( home_url( '/' ), PHP_URL_HOST );
	if ( ! $key || ! $host ) {
		return new WP_Error( 'owg_indexnow', 'IndexNow is not configured.', array( 'status' => 500 ) );
	}

	$response = wp_remote_post(
		'https://api.indexnow.org/indexnow',
		array(
			'timeout'  => 10,
			'blocking' => true,
			'headers'  => array( 'Content-Type' => 'application/json; charset=utf-8' ),
			'body'     => wp_json_encode(
				array(
					'host'        => $host,
					'key'         => $key,
					'keyLocation' => home_url( '/' . $key . '.txt' ),
					'urlList'     => array_slice( $urls, 0, 10000 ),
				)
			),
		)
	);

	if ( is_wp_error( $response ) ) {
		return new WP_Error( 'owg_indexnow', 'IndexNow request failed: ' . $response->get_error_message(), array( 'status' => 502 ) );
	}

	return new WP_REST_Response(
		array(
			'ok'        => true,
			'status'    => (int) wp_remote_retrieve_response_code( $response ),
			'submitted' => count( $urls ),
			'body'      => wp_remote_retrieve_body( $response ),
		),
		200
	);
}

/**
 * Public form schema for the manager-side posting form.
 *
 * @return WP_REST_Response
 */
function owg_rest_post_form(): WP_REST_Response {
	$markets = array();
	foreach ( owg_markets() as $slug => $market ) {
		$cities = array();
		foreach ( $market['cities'] as $city_slug => $city_name ) {
			$cities[] = array(
				'slug' => (string) $city_slug,
				'name' => (string) $city_name,
			);
		}
		$markets[] = array(
			'slug'     => (string) $slug,
			'name'     => (string) $market['name'],
			'short'    => (string) $market['short'],
			'currency' => (string) $market['currency'],
			'dial'     => (string) $market['dial'],
			'cities'   => $cities,
		);
	}

	$categories = array();
	foreach ( owg_categories() as $slug => $category ) {
		$categories[] = array(
			'slug'  => (string) $slug,
			'name'  => (string) $category['name'],
			'icon'  => (string) ( $category['icon'] ?? '' ),
			'blurb' => (string) ( $category['blurb'] ?? '' ),
		);
	}

	$types = array();
	foreach ( owg_types() as $slug => $type ) {
		$types[] = array(
			'slug'  => (string) $slug,
			'label' => (string) $type['label'],
			'hint'  => (string) ( $type['hint'] ?? '' ),
		);
	}

	return new WP_REST_Response(
		array(
			'ok'          => true,
			'markets'     => $markets,
			'categories'  => $categories,
			'types'       => $types,
			'conditions'  => array(
				array( 'slug' => 'new', 'name' => 'New' ),
				array( 'slug' => 'used', 'name' => 'Used' ),
				array( 'slug' => 'refurbished', 'name' => 'Refurbished' ),
			),
			'price_units' => array(
				array( 'slug' => 'total', 'name' => 'Total price' ),
				array( 'slug' => 'month', 'name' => 'Per month' ),
				array( 'slug' => 'year', 'name' => 'Per year' ),
			),
			'max_photos'  => 4,
		),
		200
	);
}

/**
 * Human-readable validation error for the manager form.
 *
 * @param string $code Validation code.
 * @return string
 */
function owg_admin_listing_error( string $code ): string {
	$map = array(
		'title'       => 'Title must be between 6 and 100 characters.',
		'description' => 'Description must be between 20 and 5,000 characters.',
		'market'      => 'Choose UAE or Oman.',
		'category'    => 'Choose a category.',
		'type'        => 'Choose an ad type.',
		'city'        => 'Choose a city that belongs to the selected market.',
		'area'        => 'Area must be 60 characters or fewer.',
		'unit'        => 'Choose a valid price period.',
		'price'       => 'Enter a valid price.',
		'rent'        => 'A rental needs a price above zero.',
		'sell'        => 'A for-sale ad needs a price (use 0 for free).',
		'name'        => 'Seller name must be between 2 and 60 characters.',
		'whatsapp'    => 'WhatsApp number must have 10–15 digits including the country code.',
		'agree'       => 'The posting rules must be accepted.',
		'spam'        => 'Please submit again.',
	);
	return $map[ $code ] ?? ( 'Invalid listing: ' . $code );
}

/**
 * Create a listing on behalf of a manager. Accepts any WhatsApp number.
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error
 */
function owg_rest_admin_listing( WP_REST_Request $request ) {
	$data = array(
		'market'      => sanitize_key( (string) $request->get_param( 'market' ) ),
		'category'    => sanitize_key( (string) $request->get_param( 'category' ) ),
		'type'        => sanitize_key( (string) $request->get_param( 'type' ) ),
		'city'        => sanitize_key( (string) $request->get_param( 'city' ) ),
		'title'       => sanitize_text_field( (string) $request->get_param( 'title' ) ),
		'description' => sanitize_textarea_field( (string) $request->get_param( 'description' ) ),
		'price'       => sanitize_text_field( (string) $request->get_param( 'price' ) ),
		'price_unit'  => sanitize_key( (string) $request->get_param( 'price_unit' ) ) ?: 'total',
		'price_from'  => $request->get_param( 'price_from' ) ? '1' : '',
		'negotiable'  => $request->get_param( 'negotiable' ) ? '1' : '',
		'area'        => sanitize_text_field( (string) $request->get_param( 'area' ) ),
		'condition'   => sanitize_key( (string) $request->get_param( 'condition' ) ),
		'link'        => owg_normalise_link( (string) $request->get_param( 'link' ) ),
		'name'        => sanitize_text_field( (string) $request->get_param( 'name' ) ),
		'whatsapp'    => sanitize_text_field( (string) $request->get_param( 'whatsapp' ) ),
		'agree'       => '1',
		'ts'          => '',
	);

	$data['whatsapp'] = owg_normalise_whatsapp( $data['whatsapp'], $data['market'] );

	$error = owg_validate_listing( $data );
	if ( '' !== $error ) {
		return new WP_Error( 'owg_' . $error, owg_admin_listing_error( $error ), array( 'status' => 400 ) );
	}

	$post_id = owg_create_listing( $data );
	if ( is_wp_error( $post_id ) ) {
		return $post_id;
	}

	$status = 'draft' === (string) $request->get_param( 'status' ) ? 'draft' : 'publish';
	if ( 'publish' !== $status ) {
		wp_update_post(
			array(
				'ID'          => $post_id,
				'post_status' => 'draft',
			)
		);
	}

	update_post_meta( $post_id, '_owg_featured', $request->get_param( 'featured' ) ? '1' : '' );
	update_post_meta( $post_id, '_owg_verified', $request->get_param( 'verified' ) ? '1' : '' );
	update_post_meta( $post_id, '_owg_source', sanitize_key( (string) $request->get_param( 'source' ) ) ?: 'workshop' );

	$days = (int) $request->get_param( 'expires_days' );
	if ( $days >= 1 && $days <= 365 ) {
		update_post_meta( $post_id, '_owg_expires_at', wp_date( 'Y-m-d', time() + $days * DAY_IN_SECONDS ) );
	}

	$photos = owg_rest_attach_photos( (int) $post_id, $request->get_param( 'photos' ), $data['title'] );
	foreach ( $photos as $index => $attachment_id ) {
		update_post_meta( (int) $attachment_id, '_wp_attachment_image_alt', owg_photo_alt_text( (int) $post_id, (int) $index + 1 ) );
	}

	return new WP_REST_Response(
		array(
			'ok'       => true,
			'id'       => (int) $post_id,
			'status'   => get_post_status( $post_id ),
			'view_url' => get_permalink( $post_id ),
			'edit_url' => get_edit_post_link( $post_id, 'raw' ),
			'whatsapp' => $data['whatsapp'],
			'photos'   => $photos,
		),
		200
	);
}

/**
 * Download up to four photos from URLs and attach them to the listing.
 *
 * @param int          $post_id Listing ID.
 * @param mixed        $photos  Array of image URLs or attachment IDs.
 * @param string       $title   Listing title, used as alt text.
 * @return array<int>
 */
function owg_rest_attach_photos( int $post_id, $photos, string $title ): array {
	$stored = array();
	if ( ! is_array( $photos ) || ! $photos ) {
		return $stored;
	}

	require_once ABSPATH . 'wp-admin/includes/media.php';
	require_once ABSPATH . 'wp-admin/includes/file.php';
	require_once ABSPATH . 'wp-admin/includes/image.php';

	$gallery = array();
	foreach ( array_slice( $photos, 0, 5 ) as $photo ) {
		$attachment_id = 0;
		$downloaded    = false;
		if ( is_numeric( $photo ) ) {
			$candidate = (int) $photo;
			if ( 'attachment' === get_post_type( $candidate ) ) {
				$attachment_id = $candidate;
			}
		} else {
			$url = esc_url_raw( (string) $photo );
			if ( $url && preg_match( '#^https?://#i', $url ) ) {
				$maybe = media_sideload_image( $url, $post_id, $title, 'id' );
				if ( ! is_wp_error( $maybe ) ) {
					$attachment_id = (int) $maybe;
					$downloaded    = true;
				}
			}
		}
		if ( ! $attachment_id ) {
			continue;
		}
		if ( $downloaded ) {
			$path      = get_attached_file( $attachment_id );
			$orig_mime = (string) get_post_mime_type( $attachment_id );
			$mime      = $orig_mime;
			$optimized = $path ? owg_optimize_image_file( $path, $mime ) : false;
			$renamed   = $path ? owg_rename_uploaded_photo( $path, $title, count( $stored ) + 1, $post_id ) : '';
			if ( $renamed && $renamed !== $path ) {
				$path      = $renamed;
				$optimized = true;
			}
			if ( $path ) {
				update_attached_file( $attachment_id, $path );
			}
			if ( $path && $optimized ) {
				$metadata = wp_generate_attachment_metadata( $attachment_id, $path );
				wp_update_attachment_metadata( $attachment_id, $metadata );
			}
			wp_update_post(
				array(
					'ID'             => $attachment_id,
					'post_mime_type' => $mime ?: $orig_mime,
					'post_title'     => owg_photo_seo_subject( $post_id, $title ),
				)
			);
		}
		update_post_meta( $attachment_id, '_wp_attachment_image_alt', owg_photo_alt_text( $post_id, count( $stored ) + 1 ) );
		if ( ! $stored ) {
			set_post_thumbnail( $post_id, $attachment_id );
		} else {
			$gallery[] = $attachment_id;
		}
		$stored[] = $attachment_id;
	}

	if ( $gallery ) {
		update_post_meta( $post_id, '_owg_gallery', $gallery );
	}

	return $stored;
}

/**
 * Upload one manager photo at high quality and return its attachment id.
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error
 */
function owg_rest_admin_media( WP_REST_Request $request ) {
	$files = $request->get_file_params();
	if ( empty( $files['photo'] ) || ! is_array( $files['photo'] ) ) {
		return new WP_Error( 'owg_media', 'No photo was uploaded.', array( 'status' => 400 ) );
	}

	$photo = $files['photo'];
	if ( ! empty( $photo['error'] ) || empty( $photo['tmp_name'] ) ) {
		return new WP_Error( 'owg_media', 'The upload failed. Try a smaller photo.', array( 'status' => 400 ) );
	}
	if ( ! empty( $photo['size'] ) && (int) $photo['size'] > OWG_MAX_PHOTO_MB * 1024 * 1024 ) {
		return new WP_Error( 'owg_media', 'Each photo must be under ' . OWG_MAX_PHOTO_MB . ' MB.', array( 'status' => 400 ) );
	}

	$checked = wp_check_filetype_and_ext( (string) $photo['tmp_name'], (string) $photo['name'] );
	$mime    = (string) ( $checked['type'] ?? '' );
	if ( ! in_array( $mime, array( 'image/jpeg', 'image/png', 'image/webp' ), true ) ) {
		return new WP_Error( 'owg_media', 'Use a JPG, PNG or WebP image.', array( 'status' => 400 ) );
	}

	require_once ABSPATH . 'wp-admin/includes/file.php';
	require_once ABSPATH . 'wp-admin/includes/media.php';
	require_once ABSPATH . 'wp-admin/includes/image.php';

	$title = sanitize_text_field( (string) $request->get_param( 'title' ) ) ?: 'Workshop photo';

	$uploaded = wp_handle_upload(
		$photo,
		array(
			'test_form' => false,
			'mimes'     => array(
				'jpg|jpeg|jpe' => 'image/jpeg',
				'png'          => 'image/png',
				'webp'         => 'image/webp',
			),
		)
	);
	if ( ! empty( $uploaded['error'] ) || empty( $uploaded['file'] ) ) {
		return new WP_Error( 'owg_media', (string) ( $uploaded['error'] ?? 'Upload failed.' ), array( 'status' => 500 ) );
	}

	$opt_file = (string) $uploaded['file'];
	owg_optimize_image_file( $opt_file, $mime );
	$uploaded['file'] = owg_rename_uploaded_photo( $opt_file, $title, 1 );

	$attach_id = wp_insert_attachment(
		array(
			'post_mime_type' => $mime,
			'post_title'     => $title,
			'post_content'   => '',
			'post_status'    => 'inherit',
		),
		$uploaded['file']
	);
	if ( is_wp_error( $attach_id ) || ! $attach_id ) {
		return new WP_Error( 'owg_media', 'Could not add the photo to the media library.', array( 'status' => 500 ) );
	}

	$metadata = wp_generate_attachment_metadata( $attach_id, $uploaded['file'] );
	wp_update_attachment_metadata( $attach_id, $metadata );
	update_post_meta( $attach_id, '_wp_attachment_image_alt', $title );

	return new WP_REST_Response(
		array(
			'ok'  => true,
			'id'  => (int) $attach_id,
			'url' => wp_get_attachment_image_url( $attach_id, 'large' ),
		),
		200
	);
}

/**
 * Listings for the manager / marketplace control screen.
 *
 * Returns deterministic serial numbers starting at ow001 (oldest first) while
 * sorting the response newest-first by default.
 *
 * @param WP_REST_Request|null $request Optional REST request.
 * @return WP_REST_Response
 */
function owg_rest_admin_listings( ?WP_REST_Request $request = null ): WP_REST_Response {
	$per_page = 500;
	if ( $request ) {
		$req_pp = (int) $request->get_param( 'per_page' );
		if ( $req_pp > 0 ) {
			$per_page = min( 1000, $req_pp );
		}
	}

	// Fetch oldest-first so serial numbers (ow001, ow002, ...) stay stable.
	$query = new WP_Query(
		array(
			'post_type'      => 'listing',
			'post_status'    => array( 'publish', 'draft', 'pending', 'future', 'private' ),
			'posts_per_page' => $per_page,
			'orderby'        => array(
				'date' => 'ASC',
				'ID'   => 'ASC',
			),
		)
	);

	$items  = array();
	$serial = 0;
	foreach ( $query->posts as $post ) {
		$serial++;
		$id     = (int) $post->ID;
		$market = owg_listing_market( $id );

		$att_ids       = owg_gallery_ids( $id );
		$images_count  = count( $att_ids );
		$storage_bytes = 0;
		$uploads_dir   = wp_get_upload_dir();
		$base_dir      = isset( $uploads_dir['basedir'] ) ? wp_normalize_path( (string) $uploads_dir['basedir'] ) : '';
		foreach ( $att_ids as $att_id ) {
			$file = get_attached_file( $att_id );
			if ( ! $file ) {
				continue;
			}
			$file_norm = wp_normalize_path( $file );
			if ( file_exists( $file_norm ) ) {
				$storage_bytes += (int) filesize( $file_norm );
			}
			$meta = wp_get_attachment_metadata( $att_id );
			if ( is_array( $meta ) && ! empty( $meta['sizes'] ) && is_array( $meta['sizes'] ) ) {
				$dir = dirname( $file_norm );
				if ( ! $base_dir || 0 === strpos( $dir, $base_dir ) ) {
					foreach ( $meta['sizes'] as $size_info ) {
						if ( ! empty( $size_info['file'] ) ) {
							$size_path = $dir . '/' . basename( (string) $size_info['file'] );
							if ( file_exists( $size_path ) && $size_path !== $file_norm ) {
								$storage_bytes += (int) filesize( $size_path );
							}
						}
					}
				}
			}
		}

		$seller = (string) get_post_meta( $id, '_owg_seller_name', true );
		$items[] = array(
			'id'            => $id,
			'serial'        => 'ow' . str_pad( (string) $serial, 3, '0', STR_PAD_LEFT ),
			'title'         => get_the_title( $id ),
			'status'        => get_post_status( $id ),
			'date'          => get_post_time( 'c', false, $id ),
			'view_url'      => get_permalink( $id ),
			'edit_url'      => get_edit_post_link( $id, 'raw' ),
			'market'        => $market,
			'category'      => owg_listing_category( $id ),
			'city'          => owg_listing_city( $id ),
			'area'          => (string) get_post_meta( $id, '_owg_area', true ),
			'type'          => (string) get_post_meta( $id, '_owg_type', true ),
			'condition'     => (string) get_post_meta( $id, '_owg_condition', true ),
			'price'         => (string) get_post_meta( $id, '_owg_price', true ),
			'currency'      => owg_currency_for( $market ),
			'link'          => owg_listing_website( $id ),
			'seller'        => $seller,
			'whatsapp'      => (string) get_post_meta( $id, '_owg_whatsapp', true ),
			'images_count'  => $images_count,
			'storage_bytes' => $storage_bytes,
			'storage_human' => size_format( $storage_bytes, 1 ),
			'source'           => (string) get_post_meta( $id, '_owg_source', true ),
			'description'      => (string) $post->post_content,
			'price_unit'       => (string) get_post_meta( $id, '_owg_price_unit', true ),
			'price_from'       => (bool) get_post_meta( $id, '_owg_price_from', true ),
			'negotiable'       => (bool) get_post_meta( $id, '_owg_negotiable', true ),
			'hidden'           => (bool) get_post_meta( $id, '_owg_hidden', true ),
			'suspended'        => (bool) get_post_meta( $id, '_owg_suspended', true ),
			'suspended_reason' => (string) get_post_meta( $id, '_owg_suspended_reason', true ),
			'featured'         => (bool) get_post_meta( $id, '_owg_featured', true ),
			'verified'         => (bool) get_post_meta( $id, '_owg_verified', true ),
		);
	}

	// Present newest-first in the UI while preserving ow001 = oldest listing.
	$items = array_reverse( $items );

	return new WP_REST_Response(
		array(
			'ok'    => true,
			'total' => (int) $query->found_posts,
			'items' => $items,
		),
		200
	);
}

/**
 * Update an existing listing from the Websites Workshop Edit modal.
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error
 */
function owg_rest_admin_listing_update( WP_REST_Request $request ) {
	$post_id = (int) $request->get_param( 'id' );
	$post    = get_post( $post_id );
	if ( ! $post || 'listing' !== $post->post_type ) {
		return new WP_Error( 'owg_not_found', 'Listing not found.', array( 'status' => 404 ) );
	}

	$update = array( 'ID' => $post_id );
	if ( $request->has_param( 'title' ) ) {
		$title = sanitize_text_field( (string) $request->get_param( 'title' ) );
		if ( strlen( $title ) < 2 ) {
			return new WP_Error( 'owg_title', 'Title is required.', array( 'status' => 400 ) );
		}
		$update['post_title'] = $title;
	}
	if ( $request->has_param( 'description' ) ) {
		$update['post_content'] = sanitize_textarea_field( (string) $request->get_param( 'description' ) );
	}
	if ( $request->has_param( 'status' ) ) {
		$status = sanitize_key( (string) $request->get_param( 'status' ) );
		if ( in_array( $status, array( 'publish', 'draft', 'pending', 'private' ), true ) ) {
			$update['post_status'] = $status;
		}
	}
	wp_update_post( $update );

	$meta_text = array(
		'price'      => '_owg_price',
		'price_unit' => '_owg_price_unit',
		'area'       => '_owg_area',
		'condition'  => '_owg_condition',
		'link'       => '_owg_link',
		'name'       => '_owg_seller_name',
		'seller'     => '_owg_seller_name',
		'whatsapp'   => '_owg_whatsapp',
		'type'       => '_owg_type',
	);
	foreach ( $meta_text as $param => $meta_key ) {
		if ( $request->has_param( $param ) ) {
			$val = ( 'link' === $param )
				? owg_normalise_link( (string) $request->get_param( $param ) )
				: sanitize_text_field( (string) $request->get_param( $param ) );
			update_post_meta( $post_id, $meta_key, $val );
		}
	}

	if ( $request->has_param( 'market' ) && taxonomy_exists( 'market' ) ) {
		wp_set_object_terms( $post_id, sanitize_key( (string) $request->get_param( 'market' ) ), 'market' );
	}
	if ( $request->has_param( 'category' ) && taxonomy_exists( 'listing_category' ) ) {
		wp_set_object_terms( $post_id, sanitize_key( (string) $request->get_param( 'category' ) ), 'listing_category' );
	}
	if ( $request->has_param( 'city' ) && taxonomy_exists( 'listing_city' ) ) {
		wp_set_object_terms( $post_id, sanitize_key( (string) $request->get_param( 'city' ) ), 'listing_city' );
	}

	foreach ( array( 'featured' => '_owg_featured', 'verified' => '_owg_verified', 'price_from' => '_owg_price_from', 'negotiable' => '_owg_negotiable' ) as $flag => $meta_key ) {
		if ( $request->has_param( $flag ) ) {
			update_post_meta( $post_id, $meta_key, $request->get_param( $flag ) ? '1' : '' );
		}
	}

	return new WP_REST_Response(
		array(
			'ok'       => true,
			'id'       => $post_id,
			'status'   => get_post_status( $post_id ),
			'view_url' => get_permalink( $post_id ),
			'edit_url' => get_edit_post_link( $post_id, 'raw' ),
		),
		200
	);
}

/**
 * Perform a moderation action on a listing (delete/hide/suspend/publish/feature/verify).
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error
 */
function owg_rest_admin_listing_action( WP_REST_Request $request ) {
	$post_id = (int) $request->get_param( 'id' );
	$post    = get_post( $post_id );
	if ( ! $post || 'listing' !== $post->post_type ) {
		return new WP_Error( 'owg_not_found', 'Listing not found.', array( 'status' => 404 ) );
	}

	$action = sanitize_key( (string) $request->get_param( 'action' ) );
	$reason = sanitize_text_field( (string) $request->get_param( 'reason' ) );

	if ( 'delete' === $action ) {
		$deleted = wp_trash_post( $post_id );
		if ( ! $deleted ) {
			return new WP_Error( 'owg_delete_failed', 'Could not move listing to trash.', array( 'status' => 500 ) );
		}
		return new WP_REST_Response( array( 'ok' => true, 'id' => $post_id, 'action' => 'delete', 'status' => 'trash' ), 200 );
	}
	if ( 'hide' === $action ) {
		wp_update_post( array( 'ID' => $post_id, 'post_status' => 'draft' ) );
		update_post_meta( $post_id, '_owg_hidden', '1' );
		delete_post_meta( $post_id, '_owg_suspended' );
		return new WP_REST_Response( array( 'ok' => true, 'id' => $post_id, 'action' => 'hide', 'status' => 'draft' ), 200 );
	}
	if ( 'suspend' === $action ) {
		wp_update_post( array( 'ID' => $post_id, 'post_status' => 'draft' ) );
		update_post_meta( $post_id, '_owg_suspended', '1' );
		delete_post_meta( $post_id, '_owg_hidden' );
		if ( '' !== $reason ) {
			update_post_meta( $post_id, '_owg_suspended_reason', $reason );
		}
		update_post_meta( $post_id, '_owg_suspended_at', wp_date( 'c' ) );
		return new WP_REST_Response( array( 'ok' => true, 'id' => $post_id, 'action' => 'suspend', 'status' => 'draft' ), 200 );
	}
	if ( 'publish' === $action || 'restore' === $action || 'unhide' === $action ) {
		wp_update_post( array( 'ID' => $post_id, 'post_status' => 'publish' ) );
		delete_post_meta( $post_id, '_owg_hidden' );
		delete_post_meta( $post_id, '_owg_suspended' );
		delete_post_meta( $post_id, '_owg_suspended_reason' );
		return new WP_REST_Response( array( 'ok' => true, 'id' => $post_id, 'action' => 'publish', 'status' => 'publish' ), 200 );
	}
	if ( 'feature' === $action ) {
		update_post_meta( $post_id, '_owg_featured', '1' );
		return new WP_REST_Response( array( 'ok' => true, 'id' => $post_id, 'action' => 'feature', 'featured' => true ), 200 );
	}
	if ( 'unfeature' === $action ) {
		update_post_meta( $post_id, '_owg_featured', '' );
		return new WP_REST_Response( array( 'ok' => true, 'id' => $post_id, 'action' => 'unfeature', 'featured' => false ), 200 );
	}
	if ( 'verify' === $action ) {
		update_post_meta( $post_id, '_owg_verified', '1' );
		return new WP_REST_Response( array( 'ok' => true, 'id' => $post_id, 'action' => 'verify', 'verified' => true ), 200 );
	}
	if ( 'unverify' === $action ) {
		update_post_meta( $post_id, '_owg_verified', '' );
		return new WP_REST_Response( array( 'ok' => true, 'id' => $post_id, 'action' => 'unverify', 'verified' => false ), 200 );
	}

	return new WP_Error( 'owg_bad_action', 'Unsupported listing action.', array( 'status' => 400 ) );
}
function owg_rest_status(): WP_REST_Response {
	$demo = new WP_Query(
		array(
			'post_type'      => 'listing',
			'post_status'    => 'any',
			'posts_per_page' => 1,
			'fields'         => 'ids',
			'meta_key'       => '_owg_demo_id',
		)
	);
	return new WP_REST_Response(
		array(
			'theme'      => wp_get_theme()->get( 'Name' ),
			'version'    => OWG_VERSION,
			'stylesheet' => get_stylesheet(),
			'live'       => owg_count_live(),
			'demo'       => (int) $demo->found_posts,
		),
		200
	);
}
