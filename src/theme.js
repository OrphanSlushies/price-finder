/* Price Finder — look switcher. Loaded in <head> so the right look shows before the page paints.
 * "glass" = the original liquid glass look. "clean" = Clean UI Kit v1.0.0 (Light / System / Dark). */
(() => {
  const root = document.documentElement;
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  let ui = localStorage.getItem('pf-ui') || 'glass';
  let mode = localStorage.getItem('pf-mode') || 'system';
  function paint() {
    root.dataset.ui = ui;
    root.dataset.mode = mode === 'system' ? (dark.matches ? 'dark' : 'light') : mode;
  }
  dark.addEventListener('change', paint);
  window.PF_theme = {
    get: () => ({ ui, mode }),
    set(next) {
      if (next.ui) ui = next.ui;
      if (next.mode) mode = next.mode;
      localStorage.setItem('pf-ui', ui);
      localStorage.setItem('pf-mode', mode);
      paint();
    },
  };
  paint();
})();
