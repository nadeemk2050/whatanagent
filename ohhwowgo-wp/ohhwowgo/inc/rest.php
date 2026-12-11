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
 * Small public status payload for launch checks.
 *
 * @return WP_REST_Response
 */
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
