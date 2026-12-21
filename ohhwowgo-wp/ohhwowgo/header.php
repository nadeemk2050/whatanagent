<?php
/**
 * Site header.
 *
 * @package OhhWowGo
 */
?><!doctype html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>">
	<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
	<meta name="color-scheme" content="light">
	<?php if ( ! has_site_icon() ) : ?>
		<link rel="icon" href="<?php echo esc_url( get_template_directory_uri() . '/assets/img/favicon.svg' ); ?>" type="image/svg+xml">
	<?php endif; ?>
	<link rel="preconnect" href="https://fonts.googleapis.com">
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
	<?php wp_head(); ?>
</head>
<?php
$owg_body_extra = ( is_singular( 'listing' ) && owg_wa_link( get_queried_object_id() ) ) ? 'has-mobile-cta' : '';
?>
<body <?php body_class( $owg_body_extra ); ?>>
<?php wp_body_open(); ?>
<a class="skip" href="#main"><?php esc_html_e( 'Skip to content', 'ohhwowgo' ); ?></a>

<header class="site-header">
	<div class="wrap header-inner">
		<a class="brand" href="<?php echo esc_url( home_url( '/' ) ); ?>" aria-label="<?php esc_attr_e( 'OhhWowGo home', 'ohhwowgo' ); ?>">
			<?php echo owg_logo_svg(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- static SVG. ?>
			<span class="brand-name">Ohh<span class="wow">Wow</span>Go</span>
		</a>

		<form class="header-search" role="search" method="get" action="<?php echo esc_url( home_url( '/' ) ); ?>">
			<input
				type="search"
				name="s"
				value="<?php echo esc_attr( get_search_query() ); ?>"
				placeholder="<?php esc_attr_e( 'Search cars, phones, flats, jobs…', 'ohhwowgo' ); ?>"
				aria-label="<?php esc_attr_e( 'Search OhhWowGo', 'ohhwowgo' ); ?>"
				autocomplete="off"
			>
			<button class="btn btn-primary btn-search" type="submit"><?php esc_html_e( 'Search', 'ohhwowgo' ); ?></button>
		</form>

		<?php
		$owg_header_counts = owg_all_category_counts();
		$owg_queried_cat   = get_queried_object();
		$owg_current_cat   = ( is_tax( 'listing_category' ) && $owg_queried_cat instanceof WP_Term ) ? $owg_queried_cat->slug : '';
		?>
		<div class="header-cat">
			<label class="skip" for="owg-header-category"><?php esc_html_e( 'Select Categories', 'ohhwowgo' ); ?></label>
			<select id="owg-header-category" class="header-cat-select" data-category-nav aria-label="<?php esc_attr_e( 'Select Categories', 'ohhwowgo' ); ?>">
				<option value=""><?php esc_html_e( 'Select Categories', 'ohhwowgo' ); ?></option>
				<?php foreach ( owg_categories() as $slug => $category ) : ?>
					<?php if ( empty( $owg_header_counts[ $slug ] ) ) { continue; } ?>
					<option value="<?php echo esc_url( owg_category_url( $slug ) ); ?>" <?php selected( $owg_current_cat, $slug ); ?>>
						<?php echo esc_html( $category['name'] ); ?>
					</option>
				<?php endforeach; ?>
			</select>
		</div>

		<nav class="header-markets" aria-label="<?php esc_attr_e( 'Markets', 'ohhwowgo' ); ?>">
			<?php foreach ( owg_markets() as $slug => $market ) : ?>
				<a href="<?php echo esc_url( owg_market_url( $slug ) ); ?>"><?php echo esc_html( $market['short'] ); ?></a>
			<?php endforeach; ?>
		</nav>

		<a class="btn btn-primary header-post" href="<?php echo esc_url( owg_post_url() ); ?>"><?php esc_html_e( 'Post free', 'ohhwowgo' ); ?></a>
	</div>
</header>

<main id="main">
