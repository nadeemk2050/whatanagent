<?php
/**
 * Category archive across both markets: /category/motors/.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

$term = get_queried_object();
if ( ! $term instanceof WP_Term ) {
	get_header();
	echo '<section class="section"><div class="wrap"><h1>' . esc_html__( 'Category not found', 'ohhwowgo' ) . '</h1></div></section>';
	get_footer();
	return;
}

global $wp_query;

$filters       = owg_read_filters();
$filtered      = owg_has_filters();
$category_meta = owg_get_category( $term->slug );
$category_name = $category_meta ? (string) $category_meta['name'] : $term->name;
$category_desc = $category_meta ? (string) $category_meta['blurb'] : $term->description;

// No live ads and no filters: a dead category page is a 404, never a thin page.
if ( ! $wp_query->have_posts() && ! $filtered ) {
	$wp_query->set_404();
	status_header( 404 );
	nocache_headers();
	include get_404_template();
	exit;
}

$paged     = max( 1, (int) get_query_var( 'paged' ) );
$base_url  = owg_category_url( $term->slug );
$link_args = array(
	'market' => $filters['market'],
	'city'   => $filters['city'],
	'type'   => $filters['type'],
	'min'    => $filters['min'],
	'max'    => $filters['max'],
	'kw'     => $filters['kw'],
	'sort'   => 'newest' === $filters['sort'] ? '' : $filters['sort'],
);

get_header();
?>
<section class="page-head">
	<div class="wrap">
		<nav class="breadcrumbs" aria-label="<?php esc_attr_e( 'Breadcrumb', 'ohhwowgo' ); ?>">
			<a href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php esc_html_e( 'Home', 'ohhwowgo' ); ?></a>
			<span aria-hidden="true">/</span>
			<span><?php echo esc_html( $category_name ); ?></span>
		</nav>

		<div class="page-head-row">
			<div>
				<p class="eyebrow"><?php esc_html_e( 'Oman · UAE', 'ohhwowgo' ); ?></p>
				<h1><?php echo esc_html( $category_name ); ?></h1>
				<p class="lead-small"><?php echo esc_html( $category_desc ); ?> <?php esc_html_e( 'Live ads from both markets, with direct WhatsApp contact.', 'ohhwowgo' ); ?></p>
			</div>
		</div>

		<nav class="market-tabs" aria-label="<?php esc_attr_e( 'Choose a market', 'ohhwowgo' ); ?>">
			<a class="active" href="<?php echo esc_url( $base_url ); ?>" aria-current="page"><?php esc_html_e( 'Both markets', 'ohhwowgo' ); ?></a>
			<?php foreach ( owg_markets() as $slug => $market ) : ?>
				<a href="<?php echo esc_url( owg_market_category_url( $slug, $term->slug ) ); ?>"><?php echo esc_html( $market['name'] ); ?></a>
			<?php endforeach; ?>
		</nav>
	</div>
</section>

<section class="section">
	<div class="wrap">
		<?php
		get_template_part(
			'parts/filters',
			null,
			array(
				'market'      => '',
				'show_market' => true,
				'clear_url'   => $base_url,
			)
		);
		?>

		<div class="results-head">
			<p class="muted small">
				<?php
				printf(
					/* translators: %s: number of ads. */
					esc_html( _n( '%s ad', '%s ads', (int) $wp_query->found_posts, 'ohhwowgo' ) ),
					esc_html( number_format_i18n( (int) $wp_query->found_posts ) )
				);
				if ( $filtered ) {
					echo ' · ' . esc_html__( 'filtered', 'ohhwowgo' );
				}
				?>
			</p>
			<?php if ( $filtered ) : ?>
				<a class="small" href="<?php echo esc_url( $base_url ); ?>"><?php esc_html_e( 'Clear filters', 'ohhwowgo' ); ?></a>
			<?php endif; ?>
		</div>

		<?php if ( $wp_query->have_posts() ) : ?>
			<div class="grid-listings">
				<?php
				while ( $wp_query->have_posts() ) :
					$wp_query->the_post();
					get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) );
				endwhile;
				?>
			</div>

			<?php
			$links = paginate_links(
				array(
					'current'   => $paged,
					'total'     => (int) $wp_query->max_num_pages,
					'add_args'  => array_filter( $link_args ),
					'prev_text' => '← ' . __( 'Previous', 'ohhwowgo' ),
					'next_text' => __( 'Next', 'ohhwowgo' ) . ' →',
					'type'      => 'array',
				)
			);
			if ( $links ) {
				echo '<nav class="pager" aria-label="' . esc_attr__( 'Listings pages', 'ohhwowgo' ) . '">';
				foreach ( $links as $link ) {
					echo wp_kses_post( $link );
				}
				echo '</nav>';
			}

			owg_json_ld( owg_ld_itemlist( $wp_query, $category_name ) );
			wp_reset_postdata();
			?>
		<?php else : ?>
			<div class="empty">
				<h2><?php esc_html_e( 'No ads match these filters', 'ohhwowgo' ); ?></h2>
				<p><?php esc_html_e( 'Try a different city or price range, or clear the filters.', 'ohhwowgo' ); ?></p>
				<a class="btn btn-primary" href="<?php echo esc_url( $base_url ); ?>"><?php esc_html_e( 'Clear filters', 'ohhwowgo' ); ?></a>
				<a class="btn btn-ghost" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			</div>
		<?php endif; ?>
	</div>
</section>

<?php get_footer(); ?>
