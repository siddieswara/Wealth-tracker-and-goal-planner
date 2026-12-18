/* Runs before the page draws: theme and privacy mode, so nothing flashes, and the install
   manifest (browsers refuse it on a page opened straight from a file). */
(function () {
  try {
    const u = JSON.parse(localStorage.getItem('wt-ui')) || {};
    if (u.theme) document.documentElement.dataset.theme = u.theme;
    if (u.priv) document.documentElement.classList.add('priv');
    if (localStorage.getItem('wt-lock')) document.documentElement.classList.add('locked');
  } catch (e) { }
  if (location.protocol !== 'file:') { const l = document.createElement('link'); l.rel = 'manifest'; l.href = 'manifest.webmanifest'; document.head.appendChild(l); }
})();
