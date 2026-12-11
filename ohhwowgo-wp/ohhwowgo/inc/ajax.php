<?php
/**
 * AI listing optimiser.
 *
 * The browser talks to admin-ajax.php. WordPress talks to the VPS server-side,
 * so the provider key never reaches the visitor. If OWG_AI_URL/OWG_AI_SECRET
 * are not configured, a deterministic starter draft is returned instead — the
 * button always does something useful.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

add_action( 'wp_ajax_nopriv_owg_ai_draft', 'owg_ajax_ai_draft' );
add_action( 'wp_ajax_owg_ai_draft', 'owg_ajax_ai_draft' );

/**
 * Build a clean starter draft without an external model.
 *
 * @param array<string, string> $in Sanitised input.
 * @return array{title: string, description: string}
 */
function owg_ai_fallback( array $in ): array {
	$market   = owg_get_market( $in['market'] );
	$category = owg_get_category( $in['category'] );
	$type     = owg_get_type( $in['type'] );

	$category_name = $category ? (string) $category['name'] : ucfirst( $in['category'] );
	$type_label    = $type ? (string) $type['label'] : ucfirst( $in['type'] );
	$city          = $in['city'] ? owg_city_name( $in['market'], $in['city'] ) : '';
	$market_name   = $market ? (string) $market['short'] : '';

	$title = trim( $in['title'] );
	if ( strlen( $title ) < 6 ) {
		if ( 'wanted' === $in['type'] ) {
			$title = sprintf( 'Wanted: %s%s', $category_name, $city ? ' in ' . $city : '' );
		} else {
			$title = sprintf( '%s %s%s', $category_name, strtolower( $type_label ), $city ? ' in ' . $city : '' );
		}
	}

	$parts = array();
	$notes = trim( $in['notes'] );
	if ( $notes ) {
		$parts[] = $notes;
	} else {
		$parts[] = sprintf(
			'%s %s%s. Add the details that matter: size, condition, age, what is included, and why you are selling.',
			$category_name,
			strtolower( $type_label ),
			$city ? ' in ' . $city : ''
		);
	}

	$facts = array();
	if ( $city ) {
		$facts[] = 'Location: ' . $city . ( $market_name ? ', ' . $market_name : '' );
	}
	if ( '' !== $in['price'] ) {
		$price   = preg_replace( '/[^0-9.]/', '', $in['price'] );
		$facts[] = 'Price: ' . ( $market ? owg_format_money( (float) $price, (string) $market['currency'] ) : $price );
	}
	if ( $in['condition'] ) {
		$facts[] = 'Condition: ' . owg_condition_label( $in['condition'] );
	}
	if ( $facts ) {
		$parts[] = implode( "\n", $facts );
	}

	$parts[] = 'Message me on WhatsApp for more photos and details.';

	return array(
		'title'       => owg_excerpt( $title, 100 ),
		'description' => owg_excerpt( implode( "\n\n", $parts ), 900 ),
	);
}

/**
 * AJAX endpoint: POST { nonce, market, category, type, title, notes, price, city, condition }.
 */
function owg_ajax_ai_draft(): void {
	check_ajax_referer( 'owg_ai', 'nonce' );

	if ( ! owg_rate_hit( 'ai', 20, HOUR_IN_SECONDS ) ) {
		wp_send_json_error( array( 'message' => __( 'You have used the optimiser a lot — try again later.', 'ohhwowgo' ) ), 429 );
	}

	$in = array(
		'market'    => isset( $_POST['market'] ) ? sanitize_key( wp_unslash( $_POST['market'] ) ) : '',
		'category'  => isset( $_POST['category'] ) ? sanitize_key( wp_unslash( $_POST['category'] ) ) : '',
		'type'      => isset( $_POST['type'] ) ? sanitize_key( wp_unslash( $_POST['type'] ) ) : '',
		'title'     => isset( $_POST['title'] ) ? sanitize_text_field( wp_unslash( $_POST['title'] ) ) : '',
		'notes'     => isset( $_POST['notes'] ) ? sanitize_textarea_field( wp_unslash( $_POST['notes'] ) ) : '',
		'price'     => isset( $_POST['price'] ) ? sanitize_text_field( wp_unslash( $_POST['price'] ) ) : '',
		'city'      => isset( $_POST['city'] ) ? sanitize_key( wp_unslash( $_POST['city'] ) ) : '',
		'condition' => isset( $_POST['condition'] ) ? sanitize_key( wp_unslash( $_POST['condition'] ) ) : '',
	);

	if ( ! owg_get_market( $in['market'] ) || ! owg_get_category( $in['category'] ) || ! owg_get_type( $in['type'] ) ) {
		wp_send_json_error( array( 'message' => __( 'Choose a market, category and ad type first.', 'ohhwowgo' ) ), 400 );
	}
	if ( strlen( $in['title'] ) < 6 && strlen( $in['notes'] ) < 6 ) {
		wp_send_json_error( array( 'message' => __( 'Add a working title or a few details first.', 'ohhwowgo' ) ), 400 );
	}
	if ( strlen( $in['notes'] ) > 1200 || strlen( $in['title'] ) > 200 ) {
		wp_send_json_error( array( 'message' => __( 'That is too long for the optimiser.', 'ohhwowgo' ) ), 400 );
	}

	$ai_url    = defined( 'OWG_AI_URL' ) ? (string) OWG_AI_URL : '';
	$ai_secret = defined( 'OWG_AI_SECRET' ) ? (string) OWG_AI_SECRET : '';

	if ( $ai_url && $ai_secret ) {
		$response = wp_remote_post(
			$ai_url,
			array(
				'timeout' => 25,
				'headers' => array(
					'content-type'  => 'application/json',
					'x-owg-secret'  => $ai_secret,
				),
				'body'    => wp_json_encode( $in ),
			)
		);

		if ( ! is_wp_error( $response ) && 200 === (int) wp_remote_retrieve_response_code( $response ) ) {
			$body = json_decode( wp_remote_retrieve_body( $response ), true );
			if ( is_array( $body ) && ! empty( $body['ok'] ) && ! empty( $body['title'] ) && ! empty( $body['description'] ) ) {
				wp_send_json_success(
					array(
						'title'       => owg_excerpt( (string) $body['title'], 100 ),
						'description' => owg_excerpt( (string) $body['description'], 900 ),
						'source'      => 'ai',
					)
				);
			}
		}
	}

	$fallback = apply_filters( 'owg_ai_fallback', owg_ai_fallback( $in ), $in );
	wp_send_json_success(
		array(
			'title'       => (string) $fallback['title'],
			'description' => (string) $fallback['description'],
			'source'      => 'template',
		)
	);
}
