<?php
/**
 * Home page: newest ads first, then categories and the introduction.
 *
 * The mobile layout is deliberately short: the top bar is the only search
 * entry point, the newest ads slide horizontally, and the brand story sits
 * last instead of pushing the stock below the fold.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

$live_count      = owg_count_live();
$latest          = owg_query_listings( array( 'posts_per_page' => 10 ) );
$category_counts = owg_all_category_counts();
$active_categories = array_filter(
	owg_categories(),
	static function ( $slug ) use ( $category_counts ) {
		return ! empty( $category_counts[ $slug ] );
	},
	ARRAY_FILTER_USE_KEY
);
$city_count = 0;
foreach ( owg_markets() as $market ) {
	$city_count += count( $market['cities'] );
}

$faqs = array(
	array(
		'q' => __( 'How much does it cost to post an ad?', 'ohhwowgo' ),
		'a' => __( 'Nothing. Posting on OhhWowGo is free. There is no listing fee, no commission and no checkout. You deal directly with the buyer or seller.', 'ohhwowgo' ),
	),
	array(
		'q' => __( 'Do I need an account?', 'ohhwowgo' ),
		'a' => __( 'No account is needed. Add a title, description, price, city, photos and your WhatsApp number, then publish. Buyers contact you on WhatsApp.', 'ohhwowgo' ),
	),
	array(
		'q' => __( 'Which countries and currencies are supported?', 'ohhwowgo' ),
		'a' => __( 'OhhWowGo covers the United Arab Emirates and Oman. Prices are shown in AED for the UAE and OMR for Oman.', 'ohhwowgo' ),
	),
	array(
		'q' => __( 'How do I stay safe when buying?', 'ohhwowgo' ),
		'a' => __( 'Meet in a public place, inspect the item before paying, and never send an advance deposit. Read the safety and posting rules for the full checklist.', 'ohhwowgo' ),
	),
	array(
		'q' => __( 'How long does an ad stay live?', 'ohhwowgo' ),
		'a' => __( 'Listings stay live for 30 days. You can post again after that, or email us if an ad needs to be corrected or removed.', 'ohhwowgo' ),
	),
);

$faq_schema = array(
	'@context'   => 'https://schema.org',
	'@type'      => 'FAQPage',
	'mainEntity' => array(),
);
foreach ( $faqs as $faq ) {
	$faq_schema['mainEntity'][] = array(
		'@type'          => 'Question',
		'name'           => wp_strip_all_tags( $faq['q'] ),
		'acceptedAnswer' => array(
			'@type' => 'Answer',
			'text'  => wp_strip_all_tags( $faq['a'] ),
		),
	);
}

get_header();
?>

<?php
$render_slider = static function ( WP_Query $query ) {
	?>
	<div class="ad-slider" data-slider data-auto-scroll="slow">
		<div class="ad-slider-track">
			<?php
			while ( $query->have_posts() ) :
				$query->the_post();
				?>
				<div class="ad-slide">
					<?php get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) ); ?>
				</div>
				<?php
			endwhile;
			wp_reset_postdata();
			?>
		</div>
		<div class="ad-slider-controls">
			<button type="button" class="ad-slider-btn" data-slide-prev aria-label="<?php esc_attr_e( 'Previous ads', 'ohhwowgo' ); ?>">←</button>
			<button type="button" class="ad-slider-btn" data-slide-next aria-label="<?php esc_attr_e( 'Next ads', 'ohhwowgo' ); ?>">→</button>
		</div>
	</div>
	<?php
};
?>

<section class="section tight home-latest">
	<div class="wrap">
		<?php if ( $active_categories ) : ?>
			<nav class="cat-pills-bar" aria-label="<?php esc_attr_e( 'Quick categories', 'ohhwowgo' ); ?>">
				<?php foreach ( $active_categories as $slug => $category ) : ?>
					<a class="cat-pill" href="<?php echo esc_url( owg_category_url( $slug ) ); ?>">
						<span aria-hidden="true"><?php echo esc_html( $category['icon'] ); ?></span>
						<span><?php echo esc_html( $category['name'] ); ?></span>
						<span class="cat-pill-count"><?php echo esc_html( number_format_i18n( $category_counts[ $slug ] ) ); ?></span>
					</a>
				<?php endforeach; ?>
			</nav>
		<?php endif; ?>

		<?php if ( $latest->have_posts() ) : ?>
			<?php $render_slider( $latest ); ?>
			<?php owg_json_ld( owg_ld_itemlist( $latest, __( 'Newest listings', 'ohhwowgo' ) ) ); ?>
		<?php else : ?>
			<div class="empty">
				<p><?php esc_html_e( 'No ads yet. Be the first to post in your city.', 'ohhwowgo' ); ?></p>
				<a class="btn btn-primary" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			</div>
		<?php endif; ?>
	</div>
</section>

<?php
foreach ( $active_categories as $slug => $category ) :
	$cat_query = owg_query_listings(
		array(
			'posts_per_page' => 10,
			'category'       => $slug,
		)
	);
	if ( ! $cat_query->have_posts() ) {
		wp_reset_postdata();
		continue;
	}
	?>
	<section class="section tight home-cat-row">
		<div class="wrap">
			<div class="section-head home-cat-head">
				<div class="home-cat-title">
					<span class="home-cat-badge" style="--a:<?php echo esc_attr( $category['art'][0] ); ?>;--b:<?php echo esc_attr( $category['art'][1] ); ?>"><?php echo esc_html( $category['icon'] ); ?></span>
					<h2><a href="<?php echo esc_url( owg_category_url( $slug ) ); ?>"><?php echo esc_html( $category['name'] ); ?></a></h2>
					<span class="muted small"><?php echo esc_html( number_format_i18n( $category_counts[ $slug ] ) . ' ads' ); ?></span>
				</div>
				<a class="btn btn-ghost btn-sm" href="<?php echo esc_url( owg_category_url( $slug ) ); ?>"><?php esc_html_e( 'View all →', 'ohhwowgo' ); ?></a>
			</div>
			<?php $render_slider( $cat_query ); ?>
		</div>
	</section>
<?php endforeach; ?>

<?php
$recent_grid = owg_query_listings( array( 'posts_per_page' => 24 ) );
if ( $recent_grid->have_posts() ) :
	?>
	<section class="section tight home-recent-grid">
		<div class="wrap">
			<div class="section-head">
				<div>
					<h2><?php esc_html_e( 'All recent listings', 'ohhwowgo' ); ?></h2>
					<p><?php esc_html_e( 'Browse the latest ads across Oman & the UAE.', 'ohhwowgo' ); ?></p>
				</div>
				<a class="btn btn-primary btn-sm" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			</div>
			<div class="grid-listings">
				<?php
				while ( $recent_grid->have_posts() ) :
					$recent_grid->the_post();
					get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) );
				endwhile;
				wp_reset_postdata();
				?>
			</div>
		</div>
	</section>
<?php endif; ?>

<?php if ( $active_categories ) : ?>
	<section class="section">
		<div class="wrap">
			<div class="section-head">
				<div>
					<h2><?php esc_html_e( 'What are you after?', 'ohhwowgo' ); ?></h2>
					<p><?php esc_html_e( 'Only categories with live ads are shown — no empty shelves.', 'ohhwowgo' ); ?></p>
				</div>
			</div>
			<div class="cat-grid">
				<?php foreach ( $active_categories as $slug => $category ) : ?>
					<a class="cat-tile" href="<?php echo esc_url( owg_category_url( $slug ) ); ?>" style="--a:<?php echo esc_attr( $category['art'][0] ); ?>;--b:<?php echo esc_attr( $category['art'][1] ); ?>">
						<span class="cat-icon"><?php echo esc_html( $category['icon'] ); ?></span>
						<strong><?php echo esc_html( $category['name'] ); ?></strong>
						<span class="muted small"><?php echo esc_html( number_format_i18n( $category_counts[ $slug ] ) . ' ads' ); ?></span>
					</a>
				<?php endforeach; ?>

<?php
$recent_grid = owg_query_listings( array( 'posts_per_page' => 24 ) );
if ( $recent_grid->have_posts() ) :
	?>
	<section class="section tight home-recent-grid">
		<div class="wrap">
			<div class="section-head">
				<div>
					<h2><?php esc_html_e( 'All recent listings', 'ohhwowgo' ); ?></h2>
					<p><?php esc_html_e( 'Browse the latest ads across Oman & the UAE.', 'ohhwowgo' ); ?></p>
				</div>
				<a class="btn btn-primary btn-sm" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			</div>
			<div class="grid-listings">
				<?php
				while ( $recent_grid->have_posts() ) :
					$recent_grid->the_post();
					get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) );
				endwhile;
				wp_reset_postdata();
				?>
			</div>
		</div>
	</section>
<?php endif; ?>
			</div>
		</div>
	</section>
<?php endif; ?>

<section class="section tight">
	<div class="wrap">
		<div class="section-head">
			<div>
				<h2><?php esc_html_e( 'Browse by market', 'ohhwowgo' ); ?></h2>
				<p><?php esc_html_e( 'Two countries, one free marketplace.', 'ohhwowgo' ); ?></p>
			</div>
		</div>
		<div class="country-grid">
			<?php foreach ( owg_markets() as $slug => $market ) : ?>
				<a class="country-card <?php echo 'oman' === $slug ? 'om' : 'uae'; ?>" href="<?php echo esc_url( owg_market_url( $slug ) ); ?>">
					<?php echo owg_flag_svg( $slug ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- static SVG. ?>
					<h2><?php echo esc_html( $market['name'] ); ?></h2>
					<p><?php echo esc_html( number_format_i18n( owg_count_live( $slug ) ) . ' live ads · prices in ' . $market['currency'] ); ?></p>
					<p class="small"><?php echo esc_html( implode( ' · ', array_slice( array_values( $market['cities'] ), 0, 4 ) ) ); ?></p>
					<span class="go"><?php esc_html_e( 'Browse the market →', 'ohhwowgo' ); ?></span>
				</a>
			<?php endforeach; ?>

<?php
$recent_grid = owg_query_listings( array( 'posts_per_page' => 24 ) );
if ( $recent_grid->have_posts() ) :
	?>
	<section class="section tight home-recent-grid">
		<div class="wrap">
			<div class="section-head">
				<div>
					<h2><?php esc_html_e( 'All recent listings', 'ohhwowgo' ); ?></h2>
					<p><?php esc_html_e( 'Browse the latest ads across Oman & the UAE.', 'ohhwowgo' ); ?></p>
				</div>
				<a class="btn btn-primary btn-sm" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			</div>
			<div class="grid-listings">
				<?php
				while ( $recent_grid->have_posts() ) :
					$recent_grid->the_post();
					get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) );
				endwhile;
				wp_reset_postdata();
				?>
			</div>
		</div>
	</section>
<?php endif; ?>
		</div>
	</div>
</section>

<section class="section tight">
	<div class="wrap">
		<div class="section-head">
			<div>
				<h2><?php esc_html_e( 'Questions, answered', 'ohhwowgo' ); ?></h2>
				<p><?php esc_html_e( 'The short version before you post or buy.', 'ohhwowgo' ); ?></p>
			</div>
			<a class="btn btn-ghost btn-sm" href="<?php echo esc_url( owg_safety_url() ); ?>"><?php esc_html_e( 'Safety rules', 'ohhwowgo' ); ?></a>
		</div>
		<div class="faq">
			<?php foreach ( $faqs as $faq ) : ?>
				<details>
					<summary><?php echo esc_html( $faq['q'] ); ?></summary>
					<p><?php echo esc_html( $faq['a'] ); ?></p>
				</details>
			<?php endforeach; ?>

<?php
$recent_grid = owg_query_listings( array( 'posts_per_page' => 24 ) );
if ( $recent_grid->have_posts() ) :
	?>
	<section class="section tight home-recent-grid">
		<div class="wrap">
			<div class="section-head">
				<div>
					<h2><?php esc_html_e( 'All recent listings', 'ohhwowgo' ); ?></h2>
					<p><?php esc_html_e( 'Browse the latest ads across Oman & the UAE.', 'ohhwowgo' ); ?></p>
				</div>
				<a class="btn btn-primary btn-sm" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			</div>
			<div class="grid-listings">
				<?php
				while ( $recent_grid->have_posts() ) :
					$recent_grid->the_post();
					get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) );
				endwhile;
				wp_reset_postdata();
				?>
			</div>
		</div>
	</section>
<?php endif; ?>
		</div>
		<?php owg_json_ld( $faq_schema ); ?>
	</div>
</section>

<section class="hero home-intro">
	<div class="wrap">
		<p class="eyebrow"><?php esc_html_e( 'Oman · UAE · free to post', 'ohhwowgo' ); ?></p>
		<h1 class="intro-title"><?php esc_html_e( 'Buy smart. Sell fast.', 'ohhwowgo' ); ?><br><span class="grad"><?php esc_html_e( 'Say ohh wow.', 'ohhwowgo' ); ?></span></h1>
		<p class="lead"><?php esc_html_e( 'The lighter, smarter classifieds for Oman and the UAE. Cars, property, phones, jobs and machinery — post in a minute and chat directly on WhatsApp.', 'ohhwowgo' ); ?></p>

		<div class="hero-actions">
			<a class="btn btn-primary" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			<?php foreach ( owg_markets() as $slug => $market ) : ?>
				<a class="btn btn-ghost" href="<?php echo esc_url( owg_market_url( $slug ) ); ?>"><?php echo esc_html( 'Browse ' . $market['name'] ); ?></a>
			<?php endforeach; ?>

<?php
$recent_grid = owg_query_listings( array( 'posts_per_page' => 24 ) );
if ( $recent_grid->have_posts() ) :
	?>
	<section class="section tight home-recent-grid">
		<div class="wrap">
			<div class="section-head">
				<div>
					<h2><?php esc_html_e( 'All recent listings', 'ohhwowgo' ); ?></h2>
					<p><?php esc_html_e( 'Browse the latest ads across Oman & the UAE.', 'ohhwowgo' ); ?></p>
				</div>
				<a class="btn btn-primary btn-sm" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			</div>
			<div class="grid-listings">
				<?php
				while ( $recent_grid->have_posts() ) :
					$recent_grid->the_post();
					get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) );
				endwhile;
				wp_reset_postdata();
				?>
			</div>
		</div>
	</section>
<?php endif; ?>
		</div>

		<div class="stats">
			<div class="stat"><strong><?php echo esc_html( number_format_i18n( $live_count ) ); ?></strong><span><?php esc_html_e( 'live ads', 'ohhwowgo' ); ?></span></div>
			<div class="stat"><strong><?php echo esc_html( number_format_i18n( count( $active_categories ) ) ); ?></strong><span><?php esc_html_e( 'categories with stock', 'ohhwowgo' ); ?></span></div>
			<div class="stat"><strong><?php echo esc_html( number_format_i18n( $city_count ) ); ?></strong><span><?php esc_html_e( 'cities', 'ohhwowgo' ); ?></span></div>
			<div class="stat"><strong>0%</strong><span><?php esc_html_e( 'commission on sales', 'ohhwowgo' ); ?></span></div>
		</div>

		<div class="trust-strip">
			<span><?php esc_html_e( 'No listing fees', 'ohhwowgo' ); ?></span>
			<span><?php esc_html_e( 'No checkout or escrow', 'ohhwowgo' ); ?></span>
			<span><?php esc_html_e( 'Direct WhatsApp contact', 'ohhwowgo' ); ?></span>
			<span><?php esc_html_e( 'Prices in AED and OMR', 'ohhwowgo' ); ?></span>
		</div>
	</div>
</section>

<?php get_footer(); ?>
