# BMX2WAV app: rules for agents

The window is built on [SoulWindow](https://github.com/FuouM/soulwindow), pinned by tag in
`package.json`. Its rules for apps (copied from SoulWindow's AGENTS.md):

- **Import, never copy.** `import "soulwindow/css"`, `soulwindow/solid`, `soulwindow/vanilla`, `soulwindow/runtime`. Do not copy SoulWindow CSS or components into the app.
- **Colours come from tokens.** No hex/rgb in app CSS or components; use `var(--sys-*)`, `var(--sw-*)` and the other tokens.
- **Sizes come from density.** Use `var(--sw-control-h)`, `var(--sw-icon-btn)`, `var(--sw-row-action)` etc.; no per-context `!important` size overrides.
- **App CSS goes in `@layer app`.** No unlayered rules, no `!important` to win a specificity fight.
- **z-index only from `--z-*`.**
- **One layout switch.** The runtime's layout is on (`layout: "auto"`); style phones with `[data-layout^="mobile"]`.
- **Use the existing primitive** before making a new one: `.win-button`, `.group-box`, `.ds-modal-*`, `.ds-segmented-switch`.
- **Missing something?** Add it to SoulWindow first. If that is not possible right now, put it in `src/app.css` under `@layer app` with a `TODO(soulwindow):` comment (the list view and the context menu are such pieces today).

Solid components are Solid 2 (`solid-js` / `@solidjs/web` 2.x); read `node_modules/solid-js/CHEATSHEET.md`
before writing one. The conversion logic stays in `@bmx2wav/core`; the app only drives it.
