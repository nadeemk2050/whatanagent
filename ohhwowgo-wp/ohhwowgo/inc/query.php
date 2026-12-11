<?php
/**
 * Rewrites, archive queries and expiry.
 *
 * The public URL structure is:
 *   /                          home
 *   /uae/  /oman/              market hubs
 *   /uae/motors/               market + category
 *   /browse/motors/            category across both markets (taxonomy archive)
 *   /listing/<slug>/           one listing
 *   /sitemap.xml  /llms.txt    generated feeds
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

add_action( 'init', 'owg_register_rewrites', 10 );

/**
 * Register the pretty URLs used by the marketplace.
 */
function owg_register_rewrites(): void {
	$markets = array_map(
		static function ( $slug ) {
			return preg_quote( (string) $slug, '/' );
		},
		array_keys( owg_markets() )
	);
	$market_re = implode( '|', $markets );

	add_rewrite_rule( '^(' . $market_re . ')/page/([0-9]{1,4})/?$', 'index.php?owg_market=$matches[1]&owg_paged=$matches[2]', 'top' );
	add_rewrite_rule( '^(' . $market_re . ')/([^/]+)/page/([0-9]{1,4})/?$', 'index.php?owg_market=$matches[1]&owg_category=$matches[2]&owg_paged=$matches[3]', 'top' );
	add_rewrite_rule( '^(' . $market_re . ')/([^/]+)/?$', 'index.php?owg_market=$matches[1]&owg_category=$matches[2]', 'top' );
	add_rewrite_rule( '^(' . $market_re . ')/?$', 'index.php?owg_market=$matches[1]', 'top' );

	add_rewrite_rule( '^sitemap\.xml$', 'index.php?owg_sitemap=1', 'top' );
	add_rewrite_rule( '^llms\.txt$', 'index.php?owg_llms=1', 'top' );
}

add_filter( 'query_vars', 'owg_query_vars' );

/**
 * @param string[] $vars Public query vars.
 * @return string[]
 */
function owg_query_vars( array $vars ): array {
	$vars[] = 'owg_market';
	$vars[] = 'owg_category';
	$vars[] = 'owg_paged';
	$vars[] = 'owg_kw';
	$vars[] = 'owg_sitemap';
	$vars[] = 'owg_llms';
	return $vars;
}

add_filter( 'template_include', 'owg_template_include' );

/**
 * Load the market template for custom hubs and 404 unknown markets/categories.
 *
 * @param string $template Current template path.
 * @return string
 */
function owg_template_include( string $template ): string {
	$market = (string) get_query_var( 'owg_market' );
	if ( ! $market ) {
		return $template;
	}

	if ( ! owg_get_market( $market ) ) {
		return owg_force_404();
	}

	$category = (string) get_query_var( 'owg_category' );
	if ( $category && ! get_term_by( 'slug', $category, 'listing_category' ) ) {
		return owg_force_404();
	}

	$found = locate_template( array( 'templates/market.php' ) );
	return $found ? $found : $template;
}

/**
 * Set a 404 and return the 404 template path.
 */
function owg_force_404(): string {
	global $wp_query;
	$wp_query->set_404();
	status_header( 404 );
	nocache_headers();
	$template = get_404_template();
	return $template ? $template : get_index_template();
}

add_action( 'template_redirect', 'owg_prepare_hub_request', 1 );

/**
 * A custom hub route has no WordPress object, so the main query looks like the
 * blog home. Stop the canonical redirect from sending /uae/ to / before our
 * template loads.
 */
function owg_prepare_hub_request(): void {
	if ( ! get_query_var( 'owg_market' ) ) {
		return;
	}
	global $wp_query;
	$wp_query->is_home       = false;
	$wp_query->is_front_page = false;
	$wp_query->is_404        = false;
	remove_action( 'template_redirect', 'redirect_canonical' );
}

add_action( 'template_redirect', 'owg_block_expired_listings' );

/**
 * Expired listings disappear completely instead of lingering as dead pages.
 */
function owg_block_expired_listings(): void {
	if ( is_singular( 'listing' ) ) {
		$post_id = get_queried_object_id();
		if ( $post_id && owg_is_expired( $post_id ) ) {
			owg_force_404();
		}
	}
}

add_action( 'template_redirect', 'owg_redirect_root_listing_slug', 1 );

/**
 * A listing that used to live at the site root (for example an indexed
 * /beautiful-faces-fresh-faces URL) should 301 to its canonical /listing/…
 * URL instead of showing a 404. Only runs on a 404 and only for a root-level
 * path that exactly matches a published listing slug.
 */
function owg_redirect_root_listing_slug(): void {
	if ( ! is_404() || is_admin() || wp_doing_ajax() || is_feed() || is_preview() ) {
		return;
	}

	$path = (string) wp_parse_url( (string) ( $_SERVER['REQUEST_URI'] ?? '' ), PHP_URL_PATH );
	$home = (string) wp_parse_url( home_url( '/' ), PHP_URL_PATH );
	if ( '' !== $home && '/' !== $home && 0 === strpos( $path, $home ) ) {
		$path = substr( $path, strlen( $home ) );
	}

	$raw = trim( $path, '/' );
	if ( '' === $raw || false !== strpos( $raw, '/' ) ) {
		return;
	}
	$slug = sanitize_title( $raw );
	if ( '' === $slug ) {
		return;
	}

	$found = get_posts(
		array(
			'post_type'      => 'listing',
			'post_status'    => 'publish',
			'posts_per_page' => 1,
			'fields'         => 'ids',
			'name'           => $slug,
			'no_found_rows'  => true,
		)
	);
	if ( $found ) {
		wp_safe_redirect( get_permalink( (int) $found[0] ), 301 );
		exit;
	}
}

add_action( 'pre_get_posts', 'owg_pre_get_posts' );

/**
 * Apply expiry and filters to the native category archive and site search.
 *
 * @param WP_Query $query Query being prepared.
 */
function owg_pre_get_posts( WP_Query $query ): void {
	if ( is_admin() || ! $query->is_main_query() ) {
		return;
	}

	$is_category = $query->is_tax( 'listing_category' );
	$is_search   = $query->is_search();
	if ( ! $is_category && ! $is_search ) {
		return;
	}

	$query->set( 'post_type', 'listing' );
	$query->set( 'posts_per_page', $is_search ? 24 : 18 );

	$filters = owg_read_filters();

	if ( $is_search ) {
		$tax_query = (array) $query->get( 'tax_query' );
		if ( $filters['market'] && owg_get_market( $filters['market'] ) ) {
			$tax_query[] = array(
				'taxonomy' => 'market',
				'field'    => 'slug',
				'terms'    => $filters['market'],
			);
		}
		if ( $filters['category'] && owg_get_category( $filters['category'] ) ) {
			$tax_query[] = array(
				'taxonomy' => 'listing_category',
				'field'    => 'slug',
				'terms'    => $filters['category'],
			);
		}
		if ( $tax_query ) {
			if ( count( $tax_query ) > 1 ) {
				$tax_query['relation'] = 'AND';
			}
			$query->set( 'tax_query', $tax_query );
		}
	} else {
		$tax_query = (array) $query->get( 'tax_query' );
		if ( $filters['market'] && owg_get_market( $filters['market'] ) ) {
			$tax_query[] = array(
				'taxonomy' => 'market',
				'field'    => 'slug',
				'terms'    => $filters['market'],
			);
		}
		if ( $filters['city'] ) {
			$tax_query[] = array(
				'taxonomy' => 'listing_city',
				'field'    => 'slug',
				'terms'    => $filters['city'],
			);
		}
		if ( $tax_query ) {
			if ( count( $tax_query ) > 1 ) {
				$tax_query['relation'] = 'AND';
			}
			$query->set( 'tax_query', $tax_query );
		}
	}

	$meta_query   = (array) $query->get( 'meta_query' );
	$meta_query[] = owg_live_meta_clause();

	// The filter bar uses `kw`, not `s`, so a keyword on a category page stays a
	// taxonomy archive instead of switching the main query to search.
	if ( $is_category && ! empty( $filters['kw'] ) ) {
		$query->set( 'owg_kw', $filters['kw'] );
	}

	if ( $filters['type'] && owg_get_type( $filters['type'] ) ) {
		$meta_query[] = array(
			'key'     => '_owg_type',
			'value'   => $filters['type'],
			'compare' => '=',
		);
	}

	if ( '' !== $filters['min'] || '' !== $filters['max'] ) {
		$meta_query[] = array(
			'key'     => '_owg_price',
			'value'   => array(
				'' === $filters['min'] ? 0 : (float) $filters['min'],
				'' === $filters['max'] ? 999999999 : (float) $filters['max'],
			),
			'compare' => 'BETWEEN',
			'type'    => 'NUMERIC',
		);
	}

	$query->set( 'meta_query', $meta_query );

	if ( 'price-asc' === $filters['sort'] || 'price-desc' === $filters['sort'] ) {
		$query->set( 'meta_key', '_owg_price' );
		$query->set( 'orderby', 'meta_value_num' );
		$query->set( 'order', 'price-asc' === $filters['sort'] ? 'ASC' : 'DESC' );
	}
}

add_filter( 'posts_where', 'owg_keyword_where', 10, 2 );

/**
 * Keyword filter for category archives, kept separate from WordPress search so
 * the request remains a taxonomy page (and the template stays the category).
 *
 * @param string   $where SQL WHERE clause.
 * @param WP_Query $query Query being built.
 * @return string
 */
function owg_keyword_where( string $where, WP_Query $query ): string {
	if ( is_admin() || ! $query->is_main_query() || ! $query->is_tax( 'listing_category' ) ) {
		return $where;
	}
	$keyword = (string) $query->get( 'owg_kw' );
	if ( '' === $keyword ) {
		return $where;
	}
	global $wpdb;
	$like = '%' . $wpdb->esc_like( $keyword ) . '%';
	$where .= $wpdb->prepare(
		" AND ({$wpdb->posts}.post_title LIKE %s OR {$wpdb->posts}.post_content LIKE %s OR {$wpdb->posts}.post_excerpt LIKE %s)",
		$like,
		$like,
		$like
	);
	return $where;
}

add_action( 'init', 'owg_schedule_expiry' );

function owg_schedule_expiry(): void {
	if ( ! wp_next_scheduled( 'owg_expire_listings' ) ) {
		wp_schedule_event( time() + HOUR_IN_SECONDS, 'hourly', 'owg_expire_listings' );
	}
}

add_action( 'owg_expire_listings', 'owg_expire_listings_run' );

/**
 * Move listings past their expiry date to draft. They keep their data, so a
 * seller can be asked to renew without retyping the ad.
 */
function owg_expire_listings_run(): void {
	$today = current_time( 'Y-m-d' );
	$ids   = get_posts(
		array(
			'post_type'      => 'listing',
			'post_status'    => 'publish',
			'posts_per_page' => 500,
			'fields'         => 'ids',
			'meta_query'     => array(
				array(
					'key'     => '_owg_expires_at',
					'value'   => $today,
					'compare' => '<',
					'type'    => 'DATE',
				),
			),
		)
	);

	foreach ( $ids as $post_id ) {
		wp_update_post(
			array(
				'ID'          => (int) $post_id,
				'post_status' => 'draft',
			)
		);
		update_post_meta( (int) $post_id, '_owg_expired_notice', current_time( 'mysql' ) );
	}
}

/**
 * Pagination for a custom hub query.
 *
 * @param WP_Query $query   Query.
 * @param string   $base    Base URL ending with a slash, with /page/%#%/ appended.
 * @param int      $current Current page.
 * @param array<string, mixed> $args Extra query args to preserve.
 */
function owg_hub_pagination( WP_Query $query, string $base, int $current, array $args = array() ): void {
	$total = (int) $query->max_num_pages;
	if ( $total < 2 ) {
		return;
	}
	$args = array_filter(
		$args,
		static function ( $value ) {
			return '' !== $value && null !== $value;
		}
	);
	$links = paginate_links(
		array(
			'base'      => trailingslashit( $base ) . 'page/%#%/',
			'format'    => '',
			'current'   => max( 1, $current ),
			'total'     => $total,
			'add_args'  => $args,
			'prev_text' => '← ' . __( 'Previous', 'ohhwowgo' ),
			'next_text' => __( 'Next', 'ohhwowgo' ) . ' →',
			'type'      => 'array',
		)
	);
	if ( ! $links ) {
		return;
	}
	echo '<nav class="pager" aria-label="' . esc_attr__( 'Listings pages', 'ohhwowgo' ) . '">';
	foreach ( $links as $link ) {
		echo wp_kses_post( $link );
	}
	echo '</nav>';
}
