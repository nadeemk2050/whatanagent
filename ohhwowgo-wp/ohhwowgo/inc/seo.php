<?php
/**
 * SEO: titles, meta, canonical, JSON-LD, sitemap, llms.txt and robots.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

/**
 * Owner-supplied search and analytics values.
 *
 * Google Search Console, Bing Webmaster Tools and GA4 each issue their own
 * token or measurement id to the site owner. They live in options so the
 * settings screen (and the REST route) can update them without editing code.
 */
function owg_seo_setting( string $key ): string {
	return trim( (string) get_option( $key, '' ) );
}

function owg_gsc_verify(): string {
	$value = owg_seo_setting( 'owg_gsc_verify' );
	return preg_match( '/^[A-Za-z0-9_-]{10,200}$/', $value ) ? $value : '';
}

function owg_bing_verify(): string {
	$value = owg_seo_setting( 'owg_bing_verify' );
	return preg_match( '/^[A-Za-z0-9]{8,64}$/', $value ) ? $value : '';
}

function owg_ga4_id(): string {
	$value = strtoupper( owg_seo_setting( 'owg_ga4_id' ) );
	return preg_match( '/^G-[A-Z0-9]{4,20}$/', $value ) ? $value : '';
}

/**
 * IndexNow key. Generated once, then kept stable. IndexNow verifies it at the
 * site root, so the theme serves /{key}.txt (and /{key} for hosts that strip
 * the extension).
 */
function owg_indexnow_key(): string {
	$key = owg_seo_setting( 'owg_indexnow_key' );
	if ( preg_match( '/^[A-Za-z0-9-]{8,128}$/', $key ) ) {
		return $key;
	}
	try {
		$key = bin2hex( random_bytes( 16 ) );
	} catch ( \Throwable $e ) {
		$key = substr( md5( home_url( '/' ) . wp_salt( 'nonce' ) ), 0, 32 );
	}
	update_option( 'owg_indexnow_key', $key, false );
	return $key;
}

add_filter( 'document_title_parts', 'owg_document_title' );

/**
 * Titles for the marketplace pages.
 *
 * @param array<string, string> $parts Title parts.
 * @return array<string, string>
 */
function owg_document_title( array $parts ): array {
	if ( is_admin() ) {
		return $parts;
	}

	$context = owg_hub_context();
	if ( $context ) {
		$category = $context['category_data'];
		$market   = $context['market_data'];
		$parts['title'] = $category
			? sprintf( '%s in %s', $category['name'], $market['name'] )
			: sprintf( 'Buy and sell in %s', $market['name'] );
		return $parts;
	}

	if ( is_tax( 'listing_category' ) ) {
		$term = get_queried_object();
		if ( $term instanceof WP_Term ) {
			$parts['title'] = sprintf( '%s in Oman and the UAE', $term->name );
		}
	} elseif ( is_front_page() ) {
		$parts['title']   = __( 'Free classifieds in Oman & the UAE', 'ohhwowgo' );
		$parts['tagline'] = '';
	} elseif ( is_singular( 'listing' ) ) {
		$parts['title'] = get_the_title();
	} elseif ( is_page_template( 'page-post-listing.php' ) ) {
		$parts['title'] = __( 'Post a free ad', 'ohhwowgo' );
	} elseif ( is_search() ) {
		$parts['title'] = sprintf( __( 'Search results for “%s”', 'ohhwowgo' ), get_search_query() );
	}

	return $parts;
}

add_action( 'wp_head', 'owg_head_meta', 2 );

/**
 * Description, canonical, Open Graph and (on singular listings) structured data.
 */
function owg_head_meta(): void {
	$context    = owg_hub_context();
	$description = '';
	$canonical   = '';
	$image       = '';
	$type        = 'website';

	if ( is_front_page() ) {
		$description = __( 'Free classifieds in Oman and the UAE. Buy and sell cars, property, phones, jobs and more. Post free in a minute and chat on WhatsApp.', 'ohhwowgo' );
		$canonical   = home_url( '/' );
	} elseif ( $context ) {
		$market      = $context['market_data'];
		$category    = $context['category_data'];
		$description = $category
			? sprintf(
				/* translators: 1: category, 2: market, 3: currency. */
				__( 'Browse live %1$s listings in %2$s. Free to post, priced in %3$s, and every ad has a direct WhatsApp contact.', 'ohhwowgo' ),
				strtolower( $category['name'] ),
				$market['name'],
				$market['currency']
			)
			: sprintf(
				/* translators: 1: market, 2: currency. */
				__( 'Buy and sell in %1$s: motors, property, mobiles, jobs and services. Free posting, direct WhatsApp contact, prices in %2$s.', 'ohhwowgo' ),
				$market['name'],
				$market['currency']
			);
		$paged     = max( 1, (int) get_query_var( 'owg_paged' ) );
		$canonical = $category
			? owg_market_category_url( $context['market'], $context['category'], $paged )
			: owg_market_url( $context['market'], $paged );
	} elseif ( is_tax( 'listing_category' ) ) {
		$term = get_queried_object();
		if ( $term instanceof WP_Term ) {
			$description = sprintf(
				/* translators: %s: category name. */
				__( 'Browse live %s listings in Oman and the UAE. Free posting, real prices and direct WhatsApp contact on OhhWowGo.', 'ohhwowgo' ),
				strtolower( $term->name )
			);
			$link = get_term_link( $term );
			$canonical = is_wp_error( $link ) ? '' : $link;
			$paged = max( 1, (int) get_query_var( 'paged' ) );
			if ( $paged > 1 ) {
				$canonical = get_pagenum_link( $paged );
			}
		}
	} elseif ( is_singular() ) {
		$post_id     = get_queried_object_id();
		$description = owg_excerpt( (string) get_post_field( 'post_excerpt', $post_id ) ?: (string) get_post_field( 'post_content', $post_id ), 155 );
		$canonical   = (string) get_permalink( $post_id );
		$type        = is_singular( 'listing' ) ? 'product' : 'article';
		$photo       = owg_photo_id( $post_id );
		if ( $photo ) {
			$url = wp_get_attachment_image_url( $photo, 'owg-hero' );
			if ( $url ) {
				$image = $url;
			}
		}
	}

	if ( $description ) {
		echo '<meta name="description" content="' . esc_attr( $description ) . '">' . "\n";
	}

	// Filtered listings are useful to people but duplicate for crawlers.
	if ( $context && owg_has_filters() ) {
		$canonical = $context['category_data']
			? owg_market_category_url( $context['market'], $context['category'] )
			: owg_market_url( $context['market'] );
	} elseif ( is_tax( 'listing_category' ) && owg_has_filters() ) {
		$term = get_queried_object();
		if ( $term instanceof WP_Term ) {
			$link = get_term_link( $term );
			$canonical = is_wp_error( $link ) ? '' : $link;
		}
	}

	if ( $canonical && ! is_search() ) {
		echo '<link rel="canonical" href="' . esc_url( $canonical ) . '">' . "\n";
	}

	$title = wp_get_document_title();
	$url   = $canonical ?: home_url( '/' );
	echo '<meta property="og:title" content="' . esc_attr( $title ) . '">' . "\n";
	echo '<meta property="og:description" content="' . esc_attr( $description ) . '">' . "\n";
	echo '<meta property="og:url" content="' . esc_url( $url ) . '">' . "\n";
	echo '<meta property="og:type" content="' . esc_attr( $type ) . '">' . "\n";
	if ( $image ) {
		echo '<meta property="og:image" content="' . esc_url( $image ) . '">' . "\n";
		echo '<meta name="twitter:card" content="summary_large_image">' . "\n";
	} else {
		echo '<meta name="twitter:card" content="summary">' . "\n";
	}
	echo '<meta name="theme-color" content="#fff7f0">' . "\n";

	owg_verification_meta();
	owg_ga4_tag();

	if ( is_front_page() ) {
		owg_json_ld(
			array(
				'@context'        => 'https://schema.org',
				'@type'           => 'WebSite',
				'name'            => get_bloginfo( 'name' ),
				'url'             => home_url( '/' ),
				'description'     => $description,
				'inLanguage'      => 'en',
				'potentialAction' => array(
					'@type'       => 'SearchAction',
					'target'      => array(
						'@type'       => 'EntryPoint',
						'urlTemplate' => home_url( '/?s={search_term_string}' ),
					),
					'query-input' => 'required name=search_term_string',
				),
				'areaServed'      => array(
					array( '@type' => 'Country', 'name' => 'Oman' ),
					array( '@type' => 'Country', 'name' => 'United Arab Emirates' ),
				),
			)
		);
		owg_json_ld(
			array(
				'@context'   => 'https://schema.org',
				'@type'      => 'Organization',
				'name'       => get_bloginfo( 'name' ),
				'url'        => home_url( '/' ),
				'email'      => get_option( 'admin_email' ),
				'areaServed' => array( 'OM', 'AE' ),
			)
		);
	}

	if ( is_singular( 'listing' ) ) {
		$post_id = get_queried_object_id();
		owg_json_ld( owg_ld_listing( $post_id ) );

		$market   = owg_listing_market( $post_id );
		$category = owg_listing_category( $post_id );
		$crumbs   = array(
			array( 'name' => __( 'Home', 'ohhwowgo' ), 'url' => home_url( '/' ) ),
		);
		if ( $market ) {
			$crumbs[] = array(
				'name' => owg_get_market( $market )['name'] ?? $market,
				'url'  => owg_market_url( $market ),
			);
		}
		if ( $market && $category ) {
			$crumbs[] = array(
				'name' => owg_get_category( $category )['name'] ?? $category,
				'url'  => owg_market_category_url( $market, $category ),
			);
		}
		$crumbs[] = array( 'name' => get_the_title( $post_id ), 'url' => get_permalink( $post_id ) );
		owg_json_ld( owg_ld_breadcrumb( $crumbs ) );
	} elseif ( $context ) {
		$market   = $context['market_data'];
		$category = $context['category_data'];
		$crumbs   = array(
			array( 'name' => __( 'Home', 'ohhwowgo' ), 'url' => home_url( '/' ) ),
			array( 'name' => $market['name'], 'url' => owg_market_url( $context['market'] ) ),
		);
		if ( $category ) {
			$crumbs[] = array(
				'name' => $category['name'],
				'url'  => owg_market_category_url( $context['market'], $context['category'] ),
			);
		}
		owg_json_ld( owg_ld_breadcrumb( $crumbs ) );
	} elseif ( is_tax( 'listing_category' ) ) {
		$term = get_queried_object();
		if ( $term instanceof WP_Term ) {
			$link = get_term_link( $term );
			if ( ! is_wp_error( $link ) ) {
				owg_json_ld(
					owg_ld_breadcrumb(
						array(
							array( 'name' => __( 'Home', 'ohhwowgo' ), 'url' => home_url( '/' ) ),
							array( 'name' => $term->name, 'url' => $link ),
						)
					)
				);
			}
		}
	}
}

/**
 * Google Search Console and Bing Webmaster verification meta tags.
 */
function owg_verification_meta(): void {
	$gsc = owg_gsc_verify();
	if ( $gsc ) {
		echo '<meta name="google-site-verification" content="' . esc_attr( $gsc ) . '">' . "\n";
	}
	$bing = owg_bing_verify();
	if ( $bing ) {
		echo '<meta name="msvalidate.01" content="' . esc_attr( $bing ) . '">' . "\n";
	}
}

/**
 * GA4 with Consent Mode v2. Analytics storage starts denied; the footer banner
 * upgrades it only after the visitor accepts. That keeps the UAE cookie rule
 * and the privacy page honest.
 */
function owg_ga4_tag(): void {
	$id = owg_ga4_id();
	if ( ! $id ) {
		return;
	}
	?>
	<script async src="https://www.googletagmanager.com/gtag/js?id=<?php echo esc_attr( $id ); ?>"></script>
	<script>
		window.dataLayer = window.dataLayer || [];
		function gtag(){dataLayer.push(arguments);}
		gtag('js', new Date());
		gtag('consent', 'default', {
			analytics_storage: 'denied',
			ad_storage: 'denied',
			ad_user_data: 'denied',
			ad_personalization: 'denied'
		});
		gtag('config', '<?php echo esc_js( $id ); ?>', { anonymize_ip: true });
		try {
			if ( window.localStorage.getItem('owg_consent') === 'granted' ) {
				gtag('consent', 'update', { analytics_storage: 'granted' });
			}
		} catch (error) {}
	</script>
	<?php
}

/**
 * Rich result data for one listing.
 *
 * @param int $post_id Listing ID.
 * @return array<string, mixed>
 */
function owg_ld_listing( int $post_id ): array {
	$type     = (string) get_post_meta( $post_id, '_owg_type', true );
	$market   = owg_listing_market( $post_id );
	$category = owg_listing_category( $post_id );
	$city     = owg_listing_city( $post_id );
	$url      = (string) get_permalink( $post_id );
	$desc     = owg_excerpt( (string) get_post_field( 'post_content', $post_id ), 900 );
	$images   = array();
	foreach ( owg_gallery_ids( $post_id ) as $attachment_id ) {
		$img = wp_get_attachment_image_url( $attachment_id, 'owg-hero' );
		if ( $img ) {
			$images[] = $img;
		}
	}
	$market_data = owg_get_market( $market );
	$seller      = owg_seller_name( $post_id );
	$store_name  = (string) get_post_meta( $post_id, '_owg_store_name', true );
	$website     = owg_listing_website( $post_id );
	$price_data  = owg_price_data( $post_id );

	if ( 'job' === $type ) {
		$ld = array(
			'@context'          => 'https://schema.org',
			'@type'             => 'JobPosting',
			'title'             => get_the_title( $post_id ),
			'description'       => $desc,
			'datePosted'        => get_the_date( 'c', $post_id ),
			'url'               => $url,
			'hiringOrganization'=> array(
				'@type' => 'Organization',
				'name'  => $seller,
			),
			'jobLocation'       => array(
				'@type'   => 'Place',
				'address' => array(
					'@type'           => 'PostalAddress',
					'addressLocality' => $city ? owg_city_name( $market, $city ) : '',
					'addressCountry'  => $market_data['iso'] ?? '',
				),
			),
			'directApply'       => false,
		);
		if ( owg_expiry( $post_id ) ) {
			$ld['validThrough'] = owg_expiry( $post_id ) . 'T23:59:59+00:00';
		}
		if ( null !== $price_data['price'] ) {
			$ld['baseSalary'] = array(
				'@type'    => 'MonetaryAmount',
				'currency' => $price_data['currency'],
				'value'    => array(
					'@type'    => 'QuantitativeValue',
					'value'    => $price_data['price'],
					'unitText' => 'MONTH',
				),
			);
		}
		return $ld;
	}

	if ( 'wanted' === $type ) {
		return array(
			'@context'   => 'https://schema.org',
			'@type'      => 'Demand',
			'name'       => get_the_title( $post_id ),
			'description'=> $desc,
			'url'        => $url,
			'areaServed' => $city ? array( '@type' => 'City', 'name' => owg_city_name( $market, $city ) ) : array( '@type' => 'Country', 'name' => $market_data['name'] ?? $market ),
			'seller'     => array( '@type' => 'Person', 'name' => $seller ),
		);
	}

	$product = array(
		'@context'   => 'https://schema.org',
		'@type'      => 'Product',
		'name'       => get_the_title( $post_id ),
		'description'=> $desc,
		'category'   => owg_get_category( $category )['name'] ?? $category,
		'url'        => $url,
	);
	if ( $images ) {
		$product['image'] = $images;
	}

	$condition = (string) get_post_meta( $post_id, '_owg_condition', true );
	$conditions = array(
		'new'         => 'https://schema.org/NewCondition',
		'used'        => 'https://schema.org/UsedCondition',
		'refurbished' => 'https://schema.org/RefurbishedCondition',
	);
	if ( isset( $conditions[ $condition ] ) ) {
		$product['itemCondition'] = $conditions[ $condition ];
	}

	$attributes = owg_attributes( $post_id );
	if ( $attributes ) {
		$product['additionalProperty'] = array();
		foreach ( $attributes as $key => $value ) {
			$product['additionalProperty'][] = array(
				'@type' => 'PropertyValue',
				'name'  => $key,
				'value' => $value,
			);
		}
	}

	if ( null !== $price_data['price'] ) {
		$unit = '';
		if ( 'month' === $price_data['unit'] ) {
			$unit = 'MONTH';
		} elseif ( 'year' === $price_data['unit'] ) {
			$unit = 'YEAR';
		}
		$product['offers'] = array(
			'@type'           => 'Offer',
			'url'             => $url,
			'priceCurrency'   => $price_data['currency'],
			'price'           => $price_data['price'],
			'priceValidUntil' => owg_expiry( $post_id ),
			'availability'    => 'https://schema.org/InStock',
			'priceSpecification' => array(
				'@type'         => 'UnitPriceSpecification',
				'price'         => $price_data['price'],
				'priceCurrency' => $price_data['currency'],
			),
			'seller'          => array_filter(
				array(
					'@type' => $store_name ? 'Organization' : 'Person',
					'name'  => $store_name ?: $seller,
					'url'   => $website ?: null,
				)
			),
		);
		if ( $unit ) {
			$product['offers']['priceSpecification']['unitText'] = $unit;
		}
	}

	return $product;
}

add_filter( 'wp_robots', 'owg_robots' );

/**
 * @param array<string, bool|string> $robots Robot directives.
 * @return array<string, bool|string>
 */
function owg_robots( array $robots ): array {
	$context = owg_hub_context();
	$noindex = is_404()
		|| is_search()
		|| is_page_template( 'page-post-listing.php' )
		|| ( $context && owg_has_filters() )
		|| ( is_tax( 'listing_category' ) && owg_has_filters() );

	if ( $noindex ) {
		$robots['noindex'] = true;
		$robots['follow']  = true;
	}
	return $robots;
}

add_action( 'parse_request', 'owg_serve_llms_early', 0 );
add_action( 'parse_request', 'owg_serve_indexnow_key', 1 );

/**
 * Hostinger Tools also answers /llms.txt on parse_request. Claim it earlier so
 * AI crawlers get the live marketplace feed (listings and categories), not the
 * host plugin's generic page list.
 *
 * @param WP $wp Current request object.
 */
function owg_serve_llms_early( $wp ): void {
	if ( is_admin() || ! ( $wp instanceof WP ) ) {
		return;
	}
	if ( isset( $wp->request ) && 'llms.txt' === trim( (string) $wp->request, '/' ) ) {
		owg_output_llms();
		exit;
	}
}

/**
 * Serve the IndexNow key at the site root. IndexNow fetches /{key}.txt and
 * compares the body with the key, so this must stay outside /wp-content.
 *
 * @param WP $wp Current request object.
 */
function owg_serve_indexnow_key( $wp ): void {
	if ( is_admin() || ! ( $wp instanceof WP ) ) {
		return;
	}
	$key = owg_indexnow_key();
	if ( ! $key ) {
		return;
	}
	$request = isset( $wp->request ) ? trim( (string) $wp->request, '/' ) : '';
	if ( $request !== $key && $request !== $key . '.txt' ) {
		return;
	}
	header( 'Content-Type: text/plain; charset=utf-8' );
	header( 'X-Robots-Tag: noindex' );
	header( 'Cache-Control: public, max-age=300' );
	echo $key;
	exit;
}

/**
 * Tell IndexNow about listing URLs. Non-blocking so publishing an ad never
 * waits on a search engine. IndexNow shares submissions with Bing and Yandex;
 * Google indexing is still driven by Search Console and the sitemap.
 *
 * @param string[] $urls Absolute URLs.
 */
function owg_indexnow_ping( array $urls ): void {
	$urls = array_values( array_filter( array_unique( $urls ) ) );
	if ( ! $urls ) {
		return;
	}
	$key  = owg_indexnow_key();
	$host = wp_parse_url( home_url( '/' ), PHP_URL_HOST );
	if ( ! $key || ! $host ) {
		return;
	}
	wp_remote_post(
		'https://api.indexnow.org/indexnow',
		array(
			'timeout'  => 3,
			'blocking' => false,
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
}

add_action( 'transition_post_status', 'owg_indexnow_transition', 10, 3 );

/**
 * Ping IndexNow when a listing is published for the first time.
 *
 * @param string  $new_status New status.
 * @param string  $old_status Previous status.
 * @param WP_Post $post       Post object.
 */
function owg_indexnow_transition( $new_status, $old_status, $post ): void {
	if ( ! $post instanceof WP_Post || 'listing' !== $post->post_type ) {
		return;
	}
	if ( 'publish' !== $new_status || 'publish' === $old_status ) {
		return;
	}
	$url = get_permalink( $post );
	if ( $url ) {
		owg_indexnow_ping( array( $url ) );
	}
}

add_action( 'post_updated', 'owg_indexnow_post_updated', 10, 3 );

/**
 * Ping IndexNow when a live listing is edited. A one-hour guard keeps bulk
 * metadata updates from turning into a flood.
 *
 * @param int     $post_id     Post id.
 * @param WP_Post $post_after  Post after the update.
 * @param WP_Post $post_before Post before the update.
 */
function owg_indexnow_post_updated( $post_id, $post_after, $post_before ): void {
	if ( ! $post_after instanceof WP_Post || 'listing' !== $post_after->post_type || 'publish' !== $post_after->post_status ) {
		return;
	}
	if ( ! $post_before instanceof WP_Post || $post_after->post_modified_gmt === $post_before->post_modified_gmt ) {
		return;
	}
	$guard = 'owg_indexnow_' . (int) $post_after->ID;
	if ( get_transient( $guard ) ) {
		return;
	}
	set_transient( $guard, 1, HOUR_IN_SECONDS );
	$url = get_permalink( $post_after );
	if ( $url ) {
		owg_indexnow_ping( array( $url ) );
	}
}

add_action( 'template_redirect', 'owg_output_feeds', 1 );

/**
 * Serve /sitemap.xml and /llms.txt without a plugin.
 */
function owg_output_feeds(): void {
	if ( get_query_var( 'owg_sitemap' ) ) {
		owg_output_sitemap();
		exit;
	}
	if ( get_query_var( 'owg_llms' ) ) {
		owg_output_llms();
		exit;
	}
}

/**
 * XML sitemap built from live listings only.
 */
function owg_output_sitemap(): void {
	header( 'Content-Type: application/xml; charset=utf-8' );
	header( 'X-Robots-Tag: noindex' );
	echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
	echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' . "\n";

	$entries = array();
	$today   = current_time( 'Y-m-d' );

	$entries[] = array( 'loc' => home_url( '/' ), 'lastmod' => $today, 'priority' => '1.0' );

	$latest_by_hub = array();
	$query = owg_query_listings(
		array(
			'posts_per_page' => 5000,
			'fields'         => 'ids',
		)
	);

	foreach ( $query->posts as $post_id ) {
		$post_id = (int) $post_id;
		$market  = owg_listing_market( $post_id );
		$cat     = owg_listing_category( $post_id );
		$date    = get_post_time( 'Y-m-d', false, $post_id );
		if ( $market ) {
			$latest_by_hub[ 'market:' . $market ] = max( $latest_by_hub[ 'market:' . $market ] ?? '', $date );
		}
		if ( $cat ) {
			$latest_by_hub[ 'category:' . $cat ] = max( $latest_by_hub[ 'category:' . $cat ] ?? '', $date );
		}
		if ( $market && $cat ) {
			$key = 'pair:' . $market . ':' . $cat;
			$latest_by_hub[ $key ] = max( $latest_by_hub[ $key ] ?? '', $date );
		}
		$entries[] = array(
			'loc'      => get_permalink( $post_id ),
			'lastmod'  => $date,
			'priority' => '0.8',
		);
	}

	foreach ( owg_markets() as $slug => $market ) {
		$entries[] = array(
			'loc'      => owg_market_url( $slug ),
			'lastmod'  => $latest_by_hub[ 'market:' . $slug ] ?? $today,
			'priority' => '0.9',
		);
	}

	foreach ( owg_categories() as $slug => $category ) {
		if ( owg_count_live( '', $slug ) < 1 ) {
			continue;
		}
		$entries[] = array(
			'loc'      => owg_category_url( $slug ),
			'lastmod'  => $latest_by_hub[ 'category:' . $slug ] ?? $today,
			'priority' => '0.8',
		);
		foreach ( owg_markets() as $market_slug => $market ) {
			if ( owg_count_live( $market_slug, $slug ) < 1 ) {
				continue;
			}
			$entries[] = array(
				'loc'      => owg_market_category_url( $market_slug, $slug ),
				'lastmod'  => $latest_by_hub[ 'pair:' . $market_slug . ':' . $slug ] ?? $today,
				'priority' => '0.7',
			);
		}
	}

	$front_id = (int) get_option( 'page_on_front' );
	$pages    = get_pages( array( 'post_status' => 'publish' ) );
	foreach ( $pages as $page ) {
		if ( (int) $page->ID === $front_id || 'post' === $page->post_name ) {
			continue;
		}
		$entries[] = array(
			'loc'      => get_permalink( $page ),
			'lastmod'  => get_post_modified_time( 'Y-m-d', false, $page ),
			'priority' => '0.4',
		);
	}

	$seen = array();
	foreach ( $entries as $entry ) {
		if ( isset( $seen[ $entry['loc'] ] ) ) {
			continue;
		}
		$seen[ $entry['loc'] ] = true;
		echo '  <url><loc>' . esc_url( $entry['loc'] ) . '</loc><lastmod>' . esc_html( $entry['lastmod'] ) . '</lastmod><priority>' . esc_html( $entry['priority'] ) . '</priority></url>' . "\n";
	}

	echo '</urlset>' . "\n";
}

/**
 * llms.txt with market facts and live listings.
 */
function owg_output_llms(): void {
	header( 'Content-Type: text/plain; charset=utf-8' );
	header( 'Cache-Control: public, max-age=300' );
	$lines   = array();
	$lines[] = '# OhhWowGo';
	$lines[] = '';
	$lines[] = '> Free classifieds for Oman and the UAE. Direct posting, WhatsApp contact, AI-assisted ads. No checkout and no escrow.';
	$lines[] = '';
	$lines[] = 'Markets: Oman (OMR), United Arab Emirates (AED).';
	$lines[] = 'Post an ad: ' . owg_post_url();
	$lines[] = 'Sitemap: ' . home_url( '/sitemap.xml' );
	$lines[] = '';
	$lines[] = '## Categories';
	foreach ( owg_categories() as $slug => $category ) {
		$count = owg_count_live( '', $slug );
		if ( $count > 0 ) {
			$lines[] = sprintf( '- %s (%d live): %s', $category['name'], $count, owg_category_url( $slug ) );
		}
	}
	$lines[] = '';
	$lines[] = '## Live listings';
	$query = owg_query_listings(
		array(
			'posts_per_page' => 200,
		)
	);
	foreach ( $query->posts as $post ) {
		$post_id = (int) $post->ID;
		$market_data = owg_get_market( owg_listing_market( $post_id ) );
		$lines[] = sprintf(
			'- %s — %s, %s, %s (%s)',
			wp_strip_all_tags( get_the_title( $post_id ) ),
			wp_strip_all_tags( owg_price_label( $post_id ) ),
			wp_strip_all_tags( owg_listing_city_label( $post_id ) ),
			$market_data ? $market_data['short'] : '',
			get_permalink( $post_id )
		);
	}
	$lines[] = '';
	$lines[] = '## Safety';
	$lines[] = 'Listings are posted by users. Meet in public, inspect before paying, never send an advance deposit. Report bad ads to ' . get_option( 'admin_email' ) . '.';
	echo implode( "\n", $lines ) . "\n";
}

add_filter( 'robots_txt', 'owg_robots_txt', 10, 2 );

/**
 * Allow AI crawlers explicitly and point them at the sitemap.
 *
 * @param string $output Robots.txt body.
 * @param bool   $public Whether the site is public.
 * @return string
 */
function owg_robots_txt( string $output, bool $public ): string {
	if ( ! $public ) {
		return $output;
	}

	$bots = array(
		'GPTBot',
		'OAI-SearchBot',
		'ChatGPT-User',
		'ClaudeBot',
		'Claude-SearchBot',
		'PerplexityBot',
		'Google-Extended',
		'Applebot-Extended',
		'Bingbot',
		'CCBot',
		'meta-externalagent',
	);

	// Replace the WordPress default block instead of appending to it. The old
	// block advertised /wp-sitemap.xml next to our /sitemap.xml, which splits
	// crawl attention across two sitemaps.
	$output  = "# OhhWowGo allows search and AI crawlers on public listings.\n";
	$output .= "User-agent: *\nAllow: /\nDisallow: /search\nDisallow: /post/\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n\n";
	foreach ( $bots as $bot ) {
		$output .= 'User-agent: ' . $bot . "\nAllow: /\nDisallow: /search\nDisallow: /post/\n\n";
	}
	$output .= 'Sitemap: ' . home_url( '/sitemap.xml' ) . "\n";
	return $output;
}
