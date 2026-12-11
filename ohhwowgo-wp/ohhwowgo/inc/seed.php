<?php
/**
 * First-run content: taxonomy terms and the two essential pages.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

/**
 * Insert a term if it is missing and store its presentation meta.
 *
 * @param string $slug Term slug.
 * @param string $name Term name.
 * @param string $taxonomy Taxonomy.
 * @param array<string, string> $meta Term meta.
 * @return int Term ID, or 0 on failure.
 */
function owg_ensure_term( string $slug, string $name, string $taxonomy, array $meta = array() ): int {
	$existing = term_exists( $slug, $taxonomy );
	if ( ! $existing ) {
		$existing = wp_insert_term(
			$name,
			$taxonomy,
			array(
				'slug' => $slug,
			)
		);
	}
	if ( is_wp_error( $existing ) ) {
		return 0;
	}
	$term_id = is_array( $existing ) ? (int) $existing['term_id'] : (int) $existing;
	foreach ( $meta as $key => $value ) {
		update_term_meta( $term_id, $key, $value );
	}
	return $term_id;
}

/**
 * Seed the market, category and city terms. Idempotent.
 */
function owg_seed_terms(): void {
	foreach ( owg_markets() as $slug => $market ) {
		owg_ensure_term(
			$slug,
			(string) $market['name'],
			'market',
			array(
				'_owg_short'    => (string) $market['short'],
				'_owg_currency' => (string) $market['currency'],
				'_owg_blurb'    => (string) $market['blurb'],
			)
		);

		foreach ( $market['cities'] as $city_slug => $city_name ) {
			owg_ensure_term(
				(string) $city_slug,
				(string) $city_name,
				'listing_city',
				array(
					'_owg_market' => (string) $slug,
				)
			);
		}
	}

	foreach ( owg_categories() as $slug => $category ) {
		$art = (array) $category['art'];
		owg_ensure_term(
			(string) $slug,
			(string) $category['name'],
			'listing_category',
			array(
				'_owg_icon'     => (string) $category['icon'],
				'_owg_blurb'    => (string) $category['blurb'],
				'_owg_keywords' => (string) $category['keywords'],
				'_owg_color_1'  => (string) ( $art[0] ?? '#ff8a00' ),
				'_owg_color_2'  => (string) ( $art[1] ?? '#d81b60' ),
			)
		);
	}

	update_option( 'owg_seeded_v1', '1' );
}

/**
 * Create the posting page and the safety page. Existing pages are never overwritten.
 */
function owg_create_pages(): void {
	$post_page = get_page_by_path( 'post' );
	if ( ! $post_page ) {
		$post_id = wp_insert_post(
			array(
				'post_type'    => 'page',
				'post_status'  => 'publish',
				'post_title'   => __( 'Post a free ad', 'ohhwowgo' ),
				'post_name'    => 'post',
				'post_content' => '',
			)
		);
		if ( $post_id && ! is_wp_error( $post_id ) ) {
			update_post_meta( $post_id, '_wp_page_template', 'page-post-listing.php' );
		}
	} elseif ( 'page-post-listing.php' !== get_post_meta( $post_page->ID, '_wp_page_template', true ) ) {
		update_post_meta( $post_page->ID, '_wp_page_template', 'page-post-listing.php' );
	}

	$safety_page = get_page_by_path( 'safety' );
	if ( ! $safety_page ) {
		$content = '<h2>Meet in a safe place</h2>'
			. '<p>Meet in a public place during daylight, bring someone with you, and inspect the item before you pay. For vehicles, ask for the registration card and chassis number, and meet at a workshop or testing centre.</p>'
			. '<h2>Never send money in advance</h2>'
			. '<p>OhhWowGo does not hold payments, offer escrow or ask you to pay a deposit to unlock an ad. Anyone who asks for a booking fee, courier fee or advance transfer before you have seen the item is a red flag.</p>'
			. '<h2>Keep the conversation on WhatsApp</h2>'
			. '<p>Chat through the WhatsApp button on the listing. Be cautious if the seller refuses to meet, sends another person, or pushes you to decide within minutes.</p>'
			. '<h2>What cannot be posted</h2>'
			. '<p>No stolen goods, weapons, drugs, counterfeit products, live animals shipped in cargo, recalled safety equipment, or anything illegal in Oman or the UAE. Listings that break these rules are removed.</p>'
			. '<h2>Report an ad</h2>'
			. '<p>Use the report link on the listing or email the site admin. Include the listing URL and what is wrong. Reports are reviewed as soon as possible.</p>';

		wp_insert_post(
			array(
				'post_type'    => 'page',
				'post_status'  => 'publish',
				'post_title'   => __( 'Safety & posting rules', 'ohhwowgo' ),
				'post_name'    => 'safety',
				'post_content' => $content,
			)
		);
	}

	if ( ! get_option( 'permalink_structure' ) ) {
		update_option( 'permalink_structure', '/%postname%/' );
	}
	if ( 'open' === get_option( 'default_comment_status' ) ) {
		update_option( 'default_comment_status', 'closed' );
	}
	if ( in_array( get_option( 'blogname' ), array( '', 'My WordPress Site', 'WordPress' ), true ) ) {
		update_option( 'blogname', 'OhhWowGo' );
	}
	if ( 'Just another WordPress site' === get_option( 'blogdescription' ) || ! get_option( 'blogdescription' ) ) {
		update_option( 'blogdescription', 'Buy smart. Sell fast. Free classifieds for Oman and the UAE.' );
	}
}
