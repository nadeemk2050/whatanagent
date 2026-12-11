<?php
/**
 * Fallback template.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

get_header();

if ( have_posts() ) :
	?>
	<section class="section">
		<div class="wrap">
			<div class="grid-listings">
				<?php
				while ( have_posts() ) :
					the_post();
					if ( 'listing' === get_post_type() ) {
						get_template_part( 'parts/listing-card', null, array( 'post_id' => get_the_ID() ) );
					} else {
						?>
						<a class="listing-card" href="<?php the_permalink(); ?>">
							<div class="card-body">
								<h3><?php the_title(); ?></h3>
								<p class="card-meta"><?php echo esc_html( get_the_excerpt() ); ?></p>
							</div>
						</a>
						<?php
					}
				endwhile;
				?>
			</div>
		</div>
	</section>
	<?php
endif;

get_footer();
