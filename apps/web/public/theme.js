// Runs before the page is painted, so it never flashes in the wrong colors.
try {
  const { theme, mode } = JSON.parse(localStorage.getItem('socket-tester') || '{}').state || {};
  if (theme) document.documentElement.dataset.theme = theme;
  if (mode) document.documentElement.dataset.mode = mode;
} catch {}
