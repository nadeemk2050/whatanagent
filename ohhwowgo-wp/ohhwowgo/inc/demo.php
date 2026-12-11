<?php
/**
 * Shared demo importer used by WP-CLI and the admin-only REST endpoint.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

/**
 * Import or remove the fictional demo catalogue.
 *
 * @param array{fresh?: bool, remove?: bool} $options Import options.
 * @return array{created: int, skipped: int, removed: int}
 */
function owg_import_demo_listings( array $options = array() ): array {
	$result = array(
		'created' => 0,
		'skipped' => 0,
		'removed' => 0,
	);

	$file = get_template_directory() . '/inc/data/demo-listings.json';
	if ( ! file_exists( $file ) ) {
		return $result;
	}
	$data = json_decode( (string) file_get_contents( $file ), true );
	if ( ! is_array( $data ) || empty( $data['listings'] ) ) {
		return $result;
	}

	owg_seed_terms();

	$fresh  = ! empty( $options['fresh'] );
	$remove = ! empty( $options['remove'] );

	if ( $fresh || $remove ) {
		$old = get_posts(
			array(
				'post_type'      => 'listing',
				'post_status'    => 'any',
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'meta_key'       => '_owg_demo_id',
			)
		);
		foreach ( $old as $old_id ) {
			wp_delete_post( (int) $old_id, true );
		}
		$result['removed'] = count( $old );
		if ( $remove ) {
			return $result;
		}
	}

	foreach ( $data['listings'] as $item ) {
		$demo_id = (string) ( $item['id'] ?? '' );
		if ( ! $demo_id ) {
			continue;
		}

		$existing = get_posts(
			array(
				'post_type'      => 'listing',
				'post_status'    => 'any',
				'posts_per_page' => 1,
				'fields'         => 'ids',
				'meta_key'       => '_owg_demo_id',
				'meta_value'     => $demo_id,
			)
		);
		if ( $existing ) {
			$result['skipped']++;
			continue;
		}

		$market      = (string) ( $item['country'] ?? '' );
		$category    = (string) ( $item['category'] ?? '' );
		$city        = (string) ( $item['city'] ?? '' );
		$type        = (string) ( $item['type'] ?? 'sell' );
		$seller_data = is_array( $item['seller'] ?? null ) ? $item['seller'] : array();
		$seller      = (string) ( $seller_data['name'] ?? 'OhhWowGo seller' );
		$whatsapp    = preg_replace( '/\D+/', '', (string) ( $seller_data['whatsapp'] ?? '' ) );
		$description = (string) ( $item['description'] ?? '' );
		$date        = (string) ( $item['publishedAt'] ?? current_time( 'Y-m-d' ) );
		$expires     = (string) ( $item['expiresAt'] ?? '' );

		$post_id = wp_insert_post(
			array(
				'post_type'    => 'listing',
				'post_status'  => 'publish',
				'post_title'   => sanitize_text_field( (string) ( $item['title'] ?? '' ) ),
				'post_content' => $description,
				'post_excerpt' => wp_trim_words( wp_strip_all_tags( $description ), 30, '…' ),
				'post_date'    => $date . ' 10:00:00',
			),
			true
		);
		if ( is_wp_error( $post_id ) ) {
			continue;
		}

		wp_set_object_terms( $post_id, array( $market ), 'market', false );
		wp_set_object_terms( $post_id, array( $category ), 'listing_category', false );
		wp_set_object_terms( $post_id, array( $city ), 'listing_city', false );

		update_post_meta( $post_id, '_owg_demo_id', $demo_id );
		update_post_meta( $post_id, '_owg_type', $type );
		update_post_meta( $post_id, '_owg_price_unit', (string) ( $item['priceUnit'] ?? 'total' ) );
		update_post_meta( $post_id, '_owg_price_from', ! empty( $item['priceFrom'] ) ? '1' : '' );
		update_post_meta( $post_id, '_owg_negotiable', ! empty( $item['negotiable'] ) ? '1' : '' );
		update_post_meta( $post_id, '_owg_condition', (string) ( $item['condition'] ?? '' ) );
		update_post_meta( $post_id, '_owg_seller_name', $seller );
		update_post_meta( $post_id, '_owg_whatsapp', $whatsapp );
		update_post_meta( $post_id, '_owg_area', (string) ( $item['area'] ?? '' ) );
		update_post_meta( $post_id, '_owg_verified', ! empty( $seller_data['verified'] ) ? '1' : '' );
		update_post_meta( $post_id, '_owg_expires_at', $expires ? $expires : wp_date( 'Y-m-d', time() + 180 * DAY_IN_SECONDS ) );
		update_post_meta( $post_id, '_owg_attributes', is_array( $item['attributes'] ?? null ) ? $item['attributes'] : array() );

		if ( isset( $item['price'] ) && '' !== $item['price'] && null !== $item['price'] ) {
			update_post_meta( $post_id, '_owg_price', (string) (float) $item['price'] );
		}

		$result['created']++;
	}

	return $result;
}
