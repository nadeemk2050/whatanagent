<?php
/**
 * Market taxonomy archives are not public URLs on this site; the custom
 * /uae/ and /oman/ hubs own them. Redirect any accidental term URL.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

$term = get_queried_object();
if ( $term instanceof WP_Term ) {
	wp_safe_redirect( owg_market_url( $term->slug ), 301 );
	exit;
}
wp_safe_redirect( home_url( '/' ), 302 );
exit;
