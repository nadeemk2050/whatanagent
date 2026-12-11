<?php
/**
 * Search results. Deliberately noindex.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

global $wp_query;

get_header();
?>
<section class="page-head">
	<div class="wrap">
		<nav class="breadcrumbs" aria-label="<?php esc_attr_e( 'Breadcrumb', 'ohhwowgo' ); ?>">
			<a href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php esc_html_e( 'Home', 'ohhwowgo' ); ?></a>
			<span aria-hidden="true">/</span>
			<span><?php esc_html_e( 'Search', 'ohhwowgo' ); ?></span>
		</nav>
		<p class="eyebrow"><?php esc_html_e( 'Search', 'ohhwowgo' ); ?></p>
		<h1>
			<?php
			if ( get_search_query() ) {
				printf(
					/* translators: %s: search query. */
					esc_html__( 'Results for “%s”', 'ohhwowgo' ),
					esc_html( get_search_query() )
				);
			} else {
				esc_html_e( 'Search OhhWowGo', 'ohhwowgo' );
			}
			?>
		</h1>
		<form class="searchbar" role="search" method="get" action="<?php echo esc_url( home_url( '/' ) ); ?>">
			<input type="search" name="s" value="<?php echo esc_attr( get_search_query() ); ?>" placeholder="<?php esc_attr_e( 'Search cars, phones, flats, jobs…', 'ohhwowgo' ); ?>" aria-label="<?php esc_attr_e( 'Search listings', 'ohhwowgo' ); ?>">
			<button class="btn btn-primary" type="submit"><?php esc_html_e( 'Search', 'ohhwowgo' ); ?></button>
		</form>
	</div>
</section>

<section class="section">
	<div class="wrap">
		<div class="results-head">
			<p class="muted small">
				<?php
				printf(
					/* translators: %s: number of results. */
					esc_html( _n( '%s result', '%s results', (int) $wp_query->found_posts, 'ohhwowgo' ) ),
					esc_html( number_format_i18n( (int) $wp_query->found_posts ) )
				);
				?>
			</p>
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
					'current'   => max( 1, (int) get_query_var( 'paged' ) ),
					'total'     => (int) $wp_query->max_num_pages,
					'prev_text' => '← ' . __( 'Previous', 'ohhwowgo' ),
					'next_text' => __( 'Next', 'ohhwowgo' ) . ' →',
					'type'      => 'array',
				)
			);
			if ( $links ) {
				echo '<nav class="pager" aria-label="' . esc_attr__( 'Search pages', 'ohhwowgo' ) . '">';
				foreach ( $links as $link ) {
					echo wp_kses_post( $link );
				}
				echo '</nav>';
			}
			wp_reset_postdata();
			?>
		<?php else : ?>
			<div class="empty">
				<h2><?php esc_html_e( 'No ads found', 'ohhwowgo' ); ?></h2>
				<p><?php esc_html_e( 'Try a shorter phrase, check the spelling, or browse a category instead.', 'ohhwowgo' ); ?></p>
				<a class="btn btn-primary" href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php esc_html_e( 'Back to the home page', 'ohhwowgo' ); ?></a>
				<a class="btn btn-ghost" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			</div>
		<?php endif; ?>
	</div>
</section>

<?php get_footer(); ?>
