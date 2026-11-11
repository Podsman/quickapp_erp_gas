# Lounge Recipe Library Design

## Goal

Improve screen 6, Recipe & Ingredient Quantities (BOM), so operators can create and browse recipes while retaining the existing Lounge navigation and legacy BOM behavior.

## User experience

- Hide only the Lounge quick-switch strip while the Recipe screen is active. Keep navigation controls available on other screens.
- Add three Recipe filters: BOM Retail, Recipe Drink, and Recipe Food.
- Keep the existing responsive recipe-card grid, with nine matching recipes per page. Changing category resets the page to the first page.
- Add a Recipe form for category, product code/name, preparation time, yield, ingredient codes/quantities/units, preparation steps, and an optional HTTP(S) image URL.
- Clicking a recipe card opens a detail dialog with its optional image, ingredients, yield, and steps.
- Display legacy BOM entries in the retail category without changing their existing data.

## Data and localization

- Continue to use the configured ERP spreadsheet. Keep ingredient quantities in the existing `BOM_Config` sheet so downstream BOM consumers continue to work.
- Store recipe-specific fields in a separate `Recipe_Catalog` sheet. This avoids changing the legacy BOM schema, including its optional festive-warehouse column.
- Save the recipe title, preparation/yield labels, ingredient display names, and steps in Vietnamese, English, and French. The server translates submitted content with Apps Script `LanguageApp` before writing either sheet; a translation failure is reported and prevents a partial save.
- New or updated recipe BOM rows replace only non-festive BOM rows for that parent code. Festive rows remain untouched.

## Validation and errors

- Require a product code/name and at least one valid ingredient with a positive quantity.
- Restrict categories to retail, drink, or food; restrict image URLs to HTTP(S).
- Require the existing production/BOM write roles for create/update. Existing read authorization continues to apply to recipe loading.
- Surface backend, translation, and save errors to the user. Do not silently substitute a successful-looking result.

## Verification

- Test category filters and pagination, including page reset and empty results.
- Test that the Recipe quick-switch strip is hidden only on the Recipe screen.
- Test opening recipe details with and without an image.
- Test create/update round trips for recipe metadata, BOM ingredients, and all three translations.
- Test that legacy BOM entries remain visible as retail recipes and festive BOM rows survive recipe updates.
