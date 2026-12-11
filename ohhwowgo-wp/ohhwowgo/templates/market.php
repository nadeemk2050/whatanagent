<?php
/**
 * Market hub (/uae/, /oman/) and market + category pages (/uae/motors/).
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

$context = owg_hub_context();
if ( ! $context ) {
	get_header();
	echo '<section class="section"><div class="wrap"><h1>' . esc_html__( 'Market not found', 'ohhwowgo' ) . '</h1></div></section>';
	get_footer();
	return;
}

$market          = (string) $context['market'];
$market_data     = (array) $context['market_data'];
$category        = (string) $context['category'];
$category_data   = $context['category_data'];
$category_term   = $category ? get_term_by( 'slug', $category, 'listing_category' ) : null;
$category_name   = $category_data ? (string) $category_data['name'] : ( $category_term instanceof WP_Term ? $category_term->name : ucfirst( $category ) );
$category_blurb  = $category_data ? (string) $category_data['blurb'] : ( $category_term instanceof WP_Term ? $category_term->description : '' );
$art             = owg_category_art( $category );
$paged           = max( 1, (int) get_query_var( 'owg_paged' ) );
$filters         = owg_read_filters();

// A category with no live stock is a dead page: 404 instead of indexing it.
if ( $category && owg_count_live( $market, $category ) < 1 ) {
	global $wp_query;
	$wp_query->set_404();
	status_header( 404 );
	nocache_headers();
	include get_404_template();
	exit;
}

$query_args = array(
	'posts_per_page' => 18,
	'paged'          => $paged,
	'market'         => $market,
	'city'           => $filters['city'],
	'type'           => $filters['type'],
	'min'            => $filters['min'],
	'max'            => $filters['max'],
	'sort'           => $filters['sort'],
	's'              => $filters['kw'],
);
if ( $category ) {
	$query_args['category'] = $category;
}
$query = owg_query_listings( $query_args );

$base_url  = $category ? owg_market_category_url( $market, $category ) : owg_market_url( $market );
$link_args = array(
	'city' => $filters['city'],
	'type' => $filters['type'],
	'min'  => $filters['min'],
	'max'  => $filters['max'],
	'kw'   => $filters['kw'],
	'sort' => 'newest' === $filters['sort'] ? '' : $filters['sort'],
);

get_header();
?>
<section class="page-head">
	<div class="wrap">
		<nav class="breadcrumbs" aria-label="<?php esc_attr_e( 'Breadcrumb', 'ohhwowgo' ); ?>">
			<a href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php esc_html_e( 'Home', 'ohhwowgo' ); ?></a>
			<span aria-hidden="true">/</span>
			<a href="<?php echo esc_url( owg_market_url( $market ) ); ?>"><?php echo esc_html( $market_data['name'] ); ?></a>
			<?php if ( $category ) : ?>
				<span aria-hidden="true">/</span>
				<span><?php echo esc_html( $category_name ); ?></span>
			<?php endif; ?>
		</nav>

		<div class="page-head-row">
			<div>
				<p class="eyebrow"><?php echo esc_html( $category ? $market_data['name'] : __( 'Marketplace', 'ohhwowgo' ) ); ?></p>
				<h1>
					<?php
					if ( $category ) {
						printf(
							/* translators: 1: category, 2: market. */
							esc_html__( '%1$s in %2$s', 'ohhwowgo' ),
							esc_html( $category_name ),
							esc_html( $market_data['name'] )
						);
					} else {
						printf(
							/* translators: %s: market. */
							esc_html__( 'Buy and sell in %s', 'ohhwowgo' ),
							esc_html( $market_data['name'] )
						);
					}
					?>
				</h1>
				<p class="lead-small">
					<?php
					if ( $category ) {
						echo esc_html( $category_blurb ? $category_blurb . ' · ' : '' );
						echo esc_html( number_format_i18n( owg_count_live( $market, $category ) ) . ' live ads · ' );
						echo esc_html( 'prices in ' . $market_data['currency'] );
					} else {
						echo esc_html( $market_data['blurb'] . ' Free to post, direct WhatsApp contact.' );
					}
					?>
				</p>
			</div>
		</div>

		<nav class="market-tabs" aria-label="<?php esc_attr_e( 'Choose a market', 'ohhwowgo' ); ?>">
			<?php if ( $category ) : ?>
				<a href="<?php echo esc_url( owg_category_url( $category ) ); ?>"><?php esc_html_e( 'Both markets', 'ohhwowgo' ); ?></a>
			<?php endif; ?>
			<?php foreach ( owg_markets() as $slug => $market_item ) : ?>
				<a class="<?php echo $slug === $market ? 'active' : ''; ?>" href="<?php echo esc_url( $category ? owg_market_category_url( $slug, $category ) : owg_market_url( $slug ) ); ?>" <?php echo $slug === $market ? 'aria-current="page"' : ''; ?>>
					<?php echo esc_html( $market_item['name'] ); ?>
				</a>
			<?php endforeach; ?>
		</nav>
	</div>
</section>

<?php if ( ! $category ) : ?>
	<section class="section tight">
		<div class="wrap">
			<?php
			$market_counts = owg_market_category_counts( $market );
			$live_cats     = array_filter(
				owg_categories(),
				static function ( $slug ) use ( $market_counts ) {
					return ! empty( $market_counts[ $slug ] );
				},
				ARRAY_FILTER_USE_KEY
			);
			?>
			<?php if ( $live_cats ) : ?>
				<div class="cat-grid">
					<?php foreach ( $live_cats as $slug => $cat ) : ?>
						<a class="cat-tile" href="<?php echo esc_url( owg_market_category_url( $market, $slug ) ); ?>" style="--a:<?php echo esc_attr( $cat['art'][0] ); ?>;--b:<?php echo esc_attr( $cat['art'][1] ); ?>">
							<span class="cat-icon"><?php echo esc_html( $cat['icon'] ); ?></span>
							<strong><?php echo esc_html( $cat['name'] ); ?></strong>
							<span class="muted small"><?php echo esc_html( number_format_i18n( $market_counts[ $slug ] ) . ' ads' ); ?></span>
						</a>
					<?php endforeach; ?>
				</div>
			<?php endif; ?>

			<div class="city-chips">
				<span class="muted small"><?php esc_html_e( 'Browse by city:', 'ohhwowgo' ); ?></span>
				<?php foreach ( array_slice( $market_data['cities'], 0, 6, true ) as $city_slug => $city_name ) : ?>
					<a href="<?php echo esc_url( add_query_arg( 'city', $city_slug, owg_market_url( $market ) ) ); ?>"><?php echo esc_html( $city_name ); ?></a>
				<?php endforeach; ?>
			</div>
		</div>
	</section>
<?php endif; ?>

<section class="section">
	<div class="wrap">
		<?php
		get_template_part(
			'parts/filters',
			null,
			array(
				'market'      => $market,
				'show_market' => false,
				'clear_url'   => $base_url,
			)
		);
		?>

		<div class="results-head">
			<p class="muted small">
				<?php
				printf(
					/* translators: %s: number of ads. */
					esc_html( _n( '%s ad', '%s ads', (int) $query->found_posts, 'ohhwowgo' ) ),
					esc_html( number_format_i18n( (int) $query->found_posts ) )
				);
				if ( owg_has_filters() ) {
					echo ' · ' . esc_html__( 'filtered', 'ohhwowgo' );
				}
				?>
			</p>
			<?php if ( owg_has_filters() ) : ?>
				<a class="small" href="<?php echo esc_url( $base_url ); ?>"><?php esc_html_e( 'Clear filters', 'ohhwowgo' ); ?></a>
			<?php endif; ?>
		</div>

		<?php if ( $query->have_posts() ) : ?>
			<div class="grid-listings">
				<?php
				while ( $query->have_posts() ) :
					$query->the_post();
					get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) );
				endwhile;
				wp_reset_postdata();
				?>
			</div>
			<?php
			owg_hub_pagination( $query, $base_url, $paged, $link_args );
			owg_json_ld( owg_ld_itemlist( $query, $category ? $category_name . ' in ' . $market_data['name'] : __( 'Listings', 'ohhwowgo' ) ) );
			?>
		<?php else : ?>
			<div class="empty">
				<h2><?php esc_html_e( 'Nothing matches those filters yet', 'ohhwowgo' ); ?></h2>
				<p><?php esc_html_e( 'Try a wider price range, another city, or clear the filters.', 'ohhwowgo' ); ?></p>
				<a class="btn btn-primary" href="<?php echo esc_url( $base_url ); ?>"><?php esc_html_e( 'Clear filters', 'ohhwowgo' ); ?></a>
				<a class="btn btn-ghost" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			</div>
		<?php endif; ?>
	</div>
</section>

<?php get_footer(); ?>
