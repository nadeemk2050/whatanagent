<?php
/**
 * Admin columns and a small dashboard summary.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

add_filter( 'manage_listing_posts_columns', 'owg_admin_columns' );

/**
 * @param array<string, string> $columns Core columns.
 * @return array<string, string>
 */
function owg_admin_columns( array $columns ): array {
	return array(
		'cb'                      => $columns['cb'],
		'owg_photo'               => __( 'Photo', 'ohhwowgo' ),
		'title'                   => __( 'Listing', 'ohhwowgo' ),
		'owg_price'               => __( 'Price', 'ohhwowgo' ),
		'taxonomy-market'         => __( 'Market', 'ohhwowgo' ),
		'taxonomy-listing_category'=> __( 'Category', 'ohhwowgo' ),
		'taxonomy-listing_city'   => __( 'City', 'ohhwowgo' ),
		'owg_type'                => __( 'Type', 'ohhwowgo' ),
		'owg_whatsapp'            => __( 'WhatsApp', 'ohhwowgo' ),
		'owg_expires'             => __( 'Expires', 'ohhwowgo' ),
		'date'                    => __( 'Posted', 'ohhwowgo' ),
	);
}

add_action( 'manage_listing_posts_custom_column', 'owg_admin_column_content', 10, 2 );

/**
 * @param string $column  Column key.
 * @param int    $post_id Listing ID.
 */
function owg_admin_column_content( string $column, int $post_id ): void {
	switch ( $column ) {
		case 'owg_photo':
			$photo = owg_photo_id( $post_id );
			if ( $photo ) {
				echo wp_get_attachment_image( $photo, array( 70, 52 ), false, array( 'style' => 'border-radius:6px;object-fit:cover;' ) );
			} else {
				$category = owg_listing_category( $post_id );
				echo '<span style="font-size:22px;line-height:1;" aria-hidden="true">' . esc_html( owg_category_icon( $category ) ) . '</span>';
			}
			break;

		case 'owg_price':
			echo esc_html( owg_price_label( $post_id ) );
			break;

		case 'owg_type':
			echo esc_html( owg_type_label( $post_id ) );
			break;

		case 'owg_whatsapp':
			$number = (string) get_post_meta( $post_id, '_owg_whatsapp', true );
			echo $number ? '<a href="https://wa.me/' . esc_attr( $number ) . '" target="_blank" rel="noopener">' . esc_html( '+' . $number ) . '</a>' : '—';
			break;

		case 'owg_expires':
			$expires = owg_expiry( $post_id );
			if ( ! $expires ) {
				echo '—';
				break;
			}
			if ( $expires < current_time( 'Y-m-d' ) ) {
				echo '<span style="color:#b32d2e;font-weight:600;">' . esc_html( $expires ) . ' · ' . esc_html__( 'Expired', 'ohhwowgo' ) . '</span>';
			} else {
				echo esc_html( $expires );
			}
			break;
	}
}

add_filter( 'manage_edit-listing_sortable_columns', 'owg_admin_sortable' );

/**
 * @param array<string, string> $columns Sortable columns.
 * @return array<string, string>
 */
function owg_admin_sortable( array $columns ): array {
	$columns['owg_price']   = 'owg_price';
	$columns['owg_expires'] = 'owg_expires';
	return $columns;
}

add_action( 'pre_get_posts', 'owg_admin_sort_query' );

/**
 * Sort the listing table by price or expiry.
 *
 * @param WP_Query $query Query.
 */
function owg_admin_sort_query( WP_Query $query ): void {
	if ( ! is_admin() || ! $query->is_main_query() ) {
		return;
	}
	if ( 'listing' !== $query->get( 'post_type' ) ) {
		return;
	}
	$orderby = $query->get( 'orderby' );
	if ( 'owg_price' === $orderby ) {
		$query->set( 'meta_key', '_owg_price' );
		$query->set( 'orderby', 'meta_value_num' );
	} elseif ( 'owg_expires' === $orderby ) {
		$query->set( 'meta_key', '_owg_expires_at' );
		$query->set( 'orderby', 'meta_value' );
	}
}

add_action( 'wp_dashboard_setup', 'owg_dashboard_widget' );

/**
 * A compact, useful summary for the person running the site.
 */
function owg_dashboard_widget(): void {
	if ( ! current_user_can( 'edit_posts' ) ) {
		return;
	}
	wp_add_dashboard_widget(
		'owg_dashboard',
		__( 'OhhWowGo', 'ohhwowgo' ),
		'owg_render_dashboard_widget'
	);
}

function owg_render_dashboard_widget(): void {
	$live = owg_count_live();

	$expired_query = new WP_Query(
		array(
			'post_type'      => 'listing',
			'post_status'    => 'publish',
			'posts_per_page' => 1,
			'fields'         => 'ids',
			'meta_query'     => array(
				array(
					'key'     => '_owg_expires_at',
					'value'   => current_time( 'Y-m-d' ),
					'compare' => '<',
					'type'    => 'DATE',
				),
			),
		)
	);
	$expired = (int) $expired_query->found_posts;
	wp_reset_postdata();

	$ai_ready = defined( 'OWG_AI_URL' ) && defined( 'OWG_AI_SECRET' );
	?>
	<p style="margin:0 0 10px;"><strong><?php echo esc_html( number_format_i18n( $live ) ); ?></strong> <?php esc_html_e( 'live listings', 'ohhwowgo' ); ?>
		<?php if ( $expired ) : ?>
			· <span style="color:#b32d2e;"><?php echo esc_html( number_format_i18n( $expired ) ); ?> <?php esc_html_e( 'past expiry', 'ohhwowgo' ); ?></span>
		<?php endif; ?>
	</p>
	<p style="margin:0 0 10px;">
		<?php if ( $ai_ready ) : ?>
			<span style="color:#0b7a3e;">● <?php esc_html_e( 'AI optimiser connected', 'ohhwowgo' ); ?></span>
		<?php else : ?>
			<span style="color:#8a6d00;">● <?php esc_html_e( 'AI optimiser on starter-draft fallback', 'ohhwowgo' ); ?></span>
		<?php endif; ?>
	</p>
	<p style="margin:0;">
		<a class="button button-primary" href="<?php echo esc_url( owg_post_url() ); ?>" target="_blank" rel="noopener"><?php esc_html_e( 'Open posting page', 'ohhwowgo' ); ?></a>
		<a class="button" href="<?php echo esc_url( admin_url( 'edit.php?post_type=listing' ) ); ?>"><?php esc_html_e( 'Manage listings', 'ohhwowgo' ); ?></a>
		<a class="button" href="<?php echo esc_url( admin_url( 'options-general.php?page=owg-seo' ) ); ?>"><?php esc_html_e( 'SEO & analytics', 'ohhwowgo' ); ?></a>
	</p>
	<?php
}

add_action( 'admin_menu', 'owg_admin_menu' );

/**
 * Settings → OhhWowGo SEO: verification tokens, GA4 id and the IndexNow key.
 */
function owg_admin_menu(): void {
	add_options_page(
		__( 'OhhWowGo SEO & Analytics', 'ohhwowgo' ),
		__( 'OhhWowGo SEO', 'ohhwowgo' ),
		'manage_options',
		'owg-seo',
		'owg_render_seo_settings'
	);
}

add_action( 'admin_init', 'owg_register_seo_settings' );

/**
 * Register the four option fields with validation.
 */
function owg_register_seo_settings(): void {
	register_setting(
		'owg_seo',
		'owg_gsc_verify',
		array(
			'type'              => 'string',
			'sanitize_callback' => 'owg_sanitize_gsc_verify',
			'default'           => '',
		)
	);
	register_setting(
		'owg_seo',
		'owg_bing_verify',
		array(
			'type'              => 'string',
			'sanitize_callback' => 'owg_sanitize_bing_verify',
			'default'           => '',
		)
	);
	register_setting(
		'owg_seo',
		'owg_ga4_id',
		array(
			'type'              => 'string',
			'sanitize_callback' => 'owg_sanitize_ga4_id',
			'default'           => '',
		)
	);
	register_setting(
		'owg_seo',
		'owg_indexnow_key',
		array(
			'type'              => 'string',
			'sanitize_callback' => 'owg_sanitize_indexnow_key',
			'default'           => '',
		)
	);
}

function owg_sanitize_gsc_verify( $value ): string {
	$value = trim( (string) $value );
	if ( '' === $value ) {
		return '';
	}
	if ( ! preg_match( '/^[A-Za-z0-9_-]{10,200}$/', $value ) ) {
		add_settings_error( 'owg_gsc_verify', 'owg_gsc_invalid', __( 'The Google Search Console token looks invalid. Paste only the content value, without quotes.', 'ohhwowgo' ), 'error' );
		return '';
	}
	return $value;
}

function owg_sanitize_bing_verify( $value ): string {
	$value = trim( (string) $value );
	if ( '' === $value ) {
		return '';
	}
	if ( ! preg_match( '/^[A-Za-z0-9]{8,64}$/', $value ) ) {
		add_settings_error( 'owg_bing_verify', 'owg_bing_invalid', __( 'The Bing token looks invalid. Paste only the content value.', 'ohhwowgo' ), 'error' );
		return '';
	}
	return $value;
}

function owg_sanitize_ga4_id( $value ): string {
	$value = strtoupper( trim( (string) $value ) );
	if ( '' === $value ) {
		return '';
	}
	if ( ! preg_match( '/^G-[A-Z0-9]{4,20}$/', $value ) ) {
		add_settings_error( 'owg_ga4_id', 'owg_ga4_invalid', __( 'The GA4 measurement id must look like G-XXXXXXXXXX.', 'ohhwowgo' ), 'error' );
		return '';
	}
	return $value;
}

function owg_sanitize_indexnow_key( $value ): string {
	$value = trim( (string) $value );
	if ( '' === $value ) {
		return '';
	}
	if ( ! preg_match( '/^[A-Za-z0-9-]{8,128}$/', $value ) ) {
		add_settings_error( 'owg_indexnow_key', 'owg_indexnow_invalid', __( 'The IndexNow key must be 8–128 letters, numbers or hyphens.', 'ohhwowgo' ), 'error' );
		return (string) get_option( 'owg_indexnow_key', '' );
	}
	return $value;
}

/**
 * Render the settings screen and the current connection status.
 */
function owg_render_seo_settings(): void {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$gsc = owg_gsc_verify();
	$bing = owg_bing_verify();
	$ga4 = owg_ga4_id();
	$key = owg_indexnow_key();
	?>
	<div class="wrap">
		<h1><?php esc_html_e( 'OhhWowGo SEO & Analytics', 'ohhwowgo' ); ?></h1>
		<p class="description" style="max-width:760px">
			<?php esc_html_e( 'These values connect the marketplace to Google Search Console, Bing Webmaster Tools, GA4 and IndexNow. The site already has clean robots.txt, canonicals, schema, a sitemap and llms.txt; the tokens below are the part only the owner can supply.', 'ohhwowgo' ); ?>
		</p>

		<form method="post" action="options.php">
			<?php settings_fields( 'owg_seo' ); ?>
			<table class="form-table" role="presentation">
				<tr>
					<th scope="row"><label for="owg_gsc_verify"><?php esc_html_e( 'Google Search Console', 'ohhwowgo' ); ?></label></th>
					<td>
						<input name="owg_gsc_verify" id="owg_gsc_verify" type="text" class="regular-text" value="<?php echo esc_attr( $gsc ); ?>" autocomplete="off" spellcheck="false">
						<p class="description"><?php esc_html_e( 'Use the HTML tag method and paste the content value here. For a Domain property, verify with the DNS TXT record at your DNS provider instead; the meta tag is not used for Domain properties.', 'ohhwowgo' ); ?></p>
					</td>
				</tr>
				<tr>
					<th scope="row"><label for="owg_bing_verify"><?php esc_html_e( 'Bing Webmaster Tools', 'ohhwowgo' ); ?></label></th>
					<td>
						<input name="owg_bing_verify" id="owg_bing_verify" type="text" class="regular-text" value="<?php echo esc_attr( $bing ); ?>" autocomplete="off" spellcheck="false">
						<p class="description"><?php esc_html_e( 'Paste the content value from the Bing meta tag (msvalidate.01).', 'ohhwowgo' ); ?></p>
					</td>
				</tr>
				<tr>
					<th scope="row"><label for="owg_ga4_id"><?php esc_html_e( 'GA4 measurement id', 'ohhwowgo' ); ?></label></th>
					<td>
						<input name="owg_ga4_id" id="owg_ga4_id" type="text" class="regular-text" value="<?php echo esc_attr( $ga4 ); ?>" placeholder="G-XXXXXXXXXX" autocomplete="off" spellcheck="false">
						<p class="description"><?php esc_html_e( 'The GA4 tag loads with Consent Mode v2 (analytics denied by default). A cookie banner appears automatically and only grants analytics after the visitor accepts.', 'ohhwowgo' ); ?></p>
					</td>
				</tr>
				<tr>
					<th scope="row"><label for="owg_indexnow_key"><?php esc_html_e( 'IndexNow key', 'ohhwowgo' ); ?></label></th>
					<td>
						<input name="owg_indexnow_key" id="owg_indexnow_key" type="text" class="regular-text" value="<?php echo esc_attr( $key ); ?>" autocomplete="off" spellcheck="false">
						<p class="description">
							<?php esc_html_e( 'Leave this generated key in place unless you need to rotate it. The key file is', 'ohhwowgo' ); ?>
							<a href="<?php echo esc_url( home_url( '/' . $key . '.txt' ) ); ?>" target="_blank" rel="noopener"><code><?php echo esc_html( $key . '.txt' ); ?></code></a>.
							<?php esc_html_e( 'Publishing a listing pings IndexNow automatically.', 'ohhwowgo' ); ?>
						</p>
					</td>
				</tr>
			</table>
			<?php submit_button( __( 'Save SEO settings', 'ohhwowgo' ) ); ?>
		</form>

		<h2><?php esc_html_e( 'Current status', 'ohhwowgo' ); ?></h2>
		<table class="widefat striped" style="max-width:760px">
			<tbody>
				<tr><td><?php esc_html_e( 'Google verification meta', 'ohhwowgo' ); ?></td><td><?php echo $gsc ? esc_html__( 'Configured', 'ohhwowgo' ) : esc_html__( 'Waiting for the owner token', 'ohhwowgo' ); ?></td></tr>
				<tr><td><?php esc_html_e( 'Bing verification meta', 'ohhwowgo' ); ?></td><td><?php echo $bing ? esc_html__( 'Configured', 'ohhwowgo' ) : esc_html__( 'Waiting for the owner token', 'ohhwowgo' ); ?></td></tr>
				<tr><td><?php esc_html_e( 'GA4', 'ohhwowgo' ); ?></td><td><?php echo $ga4 ? esc_html( $ga4 ) : esc_html__( 'Waiting for the measurement id', 'ohhwowgo' ); ?></td></tr>
				<tr><td><?php esc_html_e( 'IndexNow', 'ohhwowgo' ); ?></td><td><?php echo $key ? esc_html__( 'Key live', 'ohhwowgo' ) : esc_html__( 'Not configured', 'ohhwowgo' ); ?></td></tr>
				<tr><td><?php esc_html_e( 'Sitemap', 'ohhwowgo' ); ?></td><td><a href="<?php echo esc_url( home_url( '/sitemap.xml' ) ); ?>" target="_blank" rel="noopener"><?php echo esc_html( home_url( '/sitemap.xml' ) ); ?></a></td></tr>
				<tr><td><?php esc_html_e( 'robots.txt', 'ohhwowgo' ); ?></td><td><a href="<?php echo esc_url( home_url( '/robots.txt' ) ); ?>" target="_blank" rel="noopener"><?php echo esc_html( home_url( '/robots.txt' ) ); ?></a></td></tr>
			</tbody>
		</table>
	</div>
	<?php
}
