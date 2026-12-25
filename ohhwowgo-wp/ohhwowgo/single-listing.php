<?php
/**
 * One listing.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

if ( ! have_posts() ) {
	include get_404_template();
	return;
}
the_post();

$post_id     = (int) get_the_ID();
$market      = owg_listing_market( $post_id );
$market_data = owg_get_market( $market );
$category    = owg_listing_category( $post_id );
$category_data = owg_get_category( $category );
$category_name = $category_data ? (string) $category_data['name'] : ucfirst( $category );
$city        = owg_listing_city_label( $post_id );
$area        = (string) get_post_meta( $post_id, '_owg_area', true );
$type        = (string) get_post_meta( $post_id, '_owg_type', true );
$condition   = (string) get_post_meta( $post_id, '_owg_condition', true );
$gallery     = owg_gallery_ids( $post_id );
$main_photo  = $gallery ? (int) $gallery[0] : 0;
$art         = owg_category_art( $category );
$wa_link     = owg_wa_link( $post_id );
$website     = owg_listing_website( $post_id );
$seller      = owg_seller_name( $post_id );
$store_name  = (string) get_post_meta( $post_id, '_owg_store_name', true );
$verified    = owg_is_verified( $post_id );
$attrs       = owg_attributes( $post_id );
$submitted   = isset( $_GET['owg_submitted'] ) && '1' === $_GET['owg_submitted'];
$initial     = function_exists( 'mb_substr' ) ? mb_substr( $seller, 0, 1 ) : substr( $seller, 0, 1 );
$related     = owg_query_listings(
	array(
		'posts_per_page' => 3,
		'market'         => $market,
		'category'       => $category,
		'post__not_in'   => array( $post_id ),
	)
);

get_header();
?>
<section class="page-head">
	<div class="wrap">
		<nav class="breadcrumbs" aria-label="<?php esc_attr_e( 'Breadcrumb', 'ohhwowgo' ); ?>">
			<a href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php esc_html_e( 'Home', 'ohhwowgo' ); ?></a>
			<span aria-hidden="true">/</span>
			<?php if ( $market ) : ?>
				<a href="<?php echo esc_url( owg_market_url( $market ) ); ?>"><?php echo esc_html( $market_data['name'] ?? $market ); ?></a>
				<span aria-hidden="true">/</span>
			<?php endif; ?>
			<?php if ( $market && $category ) : ?>
				<a href="<?php echo esc_url( owg_market_category_url( $market, $category ) ); ?>"><?php echo esc_html( $category_name ); ?></a>
				<span aria-hidden="true">/</span>
			<?php endif; ?>
			<span><?php echo esc_html( get_the_title() ); ?></span>
		</nav>
	</div>
</section>

<section class="section tight">
	<div class="wrap">
		<?php if ( $submitted ) : ?>
			<div class="notice ok"><?php esc_html_e( 'Your ad is live. Share the link or wait for buyers to message you on WhatsApp.', 'ohhwowgo' ); ?></div>
		<?php endif; ?>

		<div class="listing-page">
			<article>
				<div class="gallery" data-gallery>
					<div class="gallery-stage">
						<?php if ( $main_photo ) : ?>
							<?php
							$hero_alt = trim( (string) get_post_meta( $main_photo, '_wp_attachment_image_alt', true ) );
							if ( '' === $hero_alt && function_exists( 'owg_photo_alt_text' ) ) {
								$hero_alt = owg_photo_alt_text( $post_id, 1 );
							}
							if ( '' === $hero_alt ) {
								$hero_alt = get_the_title();
							}
							echo wp_get_attachment_image( $main_photo, 'owg-hero', false, array( 'class' => 'gallery-photo', 'alt' => $hero_alt, 'data-gallery-main' => '1' ) );
							?>
						<?php else : ?>
							<div class="card-art" style="--a:<?php echo esc_attr( $art[0] ); ?>;--b:<?php echo esc_attr( $art[1] ); ?>" aria-hidden="true">
								<span class="art-glow"></span>
								<span class="art-icon" style="font-size:4rem"><?php echo esc_html( owg_category_icon( $category ) ); ?></span>
							</div>
						<?php endif; ?>

						<?php if ( count( $gallery ) > 1 ) : ?>
							<button type="button" class="gallery-arrow is-prev" data-gallery-prev aria-label="<?php esc_attr_e( 'Previous photo', 'ohhwowgo' ); ?>">&#10094;</button>
							<button type="button" class="gallery-arrow is-next" data-gallery-next aria-label="<?php esc_attr_e( 'Next photo', 'ohhwowgo' ); ?>">&#10095;</button>
							<span class="gallery-counter" data-gallery-counter>1 / <?php echo (int) count( $gallery ); ?></span>
						<?php endif; ?>
					</div>

					<?php if ( count( $gallery ) > 1 ) : ?>
						<div class="thumbs">
							<?php foreach ( $gallery as $thumb_idx => $attachment_id ) : ?>
								<?php
								$thumb_alt = trim( (string) get_post_meta( $attachment_id, '_wp_attachment_image_alt', true ) );
								if ( '' === $thumb_alt && function_exists( 'owg_photo_alt_text' ) ) {
									$thumb_alt = owg_photo_alt_text( $post_id, (int) $thumb_idx + 1 );
								}
								if ( '' === $thumb_alt ) {
									$thumb_alt = get_the_title();
								}
								$hero_src = (string) wp_get_attachment_image_url( $attachment_id, 'owg-hero' );
								$full_src = (string) wp_get_attachment_image_url( $attachment_id, 'full' );
								if ( '' === $hero_src ) {
									$hero_src = $full_src;
								}
								?>
								<a
									class="gallery-thumb<?php echo 0 === $thumb_idx ? ' is-active' : ''; ?>"
									href="<?php echo esc_url( $full_src ); ?>"
									data-gallery-thumb
									data-src="<?php echo esc_url( $hero_src ); ?>"
									data-alt="<?php echo esc_attr( $thumb_alt ); ?>"
									target="_blank"
									rel="noopener"
								>
									<?php echo wp_get_attachment_image( $attachment_id, 'thumbnail', false, array( 'alt' => $thumb_alt ) ); ?>
								</a>
							<?php endforeach; ?>
						</div>
					<?php endif; ?>
				</div>

				<div class="chips" style="margin-top:18px">
					<span class="chip chip-<?php echo esc_attr( sanitize_html_class( $type ) ); ?>"><?php echo esc_html( owg_type_label( $post_id ) ); ?></span>
					<?php $avail_label = function_exists( 'owg_available_badge_label' ) ? owg_available_badge_label( $post_id ) : ''; ?>
					<?php if ( '' !== $avail_label ) : ?>
						<span class="chip chip-available">✓ <?php echo esc_html( $avail_label ); ?></span>
					<?php endif; ?>
					<span class="chip chip-soft"><?php echo esc_html( $category_name ); ?></span>
					<?php if ( $condition ) : ?>
						<span class="chip chip-soft"><?php echo esc_html( owg_condition_label( $condition ) ); ?></span>
					<?php endif; ?>
					<?php if ( get_post_meta( $post_id, '_owg_negotiable', true ) ) : ?>
						<span class="chip chip-soft"><?php esc_html_e( 'Negotiable', 'ohhwowgo' ); ?></span>
					<?php endif; ?>
				</div>

				<h1 class="listing-title"><?php the_title(); ?></h1>
				<p class="detail-price"><?php echo esc_html( owg_price_label( $post_id ) ); ?></p>
				<?php if ( $website ) : ?>
					<p class="listing-website"><a class="btn btn-website" href="<?php echo esc_url( $website ); ?>" target="_blank" rel="noopener nofollow">🌐 <?php esc_html_e( 'Visit product website', 'ohhwowgo' ); ?></a></p>
				<?php endif; ?>
				<p class="meta-line">
					<span><?php echo esc_html( $city ); ?></span>
					<?php if ( $area ) : ?>
						· <span><?php echo esc_html( $area ); ?></span>
					<?php endif; ?>
					· <span><?php echo esc_html( owg_time_label( get_the_date( 'Y-m-d' ) ) ); ?></span>
					<?php if ( $market_data ) : ?>
						· <span><?php echo esc_html( $market_data['name'] ); ?></span>
					<?php endif; ?>
				</p>

				<div class="prose">
					<?php the_content(); ?>
				</div>

				<?php if ( $attrs ) : ?>
					<h2 class="subhead"><?php esc_html_e( 'Details', 'ohhwowgo' ); ?></h2>
					<dl class="attrs">
						<?php foreach ( $attrs as $key => $value ) : ?>
							<div>
								<dt><?php echo esc_html( $key ); ?></dt>
								<dd><?php echo esc_html( $value ); ?></dd>
							</div>
						<?php endforeach; ?>
					</dl>
				<?php endif; ?>
			</article>

			<aside>
				<div class="seller-card">
					<div class="seller-head">
						<span class="avatar" aria-hidden="true"><?php echo esc_html( strtoupper( (string) $initial ) ); ?></span>
						<div>
							<strong><?php echo esc_html( $store_name ?: $seller ); ?></strong><br>
							<?php if ( $store_name && $seller && $store_name !== $seller ) : ?>
								<span class="muted small"><?php echo esc_html( $seller ); ?> · </span>
							<?php endif; ?>
							<?php if ( $verified ) : ?>
								<span class="verified">✓ <?php esc_html_e( 'Verified seller', 'ohhwowgo' ); ?></span>
							<?php else : ?>
								<span class="muted small"><?php esc_html_e( $store_name ? 'Business / Store on OhhWowGo' : 'Posts on OhhWowGo', 'ohhwowgo' ); ?></span>
							<?php endif; ?>
						</div>
					</div>

					<div class="price-block">
						<p class="detail-price" style="font-size:1.3rem;margin:0"><?php echo esc_html( owg_price_label( $post_id ) ); ?></p>
						<?php if ( get_post_meta( $post_id, '_owg_negotiable', true ) ) : ?>
							<p class="muted small" style="margin:4px 0 0"><?php esc_html_e( 'Price is negotiable', 'ohhwowgo' ); ?></p>
						<?php endif; ?>
					</div>

					<?php if ( $wa_link ) : ?>
						<a class="btn btn-wa" href="<?php echo esc_url( $wa_link ); ?>" target="_blank" rel="noopener nofollow"><?php esc_html_e( 'Chat on WhatsApp', 'ohhwowgo' ); ?></a>
					<?php else : ?>
						<p class="muted small"><?php esc_html_e( 'This ad has no WhatsApp number. Report it if you cannot reach the seller.', 'ohhwowgo' ); ?></p>
					<?php endif; ?>

					<?php if ( $website ) : ?>
						<a class="btn btn-website" href="<?php echo esc_url( $website ); ?>" target="_blank" rel="ugc noopener">🌐 <?php esc_html_e( 'Visit product website', 'ohhwowgo' ); ?></a>
					<?php endif; ?>

					<ul class="trust-list">
						<li><?php esc_html_e( 'Meet in a public place', 'ohhwowgo' ); ?></li>
						<li><?php esc_html_e( 'Inspect before you pay', 'ohhwowgo' ); ?></li>
						<li><?php esc_html_e( 'Never send an advance deposit', 'ohhwowgo' ); ?></li>
					</ul>

					<p class="report">
						<a href="<?php echo esc_url( 'mailto:' . get_option( 'admin_email' ) . '?subject=' . rawurlencode( 'Report listing: ' . get_the_title() ) . '&body=' . rawurlencode( get_permalink() ) ); ?>">
							<?php esc_html_e( 'Report this ad', 'ohhwowgo' ); ?>
						</a>
						· <a href="<?php echo esc_url( owg_safety_url() ); ?>"><?php esc_html_e( 'Safety rules', 'ohhwowgo' ); ?></a>
					</p>
				</div>
			</aside>
		</div>
	</div>
</section>

<?php if ( $related->have_posts() ) : ?>
	<section class="section tight">
		<div class="wrap">
			<div class="section-head">
				<div>
					<h2><?php esc_html_e( 'More in this category', 'ohhwowgo' ); ?></h2>
					<p><?php echo esc_html( $category_name . ' · ' . ( $market_data['name'] ?? $market ) ); ?></p>
				</div>
			</div>
			<div class="grid-listings">
				<?php
				while ( $related->have_posts() ) :
					$related->the_post();
					get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) );
				endwhile;
				wp_reset_postdata();
				?>
			</div>
		</div>
	</section>
<?php endif; ?>

<?php if ( $wa_link ) : ?>
	<div class="mobile-cta" role="region" aria-label="<?php esc_attr_e( 'Contact the seller', 'ohhwowgo' ); ?>">
		<div class="mobile-cta-price">
			<strong><?php echo esc_html( owg_price_label( $post_id ) ); ?></strong>
			<span><?php echo esc_html( $city ); ?></span>
		</div>
		<a class="btn btn-wa" href="<?php echo esc_url( $wa_link ); ?>" target="_blank" rel="noopener nofollow">
			<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.6a8.4 8.4 0 0 1-12.4 7.4L3.5 20.5l1.5-4.5a8.4 8.4 0 1 1 15.5-4.4Z"/><path d="M8.7 7.8c.3-.1.6 0 .8.2l1 1.3c.2.2.2.5 0 .8l-.6.8c.7 1.2 1.6 2.1 2.8 2.7l.8-.7c.2-.2.6-.2.8 0l1.3 1c.2.2.3.5.2.8-.3.9-1.2 1.5-2.2 1.4-3.4-.4-6.1-3.1-6.5-6.5-.1-1 .5-1.9 1.4-2.2Z"/></svg>
			<?php esc_html_e( 'WhatsApp', 'ohhwowgo' ); ?>
		</a>
	</div>
<?php endif; ?>

<?php get_footer(); ?>
