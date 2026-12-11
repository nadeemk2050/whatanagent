<?php
/**
 * Filter bar shared by the market and category pages.
 *
 * Args:
 *   market      Fixed market slug ('' for all markets).
 *   show_market Whether to show the market select.
 *   clear_url   URL for the Clear link.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

$fixed_market   = isset( $args['market'] ) ? (string) $args['market'] : '';
$show_market    = ! empty( $args['show_market'] );
$clear_url      = isset( $args['clear_url'] ) ? (string) $args['clear_url'] : home_url( '/' );
$filters        = owg_read_filters();
$market_data    = $fixed_market ? owg_get_market( $fixed_market ) : null;
$sort_options   = array(
	'newest'     => __( 'Newest first', 'ohhwowgo' ),
	'price-asc'  => __( 'Price: low to high', 'ohhwowgo' ),
	'price-desc' => __( 'Price: high to low', 'ohhwowgo' ),
);
?>
<form class="filters" method="get" role="search" aria-label="<?php esc_attr_e( 'Filter listings', 'ohhwowgo' ); ?>">
	<div class="field">
		<label for="owg-filter-q"><?php esc_html_e( 'Keyword', 'ohhwowgo' ); ?></label>
		<input type="search" id="owg-filter-q" name="kw" value="<?php echo esc_attr( $filters['kw'] ); ?>" placeholder="<?php esc_attr_e( 'iPhone, sofa, 2 bed…', 'ohhwowgo' ); ?>">
	</div>

	<?php if ( $show_market ) : ?>
		<div class="field">
			<label for="owg-filter-market"><?php esc_html_e( 'Market', 'ohhwowgo' ); ?></label>
			<select id="owg-filter-market" name="market">
				<option value=""><?php esc_html_e( 'Both markets', 'ohhwowgo' ); ?></option>
				<?php foreach ( owg_markets() as $slug => $market ) : ?>
					<option value="<?php echo esc_attr( $slug ); ?>" <?php selected( $filters['market'], $slug ); ?>><?php echo esc_html( $market['name'] ); ?></option>
				<?php endforeach; ?>
			</select>
		</div>
	<?php endif; ?>

	<div class="field">
		<label for="owg-filter-city"><?php esc_html_e( 'City', 'ohhwowgo' ); ?></label>
		<select id="owg-filter-city" name="city">
			<option value=""><?php esc_html_e( 'All cities', 'ohhwowgo' ); ?></option>
			<?php if ( $market_data ) : ?>
				<?php foreach ( $market_data['cities'] as $slug => $name ) : ?>
					<option value="<?php echo esc_attr( $slug ); ?>" <?php selected( $filters['city'], $slug ); ?>><?php echo esc_html( $name ); ?></option>
				<?php endforeach; ?>
			<?php else : ?>
				<?php foreach ( owg_markets() as $market_key => $market ) : ?>
					<optgroup label="<?php echo esc_attr( $market['name'] ); ?>">
						<?php foreach ( $market['cities'] as $slug => $name ) : ?>
							<option value="<?php echo esc_attr( $slug ); ?>" <?php selected( $filters['city'], $slug ); ?>><?php echo esc_html( $name ); ?></option>
						<?php endforeach; ?>
					</optgroup>
				<?php endforeach; ?>
			<?php endif; ?>
		</select>
	</div>

	<div class="field">
		<label for="owg-filter-type"><?php esc_html_e( 'Type', 'ohhwowgo' ); ?></label>
		<select id="owg-filter-type" name="type">
			<option value=""><?php esc_html_e( 'Any type', 'ohhwowgo' ); ?></option>
			<?php foreach ( owg_types() as $slug => $type ) : ?>
				<option value="<?php echo esc_attr( $slug ); ?>" <?php selected( $filters['type'], $slug ); ?>><?php echo esc_html( $type['label'] ); ?></option>
			<?php endforeach; ?>
		</select>
	</div>

	<div class="field">
		<label for="owg-filter-min"><?php esc_html_e( 'Min price', 'ohhwowgo' ); ?></label>
		<input type="number" id="owg-filter-min" name="min" min="0" step="1" value="<?php echo esc_attr( $filters['min'] ); ?>" placeholder="0">
	</div>

	<div class="field">
		<label for="owg-filter-max"><?php esc_html_e( 'Max price', 'ohhwowgo' ); ?></label>
		<input type="number" id="owg-filter-max" name="max" min="0" step="1" value="<?php echo esc_attr( $filters['max'] ); ?>" placeholder="<?php echo esc_attr( $fixed_market && $market_data ? $market_data['currency'] : 'Any' ); ?>">
	</div>

	<div class="field">
		<label for="owg-filter-sort"><?php esc_html_e( 'Sort', 'ohhwowgo' ); ?></label>
		<select id="owg-filter-sort" name="sort">
			<?php foreach ( $sort_options as $value => $label ) : ?>
				<option value="<?php echo esc_attr( $value ); ?>" <?php selected( $filters['sort'], $value ); ?>><?php echo esc_html( $label ); ?></option>
			<?php endforeach; ?>
		</select>
	</div>

	<div class="filter-actions">
		<button class="btn btn-primary" type="submit"><?php esc_html_e( 'Apply filters', 'ohhwowgo' ); ?></button>
		<a class="btn btn-ghost btn-sm" href="<?php echo esc_url( $clear_url ); ?>"><?php esc_html_e( 'Clear', 'ohhwowgo' ); ?></a>
	</div>
</form>
