<?php
/**
 * Theme setup, assets and head cleanup.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

add_action( 'after_setup_theme', 'owg_setup' );

/**
 * Theme supports and image sizes.
 */
function owg_setup(): void {
	add_theme_support( 'title-tag' );
	add_theme_support( 'post-thumbnails' );
	add_theme_support( 'html5', array( 'search-form', 'gallery', 'caption', 'style', 'script' ) );
	add_theme_support( 'automatic-feed-links' );

	add_image_size( 'owg-card', 640, 480, true );
	add_image_size( 'owg-hero', 1600, 1000, true );
	add_image_size( 'owg-thumb', 240, 180, true );

	add_filter(
		'jpeg_quality',
		static function () {
			return 90;
		}
	);
	add_filter(
		'big_image_size_threshold',
		static function () {
			return 2560;
		}
	);
	add_filter(
		'excerpt_length',
		static function () {
			return 30;
		}
	);
}

add_action( 'wp_enqueue_scripts', 'owg_enqueue_assets' );

/**
 * One stylesheet and one small script. The posting page gets a second script.
 */
function owg_enqueue_assets(): void {
	wp_enqueue_style(
		'owg-fonts',
		'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Inter:wght@400;500;600;700&display=swap',
		array(),
		null
	);

	wp_enqueue_style(
		'owg-main',
		get_template_directory_uri() . '/assets/css/main.css',
		array( 'owg-fonts' ),
		OWG_VERSION
	);

	wp_enqueue_script(
		'owg-main',
		get_template_directory_uri() . '/assets/js/main.js',
		array(),
		OWG_VERSION,
		true
	);

	if ( is_page_template( 'page-post-listing.php' ) ) {
		wp_enqueue_script(
			'owg-post',
			get_template_directory_uri() . '/assets/js/post.js',
			array( 'owg-main' ),
			OWG_VERSION,
			true
		);

		wp_localize_script(
			'owg-post',
			'OWG',
			array(
				'ajaxUrl' => admin_url( 'admin-ajax.php' ),
				'aiNonce' => wp_create_nonce( 'owg_ai' ),
				'markets' => owg_markets(),
				'i18n'    => array(
					'aiBusy'   => __( 'Writing your draft…', 'ohhwowgo' ),
					'aiError'  => __( 'The optimiser is busy. You can still write the ad yourself.', 'ohhwowgo' ),
					'aiDone'   => __( 'Draft ready — check every detail before posting.', 'ohhwowgo' ),
					'aiTemplate'=> __( 'Starter draft. Add your own details before posting.', 'ohhwowgo' ),
					'photoMax' => __( 'Up to 5 photos.', 'ohhwowgo' ),
					'photoBig' => __( 'Each photo must be under 6 MB.', 'ohhwowgo' ),
				),
			)
		);
	}
}

add_action( 'admin_enqueue_scripts', 'owg_admin_assets' );

/**
 * Media picker for the gallery meta box.
 *
 * @param string $hook Current admin page.
 */
function owg_admin_assets( string $hook ): void {
	global $post;
	if ( ( 'post.php' === $hook || 'post-new.php' === $hook ) && $post && 'listing' === $post->post_type ) {
		wp_enqueue_media();
		wp_enqueue_script(
			'owg-admin',
			get_template_directory_uri() . '/assets/js/admin.js',
			array(),
			OWG_VERSION,
			true
		);
	}
}

add_action( 'wp_enqueue_scripts', 'owg_clean_front_end', 100 );

/**
 * Remove what this site does not use. Kept deliberately small: every dequeue is
 * a request the reader does not pay for on a slow connection.
 */
function owg_clean_front_end(): void {
	wp_dequeue_style( 'wp-block-library' );
	wp_dequeue_style( 'wp-block-library-theme' );
	wp_dequeue_style( 'global-styles' );
	wp_dequeue_style( 'classic-theme-styles' );
}

add_action( 'template_redirect', 'owg_no_cache_form_page', 2 );

/**
 * The posting page carries a nonce and an AI nonce. Edge or page caches must
 * never serve it to another visitor, or their first submit fails.
 */
function owg_no_cache_form_page(): void {
	if ( is_page_template( 'page-post-listing.php' ) ) {
		nocache_headers();
		if ( ! headers_sent() ) {
			header( 'Cache-Control: no-store, no-cache, must-revalidate, max-age=0' );
		}
	}
}

add_action( 'init', 'owg_clean_head' );

/**
 * Remove generator, emoji, oEmbed discovery and other head noise.
 */
function owg_clean_head(): void {
	remove_action( 'wp_head', 'wp_generator' );
	remove_action( 'wp_head', 'rsd_link' );
	remove_action( 'wp_head', 'wlwmanifest_link' );
	remove_action( 'wp_head', 'wp_shortlink_wp_head' );
	remove_action( 'wp_head', 'wp_oembed_add_discovery_links' );
	remove_action( 'wp_head', 'print_emoji_detection_script', 7 );
	remove_action( 'wp_print_styles', 'print_emoji_styles' );
	remove_action( 'admin_print_scripts', 'print_emoji_detection_script' );
	remove_action( 'admin_print_styles', 'print_emoji_styles' );
	remove_action( 'wp_head', 'wp_resource_hints', 2 );
	remove_action( 'wp_enqueue_scripts', 'wp_oembed_add_host_js' );
}


add_filter( 'xmlrpc_enabled', '__return_false' );

add_action( 'after_switch_theme', 'owg_activate_theme' );

/**
 * First-run work: seed terms and pages, then flush our rewrite rules once.
 */
function owg_activate_theme(): void {
	owg_seed_terms();
	owg_create_pages();
	update_option( 'owg_flush_rewrites', '1' );
}

add_action( 'switch_theme', 'owg_deactivate_theme' );

function owg_deactivate_theme(): void {
	wp_clear_scheduled_hook( 'owg_expire_listings' );
}

add_action( 'init', 'owg_flush_rewrites_once', 99 );

function owg_flush_rewrites_once(): void {
	if ( '1' === get_option( 'owg_flush_rewrites' ) ) {
		flush_rewrite_rules( false );
		delete_option( 'owg_flush_rewrites' );
	}
}

add_action( 'init', 'owg_ensure_seeded', 20 );

/**
 * Make sure a site restored from a database without a theme switch still has
 * its terms and pages. Cheap check: one option read.
 */
function owg_ensure_seeded(): void {
	if ( '1' !== get_option( 'owg_seeded_v1' ) ) {
		owg_seed_terms();
		owg_create_pages();
	}
}
