<?php
/**
 * One listing card. Shared by the home page, hubs, category archives and search.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

$post_id = isset( $args['post_id'] ) ? (int) $args['post_id'] : (int) get_the_ID();
if ( ! $post_id ) {
	return;
}

$market   = owg_listing_market( $post_id );
$category = owg_listing_category( $post_id );
$type     = (string) get_post_meta( $post_id, '_owg_type', true );
$art      = owg_category_art( $category );
$photo    = owg_photo_id( $post_id );
$city     = owg_listing_city_label( $post_id );
$area     = (string) get_post_meta( $post_id, '_owg_area', true );
?>
<a class="listing-card" href="<?php echo esc_url( get_permalink( $post_id ) ); ?>">
	<?php if ( $photo ) : ?>
		<?php
		$card_alt = trim( (string) get_post_meta( $photo, '_wp_attachment_image_alt', true ) );
		if ( '' === $card_alt && function_exists( 'owg_photo_alt_text' ) ) {
			$card_alt = owg_photo_alt_text( $post_id, 1 );
		}
		if ( '' === $card_alt ) {
			$card_alt = get_the_title( $post_id );
		}
		echo wp_get_attachment_image( $photo, 'owg-card', false, array( 'class' => 'card-art photo', 'loading' => 'lazy', 'alt' => $card_alt ) );
		?>
	<?php else : ?>
		<div class="card-art" style="--a:<?php echo esc_attr( $art[0] ); ?>;--b:<?php echo esc_attr( $art[1] ); ?>" aria-hidden="true">
			<span class="art-glow"></span>
			<span class="art-icon"><?php echo esc_html( owg_category_icon( $category ) ); ?></span>
		</div>
	<?php endif; ?>

	<div class="card-body">
		<div class="chips">
			<span class="chip chip-<?php echo esc_attr( sanitize_html_class( $type ) ); ?>"><?php echo esc_html( owg_type_label( $post_id ) ); ?></span>
			<span class="chip chip-soft"><?php echo esc_html( owg_get_category( $category )['name'] ?? $category ); ?></span>
			<?php $avail_label = function_exists( 'owg_available_badge_label' ) ? owg_available_badge_label( $post_id ) : ''; ?>
			<?php if ( '' !== $avail_label ) : ?>
				<span class="chip chip-available">✓ <?php echo esc_html( $avail_label ); ?></span>
			<?php endif; ?>
		</div>
		<h3><?php echo esc_html( get_the_title( $post_id ) ); ?></h3>
		<p class="price"><?php echo esc_html( owg_price_label( $post_id ) ); ?></p>
		<p class="card-meta">
			<?php echo esc_html( $city ); ?>
			<?php if ( $area ) : ?>
				· <?php echo esc_html( $area ); ?>
			<?php endif; ?>
			· <?php echo esc_html( owg_time_label( get_the_date( 'Y-m-d', $post_id ) ) ); ?>
		</p>
	</div>
</a>
