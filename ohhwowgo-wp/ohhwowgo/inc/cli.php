<?php
/**
 * WP-CLI demo import command.
 *
 * Usage:
 *   wp owg-demo-import
 *   wp owg-demo-import --fresh
 *   wp owg-demo-import --remove
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

if ( defined( 'WP_CLI' ) && WP_CLI ) {
	WP_CLI::add_command(
		'owg-demo-import',
		/**
		 * Import or remove the fictional demo catalogue.
		 *
		 * ## OPTIONS
		 *
		 * [--fresh]
		 * : Delete previously imported demo listings first, then import again.
		 *
		 * [--remove]
		 * : Delete previously imported demo listings and stop.
		 */
		static function ( array $args, array $assoc_args ): void {
			$remove = isset( $assoc_args['remove'] );
			$result = owg_import_demo_listings(
				array(
					'fresh'  => isset( $assoc_args['fresh'] ),
					'remove' => $remove,
				)
			);

			if ( $result['removed'] ) {
				WP_CLI::log( sprintf( 'Removed %d demo listings.', $result['removed'] ) );
			}
			if ( $remove ) {
				WP_CLI::success( 'Demo listings removed.' );
				return;
			}
			WP_CLI::success(
				sprintf(
					'Imported %d demo listings. Skipped %d already present.',
					$result['created'],
					$result['skipped']
				)
			);
		}
	);
}
