export const TOK = {
  textPrimary: 'var(--dsw-alias-label-primary, #0f1115)',
  textSecondary: 'var(--dsw-alias-label-secondary, #61666b)',
  textTertiary: 'var(--dsw-alias-label-tertiary, #81858c)',
  border: 'var(--dsw-alias-border-l1, rgba(0,0,0,.04))',
  /** Hairline rules that must stay visible (the host menu footer divider's token). */
  borderStrong: 'var(--dsw-alias-border-l2, rgba(0,0,0,.1))',
  switchOn: 'var(--dsw-alias-state-business-primary, #4176e6)',
  switchOff: 'var(--dsw-alias-border-l2, rgba(0,0,0,.1))',
  switchThumb: 'var(--dsw-alias-bg-layer-1, #ffffff)',
  switchEase: 'var(--ds-ease-in-out, cubic-bezier(.4, 0, .2, 1))',
  menuBg: 'var(--dsw-specific-menu, #ffffff)',
  menuBorder: 'var(--dsw-alias-border-inverted, rgba(0,0,0,.1))',
  menuShadow: 'var(--dsw-shadow-lv3, 0 12px 32px rgba(0,0,0,.22))',
  // dsh 0.1.7 made menu surfaces translucent (--dsw-specific-menu is now
  // #f8f9fa94) and pairs them with this blur; a surface that takes the color
  // without the filter reads as a dirty see-through. Older hosts lack the
  // token, so the fallback keeps their opaque surfaces blur-free.
  menuBlur: 'var(--dsw-menu-backdrop-filter, none)',
  bgBase: 'var(--dsw-alias-bg-base, #ffffff)',
  fontFamily:
    'var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif)',
  success: 'var(--dsw-alias-state-success-primary, #22c55e)',
  warn: 'var(--dsw-alias-state-warn-primary, #f59e0b)',
  error: 'var(--dsw-alias-state-error-primary, #ec1313)',
  /** Informational accent (e.g. a pruned-but-visible skill), decoupled from
   *  the Switch track token so restyling one does not recolor the other. */
  info: 'var(--dsw-alias-state-business-primary, #4176e6)',
} as const;

export const PANEL_CSS = [
  '.ci-trigger:focus-visible,.ci-switch:focus-visible,.ci-iconbtn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px;border-radius:999px}',
  '.ci-disclosure-trigger:focus-visible,.ci-server-trigger:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px;border-radius:4px}',
  '.ci-trigger:hover,.ci-iconbtn:hover,.ci-server-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}',
  '.ci-switch:hover:not(:disabled){filter:brightness(1.12)}',
  '.ci-row-head{display:flex;align-items:center;gap:8px;padding:6px 8px;margin:0 -8px;border-radius:8px}',
  '.ci-row-head:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}',
  '.ci-row-head .ci-send{opacity:0;transition:opacity .12s}',
  '.ci-row-head:hover .ci-send,.ci-row-head:focus-within .ci-send{opacity:1}',
  '.ci-filter{flex:1 1 auto;min-width:0;width:100%;height:30px;box-sizing:border-box}',
  '.ci-filter input,.ci-preset-filter input{font-size:13px}',
  '.ci-filter input::placeholder,.ci-preset-filter input::placeholder{color:var(--dsw-alias-label-tertiary,#81858c)}',
  '.ci-popover-anchor{display:inline-flex;align-items:center;align-self:center;min-width:0}',
  // The panel is capped to the visual viewport, not a fixed 480px: on a phone
  // a 480px popup pushed the switch column off screen entirely, so the toggles
  // could not be tapped at all. min() keeps the desktop width and shrinks only
  // when the viewport is narrower.
  '.ci-panel{width:min(480px,calc(100vw - 16px));max-height:min(60vh,var(--available-height,60vh));animation:ci-panel-in .14s var(--ds-ease-in-out,ease)}',
  '@keyframes ci-panel-in{from{opacity:0;transform:scale(.96) translateY(4px)}}',
  '.ci-switch-cell{display:inline-grid;place-items:center;flex:none}',
  // Phone layout: near-full width, taller rows (44px is the touch minimum),
  // and a scroll region bounded by the real visible height so the pinned
  // footer never ends up below the fold. Declared after the base rules so
  // these win at equal specificity.
  '@media (max-width:520px){.ci-panel{width:calc(100vw - 12px);max-height:min(72dvh,var(--available-height,72dvh));padding:8px 10px}',
  '.ci-row-head{min-height:44px;padding:8px 6px;margin:0 -6px}',
  '.ci-switch-cell{min-width:44px;min-height:44px;margin:-10px 0}',
  // Pseudo-elements participate in their originating button's hit testing.
  // Keep the capsule dimensions intact; the cell above reserves this space so
  // the extension cannot cover a neighbouring action. No second click handler,
  // label, or interactive wrapper means no bubbling-induced double toggle.
  '.ci-switch-target{position:relative;overflow:visible}',
  '.ci-switch-target::after{content:"";position:absolute;width:44px;height:44px;left:50%;top:50%;transform:translate(-50%,-50%)}',
  '}',
  '.ci-collapse{overflow:hidden}',
  '.ci-collapse[data-open=false]{display:none}',
  '.ci-collapse>.ci-collapse-inner{min-width:0}',
  '.ci-toolrow{content-visibility:auto;contain-intrinsic-size:auto 30px}',
  '.ci-disclosure-trigger{min-width:0;display:flex;align-items:center;gap:6px;flex:1 1 auto;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
  '.ci-disclosure-trigger:disabled,.ci-server-trigger:disabled{cursor:default}',
  '.ci-disclosure-trigger:hover .ci-name{color:var(--dsw-alias-label-primary,#0f1115)}',
  '.ci-description{padding:3px 0 0 24px;line-height:18px;color:var(--dsw-alias-label-tertiary,#81858c);word-break:break-word;white-space:pre-wrap}',
  '.ci-chevron{display:grid;place-items:center;width:18px;height:18px;flex:none;color:var(--dsw-alias-label-tertiary,#81858c);border-radius:4px}',
  '.ci-chevron svg{transition:transform .12s var(--ds-ease-in-out,ease)}',
  // The row-leading domain mark, laid out the way the host's own rows are: one
  // 18px square holds both the glyph and the chevron, and hovering the row
  // cross-fades the glyph into the chevron in place. Nothing reflows, and a long
  // list stops reading as a column of arrows. The chevron of an OPEN row is not
  // in a `.ci-leading` at all — the row shows it alone, as the host does.
  '.ci-leading{position:relative;display:grid;place-items:center;width:18px;height:18px;flex:none;color:var(--dsw-alias-label-tertiary,#81858c)}',
  '.ci-leading>.ci-row-icon{display:grid;place-items:center;opacity:1;transition:opacity .12s var(--ds-ease-in-out,ease)}',
  '.ci-leading>.ci-chevron-hover{position:absolute;inset:0;margin:auto;display:grid;place-items:center;opacity:0;transition:opacity .12s var(--ds-ease-in-out,ease)}',
  '.ci-row-head:hover .ci-leading>.ci-row-icon,.ci-row-head:focus-within .ci-leading>.ci-row-icon{opacity:0}',
  '.ci-row-head:hover .ci-leading>.ci-chevron-hover,.ci-row-head:focus-within .ci-leading>.ci-chevron-hover{opacity:1}',
  // Track and active pill follow the host's SegmentedControl recipe: the track
  // is the same translucent fill as a hover state (it reads as a place, not a
  // button), and the one raised part is the active pill on an opaque layer-1
  // surface with the soft elevation ring (0.1.7 made --dsw-specific-menu
  // translucent, which washed the active pill out).
  // The embedded insight panel keeps its readable width; the standalone
  // settings view uses the page frame and queries its own content width.
  '.ci-preset-section{width:100%;min-width:0;max-width:760px;color:var(--dsw-alias-label-primary,#0f1115);display:flex;flex-direction:column;gap:14px;container:ci-preset/inline-size}',
  '.ci-settings-title{margin:0;color:var(--dsw-alias-label-primary,#0f1115);font-size:18px;font-weight:600;line-height:26px}',
  '.ci-settings-intro,.ci-settings-description,.ci-settings-note{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary,#81858c);overflow-wrap:anywhere}',
  '.ci-settings-note{padding:10px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:8px}',
  // Keep the preset context and its filters together without stretching the search on wide pages.
  '.ci-preset-controls{display:grid;min-width:0;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:var(--dsw-radius-xl,16px);background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-1,#fff))}',
  '.ci-preset-context{display:grid;gap:7px;padding:14px 16px}',
  '.ci-preset-context-heading{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;min-width:0}',
  '.ci-preset-context-heading h2{margin:0;font-size:15px;font-weight:600;line-height:22px;overflow-wrap:anywhere}',
  '.ci-preset-context .ci-settings-description{max-width:72ch}',
  '.ci-preset-toolbar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:flex-start;padding:10px 16px;border-top:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1))}',
  '.ci-preset-toolbar>.ci-menu-anchor{flex:none;max-width:100%}',
  '.ci-preset-toolbar>.ci-preset-mode-trigger{max-width:min(280px,100%)}',
  '.ci-preset-toolbar>.ci-search{flex:0 1 320px;max-width:100%;min-width:0}',
  '.ci-search{position:relative;flex:1 1 auto;min-width:180px;display:flex;align-items:center;color:var(--dsw-alias-label-tertiary,#81858c)}',
  '.ci-preset-filter{flex:1 1 auto;width:100%;min-width:0;height:36px;box-sizing:border-box}',
  // Badge fill: --dsw-alias-bg-fill-2 was deleted from the theme (already gone
  // in 0.1.6); the host's subtle-fill token is the hover-fill alias, which is
  // also what the SegmentedControl track uses. Theme-aware in dark mode, unlike
  // the old rgba fallback.
  '.ci-preset-badge{display:inline-block;margin-left:6px;padding:1px 6px;line-height:1.5;border-radius:999px;font-size:11px;font-weight:500;vertical-align:middle;background-color:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05));color:var(--dsw-alias-label-tertiary,#81858c)}',
  '.ci-preset-group{padding:0}',
  '.ci-preset-server-trigger{display:flex;align-items:center;gap:8px;flex:1;min-width:0;background:none;border:none;padding:0;text-align:left;font:inherit;color:inherit;cursor:pointer}',
  '.ci-preset-server-trigger:disabled{cursor:default}',
  '.ci-preset-group .ci-preset-tool-list{margin:0;padding-left:26px}',
  // The preset switcher speaks the host's switcher language (its preset-mode
  // button on the same page): a 36px module-platform pill carrying the current
  // value and a chevron, replacing the old model-selector pill.
  '.ci-preset-picker-trigger{height:36px;display:inline-flex;align-items:center;gap:8px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-module-platform,rgba(38,49,72,.06));color:var(--dsw-alias-label-primary,#0f1115);font:inherit;font-size:14px;font-weight:400;line-height:22px;cursor:pointer;outline:none;max-width:280px;flex:none;white-space:nowrap}',
  '.ci-preset-picker-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}',
  '.ci-preset-picker-trigger:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}',
  '.ci-preset-picker-name{text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden}',
  '.ci-preset-picker-chevron{color:var(--dsw-alias-label-tertiary,#81858c);flex:none;display:inline-grid;place-items:center;transition:transform .12s}',
  '.ci-preset-picker-chevron-open{transform:rotate(180deg)}',
  '.ci-preset-mode-trigger{height:28px;gap:4px;padding:0 8px;border-radius:var(--dsw-radius-sm,8px);font-size:13px;font-weight:600;line-height:20px;max-width:min(280px,calc(100vw - 48px))}',
  '.ci-preset-mode-icon{display:inline-flex;flex:none}',
  '.ci-preset-picker-menu{width:min(380px,calc(100vw - 24px));max-width:min(380px,calc(100vw - 24px))}',
  '.ci-preset-mode-item{display:flex;flex-direction:column;gap:2px;min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere}',
  '.ci-preset-mode-name{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}',
  '.ci-preset-mode-description{font-size:12px;line-height:16px;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary))}',
  '.ci-settings-subtitle{margin:0 0 6px;color:var(--dsw-alias-label-primary,#0f1115);font-size:14px;line-height:22px}',
  '.ci-cli-section,.ci-cli-form,.ci-cli-results,.ci-cli-entry,.ci-cli-provided{display:flex;flex-direction:column;gap:10px;min-width:0}',
  '.ci-cli-workspace{display:grid;gap:16px;align-items:start}',
  '.ci-cli-results{container:ci-cli-results/inline-size}',
  '.ci-cli-line{display:flex;align-items:center;flex-wrap:wrap;gap:8px}',
  '.ci-cli-line>.ci-settings-subtitle,.ci-cli-name{flex:1;min-width:0;overflow-wrap:anywhere;margin:0}',
  '.ci-cli-entry,.ci-cli-form{border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:var(--dsw-radius-md,12px);padding:12px}',
  '.ci-cli-provided{gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-module-platform,rgba(38,49,72,.04))}',
  '.ci-cli-provided-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
  '.ci-cli-provided-title{margin:0;color:var(--dsw-alias-label-primary,#0f1115);font-size:13px;line-height:20px;font-weight:600}',
  '.ci-cli-provided-count{flex:none;min-width:20px;padding:1px 7px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-label-secondary,#535963);font-size:11px;line-height:16px;text-align:center;font-variant-numeric:tabular-nums}',
  '.ci-cli-provider-entry{padding:10px 12px;background:var(--dsw-alias-bg-layer-1,#fff)}',
  '.ci-cli-provider-tag{flex:none;padding:1px 7px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,rgba(38,49,72,.06));color:var(--dsw-alias-label-secondary,#535963);font-size:11px;line-height:16px}',
  '.ci-cli-duplicate-tag{background:var(--dsw-alias-state-warn-bg,rgba(245,158,11,.12));color:var(--dsw-alias-state-warn-label,#9a6700)}',
  '.ci-cli-provider-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;min-width:0;color:var(--dsw-alias-label-tertiary,#81858c);font-size:12px;line-height:18px}',
  '.ci-cli-program{font-family:var(--ds-font-family-code,monospace);font-size:12px;color:var(--dsw-alias-label-primary,#0f1115)}',
  '.ci-cli-package{min-width:0;overflow-wrap:anywhere}',
  '.ci-cli-section p,.ci-cli-usage{margin:0;overflow-wrap:anywhere}',
  '.ci-cli-form>label{display:grid;gap:4px;font-size:13px}',
  '.ci-cli-field,.ci-cli-button{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;border-radius:var(--dsw-radius-sm,8px);font:inherit;font-size:13px;padding:6px 9px}',
  '.ci-cli-field{width:100%;min-width:0;resize:vertical}',
  '.ci-cli-input{width:100%;min-width:0;height:34px;box-sizing:border-box}',
  '.ci-cli-button{min-height:34px;cursor:pointer}',
  '.ci-cli-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}',
  '.ci-cli-button:disabled{opacity:.55;cursor:not-allowed}',
  '.ci-cli-button:focus-visible,.ci-cli-field:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}',
  '.ci-cli-input:focus-within{border-color:var(--dsw-alias-state-business-primary,#4176e6)}',
  '.ci-cli-usage{white-space:pre-wrap;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#535963);max-height:18em;overflow:auto}',
  // Settings rows speak the composer panel's row language: compact padding,
  // a rounded hover background (`.ci-row-head` supplies both), and NO
  // hairline per row — groups separate through the source dividers alone.
  '.ci-preset-tool-list{list-style:none;margin:0;padding:0}',
  '.ci-preset-tool-row{display:flex;align-items:center;gap:16px}',
  '.ci-preset-tool-copy{display:grid;min-width:0;flex:1}',
  '.ci-preset-tool-name{color:var(--dsw-alias-label-primary,#0f1115);font-weight:600;overflow-wrap:anywhere}',
  '.ci-preset-tool-description{color:var(--dsw-alias-label-tertiary,#81858c);line-height:18px;overflow-wrap:anywhere}',
  '.ci-preset-item{list-style:none}',
  '.ci-preset-disclosure{display:block}',
  // Matches the chevron column so a row without a description still lines up
  // with the rows that have one.
  '.ci-preset-spacer{width:18px;flex:none}',
  '.ci-preset-detail{padding:0 0 10px 24px;color:var(--dsw-alias-label-tertiary,#81858c);line-height:18px;overflow-wrap:anywhere}',
  // Keep cards top-aligned independently of column count or source dividers.
  '.ci-cap-cards,.ci-cli-list{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:12px}',
  '.ci-cap-cards>.ci-source-divider{grid-column:1/-1}',
  '.ci-cap-card{display:flex;flex-direction:column;min-width:0;overflow:hidden;border:.5px solid var(--dsw-alias-settings-card-stroke,rgba(0,0,0,.1));border-radius:var(--dsw-radius-xl,12px);background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-1,#fff))}',
  '.ci-cap-card[data-open=true]{border-color:var(--dsw-alias-border-l3,rgba(0,0,0,.12))}',
  // The whole upper block — title row plus description — is ONE button, the
  // host plugin card's cardContent: everything clickable toggles the card.
  '.ci-cap-card-content{display:flex;flex-direction:column;flex:auto;align-items:stretch;gap:2px;min-height:52px;box-sizing:border-box;padding:12px 14px;text-align:left}',
  'button.ci-cap-card-content{width:100%;border:0;background:none;color:inherit;font:inherit;cursor:pointer;transition:background .16s}',
  'button.ci-cap-card-content:disabled{cursor:default}',
  'button.ci-cap-card-content:hover:not(:disabled),.ci-cap-card[data-open=true]>button.ci-cap-card-content{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}',
  'button.ci-cap-card-content:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:-2px}',
  '.ci-cap-card-main{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0}',
  '.ci-cap-card-title{flex:1;min-width:0;font-size:14px;font-weight:500;line-height:20px;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}',
  '.ci-cap-card-title-static{display:block}',
  '.ci-cap-card-chevron{flex:none;display:inline-grid;place-items:center;color:var(--dsw-alias-label-tertiary,#81858c);transition:transform .14s var(--ds-ease-in-out,ease)}',
  'button.ci-cap-card-content[aria-expanded="true"] .ci-cap-card-chevron{transform:rotate(180deg)}',
  // Four preview lines: a capability description rarely fits two, and the
  // card has the room.
  '.ci-cap-card-desc{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#81858c);text-wrap:pretty;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}',
  '.ci-cap-card[data-open=true] .ci-cap-card-desc{display:block}',
  '.ci-cap-card-details{border-top:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:var(--dsw-alias-bg-module-platform,rgba(38,49,72,.06));padding:10px 14px 12px}',
  '.ci-cap-facts{display:grid;grid-template-columns:56px minmax(0,1fr);gap:6px 10px;margin:0}',
  '.ci-cap-facts>div{display:contents}',
  '.ci-cap-facts dt{color:var(--dsw-alias-label-tertiary,#81858c);font-size:11px;line-height:17px}',
  '.ci-cap-facts dd{min-width:0;margin:0;color:var(--dsw-alias-label-secondary,#61666b);font-size:12px;line-height:17px;overflow-wrap:anywhere}',
  '.ci-cap-facts code{font-family:var(--ds-font-family-code,monospace);font-size:12px}',
  '.ci-cap-card-details .ci-preset-tool-list{padding-left:12px}',
  // The switch lives in its own quiet foot row — outside the expand gesture,
  // which is what lets the whole upper block be the button.
  '.ci-cap-card-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:2px 14px 10px}',
  // The foot switch's smaller presentation: the host capsule (36×20) scaled
  // as one piece into a tight 29×16 layout box — no phantom spacing, the
  // origin keeps the foot's right edge aligned.
  '.ci-switch-sm{display:inline-grid;place-items:center;width:29px;height:16px;flex:none}',
  '.ci-switch-sm>*{transform:scale(.8);transform-origin:center}',
  '@container ci-preset (width>=560px){.ci-cap-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}',
  '@container ci-preset (width>=900px){.ci-cap-cards{grid-template-columns:repeat(3,minmax(0,1fr))}.ci-cli-workspace:has(>form):has(>.ci-cli-results){grid-template-columns:minmax(280px,1fr) minmax(0,2fr)}}',
  '@container ci-cli-results (width>=560px){.ci-cli-list{grid-template-columns:repeat(2,minmax(0,1fr))}}',
  '@container ci-cli-results (width>=900px){.ci-cli-list{grid-template-columns:repeat(3,minmax(0,1fr))}}',
  '@container ci-preset (width<680px){.ci-preset-toolbar>.ci-search{flex:1 1 100%}}',
  '.ci-category-filter{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0;max-width:100%;font-size:13px}',
  '.ci-category-pill{height:28px;padding:0 10px;gap:5px;font-size:12px}',
  '.ci-category-count{font-size:11px;color:var(--dsw-alias-label-secondary,#61666b);font-variant-numeric:tabular-nums}',
  // Folder icon on source section headers: invisible until hover.
  '.ci-source-header:hover .ci-folder-icon{opacity:1 !important}',
  // The reconnect affordance for a declared-but-offline MCP server: a
  // persistent bordered control (never hover-only), with a spinning glyph
  // while the restart is in flight so the click visibly "does something".
  '.ci-reconnect{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-secondary,#61666b);border-radius:8px;padding:3px 9px;font-size:12px;line-height:1.4;cursor:pointer;font-family:inherit;flex:none}',
  '.ci-reconnect:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-label-primary,#0f1115)}',
  '.ci-reconnect:disabled{opacity:.7;cursor:default}',
  '.ci-reconnect:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}',
  '.ci-reconnect-glyph{display:inline-grid;place-items:center;width:12px;height:12px}',
  '.ci-reconnect-busy .ci-reconnect-glyph{animation:ci-reconnect-spin .8s linear infinite}',
  '@keyframes ci-reconnect-spin{to{transform:rotate(360deg)}}',
  '@media (prefers-reduced-motion: reduce){.ci-reconnect-busy .ci-reconnect-glyph{animation:none}}',
  // Source divider rows inside a settings list: labels, not data rows.
  '.ci-source-divider{list-style:none}',
  // Panel foot feedback link: quiet tertiary text, primary on hover/focus.
  '.ci-feedback-link{display:inline-flex;align-items:center;gap:4px;color:var(--dsw-alias-label-tertiary,#8a8f98);font-size:12px;line-height:18px;text-decoration:none;cursor:pointer}',
  '.ci-feedback-link:hover{color:var(--dsw-alias-label-primary,#0f1115);text-decoration:underline}',
  '.ci-feedback-link:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px;border-radius:3px}',
  '.ci-feedback-icon{display:inline-grid;place-items:center;flex:none}',
  // The preset picker's popup is owned by the DSH Menu primitive; only the
  // anchor wrapper needs a local width cap inside the settings toolbar.
  '.ci-menu-anchor{min-width:0;max-width:100%}',
  '@media (prefers-reduced-motion: reduce){.ci-panel,.ci-collapse,.ci-chevron svg,.ci-cap-card-chevron{animation:none !important;transition:none !important}}',
].join('\n');
