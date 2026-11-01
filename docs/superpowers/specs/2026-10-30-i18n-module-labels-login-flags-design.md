# Module Card Localization and Login Flags Design

## Context

The dashboard's module cards are rendered dynamically from
`HUB_MODULES_CONFIG` in `js_module_auth.html`. Their module headings, badges,
action labels, card titles, descriptions, lock states, and report filters are
currently hard-coded in Vietnamese, so the existing Vietnamese/English/French
language switch does not translate this screen. The login screen already has
three language buttons, but each displays both a flag and a language code.

## Approved design

### Dynamic module labels

- Add translation entries in the existing Vietnamese, English, and French
  dictionaries for every module heading and card title/description.
- Derive stable card keys from the module ID and card ID, rather than matching
  Vietnamese source strings or duplicating translated content in the module
  configuration. This keeps callbacks, permissions, icons, and card IDs
  unchanged.
- Resolve translations when rendering the submodule view. Translate the module
  title, subtitle, badge, header action, visible/total function count, card
  title, description, optional card badge, lock indicator, start action, and
  report filter labels.
- Keep report counts and existing filtering behavior dynamic. Preserve current
  Vietnamese strings as fallback only when a translation key is absent.
- Re-render the active submodule view when `i18n:changed` fires so changing
  language updates already-open cards and headings without navigating away.

### Login language controls

- Keep the three existing language buttons and language-switch behavior.
- Show only the flag symbols on the login screen: Vietnam, United States for
  English, and France. Do not change the separate header switcher's existing
  English flag.
- Give each flag button an accessible name and tooltip with the language name;
  preserve the active-language indication.

## Testing

- Add focused tests that inspect all configured module/card translation keys
  and assert non-empty translations in all three dictionaries.
- Verify dynamic card/header labels and report filters update when the selected
  language changes, without changing card IDs, actions, or permission state.
- Verify login buttons display flags without VI/EN/FR code text, retain
  accessible language names, and mark the selected language active.
- Run the focused i18n test suite and existing relevant UI checks.

## Scope

This change covers the dashboard's dynamically rendered module/card screen and
the login language buttons shown in the supplied screenshots. It does not
translate unrelated hard-coded text elsewhere in the application or change
language availability, login behavior, dashboard layout, or authorization.
