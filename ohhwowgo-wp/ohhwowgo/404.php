<?php
/**
 * 404.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

get_header();
?>
<section class="section">
	<div class="wrap">
		<p class="eyebrow">404</p>
		<h1><?php esc_html_e( 'That page is not here', 'ohhwowgo' ); ?></h1>
		<p class="lead-small"><?php esc_html_e( 'The ad may have expired or the link is wrong. Live ads are waiting on the home page, or post your own in a minute.', 'ohhwowgo' ); ?></p>
		<p style="margin-top:20px">
			<a class="btn btn-primary" href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php esc_html_e( 'Browse live ads', 'ohhwowgo' ); ?></a>
			<a class="btn btn-ghost" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
		</p>
	</div>
</section>
<?php get_footer(); ?>
