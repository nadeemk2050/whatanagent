<?php
/**
 * Standard page (Safety, Privacy, About).
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

get_header();

while ( have_posts() ) :
	the_post();
	?>
	<section class="page-head">
		<div class="wrap">
			<nav class="breadcrumbs" aria-label="<?php esc_attr_e( 'Breadcrumb', 'ohhwowgo' ); ?>">
				<a href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php esc_html_e( 'Home', 'ohhwowgo' ); ?></a>
				<span aria-hidden="true">/</span>
				<span><?php the_title(); ?></span>
			</nav>
			<p class="eyebrow"><?php echo esc_html( get_bloginfo( 'name' ) ); ?></p>
			<h1><?php the_title(); ?></h1>
		</div>
	</section>

	<section class="section tight">
		<div class="wrap prose-wrap">
			<div class="prose">
				<?php the_content(); ?>
			</div>
			<p class="muted small" style="margin-top:26px">
				<?php esc_html_e( 'Questions? Email', 'ohhwowgo' ); ?>
				<a href="mailto:<?php echo esc_attr( get_option( 'admin_email' ) ); ?>"><?php echo esc_html( get_option( 'admin_email' ) ); ?></a>.
			</p>
		</div>
	</section>
	<?php
endwhile;

get_footer();
