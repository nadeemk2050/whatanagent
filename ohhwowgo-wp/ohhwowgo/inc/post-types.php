<?php
/**
 * Listing post type and taxonomies.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

add_action( 'init', 'owg_register_post_types', 5 );

/**
 * Register the listing CPT and its three taxonomies.
 */
function owg_register_post_types(): void {
	register_post_type(
		'listing',
		array(
			'labels'             => array(
				'name'               => __( 'Listings', 'ohhwowgo' ),
				'singular_name'      => __( 'Listing', 'ohhwowgo' ),
				'add_new'            => __( 'Add listing', 'ohhwowgo' ),
				'add_new_item'       => __( 'Add a listing', 'ohhwowgo' ),
				'edit_item'          => __( 'Edit listing', 'ohhwowgo' ),
				'new_item'           => __( 'New listing', 'ohhwowgo' ),
				'view_item'          => __( 'View listing', 'ohhwowgo' ),
				'search_items'       => __( 'Search listings', 'ohhwowgo' ),
				'not_found'          => __( 'No listings yet', 'ohhwowgo' ),
				'not_found_in_trash' => __( 'No listings in the trash', 'ohhwowgo' ),
				'all_items'          => __( 'All listings', 'ohhwowgo' ),
				'menu_name'          => __( 'Listings', 'ohhwowgo' ),
			),
			'public'             => true,
			'publicly_queryable' => true,
			'show_ui'            => true,
			'show_in_menu'       => true,
			'show_in_rest'       => true,
			'menu_icon'          => 'dashicons-tag',
			'menu_position'      => 5,
			'capability_type'    => 'post',
			'map_meta_cap'       => true,
			'hierarchical'       => false,
			'has_archive'        => false,
			'supports'           => array( 'title', 'editor', 'excerpt', 'thumbnail' ),
			'rewrite'            => array(
				'slug'       => 'listing',
				'with_front' => false,
			),
		)
	);

	register_taxonomy(
		'market',
		array( 'listing' ),
		array(
			'labels'            => array(
				'name'          => __( 'Markets', 'ohhwowgo' ),
				'singular_name' => __( 'Market', 'ohhwowgo' ),
				'search_items'  => __( 'Search markets', 'ohhwowgo' ),
				'all_items'     => __( 'All markets', 'ohhwowgo' ),
				'edit_item'     => __( 'Edit market', 'ohhwowgo' ),
				'update_item'   => __( 'Update market', 'ohhwowgo' ),
				'add_new_item'  => __( 'Add market', 'ohhwowgo' ),
				'menu_name'     => __( 'Markets', 'ohhwowgo' ),
			),
			'public'            => true,
			'publicly_queryable'=> true,
			'hierarchical'      => false,
			'show_ui'           => true,
			'show_admin_column' => true,
			'show_in_rest'      => true,
			'rewrite'           => false,
		)
	);

	register_taxonomy(
		'listing_category',
		array( 'listing' ),
		array(
			'labels'            => array(
				'name'          => __( 'Categories', 'ohhwowgo' ),
				'singular_name' => __( 'Category', 'ohhwowgo' ),
				'search_items'  => __( 'Search categories', 'ohhwowgo' ),
				'all_items'     => __( 'All categories', 'ohhwowgo' ),
				'parent_item'   => __( 'Parent category', 'ohhwowgo' ),
				'edit_item'     => __( 'Edit category', 'ohhwowgo' ),
				'update_item'   => __( 'Update category', 'ohhwowgo' ),
				'add_new_item'  => __( 'Add category', 'ohhwowgo' ),
				'menu_name'     => __( 'Categories', 'ohhwowgo' ),
			),
			'public'            => true,
			'publicly_queryable'=> true,
			'hierarchical'      => true,
			'show_ui'           => true,
			'show_admin_column' => true,
			'show_in_rest'      => true,
			// A unique base: core post categories already own /category/.
			'rewrite'           => array(
				'slug'       => 'browse',
				'with_front' => false,
			),
		)
	);

	register_taxonomy(
		'listing_city',
		array( 'listing' ),
		array(
			'labels'            => array(
				'name'          => __( 'Cities', 'ohhwowgo' ),
				'singular_name' => __( 'City', 'ohhwowgo' ),
				'search_items'  => __( 'Search cities', 'ohhwowgo' ),
				'all_items'     => __( 'All cities', 'ohhwowgo' ),
				'edit_item'     => __( 'Edit city', 'ohhwowgo' ),
				'update_item'   => __( 'Update city', 'ohhwowgo' ),
				'add_new_item'  => __( 'Add city', 'ohhwowgo' ),
				'menu_name'     => __( 'Cities', 'ohhwowgo' ),
			),
			'public'            => true,
			'publicly_queryable'=> true,
			'hierarchical'      => false,
			'show_ui'           => true,
			'show_admin_column' => true,
			'show_in_rest'      => true,
			'rewrite'           => false,
		)
	);
}
