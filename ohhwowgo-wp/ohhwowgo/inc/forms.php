<?php
/**
 * Front-end posting: validation, creation and photo storage.
 *
 * No account is required. A WhatsApp number is mandatory so every ad can be
 * contacted, and a simple IP rate limit plus honeypot keeps the board usable
 * without a moderation queue. Listings publish immediately, as requested.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

const OWG_MAX_PHOTOS   = 5;
const OWG_MAX_PHOTO_MB = 8;
const OWG_LISTING_DAYS = 30;
const OWG_PHOTO_MAX_DIMENSION = 1400;
const OWG_PHOTO_QUALITY       = 80;

add_action( 'admin_post_nopriv_owg_submit_listing', 'owg_handle_submit_listing' );
add_action( 'admin_post_owg_submit_listing', 'owg_handle_submit_listing' );

/**
 * Human-readable error messages keyed by short codes in the redirect URL.
 *
 * @return array<string, string>
 */
function owg_form_errors(): array {
	return array(
		'nonce'       => __( 'That form expired. Please try again.', 'ohhwowgo' ),
		'spam'        => __( 'The form was rejected. Please try again without autofill tools.', 'ohhwowgo' ),
		'rate'        => __( 'You just posted — please wait 10 minutes before the next ad.', 'ohhwowgo' ),
		'title'       => __( 'Give the ad a clear title (6 to 100 characters).', 'ohhwowgo' ),
		'description' => __( 'Add a few details (at least 20 characters) so buyers know what to expect.', 'ohhwowgo' ),
		'market'      => __( 'Choose the market: UAE or Oman.', 'ohhwowgo' ),
		'category'    => __( 'Choose a category.', 'ohhwowgo' ),
		'type'        => __( 'Choose the ad type.', 'ohhwowgo' ),
		'city'        => __( 'Choose a city.', 'ohhwowgo' ),
		'price'       => __( 'Enter the price as a number, for example 25000.', 'ohhwowgo' ),
		'rent'        => __( 'Enter the rent.', 'ohhwowgo' ),
		'sell'        => __( 'Enter a price, or 0 if you are giving it away.', 'ohhwowgo' ),
		'unit'        => __( 'Choose a valid price period.', 'ohhwowgo' ),
		'name'        => __( 'Add your name so buyers know who they are dealing with.', 'ohhwowgo' ),
		'whatsapp'    => __( 'Enter a WhatsApp number with the country code, for example +971 50 123 4567.', 'ohhwowgo' ),
		'photos'      => __( 'Use up to 5 JPG, PNG or WebP photos, each under 8 MB.', 'ohhwowgo' ),
		'agree'       => __( 'Please confirm the ad follows the posting rules.', 'ohhwowgo' ),
		'area'        => __( 'Keep the area or neighbourhood under 60 characters.', 'ohhwowgo' ),
		'upload'      => __( 'The ad was saved but a photo could not be uploaded. You can add photos from the listing page later.', 'ohhwowgo' ),
	);
}

/**
 * Message for a code returned in ?owg_error=.
 */
function owg_form_error_message( string $code ): string {
	if ( 'agree' === $code ) {
		return __( 'Please confirm the ad follows the posting rules.', 'ohhwowgo' );
	}
	$errors = owg_form_errors();
	return $errors[ $code ] ?? __( 'Please check the form and try again.', 'ohhwowgo' );
}

function owg_client_ip(): string {
	$candidates = array();
	if ( ! empty( $_SERVER['HTTP_CF_CONNECTING_IP'] ) ) {
		$candidates[] = (string) $_SERVER['HTTP_CF_CONNECTING_IP'];
	}
	if ( ! empty( $_SERVER['REMOTE_ADDR'] ) ) {
		$candidates[] = (string) $_SERVER['REMOTE_ADDR'];
	}
	foreach ( $candidates as $ip ) {
		$valid = filter_var( $ip, FILTER_VALIDATE_IP );
		if ( $valid ) {
			return $valid;
		}
	}
	return '';
}

/**
 * Fixed-window rate limit. Returns true when the request is allowed.
 */
function owg_rate_hit( string $bucket, int $limit, int $window ): bool {
	$ip = owg_client_ip();
	if ( ! $ip ) {
		return true;
	}
	$key  = 'owg_rl_' . md5( $bucket . '|' . $ip );
	$now  = time();
	$data = get_transient( $key );

	if ( ! is_array( $data ) || empty( $data['until'] ) || $data['until'] < $now ) {
		set_transient( $key, array( 'count' => 1, 'until' => $now + $window ), $window );
		return true;
	}
	if ( (int) $data['count'] >= $limit ) {
		return false;
	}
	$data['count'] = (int) $data['count'] + 1;
	set_transient( $key, $data, $window );
	return true;
}

/**
 * Read a submitted scalar safely.
 */
function owg_post_value( string $key, string $fallback = '' ): string {
	if ( ! isset( $_POST[ $key ] ) || is_array( $_POST[ $key ] ) ) {
		return $fallback;
	}
	return (string) wp_unslash( $_POST[ $key ] );
}

/**
 * Normalise an optional product website. Accepts example.com, adds https://,
 * and returns an empty string when the value is not a usable http(s) URL.
 *
 * @param string $raw Raw value.
 * @return string
 */
function owg_normalise_link( string $raw ): string {
	$raw = trim( $raw );
	if ( '' === $raw ) {
		return '';
	}
	if ( ! preg_match( '#^https?://#i', $raw ) ) {
		$raw = 'https://' . ltrim( $raw, '/' );
	}
	$url = esc_url_raw( $raw );
	if ( '' === $url || ! wp_http_validate_url( $url ) ) {
		return '';
	}
	return $url;
}

/**
 * Collect and sanitise the posting form.
 *
 * @return array<string, string>
 */
function owg_collect_form(): array {
	$data = array(
		'market'      => sanitize_key( owg_post_value( 'owg_market' ) ),
		'category'    => sanitize_key( owg_post_value( 'owg_category' ) ),
		'type'        => sanitize_key( owg_post_value( 'owg_type' ) ),
		'city'        => sanitize_key( owg_post_value( 'owg_city' ) ),
		'title'       => sanitize_text_field( owg_post_value( 'owg_title' ) ),
		'description' => sanitize_textarea_field( owg_post_value( 'owg_description' ) ),
		'price'       => sanitize_text_field( owg_post_value( 'owg_price' ) ),
		'price_unit'  => sanitize_key( owg_post_value( 'owg_price_unit', 'total' ) ),
		'price_from'  => owg_post_value( 'owg_price_from' ) ? '1' : '',
		'negotiable'  => owg_post_value( 'owg_negotiable' ) ? '1' : '',
		'area'        => sanitize_text_field( owg_post_value( 'owg_area' ) ),
		'condition'   => sanitize_key( owg_post_value( 'owg_condition' ) ),
		'link'        => owg_normalise_link( owg_post_value( 'owg_link' ) ),
		'store_name'  => sanitize_text_field( owg_post_value( 'owg_store' ) ),
		'name'        => sanitize_text_field( owg_post_value( 'owg_name' ) ),
		'whatsapp'    => sanitize_text_field( owg_post_value( 'owg_whatsapp' ) ),
		'agree'       => owg_post_value( 'owg_agree' ) ? '1' : '',
		'hp'          => owg_post_value( 'owg_website' ),
		'ts'          => owg_post_value( 'owg_ts' ),
	);
	$data['whatsapp'] = owg_normalise_whatsapp( $data['whatsapp'], $data['market'] );
	return $data;
}

/**
 * Validate the form and return an error code, or an empty string.
 *
 * @param array<string, string> $data Sanitised form data.
 */
function owg_validate_listing( array $data ): string {
	$title_len = function_exists( 'mb_strlen' ) ? mb_strlen( $data['title'] ) : strlen( $data['title'] );
	if ( $title_len < 6 || $title_len > 100 ) {
		return 'title';
	}

	$desc_len = function_exists( 'mb_strlen' ) ? mb_strlen( $data['description'] ) : strlen( $data['description'] );
	if ( $desc_len < 20 || $desc_len > 5000 ) {
		return 'description';
	}

	$market = owg_get_market( $data['market'] );
	if ( ! $market ) {
		return 'market';
	}
	if ( ! owg_get_category( $data['category'] ) ) {
		return 'category';
	}
	$type = owg_get_type( $data['type'] );
	if ( ! $type ) {
		return 'type';
	}
	if ( ! isset( $market['cities'][ $data['city'] ] ) ) {
		return 'city';
	}
	if ( strlen( $data['area'] ) > 60 ) {
		return 'area';
	}
	if ( strlen( $data['link'] ) > 300 ) {
		return 'link';
	}
	if ( '' !== $data['link'] && ! wp_http_validate_url( $data['link'] ) ) {
		return 'link';
	}
	if ( ! in_array( $data['price_unit'], array( 'total', 'month', 'year' ), true ) ) {
		return 'unit';
	}

	$price_raw = str_replace( array( ',', ' ' ), '', $data['price'] );
	$price     = null;
	if ( '' !== $price_raw ) {
		if ( ! is_numeric( $price_raw ) || (float) $price_raw < 0 || (float) $price_raw > 9999999999 ) {
			return 'price';
		}
		$price = (float) $price_raw;
	}

	if ( 'rent' === $data['type'] && ( null === $price || $price <= 0 ) ) {
		return 'rent';
	}
	if ( 'sell' === $data['type'] && null === $price ) {
		return 'sell';
	}

	$name_len = function_exists( 'mb_strlen' ) ? mb_strlen( $data['name'] ) : strlen( $data['name'] );
	if ( $name_len < 2 || $name_len > 60 ) {
		return 'name';
	}

	$wa_len = strlen( $data['whatsapp'] );
	if ( $wa_len < 10 || $wa_len > 15 ) {
		return 'whatsapp';
	}

	if ( '1' !== $data['agree'] ) {
		return 'agree';
	}

	if ( $data['ts'] && ( time() - (int) $data['ts'] < 2 || time() - (int) $data['ts'] > 7200 ) ) {
		return 'spam';
	}

	return '';
}

/**
 * Rebuild the $_FILES array into one entry per uploaded photo.
 *
 * @param array<string, mixed> $files One entry from $_FILES.
 * @return array<int, array<string, mixed>>
 */
function owg_normalise_files( array $files ): array {
	if ( empty( $files['name'] ) || ! is_array( $files['name'] ) ) {
		return array();
	}
	$out   = array();
	$count = count( $files['name'] );
	for ( $i = 0; $i < $count; $i++ ) {
		if ( empty( $files['name'][ $i ] ) ) {
			continue;
		}
		$out[] = array(
			'name'     => (string) $files['name'][ $i ],
			'type'     => (string) ( $files['type'][ $i ] ?? '' ),
			'tmp_name' => (string) ( $files['tmp_name'][ $i ] ?? '' ),
			'error'    => (int) ( $files['error'][ $i ] ?? UPLOAD_ERR_NO_FILE ),
			'size'     => (int) ( $files['size'][ $i ] ?? 0 ),
		);
	}
	return $out;
}

/**
 * Validate photo count, size and type before creating the post.
 *
 * @param array<string, mixed> $files Raw $_FILES entry.
 */
function owg_validate_photos( array $files ): string {
	$photos = owg_normalise_files( $files );
	if ( ! $photos ) {
		return '';
	}
	if ( count( $photos ) > OWG_MAX_PHOTOS ) {
		return 'photos';
	}
	$allowed = array( 'image/jpeg', 'image/png', 'image/webp' );
	foreach ( $photos as $photo ) {
		if ( UPLOAD_ERR_OK !== $photo['error'] ) {
			return 'photos';
		}
		if ( $photo['size'] > OWG_MAX_PHOTO_MB * 1024 * 1024 ) {
			return 'photos';
		}
		$checked = wp_check_filetype_and_ext( $photo['tmp_name'], $photo['name'] );
		if ( empty( $checked['type'] ) || ! in_array( $checked['type'], $allowed, true ) ) {
			return 'photos';
		}
	}
	return '';
}

/**
 * Create the listing post and its meta.
 *
 * @param array<string, string> $data Validated form data.
 * @return int|WP_Error
 */
function owg_create_listing( array $data ) {
	$market = owg_get_market( $data['market'] );
	if ( ! $market ) {
		return new WP_Error( 'owg_market', 'Market missing.' );
	}

	$price_raw = str_replace( array( ',', ' ' ), '', $data['price'] );
	$price     = '' === $price_raw ? null : (float) $price_raw;
	$expires   = wp_date( 'Y-m-d', time() + OWG_LISTING_DAYS * DAY_IN_SECONDS );
	$excerpt   = wp_trim_words( wp_strip_all_tags( $data['description'] ), 30, '…' );

	$post_id = wp_insert_post(
		array(
			'post_type'    => 'listing',
			'post_status'  => 'publish',
			'post_title'   => $data['title'],
			'post_content' => $data['description'],
			'post_excerpt' => $excerpt,
			'post_author'  => get_current_user_id(),
		),
		true
	);
	if ( is_wp_error( $post_id ) ) {
		return $post_id;
	}

	wp_set_object_terms( $post_id, array( $data['market'] ), 'market', false );
	wp_set_object_terms( $post_id, array( $data['category'] ), 'listing_category', false );
	wp_set_object_terms( $post_id, array( $data['city'] ), 'listing_city', false );

	update_post_meta( $post_id, '_owg_type', $data['type'] );
	update_post_meta( $post_id, '_owg_price_unit', $data['price_unit'] );
	update_post_meta( $post_id, '_owg_price_from', '1' === $data['price_from'] ? '1' : '' );
	update_post_meta( $post_id, '_owg_negotiable', '1' === $data['negotiable'] ? '1' : '' );
	update_post_meta( $post_id, '_owg_condition', in_array( $data['condition'], array( 'new', 'used', 'refurbished' ), true ) ? $data['condition'] : '' );
	update_post_meta( $post_id, '_owg_seller_name', $data['name'] );
	if ( '' !== $data['store_name'] ) {
		update_post_meta( $post_id, '_owg_store_name', $data['store_name'] );
	}
	update_post_meta( $post_id, '_owg_whatsapp', $data['whatsapp'] );
	update_post_meta( $post_id, '_owg_area', $data['area'] );
	if ( '' !== $data['link'] ) {
		update_post_meta( $post_id, '_owg_link', $data['link'] );
	} else {
		delete_post_meta( $post_id, '_owg_link' );
	}
	update_post_meta( $post_id, '_owg_expires_at', $expires );
	update_post_meta( $post_id, '_owg_verified', '' );
	update_post_meta( $post_id, '_owg_featured', '' );
	update_post_meta( $post_id, '_owg_source', 'web' );

	if ( null === $price ) {
		delete_post_meta( $post_id, '_owg_price' );
	} else {
		update_post_meta( $post_id, '_owg_price', (string) round( $price, 2 ) );
	}

	return (int) $post_id;
}

/**
 * Optimize an uploaded or sideloaded image to WebP (1400px max, quality 80).
 * Falls back to JPEG q80 when the server image editor lacks WebP support.
 *
 * Updates $file and $mime in place when the file extension/format changes.
 *
 * @param string $file Absolute path to the image.
 * @param string $mime Image mime type.
 * @return bool
 */
function owg_optimize_image_file( string &$file, string &$mime ): bool {
	if ( ! $file || ! is_file( $file ) ) {
		return false;
	}
	$limit = OWG_MAX_PHOTO_MB * 1024 * 1024;
	if ( ! function_exists( 'wp_get_image_editor' ) ) {
		return false;
	}

	$editor = wp_get_image_editor( $file );
	if ( is_wp_error( $editor ) ) {
		return false;
	}

	$dim = $editor->get_size();
	$max = max( (int) ( $dim['width'] ?? 0 ), (int) ( $dim['height'] ?? 0 ) );

	$supports_webp = wp_image_editor_supports( array( 'mime_type' => 'image/webp' ) );
	$target_mime   = $supports_webp ? 'image/webp' : 'image/jpeg';
	$target_ext    = $supports_webp ? 'webp' : 'jpg';
	$quality       = OWG_PHOTO_QUALITY;

	// If already in the target format, within 1400px, and under 350 KB, skip re-encoding.
	$size = (int) @filesize( $file );
	if ( $mime === $target_mime && $max <= OWG_PHOTO_MAX_DIMENSION && $size > 0 && $size <= 350 * 1024 ) {
		return true;
	}

	if ( $max > OWG_PHOTO_MAX_DIMENSION ) {
		$editor->resize( OWG_PHOTO_MAX_DIMENSION, OWG_PHOTO_MAX_DIMENSION, false );
	}

	$info        = pathinfo( $file );
	$dir         = isset( $info['dirname'] ) ? (string) $info['dirname'] : '';
	$base_name   = isset( $info['filename'] ) ? (string) $info['filename'] : 'photo';
	$target_file = ( $dir ? $dir . DIRECTORY_SEPARATOR : '' ) . $base_name . '.' . $target_ext;

	for ( $attempt = 0; $attempt < 6; $attempt++ ) {
		$editor->set_quality( $quality );
		$tmp   = $target_file . '.owg-' . $attempt . '.' . $target_ext;
		$saved = $editor->save( $tmp, $target_mime );
		if ( is_wp_error( $saved ) || empty( $saved['path'] ) ) {
			@unlink( $tmp );
			return false;
		}
		$out   = (string) $saved['path'];
		$bytes = (int) @filesize( $out );
		if ( $bytes > 0 && $bytes <= $limit ) {
			$old_file = $file;
			$ok       = @rename( $out, $target_file );
			if ( ! $ok ) {
				$ok = @copy( $out, $target_file );
				@unlink( $out );
			}
			if ( $ok ) {
				if ( $old_file !== $target_file && is_file( $old_file ) ) {
					@unlink( $old_file );
				}
				$file = $target_file;
				$mime = $target_mime;
			}
			return (bool) $ok;
		}
		@unlink( $out );

		$dim = $editor->get_size();
		$w   = max( 1, (int) round( (int) $dim['width'] * 0.85 ) );
		$h   = max( 1, (int) round( (int) $dim['height'] * 0.85 ) );
		if ( $w < 640 || $h < 640 ) {
			return false;
		}
		$editor->resize( $w, $h, false );
		$quality = max( 70, $quality - 5 );
	}

	return false;
}

/**
 * Extract a clean SEO subject string for a listing photo based on its category.
 *
 * - Motors: car make/brand + model + year (+ title context).
 * - Cosmetics: cosmetics product / brand name (+ shade/size when available).
 * - Property: property size / layout (e.g. Studio, 2BHK, 3 BR, sqft) + title.
 * - Other categories: listing title.
 *
 * @param int    $post_id        Listing ID.
 * @param string $fallback_title Fallback title if post has none yet.
 * @return string
 */
function owg_photo_seo_subject( int $post_id, string $fallback_title = '' ): string {
	$title = $post_id > 0 ? trim( (string) get_the_title( $post_id ) ) : trim( $fallback_title );
	if ( '' === $title ) {
		$title = trim( $fallback_title );
	}
	if ( $post_id <= 0 ) {
		return '' !== $title ? $title : 'ohhwowgo listing';
	}

	$category_slug = owg_listing_category( $post_id );
	$attrs_raw     = function_exists( 'owg_attributes' ) ? owg_attributes( $post_id ) : array();
	$attrs         = array();
	foreach ( (array) $attrs_raw as $k => $v ) {
		$key = strtolower( trim( (string) $k ) );
		$val = trim( (string) $v );
		if ( '' !== $key && '' !== $val ) {
			$attrs[ $key ] = $val;
		}
	}

	$seen_tokens   = array();
	$append_unique = static function ( array &$parts, string $value ) use ( &$seen_tokens ): void {
		$value = trim( preg_replace( '/\s+/', ' ', $value ) ?? '' );
		if ( '' === $value ) {
			return;
		}
		$kept = array();
		foreach ( explode( ' ', $value ) as $word ) {
			$tok = strtolower( preg_replace( '/[^a-z0-9]/i', '', $word ) ?? '' );
			if ( '' === $tok ) {
				continue;
			}
			if ( isset( $seen_tokens[ $tok ] ) ) {
				continue;
			}
			$seen_tokens[ $tok ] = true;
			$kept[]              = $word;
		}
		if ( $kept ) {
			$parts[] = implode( ' ', $kept );
		}
	};

	$parts = array();

	if ( 'motors' === $category_slug ) {
		$year  = $attrs['year'] ?? $attrs['model year'] ?? '';
		$make  = $attrs['make'] ?? $attrs['brand'] ?? '';
		$model = $attrs['model'] ?? $attrs['car model'] ?? '';
		$trim  = $attrs['trim'] ?? $attrs['variant'] ?? '';
		$append_unique( $parts, $make );
		$append_unique( $parts, $model );
		$append_unique( $parts, $year );
		$append_unique( $parts, $trim );
		$append_unique( $parts, $title );
	} elseif ( 'cosmetics' === $category_slug ) {
		$brand   = $attrs['brand'] ?? '';
		$product = $attrs['product'] ?? $attrs['product name'] ?? $attrs['item'] ?? '';
		$shade   = $attrs['shade'] ?? $attrs['color'] ?? $attrs['colour'] ?? '';
		$size    = $attrs['size'] ?? $attrs['volume'] ?? $attrs['weight'] ?? '';
		$append_unique( $parts, $brand );
		$append_unique( $parts, $product );
		$append_unique( $parts, $title );
		$append_unique( $parts, $shade );
		$append_unique( $parts, $size );
	} elseif ( 'property' === $category_slug ) {
		$size_attr = $attrs['size'] ?? $attrs['area'] ?? $attrs['built-up'] ?? $attrs['sqft'] ?? '';
		$beds_attr = $attrs['bhk'] ?? $attrs['bedrooms'] ?? $attrs['beds'] ?? $attrs['room'] ?? $attrs['type'] ?? '';
		$raw_text  = $title . ' ' . wp_strip_all_tags( (string) get_post_field( 'post_content', $post_id ) );

		// Put explicit property layout/size first (e.g. "2BHK", "Studio", "3 Bedroom", "1200 sqft").
		if ( '' !== $beds_attr ) {
			if ( preg_match( '/^\d+$/', $beds_attr ) ) {
				$append_unique( $parts, $beds_attr . 'BHK' );
			} else {
				$append_unique( $parts, $beds_attr );
			}
		} elseif ( preg_match( '/\b(studio|penthouse|duplex|townhouse|villa|\d+\s*(?:bhk|br|bed(?:room)?s?))\b/i', $raw_text, $m ) ) {
			$append_unique( $parts, strtoupper( preg_replace( '/\s+/', '', $m[1] ) ?? $m[1] ) === $m[1] ? $m[1] : ( preg_match( '/bhk|br/i', $m[1] ) ? strtoupper( preg_replace( '/\s+/', '', $m[1] ) ?? $m[1] ) : ucwords( strtolower( $m[1] ) ) ) );
		}

		if ( '' !== $size_attr ) {
			$append_unique( $parts, $size_attr );
		} elseif ( preg_match( '/\b(\d{3,5}\s*(?:sq\.?\s*ft|sqft|sqm|m2))\b/i', $raw_text, $m ) ) {
			$append_unique( $parts, $m[1] );
		}

		$append_unique( $parts, $title );
	} else {
		$append_unique( $parts, $title );
	}

	$subject = trim( implode( ' ', $parts ) );
	return '' !== $subject ? $subject : 'ohhwowgo listing';
}

/**
 * A clean, search-friendly file name for an uploaded photo.
 *
 * @param string $title   Listing title (fallback).
 * @param int    $index   1-based photo number.
 * @param int    $post_id Optional listing ID for category-aware SEO naming.
 * @return string
 */
function owg_seo_photo_basename( string $title, int $index, int $post_id = 0 ): string {
	$subject = $post_id > 0 ? owg_photo_seo_subject( $post_id, $title ) : $title;
	if ( $post_id > 0 ) {
		$city = owg_listing_city_label( $post_id );
		if ( '' !== $city && false === stripos( $subject, $city ) ) {
			$subject .= ' ' . $city;
		}
	}

	$base = sanitize_title( $subject );
	if ( strlen( $base ) > 80 ) {
		$base = substr( $base, 0, 80 );
		$cut  = strrpos( $base, '-' );
		if ( false !== $cut && $cut > 30 ) {
			$base = substr( $base, 0, $cut );
		}
		$base = rtrim( $base, '-' );
	}
	if ( '' === $base ) {
		$base = 'ohhwowgo-photo';
	}
	return $base . '-' . max( 1, $index );
}

/**
 * Rename an uploaded file to its SEO name without changing the extension.
 *
 * @param string $file    Absolute path.
 * @param string $title   Listing title.
 * @param int    $index   1-based photo number.
 * @param int    $post_id Optional listing ID for category-aware SEO naming.
 * @return string The new path (or the original on failure).
 */
function owg_rename_uploaded_photo( string $file, string $title, int $index, int $post_id = 0 ): string {
	if ( ! $file || ! is_file( $file ) ) {
		return $file;
	}
	$info = pathinfo( $file );
	$ext  = isset( $info['extension'] ) ? strtolower( (string) $info['extension'] ) : 'jpg';
	$dir  = (string) ( $info['dirname'] ?? '' );
	if ( '' === $dir || ! is_dir( $dir ) ) {
		return $file;
	}
	$name = wp_unique_filename( $dir, owg_seo_photo_basename( $title, $index, $post_id ) . '.' . $ext );
	$new  = trailingslashit( $dir ) . $name;
	return @rename( $file, $new ) ? $new : $file;
}

/**
 * SEO alt text for a listing photo.
 *
 * @param int $post_id Listing ID.
 * @param int $index   1-based photo number.
 * @return string
 */
function owg_photo_alt_text( int $post_id, int $index = 1 ): string {
	$subject  = owg_photo_seo_subject( $post_id );
	$category = owg_get_category( owg_listing_category( $post_id ) );
	$city     = owg_listing_city_label( $post_id );
	$market   = owg_get_market( owg_listing_market( $post_id ) );

	$parts = array( $subject );
	if ( $category && ! empty( $category['name'] ) && false === stripos( $subject, (string) $category['name'] ) ) {
		$parts[] = (string) $category['name'];
	}
	$loc = array();
	if ( $city && false === stripos( $subject, $city ) ) {
		$loc[] = $city;
	}
	if ( $market && ! empty( $market['name'] ) && false === stripos( $subject, (string) $market['name'] ) ) {
		$loc[] = (string) $market['name'];
	}
	if ( $loc ) {
		$parts[] = implode( ', ', $loc );
	}

	$alt = implode( ' – ', array_filter( $parts ) );
	if ( $index > 1 ) {
		$alt .= ' – photo ' . $index;
	}
	return $alt;
}

/**
 * Refresh SEO alt text for a listing's featured image and gallery attachments.
 *
 * @param int $post_id Listing ID.
 */
function owg_sync_listing_photo_alts( int $post_id ): void {
	if ( $post_id <= 0 ) {
		return;
	}
	$ids   = array();
	$thumb = (int) get_post_thumbnail_id( $post_id );
	if ( $thumb ) {
		$ids[] = $thumb;
	}
	$gallery = get_post_meta( $post_id, '_owg_gallery', true );
	if ( is_array( $gallery ) ) {
		foreach ( $gallery as $gid ) {
			$gid = (int) $gid;
			if ( $gid && ! in_array( $gid, $ids, true ) ) {
				$ids[] = $gid;
			}
		}
	}
	foreach ( $ids as $idx => $attach_id ) {
		update_post_meta( $attach_id, '_wp_attachment_image_alt', owg_photo_alt_text( $post_id, $idx + 1 ) );
	}
}

/**
 * Move valid uploads into the media library. The first becomes the featured image.
 *
 * @param int    $post_id Listing ID.
 * @param string $title   Listing title, used as attachment title/alt fallback.
 * @return int Number of photos stored.
 */
function owg_store_photos( int $post_id, string $title ): int {
	if ( empty( $_FILES['owg_photos'] ) || ! is_array( $_FILES['owg_photos'] ) ) {
		return 0;
	}

	$photos = owg_normalise_files( $_FILES['owg_photos'] );
	if ( ! $photos ) {
		return 0;
	}

	require_once ABSPATH . 'wp-admin/includes/file.php';
	require_once ABSPATH . 'wp-admin/includes/media.php';
	require_once ABSPATH . 'wp-admin/includes/image.php';

	$allowed  = array(
		'jpg|jpeg|jpe' => 'image/jpeg',
		'png'          => 'image/png',
		'webp'         => 'image/webp',
	);
	$overrides = array(
		'test_form' => false,
		'mimes'     => $allowed,
	);

	$stored     = 0;
	$gallery    = array();
	$first_done = false;

	foreach ( $photos as $photo ) {
		if ( $stored >= OWG_MAX_PHOTOS ) {
			break;
		}
		if ( UPLOAD_ERR_OK !== $photo['error'] || $photo['size'] > OWG_MAX_PHOTO_MB * 1024 * 1024 ) {
			continue;
		}
		$checked = wp_check_filetype_and_ext( $photo['tmp_name'], $photo['name'] );
		if ( empty( $checked['type'] ) || ! in_array( $checked['type'], array( 'image/jpeg', 'image/png', 'image/webp' ), true ) ) {
			continue;
		}

		$uploaded = wp_handle_upload( $photo, $overrides );
		if ( empty( $uploaded['file'] ) || ! empty( $uploaded['error'] ) ) {
			continue;
		}

		// Convert to WebP (1400px max, quality 80) with JPEG fallback.
		$opt_file = (string) $uploaded['file'];
		$opt_mime = (string) $checked['type'];
		owg_optimize_image_file( $opt_file, $opt_mime );
		$uploaded['file'] = owg_rename_uploaded_photo( $opt_file, $title, $stored + 1, $post_id );

		$attachment = array(
			'post_mime_type' => $opt_mime,
			'post_title'     => owg_photo_seo_subject( $post_id, $title ),
			'post_content'   => '',
			'post_status'    => 'inherit',
		);
		$attach_id = wp_insert_attachment( $attachment, $uploaded['file'], $post_id );
		if ( is_wp_error( $attach_id ) || ! $attach_id ) {
			continue;
		}

		$metadata = wp_generate_attachment_metadata( $attach_id, $uploaded['file'] );
		wp_update_attachment_metadata( $attach_id, $metadata );
		update_post_meta( $attach_id, '_wp_attachment_image_alt', owg_photo_alt_text( $post_id, $stored + 1 ) );

		if ( ! $first_done ) {
			set_post_thumbnail( $post_id, $attach_id );
			$first_done = true;
		} else {
			$gallery[] = (int) $attach_id;
		}
		$stored++;
	}

	if ( $gallery ) {
		update_post_meta( $post_id, '_owg_gallery', $gallery );
	}

	return $stored;
}

/**
 * Handle the front-end form.
 */
function owg_handle_submit_listing(): void {
	$post_page = owg_post_url();

	$nonce = isset( $_POST['owg_nonce'] ) ? sanitize_text_field( wp_unslash( $_POST['owg_nonce'] ) ) : '';
	if ( ! wp_verify_nonce( $nonce, 'owg_submit_listing' ) ) {
		wp_safe_redirect( add_query_arg( 'owg_error', 'nonce', $post_page ) );
		exit;
	}

	$token = preg_replace( '/[^A-Za-z0-9]/', '', owg_post_value( 'owg_token' ) );
	if ( strlen( $token ) < 16 ) {
		$token = wp_generate_password( 20, false, false );
	}

	$data = owg_collect_form();

	if ( '' !== $data['hp'] ) {
		wp_safe_redirect( add_query_arg( 'owg_error', 'spam', $post_page ) );
		exit;
	}

	$error = owg_validate_listing( $data );
	if ( ! $error ) {
		$error = owg_validate_photos( isset( $_FILES['owg_photos'] ) && is_array( $_FILES['owg_photos'] ) ? $_FILES['owg_photos'] : array() );
	}

	if ( $error ) {
		set_transient( 'owg_form_' . $token, $data, 15 * MINUTE_IN_SECONDS );
		wp_safe_redirect( add_query_arg( array( 'owg_error' => $error, 'owg_token' => $token ), $post_page ) );
		exit;
	}

	// Count only valid posts. A typo in a field must not lock someone out of the board.
	if ( ! owg_rate_hit( 'post', 3, 10 * MINUTE_IN_SECONDS ) ) {
		set_transient( 'owg_form_' . $token, $data, 15 * MINUTE_IN_SECONDS );
		wp_safe_redirect( add_query_arg( array( 'owg_error' => 'rate', 'owg_token' => $token ), $post_page ) );
		exit;
	}

	$post_id = owg_create_listing( $data );
	if ( is_wp_error( $post_id ) ) {
		wp_safe_redirect( add_query_arg( 'owg_error', 'upload', $post_page ) );
		exit;
	}

	owg_store_photos( (int) $post_id, $data['title'] );
	delete_transient( 'owg_form_' . $token );

	$market      = owg_get_market( $data['market'] );
	$category    = owg_get_category( $data['category'] );
	$should_mail = apply_filters( 'owg_notify_new_listing', true, $post_id );
	if ( $should_mail ) {
		$subject = sprintf(
			/* translators: %s: listing title. */
			__( 'New OhhWowGo listing: %s', 'ohhwowgo' ),
			$data['title']
		);
		$message = sprintf(
			"Title: %s\nMarket: %s\nCategory: %s\nCity: %s\nPrice: %s\nWhatsApp: %s\n\nEdit: %s\nView: %s",
			$data['title'],
			$market ? $market['name'] : $data['market'],
			$category ? $category['name'] : $data['category'],
			owg_city_name( $data['market'], $data['city'] ),
			$data['price'],
			$data['whatsapp'],
			admin_url( 'post.php?post=' . (int) $post_id . '&action=edit' ),
			get_permalink( $post_id )
		);
		wp_mail( get_option( 'admin_email' ), $subject, $message );
	}

	wp_safe_redirect( add_query_arg( 'owg_submitted', '1', get_permalink( $post_id ) ) );
	exit;
}

/**
 * Repopulate the form after a validation error.
 *
 * @return array<string, string>
 */
function owg_form_old(): array {
	if ( empty( $_GET['owg_token'] ) ) {
		return array();
	}
	$token = preg_replace( '/[^A-Za-z0-9]/', '', wp_unslash( $_GET['owg_token'] ) );
	if ( strlen( $token ) < 16 ) {
		return array();
	}
	$data = get_transient( 'owg_form_' . $token );
	return is_array( $data ) ? $data : array();
}
