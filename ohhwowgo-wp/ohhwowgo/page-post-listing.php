<?php
/**
 * Template Name: Post a listing
 *
 * Front-end posting page. No account, direct publish, optional AI draft.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

$old      = owg_form_old();
$error    = isset( $_GET['owg_error'] ) ? sanitize_key( wp_unslash( $_GET['owg_error'] ) ) : '';
$token    = isset( $_GET['owg_token'] ) ? preg_replace( '/[^A-Za-z0-9]/', '', wp_unslash( $_GET['owg_token'] ) ) : '';
if ( strlen( $token ) < 16 ) {
	$token = wp_generate_password( 20, false, false );
}

$query_market   = isset( $_GET['market'] ) ? sanitize_key( wp_unslash( $_GET['market'] ) ) : '';
$query_category = isset( $_GET['category'] ) ? sanitize_key( wp_unslash( $_GET['category'] ) ) : '';

$value = static function ( string $key, string $default = '' ) use ( $old ): string {
	return isset( $old[ $key ] ) ? (string) $old[ $key ] : $default;
};

$market   = $value( 'market', $query_market );
$category = $value( 'category', $query_category );
$type     = $value( 'type', 'sell' );
$city     = $value( 'city' );
$title    = $value( 'title' );
$desc     = $value( 'description' );
$price    = $value( 'price' );
$unit     = $value( 'price_unit', 'total' );
$area     = $value( 'area' );
$cond     = $value( 'condition' );
$name     = $value( 'name' );
$store    = $value( 'store_name' );
$wa       = $value( 'whatsapp' );
$link     = $value( 'link' );
$agree    = '1' === $value( 'agree' );
$negotiable = '1' === $value( 'negotiable' );
$price_from = '1' === $value( 'price_from' );

$market_data = owg_get_market( $market );
$city_list   = $market_data ? $market_data['cities'] : array();

get_header();
?>
<section class="page-head">
	<div class="wrap">
		<nav class="breadcrumbs" aria-label="<?php esc_attr_e( 'Breadcrumb', 'ohhwowgo' ); ?>">
			<a href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php esc_html_e( 'Home', 'ohhwowgo' ); ?></a>
			<span aria-hidden="true">/</span>
			<span><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></span>
		</nav>
		<p class="eyebrow"><?php esc_html_e( 'Free · 30 days · no account', 'ohhwowgo' ); ?></p>
		<h1><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></h1>
		<p class="lead-small"><?php esc_html_e( 'Add the details once. Buyers contact you directly on WhatsApp — OhhWowGo never takes a commission or holds a payment.', 'ohhwowgo' ); ?></p>
	</div>
</section>

<section class="section tight">
	<div class="wrap" style="max-width:900px">
		<?php if ( $error ) : ?>
			<div class="notice error" role="alert"><?php echo esc_html( owg_form_error_message( $error ) ); ?></div>
		<?php endif; ?>

		<form class="post-form" method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" enctype="multipart/form-data">
			<input type="hidden" name="action" value="owg_submit_listing">
			<input type="hidden" name="owg_nonce" value="<?php echo esc_attr( wp_create_nonce( 'owg_submit_listing' ) ); ?>">
			<input type="hidden" name="owg_token" value="<?php echo esc_attr( $token ); ?>">
			<input type="hidden" name="owg_ts" value="<?php echo esc_attr( (string) time() ); ?>">
			<div class="hp-field" aria-hidden="true">
				<label for="owg-website"><?php esc_html_e( 'Website', 'ohhwowgo' ); ?></label>
				<input type="text" id="owg-website" name="owg_website" tabindex="-1" autocomplete="off">
			</div>

			<div class="form-grid">
				<label>
					<?php esc_html_e( 'Market', 'ohhwowgo' ); ?>
					<select name="owg_market" id="owg-market" required>
						<option value=""><?php esc_html_e( 'Choose a market', 'ohhwowgo' ); ?></option>
						<?php foreach ( owg_markets() as $slug => $market_item ) : ?>
							<option value="<?php echo esc_attr( $slug ); ?>" <?php selected( $market, $slug ); ?>><?php echo esc_html( $market_item['name'] ); ?></option>
						<?php endforeach; ?>
					</select>
				</label>

				<label>
					<?php esc_html_e( 'City', 'ohhwowgo' ); ?>
					<select name="owg_city" id="owg-city" required data-selected="<?php echo esc_attr( $city ); ?>">
						<option value=""><?php esc_html_e( 'Choose a city', 'ohhwowgo' ); ?></option>
						<?php foreach ( $city_list as $city_slug => $city_name ) : ?>
							<option value="<?php echo esc_attr( $city_slug ); ?>" <?php selected( $city, $city_slug ); ?>><?php echo esc_html( $city_name ); ?></option>
						<?php endforeach; ?>
					</select>
				</label>

				<label>
					<?php esc_html_e( 'Category', 'ohhwowgo' ); ?>
					<select name="owg_category" id="owg-category" required>
						<option value=""><?php esc_html_e( 'Choose a category', 'ohhwowgo' ); ?></option>
						<?php foreach ( owg_categories() as $slug => $cat ) : ?>
							<option value="<?php echo esc_attr( $slug ); ?>" <?php selected( $category, $slug ); ?>><?php echo esc_html( $cat['name'] ); ?></option>
						<?php endforeach; ?>
					</select>
				</label>

				<label>
					<?php esc_html_e( 'Ad type', 'ohhwowgo' ); ?>
					<select name="owg_type" id="owg-type" required>
						<?php foreach ( owg_types() as $slug => $type_item ) : ?>
							<option value="<?php echo esc_attr( $slug ); ?>" <?php selected( $type, $slug ); ?>><?php echo esc_html( $type_item['label'] . ' — ' . $type_item['hint'] ); ?></option>
						<?php endforeach; ?>
					</select>
				</label>

				<label class="full">
					<?php esc_html_e( 'Ad title', 'ohhwowgo' ); ?>
					<input type="text" name="owg_title" id="owg-title" value="<?php echo esc_attr( $title ); ?>" maxlength="100" minlength="6" required placeholder="<?php esc_attr_e( 'e.g. iPhone 15 Pro 256 GB, boxed, 91% battery', 'ohhwowgo' ); ?>">
					<span class="hint"><?php esc_html_e( 'Be specific: model, size, condition or area. 6 to 100 characters.', 'ohhwowgo' ); ?></span>
				</label>

				<label class="full">
					<?php esc_html_e( 'Description', 'ohhwowgo' ); ?>
					<textarea name="owg_description" id="owg-description" rows="7" minlength="20" maxlength="5000" required placeholder="<?php esc_attr_e( 'What are you selling? Include condition, what is included, and anything a buyer should check.', 'ohhwowgo' ); ?>"><?php echo esc_textarea( $desc ); ?></textarea>
					<span class="hint"><?php esc_html_e( 'At least 20 characters. Real details get better replies.', 'ohhwowgo' ); ?></span>
				</label>

				<div class="full ai-row">
					<button type="button" class="btn btn-ghost" id="owg-ai">✨ <?php esc_html_e( 'Optimise with AI', 'ohhwowgo' ); ?></button>
					<span class="muted small" id="owg-ai-status" role="status"></span>
				</div>
				<div class="full ai-draft" id="owg-ai-draft" hidden>
					<strong id="owg-ai-heading"><?php esc_html_e( 'Starter draft', 'ohhwowgo' ); ?></strong>
					<div class="ai-preview" id="owg-ai-preview"></div>
					<div class="ai-actions">
						<button type="button" class="btn btn-primary btn-sm" id="owg-ai-use"><?php esc_html_e( 'Use this draft', 'ohhwowgo' ); ?></button>
						<button type="button" class="btn btn-ghost btn-sm" id="owg-ai-dismiss"><?php esc_html_e( 'Dismiss', 'ohhwowgo' ); ?></button>
					</div>
				</div>

				<label>
					<?php esc_html_e( 'Price', 'ohhwowgo' ); ?>
					<input type="number" name="owg_price" id="owg-price" min="0" step="1" inputmode="numeric" autocomplete="off" value="<?php echo esc_attr( $price ); ?>" placeholder="0">
					<span class="hint"><?php esc_html_e( 'Numbers only. Leave blank for “on request” or an unstated salary.', 'ohhwowgo' ); ?></span>
				</label>

				<label>
					<?php esc_html_e( 'Price period', 'ohhwowgo' ); ?>
					<select name="owg_price_unit">
						<option value="total" <?php selected( $unit, 'total' ); ?>><?php esc_html_e( 'One-time / total', 'ohhwowgo' ); ?></option>
						<option value="month" <?php selected( $unit, 'month' ); ?>><?php esc_html_e( 'Per month', 'ohhwowgo' ); ?></option>
						<option value="year" <?php selected( $unit, 'year' ); ?>><?php esc_html_e( 'Per year', 'ohhwowgo' ); ?></option>
					</select>
				</label>

				<label>
					<?php esc_html_e( 'Condition', 'ohhwowgo' ); ?>
					<select name="owg_condition" id="owg-condition">
						<option value="" <?php selected( $cond, '' ); ?>><?php esc_html_e( 'Not applicable', 'ohhwowgo' ); ?></option>
						<option value="new" <?php selected( $cond, 'new' ); ?>><?php esc_html_e( 'New', 'ohhwowgo' ); ?></option>
						<option value="used" <?php selected( $cond, 'used' ); ?>><?php esc_html_e( 'Used', 'ohhwowgo' ); ?></option>
						<option value="refurbished" <?php selected( $cond, 'refurbished' ); ?>><?php esc_html_e( 'Refurbished', 'ohhwowgo' ); ?></option>
					</select>
				</label>

				<label>
					<?php esc_html_e( 'Area / neighbourhood', 'ohhwowgo' ); ?>
					<input type="text" name="owg_area" value="<?php echo esc_attr( $area ); ?>" maxlength="60" placeholder="<?php esc_attr_e( 'e.g. Al Quoz, Johar Town', 'ohhwowgo' ); ?>">
				</label>

				<label class="full">
					<?php esc_html_e( 'Product website (optional)', 'ohhwowgo' ); ?>
					<input type="text" name="owg_link" value="<?php echo esc_attr( $link ); ?>" maxlength="300" inputmode="url" placeholder="https://your-product-website.com">
					<span class="hint"><?php esc_html_e( 'If this cosmetics product has its own website or shop page, buyers get a “Visit product website” button on the ad.', 'ohhwowgo' ); ?></span>
				</label>

				<label class="check">
					<input type="checkbox" name="owg_negotiable" value="1" <?php checked( $negotiable ); ?>>
					<span><?php esc_html_e( 'Price is negotiable', 'ohhwowgo' ); ?></span>
				</label>

				<label class="check">
					<input type="checkbox" name="owg_price_from" value="1" <?php checked( $price_from ); ?>>
					<span><?php esc_html_e( 'Show price as “From” (services and starting prices)', 'ohhwowgo' ); ?></span>
				</label>

				<div class="full owg-uploader" id="owg-uploader">
					<div class="owg-up-head">
						<div>
							<span class="owg-up-title"><?php esc_html_e( 'Photos', 'ohhwowgo' ); ?></span>
							<span class="hint"><?php esc_html_e( 'Add up to 5 photos from your camera or gallery. Photos are automatically converted to WebP (max 1400px) for fast loading — the first is the cover.', 'ohhwowgo' ); ?></span>
						</div>
						<span class="owg-up-count" id="owg-photo-count">0 / 5</span>
					</div>
					<div class="owg-up-actions">
						<button type="button" class="btn owg-up-btn" id="owg-camera-btn">📷 <?php esc_html_e( 'Take photo', 'ohhwowgo' ); ?></button>
						<button type="button" class="btn btn-ghost owg-up-btn" id="owg-gallery-btn">🖼 <?php esc_html_e( 'Choose from gallery', 'ohhwowgo' ); ?></button>
						<span class="owg-up-status" id="owg-photo-status" role="status" aria-live="polite"></span>
					</div>
					<input type="file" name="owg_photos[]" id="owg-photos" accept="image/*" multiple class="owg-file-input" tabindex="-1">
					<noscript><style>#owg-photos{position:static;width:100%;height:auto;opacity:1;pointer-events:auto;}</style><span class="hint">JavaScript is off — use the file field below to add photos.</span></noscript>
					<div class="photo-grid owg-up-grid" id="owg-photo-preview"></div>
					<div class="owg-up-drop" id="owg-drop"><span aria-hidden="true">⬆</span> <?php esc_html_e( 'Drag & drop photos here, or paste from the clipboard', 'ohhwowgo' ); ?></div>
				</div>

				<label>
					<?php esc_html_e( 'Your name', 'ohhwowgo' ); ?>
					<input type="text" name="owg_name" value="<?php echo esc_attr( $name ); ?>" maxlength="60" required autocomplete="name" placeholder="<?php esc_attr_e( 'e.g. Ahmed K.', 'ohhwowgo' ); ?>">
				</label>

				<label>
					<?php esc_html_e( 'WhatsApp number', 'ohhwowgo' ); ?>
					<input type="tel" name="owg_whatsapp" value="<?php echo esc_attr( $wa ); ?>" required inputmode="tel" autocomplete="tel" placeholder="<?php esc_attr_e( '+971 50 123 4567', 'ohhwowgo' ); ?>">
					<span class="hint"><?php esc_html_e( 'Include the country code. Buyers open a WhatsApp chat from your ad.', 'ohhwowgo' ); ?></span>
				</label>

				<label>
					<?php esc_html_e( 'Business / Store name (optional)', 'ohhwowgo' ); ?>
					<input type="text" name="owg_store" value="<?php echo esc_attr( $store ); ?>" maxlength="80" autocomplete="organization" placeholder="<?php esc_attr_e( 'e.g. BrandLovers UAE', 'ohhwowgo' ); ?>">
				</label>

				<label>
					<?php esc_html_e( 'Product / Website URL (optional)', 'ohhwowgo' ); ?>
					<input type="url" name="owg_link" value="<?php echo esc_attr( $link ); ?>" maxlength="300" inputmode="url" placeholder="<?php esc_attr_e( 'https://your-store.com/product', 'ohhwowgo' ); ?>">
					<span class="hint"><?php esc_html_e( 'Shown as a “Visit product website” button on your ad.', 'ohhwowgo' ); ?></span>
				</label>

				<label class="check full">
					<input type="checkbox" name="owg_agree" value="1" <?php checked( $agree ); ?> required>
					<span>
						<?php
						echo wp_kses_post(
							sprintf(
								/* translators: %s: safety page link. */
								__( 'This ad follows the <a href="%s">posting rules</a> and contains no stolen, counterfeit, prohibited or misleading items.', 'ohhwowgo' ),
								esc_url( owg_safety_url() )
							)
						);
						?>
					</span>
				</label>
			</div>

			<div class="form-actions">
				<button class="btn btn-primary" type="submit"><?php esc_html_e( 'Publish my ad free', 'ohhwowgo' ); ?></button>
				<span class="muted small"><?php esc_html_e( 'Live immediately. Stays up for 30 days. No account needed.', 'ohhwowgo' ); ?></span>
			</div>
		</form>
	</div>
</section>

<?php get_footer(); ?>
