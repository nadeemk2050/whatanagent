<?php
/**
 * Site footer.
 *
 * @package OhhWowGo
 */
?>
</main>

<footer class="site-footer">
	<div class="wrap footer-grid">
		<div>
			<a class="brand" href="<?php echo esc_url( home_url( '/' ) ); ?>">
				<span class="brand-name">Ohh<span class="wow">Wow</span>Go</span>
			</a>
			<p class="muted small" style="margin:10px 0 0">
				<?php esc_html_e( 'Buy smart. Sell fast. Say ohh wow.', 'ohhwowgo' ); ?><br>
				<?php esc_html_e( 'Free classifieds for Oman and the UAE.', 'ohhwowgo' ); ?>
			</p>
		</div>
		<div>
			<strong><?php esc_html_e( 'Markets', 'ohhwowgo' ); ?></strong>
			<?php foreach ( owg_markets() as $slug => $market ) : ?>
				<a href="<?php echo esc_url( owg_market_url( $slug ) ); ?>"><?php echo esc_html( $market['name'] ); ?></a>
			<?php endforeach; ?>
			<a href="<?php echo esc_url( owg_safety_url() ); ?>"><?php esc_html_e( 'Safety & posting rules', 'ohhwowgo' ); ?></a>
			<?php
			$owg_contact_page = get_page_by_path( 'contact' );
			if ( $owg_contact_page && 'publish' === $owg_contact_page->post_status ) :
				?>
				<a href="<?php echo esc_url( get_permalink( $owg_contact_page ) ); ?>"><?php esc_html_e( 'Contact', 'ohhwowgo' ); ?></a>
				<?php
			endif;

			$owg_privacy = get_privacy_policy_url();
			if ( ! $owg_privacy ) {
				$owg_privacy_page = get_page_by_path( 'privacy-policy' );
				if ( $owg_privacy_page && 'publish' === $owg_privacy_page->post_status ) {
					$owg_privacy = get_permalink( $owg_privacy_page );
				}
			}
			$owg_terms = get_page_by_path( 'terms' );
			?>
			<?php if ( $owg_privacy ) : ?>
				<a href="<?php echo esc_url( $owg_privacy ); ?>"><?php esc_html_e( 'Privacy', 'ohhwowgo' ); ?></a>
			<?php endif; ?>
			<?php if ( $owg_terms && 'publish' === $owg_terms->post_status ) : ?>
				<a href="<?php echo esc_url( get_permalink( $owg_terms ) ); ?>"><?php esc_html_e( 'Terms', 'ohhwowgo' ); ?></a>
			<?php endif; ?>
		</div>
		<div>
			<strong><?php esc_html_e( 'Popular', 'ohhwowgo' ); ?></strong>
			<?php
			$footer_categories = array_slice( owg_categories(), 0, 5, true );
			foreach ( $footer_categories as $slug => $category ) :
				?>
				<a href="<?php echo esc_url( owg_category_url( $slug ) ); ?>"><?php echo esc_html( $category['name'] ); ?></a>
			<?php endforeach; ?>
		</div>
		<div>
			<strong><?php esc_html_e( 'Get started', 'ohhwowgo' ); ?></strong>
			<a href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post a free ad', 'ohhwowgo' ); ?></a>
			<a href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php esc_html_e( 'Browse latest ads', 'ohhwowgo' ); ?></a>
			<a href="mailto:<?php echo esc_attr( get_option( 'admin_email' ) ); ?>"><?php echo esc_html( get_option( 'admin_email' ) ); ?></a>
		</div>
	</div>
	<div class="wrap footer-bottom">
		<span>© <?php echo esc_html( wp_date( 'Y' ) ); ?> <?php bloginfo( 'name' ); ?></span>
		<span><?php esc_html_e( 'Listings are posted by users — always meet safely.', 'ohhwowgo' ); ?></span>
	</div>
</footer>

<?php
$owg_hub         = owg_hub_context();
$owg_market      = $owg_hub ? (string) $owg_hub['market'] : '';
$owg_is_post     = is_page_template( 'page-post-listing.php' );
$owg_home_active = is_front_page() ? ' is-active' : '';
$owg_uae_active  = 'uae' === $owg_market ? ' is-active' : '';
$owg_om_active   = 'oman' === $owg_market ? ' is-active' : '';
$owg_post_active = $owg_is_post ? ' is-active' : '';
?>
<nav class="mobile-nav" aria-label="<?php esc_attr_e( 'Quick navigation', 'ohhwowgo' ); ?>">
	<a class="mn-item<?php echo esc_attr( $owg_home_active ); ?>" href="<?php echo esc_url( home_url( '/' ) ); ?>"<?php echo $owg_home_active ? ' aria-current="page"' : ''; ?>>
		<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.7 12 3l9 7.7"/><path d="M5.5 9.4V21h13V9.4"/></svg>
		<span><?php esc_html_e( 'Home', 'ohhwowgo' ); ?></span>
	</a>
	<a class="mn-item<?php echo esc_attr( $owg_uae_active ); ?>" href="<?php echo esc_url( owg_market_url( 'uae' ) ); ?>"<?php echo $owg_uae_active ? ' aria-current="page"' : ''; ?>>
		<?php echo owg_flag_svg( 'uae' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- static SVG. ?>
		<span><?php esc_html_e( 'UAE', 'ohhwowgo' ); ?></span>
	</a>
	<a class="mn-item<?php echo esc_attr( $owg_om_active ); ?>" href="<?php echo esc_url( owg_market_url( 'oman' ) ); ?>"<?php echo $owg_om_active ? ' aria-current="page"' : ''; ?>>
		<?php echo owg_flag_svg( 'oman' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- static SVG. ?>
		<span><?php esc_html_e( 'Oman', 'ohhwowgo' ); ?></span>
	</a>
	<a class="mn-item mn-post<?php echo esc_attr( $owg_post_active ); ?>" href="<?php echo esc_url( owg_post_url() ); ?>"<?php echo $owg_post_active ? ' aria-current="page"' : ''; ?>>
		<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 8.2v7.6M8.2 12h7.6"/></svg>
		<span><?php esc_html_e( 'Post free', 'ohhwowgo' ); ?></span>
	</a>
</nav>

<?php if ( function_exists( 'owg_ga4_id' ) && owg_ga4_id() ) : ?>
	<div class="cookie-banner" id="owg-cookie" hidden>
		<p><strong><?php esc_html_e( 'Analytics cookies', 'ohhwowgo' ); ?></strong> <?php esc_html_e( 'We use Google Analytics to understand which ads and pages help people. You can decline and the marketplace still works.', 'ohhwowgo' ); ?>
			<?php if ( $owg_privacy ) : ?>
				<a href="<?php echo esc_url( $owg_privacy ); ?>"><?php esc_html_e( 'Privacy policy', 'ohhwowgo' ); ?></a>
			<?php endif; ?>
		</p>
		<div class="cookie-actions">
			<button type="button" class="btn btn-ghost btn-sm" data-consent="denied"><?php esc_html_e( 'Decline', 'ohhwowgo' ); ?></button>
			<button type="button" class="btn btn-primary btn-sm" data-consent="granted"><?php esc_html_e( 'Accept', 'ohhwowgo' ); ?></button>
		</div>
	</div>
<?php endif; ?>

<?php wp_footer(); ?>
</body>
</html>
