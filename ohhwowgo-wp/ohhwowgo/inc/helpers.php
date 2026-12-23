<?php
/**
 * Shared data and display helpers.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

/**
 * The two markets this site serves.
 *
 * Keep the currency and dial code here, not in templates: a listing's currency is
 * always derived from its market, so it can never drift from the country page.
 *
 * @return array<string, array<string, mixed>>
 */
function owg_markets(): array {
	return array(
		'uae'      => array(
			'name'     => 'United Arab Emirates',
			'short'    => 'UAE',
			'currency' => 'AED',
			'dial'     => '971',
			'iso'      => 'AE',
			'blurb'    => 'Dubai, Abu Dhabi, Sharjah and the Northern Emirates.',
			'cities'   => array(
				'dubai'           => 'Dubai',
				'abu-dhabi'       => 'Abu Dhabi',
				'sharjah'         => 'Sharjah',
				'ajman'           => 'Ajman',
				'al-ain'          => 'Al Ain',
				'ras-al-khaimah'  => 'Ras Al Khaimah',
				'fujairah'        => 'Fujairah',
				'umm-al-quwain'   => 'Umm Al Quwain',
			),
		),
		'oman'     => array(
			'name'     => 'Oman',
			'short'    => 'OM',
			'currency' => 'OMR',
			'dial'     => '968',
			'iso'      => 'OM',
			'blurb'    => 'Muscat, Seeb, Sohar, Salalah and cities across Oman.',
			'cities'   => array(
				'muscat'    => 'Muscat',
				'seeb'      => 'Seeb',
				'sohar'     => 'Sohar',
				'salalah'   => 'Salalah',
				'nizwa'     => 'Nizwa',
				'sur'       => 'Sur',
				'bawshar'   => 'Bawshar',
				'muttrah'   => 'Muttrah',
				'rustaq'    => 'Rustaq',
				'barka'     => 'Barka',
				'khasab'    => 'Khasab',
				'ibri'      => 'Ibri',
				'al-buraimi' => 'Al Buraimi',
				'suwaiq'    => 'Suwaiq',
			),
		),
	);
}

/**
 * The category taxonomy shown on the site.
 *
 * The three launch categories are motors, property and mobiles; the rest are
 * ready in the theme and appear automatically once they have a live listing.
 *
 * @return array<string, array<string, mixed>>
 */
function owg_categories(): array {
	return array(
		'motors'     => array(
			'name'     => 'Motors',
			'icon'     => '🚗',
			'blurb'    => 'Cars, bikes, parts and plates',
			'art'      => array( '#ff8a00', '#e8390e' ),
			'keywords' => 'car cars auto vehicle bike motorcycle scooter tyres',
		),
		'property'   => array(
			'name'     => 'Property',
			'icon'     => '🏠',
			'blurb'    => 'Flats, villas, plots and rentals',
			'art'      => array( '#0f9b8e', '#0b6e99' ),
			'keywords' => 'flat apartment house villa plot rent studio office',
		),
		'mobiles'    => array(
			'name'     => 'Mobiles & Electronics',
			'icon'     => '📱',
			'blurb'    => 'Phones, laptops, TVs and gadgets',
			'art'      => array( '#5561ff', '#8f2dff' ),
			'keywords' => 'iphone samsung phone mobile laptop tv camera console',
		),
		'home'       => array(
			'name'     => 'Home & Furniture',
			'icon'     => '🛋️',
			'blurb'    => 'Sofas, appliances, decor and tools',
			'art'      => array( '#f5a524', '#d97706' ),
			'keywords' => 'sofa bed table furniture fridge washing machine decor',
		),
		'jobs'       => array(
			'name'     => 'Jobs',
			'icon'     => '💼',
			'blurb'    => 'Full-time, part-time and freelance',
			'art'      => array( '#1d74f5', '#0b3d91' ),
			'keywords' => 'job hiring salary vacancy full time part time freelance',
		),
		'services'   => array(
			'name'     => 'Services',
			'icon'     => '🛠️',
			'blurb'    => 'Repairs, trades, tuition and help',
			'art'      => array( '#12a150', '#0b7a55' ),
			'keywords' => 'repair service technician plumber electrician tuition cleaning',
		),
		'business'   => array(
			'name'     => 'Business & Industrial',
			'icon'     => '🏭',
			'blurb'    => 'Machinery, wholesale and B2B',
			'art'      => array( '#4b5563', '#1f2937' ),
			'keywords' => 'machine machinery wholesale industrial factory bulk b2b',
		),
		'fashion'    => array(
			'name'     => 'Fashion & Beauty',
			'icon'     => '👗',
			'blurb'    => 'Clothing, abayas, shoes and cosmetics',
			'art'      => array( '#e8468c', '#9d174d' ),
			'keywords' => 'abaya lawn dress shoes bag makeup cosmetics fabric',
		),
		'cosmetics'  => array(
			'name'     => 'Cosmetics',
			'icon'     => '💄',
			'blurb'    => 'Makeup, skincare, perfume and beauty',
			'art'      => array( '#f472b6', '#be185d' ),
			'keywords' => 'cosmetics makeup skincare perfume lipstick serum foundation beauty',
		),
		'kids-pets'  => array(
			'name'     => 'Kids & Pets',
			'icon'     => '🧸',
			'blurb'    => 'Gear, toys, strollers and animals',
			'art'      => array( '#38bdf8', '#0e7490' ),
			'keywords' => 'baby stroller toy kids cat dog pet kitten',
		),
		'leisure'    => array(
			'name'     => 'Sports & Leisure',
			'icon'     => '🎾',
			'blurb'    => 'Bikes, gym, music and gaming',
			'art'      => array( '#a855f7', '#6d28d9' ),
			'keywords' => 'bike cricket football gym guitar gaming camping',
		),
	);
}

/**
 * Ad types. Labels are used on cards; verbs in the posting form.
 *
 * @return array<string, array<string, string>>
 */
function owg_types(): array {
	return array(
		'sell'    => array(
			'label' => 'For sale',
			'hint'  => 'Sell something you own',
		),
		'rent'    => array(
			'label' => 'For rent',
			'hint'  => 'Offer a property for rent',
		),
		'job'     => array(
			'label' => 'Job',
			'hint'  => 'Post a vacancy',
		),
		'service' => array(
			'label' => 'Service',
			'hint'  => 'Advertise a trade or service',
		),
		'wanted'  => array(
			'label' => 'Wanted',
			'hint'  => 'Ask the market for something',
		),
	);
}

/**
 * @param string $slug Market slug.
 * @return array<string, mixed>|null
 */
function owg_get_market( string $slug ): ?array {
	$markets = owg_markets();
	return isset( $markets[ $slug ] ) ? $markets[ $slug ] : null;
}

/**
 * @param string $slug Category slug.
 * @return array<string, mixed>|null
 */
function owg_get_category( string $slug ): ?array {
	$categories = owg_categories();
	return isset( $categories[ $slug ] ) ? $categories[ $slug ] : null;
}

/**
 * @param string $slug Type slug.
 * @return array<string, mixed>|null
 */
function owg_get_type( string $slug ): ?array {
	$types = owg_types();
	return isset( $types[ $slug ] ) ? $types[ $slug ] : null;
}

function owg_category_icon( string $slug ): string {
	$category = owg_get_category( $slug );
	return $category ? (string) $category['icon'] : '✨';
}

/**
 * @param string $slug Category slug.
 * @return string[] Two hex colours.
 */
function owg_category_art( string $slug ): array {
	$category = owg_get_category( $slug );
	return $category ? (array) $category['art'] : array( '#ff8a00', '#d81b60' );
}

function owg_currency_for( string $market ): string {
	$data = owg_get_market( $market );
	return $data ? (string) $data['currency'] : 'AED';
}

/**
 * Normalise a phone number into wa.me digits.
 *
 * @param string $raw     Number as typed.
 * @param string $market  Market slug.
 * @return string
 */
function owg_normalise_whatsapp( string $raw, string $market ): string {
	$digits = preg_replace( '/\D+/', '', $raw );
	$digits = is_string( $digits ) ? $digits : '';
	if ( 0 === strpos( $digits, '00' ) ) {
		$digits = substr( $digits, 2 );
	}
	$data = owg_get_market( $market );
	$dial = $data ? (string) $data['dial'] : '';
	if ( ! $digits || ! $dial ) {
		return $digits;
	}
	if ( 0 === strpos( $digits, '0' ) ) {
		return $dial . substr( $digits, 1 );
	}
	if ( 0 !== strpos( $digits, $dial ) && strlen( $digits ) <= 10 ) {
		return $dial . $digits;
	}
	return $digits;
}

/**
 * Format an amount the way it is shown on cards.
 */
function owg_format_money( float $amount, string $currency ): string {
	return $currency . ' ' . number_format( $amount, 0, '.', ',' );
}

/**
 * Price fields for a listing.
 *
 * @param int $post_id Listing ID.
 * @return array<string, mixed>
 */
function owg_price_data( int $post_id ): array {
	$raw   = get_post_meta( $post_id, '_owg_price', true );
	$type  = (string) get_post_meta( $post_id, '_owg_type', true );
	$price = ( '' === $raw || null === $raw ) ? null : (float) $raw;
	return array(
		'price'     => $price,
		'unit'      => (string) get_post_meta( $post_id, '_owg_price_unit', true ),
		'from'      => (bool) get_post_meta( $post_id, '_owg_price_from', true ),
		'negotiable'=> (bool) get_post_meta( $post_id, '_owg_negotiable', true ),
		'type'      => $type,
		'currency'  => owg_currency_for( owg_listing_market( $post_id ) ),
	);
}

/**
 * Human price label. Never invents a number when none was supplied.
 */
function owg_price_label( int $post_id ): string {
	$data = owg_price_data( $post_id );
	if ( null === $data['price'] ) {
		if ( 'job' === $data['type'] ) {
			return 'Salary not stated';
		}
		if ( 'wanted' === $data['type'] ) {
			return 'Budget on request';
		}
		return 'Price on request';
	}

	$base   = owg_format_money( (float) $data['price'], (string) $data['currency'] );
	$prefix = '';
	if ( $data['from'] ) {
		$prefix = 'From ';
	} elseif ( 'wanted' === $data['type'] ) {
		$prefix = 'Budget ';
	}

	$suffix = '';
	if ( 'month' === $data['unit'] ) {
		$suffix = '/mo';
	} elseif ( 'year' === $data['unit'] ) {
		$suffix = '/yr';
	}

	return $prefix . $base . $suffix;
}

function owg_type_label( int $post_id ): string {
	$type = (string) get_post_meta( $post_id, '_owg_type', true );
	$data = owg_get_type( $type );
	return $data ? (string) $data['label'] : $type;
}

/**
 * First taxonomy slug for a listing.
 */
function owg_listing_tax_slug( int $post_id, string $taxonomy ): string {
	$terms = get_the_terms( $post_id, $taxonomy );
	if ( is_array( $terms ) && $terms ) {
		return (string) $terms[0]->slug;
	}
	return '';
}

function owg_listing_market( int $post_id ): string {
	return owg_listing_tax_slug( $post_id, 'market' );
}

function owg_listing_category( int $post_id ): string {
	return owg_listing_tax_slug( $post_id, 'listing_category' );
}

function owg_listing_city( int $post_id ): string {
	return owg_listing_tax_slug( $post_id, 'listing_city' );
}

/**
 * Optional external website / product link, only when it is http(s).
 *
 * @param int $post_id Listing ID.
 * @return string
 */
function owg_listing_website( int $post_id ): string {
	$url = trim( (string) get_post_meta( $post_id, '_owg_link', true ) );
	if ( '' === $url || ! preg_match( '#^https?://#i', $url ) ) {
		return '';
	}
	return esc_url_raw( $url );
}

function owg_city_name( string $market, string $city ): string {
	$data = owg_get_market( $market );
	if ( $data && isset( $data['cities'][ $city ] ) ) {
		return (string) $data['cities'][ $city ];
	}
	return ucwords( str_replace( '-', ' ', $city ) );
}

function owg_listing_city_label( int $post_id ): string {
	$market = owg_listing_market( $post_id );
	$city   = owg_listing_city( $post_id );
	return $city ? owg_city_name( $market, $city ) : '';
}

/**
 * The "Today / Yesterday / N days ago" label used on cards.
 */
function owg_time_label( string $date ): string {
	$then = strtotime( $date );
	if ( ! $then ) {
		return $date;
	}
	$then_day = strtotime( wp_date( 'Y-m-d', $then ) );
	$today    = strtotime( current_time( 'Y-m-d' ) );
	$days     = (int) floor( ( $today - $then_day ) / DAY_IN_SECONDS );

	if ( $days <= 0 ) {
		return 'Today';
	}
	if ( 1 === $days ) {
		return 'Yesterday';
	}
	if ( $days < 30 ) {
		/* translators: %d: number of days. */
		return sprintf( _n( '%d day ago', '%d days ago', $days, 'ohhwowgo' ), $days );
	}
	return date_i18n( 'j M Y', $then );
}

/**
 * Expiry date stored on the listing (Y-m-d).
 */
function owg_expiry( int $post_id ): string {
	return (string) get_post_meta( $post_id, '_owg_expires_at', true );
}

function owg_is_expired( int $post_id ): bool {
	$expires = owg_expiry( $post_id );
	return $expires && $expires < current_time( 'Y-m-d' );
}

/**
 * Attachment IDs for the listing gallery (featured image included).
 *
 * @return int[]
 */
function owg_gallery_ids( int $post_id ): array {
	$ids = array();
	$thumb = (int) get_post_thumbnail_id( $post_id );
	if ( $thumb ) {
		$ids[] = $thumb;
	}
	$gallery = get_post_meta( $post_id, '_owg_gallery', true );
	if ( is_array( $gallery ) ) {
		foreach ( $gallery as $id ) {
			$id = (int) $id;
			if ( $id && ! in_array( $id, $ids, true ) ) {
				$ids[] = $id;
			}
		}
	}
	return $ids;
}

function owg_photo_id( int $post_id ): int {
	$thumb = (int) get_post_thumbnail_id( $post_id );
	if ( $thumb ) {
		return $thumb;
	}
	$ids = owg_gallery_ids( $post_id );
	return $ids ? (int) $ids[0] : 0;
}

/**
 * WhatsApp chat link for a listing, with the ad title and URL prefilled.
 */
/**
 * Stable per-listing secret token used for 1-tap Yes / Sold seller links.
 */
function owg_status_token( int $post_id ): string {
	if ( $post_id <= 0 ) {
		return '';
	}
	$token = (string) get_post_meta( $post_id, '_owg_status_token', true );
	if ( strlen( $token ) >= 16 ) {
		return $token;
	}
	try {
		$token = bin2hex( random_bytes( 12 ) );
	} catch ( Throwable $e ) {
		$token = wp_generate_password( 24, false, false );
	}
	update_post_meta( $post_id, '_owg_status_token', $token );
	return $token;
}

/**
 * 1-tap confirmation URL for a listing seller ("yes" = available today, "sold" = hide listing).
 */
function owg_status_url( int $post_id, string $action ): string {
	$action = 'sold' === $action ? 'sold' : 'yes';
	$token  = owg_status_token( $post_id );
	if ( '' === $token ) {
		return '';
	}
	return add_query_arg(
		array(
			'owg_confirm' => $action,
			'id'          => $post_id,
			't'           => $token,
		),
		home_url( '/' )
	);
}

/**
 * Human-friendly availability verification badge label when confirmed recently.
 */
function owg_available_badge_label( int $post_id ): string {
	$date = trim( (string) get_post_meta( $post_id, '_owg_verified_available_at', true ) );
	if ( ! preg_match( '/^\d{4}-\d{2}-\d{2}$/', $date ) ) {
		return '';
	}
	$today     = wp_date( 'Y-m-d' );
	$yesterday = wp_date( 'Y-m-d', time() - DAY_IN_SECONDS );
	if ( $date === $today ) {
		return __( 'Verified available today', 'ohhwowgo' );
	}
	if ( $date === $yesterday ) {
		return __( 'Verified available yesterday', 'ohhwowgo' );
	}
	$ts = strtotime( $date . ' 12:00:00 UTC' );
	if ( $ts && ( time() - $ts ) <= 7 * DAY_IN_SECONDS ) {
		return sprintf(
			/* translators: %s: formatted date such as Dec 20. */
			__( 'Verified available %s', 'ohhwowgo' ),
			wp_date( 'M j', $ts )
		);
	}
	return '';
}

add_action( 'template_redirect', 'owg_handle_status_confirm', 1 );

/**
 * Handle 1-tap seller confirmation links (?owg_confirm=yes|sold&id=POST_ID&t=TOKEN).
 */
function owg_handle_status_confirm(): void {
	if ( empty( $_GET['owg_confirm'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended
		return;
	}
	nocache_headers();
	if ( ! headers_sent() ) {
		header( 'Cache-Control: no-store, no-cache, must-revalidate, max-age=0' );
		header( 'X-Robots-Tag: noindex, nofollow', true );
	}

	$action  = sanitize_key( (string) wp_unslash( $_GET['owg_confirm'] ) ); // phpcs:ignore WordPress.Security.NonceVerification.Recommended
	$post_id = isset( $_GET['id'] ) ? absint( $_GET['id'] ) : 0; // phpcs:ignore WordPress.Security.NonceVerification.Recommended
	$token   = isset( $_GET['t'] ) ? sanitize_text_field( (string) wp_unslash( $_GET['t'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended

	$stored = $post_id ? (string) get_post_meta( $post_id, '_owg_status_token', true ) : '';
	$valid  = ( $post_id > 0 )
		&& ( 'listing' === get_post_type( $post_id ) )
		&& in_array( $action, array( 'yes', 'sold' ), true )
		&& ( '' !== $stored )
		&& ( '' !== $token )
		&& hash_equals( $stored, $token );

	if ( ! $valid ) {
		status_header( 403 );
		owg_render_status_page(
			__( 'Link expired or invalid', 'ohhwowgo' ),
			__( 'This availability link could not be verified. Please open the listing directly or post a fresh ad.', 'ohhwowgo' ),
			home_url( '/' ),
			__( 'Go to OhhWowGo', 'ohhwowgo' ),
			'',
			'',
			'error'
		);
		exit;
	}

	$title = get_the_title( $post_id );

	if ( 'yes' === $action ) {
		update_post_meta( $post_id, '_owg_verified_available_at', wp_date( 'Y-m-d' ) );
		delete_post_meta( $post_id, '_owg_sold' );
		if ( 'draft' === get_post_status( $post_id ) ) {
			wp_update_post(
				array(
					'ID'          => $post_id,
					'post_status' => 'publish',
				)
			);
		}
		owg_render_status_page(
			__( 'Marked as Available today', 'ohhwowgo' ),
			sprintf(
				/* translators: %s: listing title. */
				__( 'Thank you! "%s" is live and now shows a "Verified available today" badge to buyers.', 'ohhwowgo' ),
				$title
			),
			get_permalink( $post_id ),
			__( 'View live listing', 'ohhwowgo' ),
			owg_status_url( $post_id, 'sold' ),
			__( 'Sold already? Mark as Sold', 'ohhwowgo' ),
			'ok'
		);
		exit;
	}

	update_post_meta( $post_id, '_owg_sold', '1' );
	delete_post_meta( $post_id, '_owg_verified_available_at' );
	if ( 'publish' === get_post_status( $post_id ) ) {
		wp_update_post(
			array(
				'ID'          => $post_id,
				'post_status' => 'draft',
			)
		);
	}
	owg_render_status_page(
		__( 'Marked as Sold & hidden', 'ohhwowgo' ),
		sprintf(
			/* translators: %s: listing title. */
			__( 'Done! "%s" has been hidden from OhhWowGo so buyers will not message you about it anymore.', 'ohhwowgo' ),
			$title
		),
		home_url( '/' ),
		__( 'Back to OhhWowGo', 'ohhwowgo' ),
		owg_status_url( $post_id, 'yes' ),
		__( 'Clicked by mistake? Restore as Available', 'ohhwowgo' ),
		'sold'
	);
	exit;
}

/**
 * Minimal, mobile-friendly confirmation screen for 1-tap seller status links.
 */
function owg_render_status_page( string $heading, string $message, string $primary_url, string $primary_label, string $secondary_url, string $secondary_label, string $tone = 'ok' ): void {
	$badge_bg    = 'ok' === $tone ? '#ecfdf5' : ( 'sold' === $tone ? '#f3f4f6' : '#fef2f2' );
	$badge_color = 'ok' === $tone ? '#065f46' : ( 'sold' === $tone ? '#374151' : '#991b1b' );
	$badge_text  = 'ok' === $tone ? '✓ AVAILABLE' : ( 'sold' === $tone ? 'SOLD' : 'ERROR' );
	?><!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<meta name="robots" content="noindex, nofollow">
	<title><?php echo esc_html( $heading ); ?> – OhhWowGo</title>
	<style>
		body{margin:0;background:#f4f5f7;color:#111827;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
		.card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;max-width:440px;width:100%;padding:28px 24px;text-align:center;box-shadow:0 6px 20px rgba(17,24,39,.06)}
		.badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.04em;background:<?php echo esc_attr( $badge_bg ); ?>;color:<?php echo esc_attr( $badge_color ); ?>;margin-bottom:14px}
		h1{font-size:20px;margin:0 0 10px;line-height:1.3}
		p{font-size:14.5px;color:#4b5563;line-height:1.55;margin:0 0 22px}
		.btn{display:block;padding:11px 16px;border-radius:8px;font-size:14px;font-weight:600;text-decoration:none;margin-bottom:10px}
		.btn-primary{background:#c82333;color:#fff}
		.btn-primary:hover{background:#a71d2a}
		.btn-ghost{background:#fff;color:#374151;border:1px solid #d1d5db}
		.brand{font-size:13px;font-weight:700;color:#6b7280;margin-top:16px}
		.brand span{color:#c82333}
	</style>
</head>
<body>
	<div class="card">
		<div class="badge"><?php echo esc_html( $badge_text ); ?></div>
		<h1><?php echo esc_html( $heading ); ?></h1>
		<p><?php echo esc_html( $message ); ?></p>
		<a class="btn btn-primary" href="<?php echo esc_url( $primary_url ); ?>"><?php echo esc_html( $primary_label ); ?></a>
		<?php if ( $secondary_url && $secondary_label ) : ?>
			<a class="btn btn-ghost" href="<?php echo esc_url( $secondary_url ); ?>"><?php echo esc_html( $secondary_label ); ?></a>
		<?php endif; ?>
		<div class="brand">Ohh<span>Wow</span>Go</div>
	</div>
</body>
</html><?php
}

function owg_wa_link( int $post_id ): string {
	$number = preg_replace( '/\D+/', '', (string) get_post_meta( $post_id, '_owg_whatsapp', true ) );
	if ( ! $number ) {
		return '';
	}
	$yes_url  = owg_status_url( $post_id, 'yes' );
	$sold_url = owg_status_url( $post_id, 'sold' );
	$text     = sprintf(
		/* translators: 1: listing title, 2: listing URL, 3: 1-tap Yes URL, 4: 1-tap Sold URL. */
		__( "Hello, I saw \"%1\$s\" on OhhWowGo (%2\$s) and I am interested. Is this still available?\n\nSeller 1-tap status update:\nYes, available: %3\$s\nNo, sold: %4\$s", 'ohhwowgo' ),
		get_the_title( $post_id ),
		get_permalink( $post_id ),
		$yes_url,
		$sold_url
	);
	return 'https://wa.me/' . rawurlencode( $number ) . '?text=' . rawurlencode( $text );
}

function owg_seller_name( int $post_id ): string {
	$name = (string) get_post_meta( $post_id, '_owg_seller_name', true );
	return $name ? $name : 'OhhWowGo seller';
}

function owg_is_verified( int $post_id ): bool {
	return (bool) get_post_meta( $post_id, '_owg_verified', true );
}

function owg_condition_label( string $condition ): string {
	$map = array(
		'new'         => 'New',
		'used'        => 'Used',
		'refurbished' => 'Refurbished',
	);
	return $map[ $condition ] ?? '';
}

function owg_attributes( int $post_id ): array {
	$stored = get_post_meta( $post_id, '_owg_attributes', true );
	return is_array( $stored ) ? $stored : array();
}

/**
 * Market URL, optionally paged.
 */
function owg_market_url( string $market, int $page = 1 ): string {
	$base = trailingslashit( home_url( '/' . $market ) );
	return $page > 1 ? $base . 'page/' . $page . '/' : $base;
}

function owg_market_category_url( string $market, string $category, int $page = 1 ): string {
	$base = trailingslashit( home_url( '/' . $market . '/' . $category ) );
	return $page > 1 ? $base . 'page/' . $page . '/' : $base;
}

function owg_category_url( string $category ): string {
	$term = get_term_by( 'slug', $category, 'listing_category' );
	if ( $term && ! is_wp_error( $term ) ) {
		$link = get_term_link( $term );
		if ( ! is_wp_error( $link ) ) {
			return $link;
		}
	}
	return home_url( '/browse/' . $category . '/' );
}

/**
 * Resolve the custom market/category hub from the current query vars.
 *
 * @return array<string, mixed>|array{}
 */
function owg_hub_context(): array {
	$market = (string) get_query_var( 'owg_market' );
	if ( ! $market ) {
		return array();
	}
	$market_data = owg_get_market( $market );
	if ( ! $market_data ) {
		return array();
	}
	$category      = (string) get_query_var( 'owg_category' );
	$category_data = $category ? owg_get_category( $category ) : null;
	if ( $category && ! $category_data ) {
		$term = get_term_by( 'slug', $category, 'listing_category' );
		if ( $term instanceof WP_Term ) {
			$category_data = array(
				'name'     => $term->name,
				'icon'     => '✨',
				'blurb'    => $term->description,
				'art'      => array( '#ff8a00', '#d81b60' ),
				'keywords' => '',
			);
		}
	}
	return array(
		'market'        => $market,
		'market_data'   => $market_data,
		'category'      => $category,
		'category_data' => $category_data,
	);
}

function owg_page_url( string $slug, string $fallback ): string {
	$page = get_page_by_path( $slug );
	return $page ? get_permalink( $page ) : home_url( $fallback );
}

function owg_post_url(): string {
	return owg_page_url( 'post', '/post/' );
}

function owg_safety_url(): string {
	return owg_page_url( 'safety', '/safety/' );
}

/**
 * The expiry clause used everywhere listings are queried.
 *
 * @return array<string, mixed>
 */
function owg_live_meta_clause(): array {
	return array(
		'relation' => 'OR',
		array(
			'key'     => '_owg_expires_at',
			'value'   => current_time( 'Y-m-d' ),
			'compare' => '>=',
			'type'    => 'DATE',
		),
		array(
			'key'     => '_owg_expires_at',
			'value'   => '',
			'compare' => '=',
		),
		array(
			'key'     => '_owg_expires_at',
			'compare' => 'NOT EXISTS',
		),
	);
}

/**
 * Build a live-listings query.
 *
 * @param array<string, mixed> $args Optional query args.
 * @return WP_Query
 */
function owg_query_listings( array $args = array() ): WP_Query {
	$defaults = array(
		'post_type'           => 'listing',
		'post_status'         => 'publish',
		'posts_per_page'      => 18,
		'paged'               => 1,
		'ignore_sticky_posts' => true,
	);
	$args = wp_parse_args( $args, $defaults );

	$tax_query = array( 'relation' => 'AND' );
	if ( ! empty( $args['market'] ) ) {
		$tax_query[] = array(
			'taxonomy' => 'market',
			'field'    => 'slug',
			'terms'    => (string) $args['market'],
		);
	}
	if ( ! empty( $args['category'] ) ) {
		$tax_query[] = array(
			'taxonomy' => 'listing_category',
			'field'    => 'slug',
			'terms'    => (string) $args['category'],
		);
	}
	if ( ! empty( $args['city'] ) ) {
		$tax_query[] = array(
			'taxonomy' => 'listing_city',
			'field'    => 'slug',
			'terms'    => (string) $args['city'],
		);
	}
	$args['tax_query'] = $tax_query;

	$meta_query = array( owg_live_meta_clause() );

	if ( ! empty( $args['type'] ) ) {
		$meta_query[] = array(
			'key'     => '_owg_type',
			'value'   => (string) $args['type'],
			'compare' => '=',
		);
	}

	$min = isset( $args['min'] ) && '' !== $args['min'] ? (float) $args['min'] : null;
	$max = isset( $args['max'] ) && '' !== $args['max'] ? (float) $args['max'] : null;
	if ( null !== $min || null !== $max ) {
		$meta_query[] = array(
			'key'     => '_owg_price',
			'value'   => array( null === $min ? 0 : $min, null === $max ? 999999999 : $max ),
			'compare' => 'BETWEEN',
			'type'    => 'NUMERIC',
		);
	}

	$args['meta_query'] = $meta_query;

	$sort = isset( $args['sort'] ) ? (string) $args['sort'] : 'newest';
	if ( 'price-asc' === $sort || 'price-desc' === $sort ) {
		$args['meta_key'] = '_owg_price';
		$args['orderby']  = 'meta_value_num';
		$args['order']    = 'price-asc' === $sort ? 'ASC' : 'DESC';
	} else {
		$args['orderby'] = 'date';
		$args['order']   = 'DESC';
	}

	if ( ! empty( $args['s'] ) ) {
		$args['s'] = (string) $args['s'];
	}

	unset(
		$args['market'],
		$args['category'],
		$args['city'],
		$args['type'],
		$args['min'],
		$args['max'],
		$args['sort']
	);

	return new WP_Query( $args );
}

/**
 * Number of live listings for a market/category combination.
 */
function owg_count_live( string $market = '', string $category = '' ): int {
	$args = array(
		'posts_per_page' => 1,
		'fields'         => 'ids',
	);
	if ( $market ) {
		$args['market'] = $market;
	}
	if ( $category ) {
		$args['category'] = $category;
	}
	$query = owg_query_listings( $args );
	return (int) $query->found_posts;
}

/**
 * Live counts for every category in one market.
 *
 * @return array<string, int>
 */
function owg_market_category_counts( string $market ): array {
	static $cache = array();
	if ( isset( $cache[ $market ] ) ) {
		return $cache[ $market ];
	}

	$counts = array();
	$query  = owg_query_listings(
		array(
			'posts_per_page' => -1,
			'fields'         => 'ids',
			'market'         => $market,
		)
	);
	foreach ( $query->posts as $post_id ) {
		$terms = get_the_terms( (int) $post_id, 'listing_category' );
		if ( is_array( $terms ) ) {
			foreach ( $terms as $term ) {
				$counts[ $term->slug ] = ( $counts[ $term->slug ] ?? 0 ) + 1;
			}
		}
	}
	$cache[ $market ] = $counts;
	return $counts;
}

/**
 * Live counts for every category across both markets.
 *
 * @return array<string, int>
 */
function owg_all_category_counts(): array {
	static $cache = null;
	if ( is_array( $cache ) ) {
		return $cache;
	}

	$counts = array();
	$query  = owg_query_listings(
		array(
			'posts_per_page' => -1,
			'fields'         => 'ids',
		)
	);
	foreach ( $query->posts as $post_id ) {
		$terms = get_the_terms( (int) $post_id, 'listing_category' );
		if ( is_array( $terms ) ) {
			foreach ( $terms as $term ) {
				$counts[ $term->slug ] = ( $counts[ $term->slug ] ?? 0 ) + 1;
			}
		}
	}
	$cache = $counts;
	return $cache;
}

function owg_category_has_live( string $market, string $category ): bool {
	return owg_count_live( $market, $category ) > 0;
}

/**
 * Query args from the filter bar. Values are validated against the taxonomy.
 *
 * @return array<string, string>
 */
function owg_read_filters(): array {
	$sort = isset( $_GET['sort'] ) ? sanitize_key( wp_unslash( $_GET['sort'] ) ) : 'newest';
	if ( ! in_array( $sort, array( 'newest', 'price-asc', 'price-desc' ), true ) ) {
		$sort = 'newest';
	}

	$filters = array(
		'market' => isset( $_GET['market'] ) ? sanitize_key( wp_unslash( $_GET['market'] ) ) : '',
		'category' => isset( $_GET['category'] ) ? sanitize_key( wp_unslash( $_GET['category'] ) ) : '',
		'city'   => isset( $_GET['city'] ) ? sanitize_key( wp_unslash( $_GET['city'] ) ) : '',
		'type'   => isset( $_GET['type'] ) ? sanitize_key( wp_unslash( $_GET['type'] ) ) : '',
		'sort'   => $sort,
		'kw'     => isset( $_GET['kw'] ) ? sanitize_text_field( wp_unslash( $_GET['kw'] ) ) : '',
		'min'    => '',
		'max'    => '',
	);

	if ( isset( $_GET['min'] ) && '' !== $_GET['min'] ) {
		$min = preg_replace( '/[^0-9.]/', '', wp_unslash( $_GET['min'] ) );
		if ( '' !== $min && is_numeric( $min ) ) {
			$filters['min'] = (string) (float) $min;
		}
	}
	if ( isset( $_GET['max'] ) && '' !== $_GET['max'] ) {
		$max = preg_replace( '/[^0-9.]/', '', wp_unslash( $_GET['max'] ) );
		if ( '' !== $max && is_numeric( $max ) ) {
			$filters['max'] = (string) (float) $max;
		}
	}

	return $filters;
}

function owg_has_filters(): bool {
	foreach ( array( 'market', 'category', 'city', 'type', 'min', 'max', 'sort', 'kw' ) as $key ) {
		if ( isset( $_GET[ $key ] ) && '' !== $_GET[ $key ] ) {
			return true;
		}
	}
	return false;
}

/**
 * Escape a JSON-LD object into a script tag. JSON_HEX_TAG makes it safe inside HTML.
 *
 * @param array<string, mixed> $data Structured data.
 */
function owg_json_ld( array $data ): void {
	echo '<script type="application/ld+json">' . wp_json_encode( $data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP ) . '</script>' . "\n";
}

/**
 * Breadcrumb structured data.
 *
 * @param array<int, array{name: string, url: string}> $items Breadcrumb items.
 * @return array<string, mixed>
 */
function owg_ld_breadcrumb( array $items ): array {
	$elements = array();
	foreach ( $items as $index => $item ) {
		$elements[] = array(
			'@type'    => 'ListItem',
			'position' => $index + 1,
			'name'     => $item['name'],
			'item'     => $item['url'],
		);
	}
	return array(
		'@context'        => 'https://schema.org',
		'@type'           => 'BreadcrumbList',
		'itemListElement' => $elements,
	);
}

/**
 * ItemList structured data for a listing query.
 *
 * @param WP_Query $query Listing query.
 * @param string   $name  List name.
 * @return array<string, mixed>
 */
function owg_ld_itemlist( WP_Query $query, string $name ): array {
	$items = array();
	$index = 1;
	foreach ( $query->posts as $post ) {
		$post_id = is_object( $post ) ? (int) $post->ID : (int) $post;
		$items[] = array(
			'@type'    => 'ListItem',
			'position' => $index,
			'url'      => get_permalink( $post_id ),
			'name'     => get_the_title( $post_id ),
		);
		$index++;
	}
	return array(
		'@context'        => 'https://schema.org',
		'@type'           => 'ItemList',
		'name'            => $name,
		'numberOfItems'   => count( $items ),
		'itemListElement' => $items,
	);
}

/**
 * Plain text excerpt for meta descriptions.
 */
function owg_excerpt( string $text, int $chars = 155 ): string {
	$text = trim( preg_replace( '/\s+/', ' ', wp_strip_all_tags( $text ) ) );
	if ( function_exists( 'mb_strlen' ) && mb_strlen( $text ) > $chars ) {
		return mb_substr( $text, 0, $chars - 1 ) . '…';
	}
	if ( strlen( $text ) > $chars ) {
		return substr( $text, 0, $chars - 1 ) . '…';
	}
	return $text;
}

/**
 * Inline brand mark used by the header.
 */
function owg_logo_svg(): string {
	return '<svg class="brand-mark" viewBox="0 0 40 40" width="32" height="32" aria-hidden="true"><rect width="40" height="40" rx="9" fill="#c82333"/><circle cx="20" cy="20" r="9.5" fill="none" stroke="#fff" stroke-width="3.6"/><circle cx="20" cy="20" r="2.2" fill="#fff"/></svg>';
}

/**
 * Small UAE / Oman flag.
 */
function owg_flag_svg( string $market ): string {
	if ( 'oman' === $market ) {
		return '<svg class="flag" width="30" height="20" viewBox="0 0 30 20" role="img" aria-label="Oman"><rect width="30" height="20" fill="#fff"/><rect width="7.5" height="20" fill="#c8102e"/><rect x="7.5" width="22.5" height="10" fill="#fff"/><rect x="7.5" y="10" width="22.5" height="10" fill="#0b7d3e"/></svg>';
	}
	return '<svg class="flag" width="30" height="20" viewBox="0 0 30 20" role="img" aria-label="United Arab Emirates"><rect width="30" height="20" fill="#fff"/><rect width="8" height="20" fill="#d92626"/><rect x="8" width="22" height="6.67" fill="#1c8a4b"/><rect x="8" y="13.33" width="22" height="6.67" fill="#141414"/></svg>';
}
