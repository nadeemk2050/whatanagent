<?php
/**
 * Listing meta box and save handler.
 *
 * All listing facts live in post meta so a listing stays one row in wp_posts.
 * The taxonomies carry market, category and city; everything else is meta.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

add_action( 'add_meta_boxes', 'owg_add_meta_box' );

function owg_add_meta_box(): void {
	add_meta_box(
		'owg_listing_details',
		__( 'Listing details', 'ohhwowgo' ),
		'owg_render_meta_box',
		'listing',
		'normal',
		'high'
	);
}

/**
 * Stored values with safe defaults for a new listing.
 *
 * @param int $post_id Listing ID.
 * @return array<string, mixed>
 */
function owg_meta_values( int $post_id ): array {
	$default_expiry = wp_date( 'Y-m-d', time() + 30 * DAY_IN_SECONDS );
	return array(
		'type'       => (string) get_post_meta( $post_id, '_owg_type', true ) ?: 'sell',
		'price'      => (string) get_post_meta( $post_id, '_owg_price', true ),
		'price_unit' => (string) get_post_meta( $post_id, '_owg_price_unit', true ) ?: 'total',
		'price_from' => (bool) get_post_meta( $post_id, '_owg_price_from', true ),
		'negotiable' => (bool) get_post_meta( $post_id, '_owg_negotiable', true ),
		'condition'  => (string) get_post_meta( $post_id, '_owg_condition', true ),
		'seller'     => (string) get_post_meta( $post_id, '_owg_seller_name', true ),
		'store_name' => (string) get_post_meta( $post_id, '_owg_store_name', true ),
		'whatsapp'   => (string) get_post_meta( $post_id, '_owg_whatsapp', true ),
		'area'       => (string) get_post_meta( $post_id, '_owg_area', true ),
		'link'       => (string) get_post_meta( $post_id, '_owg_link', true ),
		'verified'   => (bool) get_post_meta( $post_id, '_owg_verified', true ),
		'featured'   => (bool) get_post_meta( $post_id, '_owg_featured', true ),
		'expires'    => (string) get_post_meta( $post_id, '_owg_expires_at', true ) ?: $default_expiry,
		'attributes' => owg_attributes( $post_id ),
		'gallery'    => get_post_meta( $post_id, '_owg_gallery', true ),
	);
}

/**
 * Render the meta box.
 *
 * @param WP_Post $post Current listing.
 */
function owg_render_meta_box( WP_Post $post ): void {
	$values    = owg_meta_values( (int) $post->ID );
	$gallery   = is_array( $values['gallery'] ) ? array_map( 'intval', $values['gallery'] ) : array();
	$can_admin = current_user_can( 'edit_others_posts' );
	$attr_text = '';
	foreach ( (array) $values['attributes'] as $key => $value ) {
		$attr_text .= $key . ': ' . $value . "\n";
	}

	wp_nonce_field( 'owg_save_meta', 'owg_meta_nonce' );
	?>
	<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;">
		<p>
			<label><strong><?php esc_html_e( 'Type', 'ohhwowgo' ); ?></strong><br>
				<select name="owg_type" style="width:100%">
					<?php foreach ( owg_types() as $slug => $type ) : ?>
						<option value="<?php echo esc_attr( $slug ); ?>" <?php selected( $values['type'], $slug ); ?>>
							<?php echo esc_html( $type['label'] ); ?>
						</option>
					<?php endforeach; ?>
				</select>
			</label>
		</p>

		<p>
			<label><strong><?php esc_html_e( 'Price (number only)', 'ohhwowgo' ); ?></strong><br>
				<input type="text" name="owg_price" value="<?php echo esc_attr( $values['price'] ); ?>" style="width:100%" placeholder="25000">
			</label>
			<span class="description"><?php esc_html_e( 'Leave blank for "on request". Jobs may also be blank.', 'ohhwowgo' ); ?></span>
		</p>

		<p>
			<label><strong><?php esc_html_e( 'Price period', 'ohhwowgo' ); ?></strong><br>
				<select name="owg_price_unit" style="width:100%">
					<option value="total" <?php selected( $values['price_unit'], 'total' ); ?>><?php esc_html_e( 'One-time / total', 'ohhwowgo' ); ?></option>
					<option value="month" <?php selected( $values['price_unit'], 'month' ); ?>><?php esc_html_e( 'Per month', 'ohhwowgo' ); ?></option>
					<option value="year" <?php selected( $values['price_unit'], 'year' ); ?>><?php esc_html_e( 'Per year', 'ohhwowgo' ); ?></option>
				</select>
			</label>
		</p>

		<p>
			<label><strong><?php esc_html_e( 'Condition', 'ohhwowgo' ); ?></strong><br>
				<select name="owg_condition" style="width:100%">
					<option value="" <?php selected( $values['condition'], '' ); ?>><?php esc_html_e( 'Not applicable', 'ohhwowgo' ); ?></option>
					<option value="new" <?php selected( $values['condition'], 'new' ); ?>><?php esc_html_e( 'New', 'ohhwowgo' ); ?></option>
					<option value="used" <?php selected( $values['condition'], 'used' ); ?>><?php esc_html_e( 'Used', 'ohhwowgo' ); ?></option>
					<option value="refurbished" <?php selected( $values['condition'], 'refurbished' ); ?>><?php esc_html_e( 'Refurbished', 'ohhwowgo' ); ?></option>
				</select>
			</label>
		</p>

		<p>
			<label><strong><?php esc_html_e( 'Seller name', 'ohhwowgo' ); ?></strong><br>
				<input type="text" name="owg_seller" value="<?php echo esc_attr( $values['seller'] ); ?>" style="width:100%">
			</label>
		</p>

		<p>
			<label><strong><?php esc_html_e( 'WhatsApp number', 'ohhwowgo' ); ?></strong><br>
				<input type="text" name="owg_whatsapp" value="<?php echo esc_attr( $values['whatsapp'] ); ?>" style="width:100%" placeholder="971501234567">
			</label>
			<span class="description"><?php esc_html_e( 'Country code included, digits only.', 'ohhwowgo' ); ?></span>
		</p>

		<p>
			<label><strong><?php esc_html_e( 'Area / neighbourhood', 'ohhwowgo' ); ?></strong><br>
				<input type="text" name="owg_area" value="<?php echo esc_attr( $values['area'] ); ?>" style="width:100%">
			</label>
		</p>

		<p>
			<label><strong><?php esc_html_e( 'Business / Store name (optional)', 'ohhwowgo' ); ?></strong><br>
				<input type="text" name="owg_store" value="<?php echo esc_attr( $values['store_name'] ); ?>" style="width:100%" placeholder="e.g. BrandLovers UAE">
			</label>
		</p>

		<p>
			<label><strong><?php esc_html_e( 'Product website (optional)', 'ohhwowgo' ); ?></strong><br>
				<input type="text" name="owg_link" value="<?php echo esc_attr( $values['link'] ); ?>" style="width:100%" placeholder="https://your-product-website.com">
			</label>
			<span class="description"><?php esc_html_e( 'Shown as a “Visit product website” button on the ad. Leave empty to hide it.', 'ohhwowgo' ); ?></span>
		</p>

		<p>
			<label><strong><?php esc_html_e( 'Expires on', 'ohhwowgo' ); ?></strong><br>
				<input type="date" name="owg_expires" value="<?php echo esc_attr( $values['expires'] ); ?>" style="width:100%">
			</label>
			<span class="description"><?php esc_html_e( 'Expired listings leave the site and return 404.', 'ohhwowgo' ); ?></span>
		</p>

		<p style="grid-column:1/-1">
			<label><strong><?php esc_html_e( 'Extra details', 'ohhwowgo' ); ?></strong><br>
				<textarea name="owg_attributes" rows="4" style="width:100%" placeholder="Year: 2019&#10;Kilometres: 78,000 km&#10;Transmission: Automatic"><?php echo esc_textarea( $attr_text ); ?></textarea>
			</label>
			<span class="description"><?php esc_html_e( 'One "Key: Value" per line. Shown as a spec table on the listing.', 'ohhwowgo' ); ?></span>
		</p>

		<p style="grid-column:1/-1">
			<input type="hidden" id="owg-gallery-ids" name="owg_gallery" value="<?php echo esc_attr( implode( ',', $gallery ) ); ?>">
			<strong><?php esc_html_e( 'More photos', 'ohhwowgo' ); ?></strong><br>
			<span class="description"><?php esc_html_e( 'The featured image is the main photo. Add up to three more here.', 'ohhwowgo' ); ?></span>
			<div id="owg-gallery-preview" style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0;">
				<?php foreach ( $gallery as $attachment_id ) : ?>
					<span class="owg-gallery-item" data-id="<?php echo esc_attr( (string) $attachment_id ); ?>" style="position:relative;display:inline-block;">
						<?php echo wp_get_attachment_image( $attachment_id, 'thumbnail', false, array( 'style' => 'border-radius:6px;display:block;' ) ); ?>
						<button type="button" class="button-link owg-remove-photo" aria-label="<?php esc_attr_e( 'Remove photo', 'ohhwowgo' ); ?>" style="position:absolute;top:-7px;right:-7px;background:#fff;border:1px solid #ccd0d4;border-radius:50%;width:22px;height:22px;line-height:1;">×</button>
					</span>
				<?php endforeach; ?>
			</div>
			<button type="button" class="button" id="owg-add-gallery"><?php esc_html_e( 'Add photos', 'ohhwowgo' ); ?></button>
		</p>

		<p style="grid-column:1/-1;display:flex;gap:24px;flex-wrap:wrap;">
			<label><input type="checkbox" name="owg_negotiable" value="1" <?php checked( $values['negotiable'] ); ?>> <?php esc_html_e( 'Price is negotiable', 'ohhwowgo' ); ?></label>
			<label><input type="checkbox" name="owg_price_from" value="1" <?php checked( $values['price_from'] ); ?>> <?php esc_html_e( 'Show price as "From"', 'ohhwowgo' ); ?></label>
			<?php if ( $can_admin ) : ?>
				<label><input type="checkbox" name="owg_verified" value="1" <?php checked( $values['verified'] ); ?>> <?php esc_html_e( 'Verified seller', 'ohhwowgo' ); ?></label>
				<label><input type="checkbox" name="owg_featured" value="1" <?php checked( $values['featured'] ); ?>> <?php esc_html_e( 'Featured', 'ohhwowgo' ); ?></label>
			<?php endif; ?>
		</p>
	</div>
	<?php
}

add_action( 'save_post_listing', 'owg_save_meta', 10, 2 );

/**
 * Save listing meta. Capability, nonce and autosave are all checked.
 *
 * @param int     $post_id Listing ID.
 * @param WP_Post $post    Listing object.
 */
function owg_save_meta( int $post_id, WP_Post $post ): void {
	if ( defined( 'DOING_AUTOSAVE' ) && DOING_AUTOSAVE ) {
		return;
	}
	if ( ! isset( $_POST['owg_meta_nonce'] ) ) {
		return;
	}
	$nonce = sanitize_text_field( wp_unslash( $_POST['owg_meta_nonce'] ) );
	if ( ! wp_verify_nonce( $nonce, 'owg_save_meta' ) ) {
		return;
	}
	if ( ! current_user_can( 'edit_post', $post_id ) ) {
		return;
	}

	$type = isset( $_POST['owg_type'] ) ? sanitize_key( wp_unslash( $_POST['owg_type'] ) ) : 'sell';
	if ( ! owg_get_type( $type ) ) {
		$type = 'sell';
	}
	update_post_meta( $post_id, '_owg_type', $type );

	$price_raw = isset( $_POST['owg_price'] ) ? sanitize_text_field( wp_unslash( $_POST['owg_price'] ) ) : '';
	$price_run = preg_replace( '/[^0-9.]/', '', $price_raw );
	if ( '' === $price_run || ! is_numeric( $price_run ) ) {
		delete_post_meta( $post_id, '_owg_price' );
	} else {
		update_post_meta( $post_id, '_owg_price', (string) round( (float) $price_run, 2 ) );
	}

	$unit = isset( $_POST['owg_price_unit'] ) ? sanitize_key( wp_unslash( $_POST['owg_price_unit'] ) ) : 'total';
	if ( ! in_array( $unit, array( 'total', 'month', 'year' ), true ) ) {
		$unit = 'total';
	}
	update_post_meta( $post_id, '_owg_price_unit', $unit );

	$condition = isset( $_POST['owg_condition'] ) ? sanitize_key( wp_unslash( $_POST['owg_condition'] ) ) : '';
	if ( ! in_array( $condition, array( '', 'new', 'used', 'refurbished' ), true ) ) {
		$condition = '';
	}
	update_post_meta( $post_id, '_owg_condition', $condition );

	$seller = isset( $_POST['owg_seller'] ) ? sanitize_text_field( wp_unslash( $_POST['owg_seller'] ) ) : '';
	update_post_meta( $post_id, '_owg_seller_name', $seller );

	$store = isset( $_POST['owg_store'] ) ? sanitize_text_field( wp_unslash( $_POST['owg_store'] ) ) : '';
	if ( '' === $store ) {
		delete_post_meta( $post_id, '_owg_store_name' );
	} else {
		update_post_meta( $post_id, '_owg_store_name', $store );
	}

	$whatsapp = isset( $_POST['owg_whatsapp'] ) ? preg_replace( '/\D+/', '', wp_unslash( $_POST['owg_whatsapp'] ) ) : '';
	update_post_meta( $post_id, '_owg_whatsapp', (string) $whatsapp );

	$area = isset( $_POST['owg_area'] ) ? sanitize_text_field( wp_unslash( $_POST['owg_area'] ) ) : '';
	update_post_meta( $post_id, '_owg_area', $area );

	$link = isset( $_POST['owg_link'] ) ? owg_normalise_link( sanitize_text_field( wp_unslash( $_POST['owg_link'] ) ) ) : '';
	if ( '' !== $link ) {
		update_post_meta( $post_id, '_owg_link', $link );
	} else {
		delete_post_meta( $post_id, '_owg_link' );
	}

	update_post_meta( $post_id, '_owg_negotiable', isset( $_POST['owg_negotiable'] ) ? '1' : '' );
	update_post_meta( $post_id, '_owg_price_from', isset( $_POST['owg_price_from'] ) ? '1' : '' );

	if ( current_user_can( 'edit_others_posts' ) ) {
		update_post_meta( $post_id, '_owg_verified', isset( $_POST['owg_verified'] ) ? '1' : '' );
		update_post_meta( $post_id, '_owg_featured', isset( $_POST['owg_featured'] ) ? '1' : '' );
	}

	$expires = isset( $_POST['owg_expires'] ) ? sanitize_text_field( wp_unslash( $_POST['owg_expires'] ) ) : '';
	$valid   = false;
	if ( preg_match( '/^(\d{4})-(\d{2})-(\d{2})$/', $expires, $m ) ) {
		$valid = checkdate( (int) $m[2], (int) $m[3], (int) $m[1] );
	}
	if ( ! $valid ) {
		$expires = wp_date( 'Y-m-d', time() + 30 * DAY_IN_SECONDS );
	}
	update_post_meta( $post_id, '_owg_expires_at', $expires );

	$attr_raw = isset( $_POST['owg_attributes'] ) ? sanitize_textarea_field( wp_unslash( $_POST['owg_attributes'] ) ) : '';
	$attrs    = array();
	$lines    = preg_split( '/\r\n|\r|\n/', $attr_raw );
	foreach ( (array) $lines as $line ) {
		if ( count( $attrs ) >= 20 ) {
			break;
		}
		$parts = explode( ':', $line, 2 );
		if ( count( $parts ) < 2 ) {
			continue;
		}
		$key   = sanitize_text_field( trim( $parts[0] ) );
		$value = sanitize_text_field( trim( $parts[1] ) );
		if ( '' !== $key && '' !== $value ) {
			$attrs[ $key ] = $value;
		}
	}
	if ( $attrs ) {
		update_post_meta( $post_id, '_owg_attributes', $attrs );
	} else {
		delete_post_meta( $post_id, '_owg_attributes' );
	}

	$gallery_raw = isset( $_POST['owg_gallery'] ) ? sanitize_text_field( wp_unslash( $_POST['owg_gallery'] ) ) : '';
	$gallery_ids = array();
	foreach ( explode( ',', $gallery_raw ) as $id ) {
		$id = (int) trim( $id );
		if ( $id > 0 ) {
			$gallery_ids[] = $id;
		}
	}
	$gallery_ids = array_values( array_unique( array_slice( $gallery_ids, 0, 3 ) ) );
	if ( $gallery_ids ) {
		update_post_meta( $post_id, '_owg_gallery', $gallery_ids );
	} else {
		delete_post_meta( $post_id, '_owg_gallery' );
	}

	if ( function_exists( 'owg_sync_listing_photo_alts' ) ) {
		owg_sync_listing_photo_alts( $post_id );
	}
}
