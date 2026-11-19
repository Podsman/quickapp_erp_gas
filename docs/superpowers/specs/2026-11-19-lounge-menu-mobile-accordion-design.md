# Mobile Lounge Menu Category List

## Context

The Lounge menu currently presents category filters as wrapping buttons and
products as a responsive card grid. On mobile, this makes the menu long and
requires extra scrolling to find items. The menu data already contains category
titles and the existing search, group filters, and pagination.

## Design

Change only the mobile presentation of the Lounge menu. Replace the subcategory
filter chips and product-card grid with a vertical list of collapsible category
sections. Sort sections alphabetically by category title, and render each
section's products as compact list rows. Keep the existing desktop category
filters and product grid unchanged.

Keep the menu search, top-level group filters (All, Drinks, Bakery, Brunch),
page-size selector, pagination, item prices, recipe navigation, and Order
actions. The mobile list uses the existing filtered and paginated products, so
search and group selection continue to apply without changing menu data or POS
behavior. Show only categories that contain products in the current result
page. Use an accessible toggle control for each section and expand the first
sorted category by default; only one category is expanded at a time.

## Verification

Add focused coverage for category-title sorting, mobile list grouping, and
category expansion behavior. Run the relevant Lounge/mobile tests and
`git diff --check`; confirm desktop rendering remains unchanged.
