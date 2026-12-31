// Runs before anything is drawn, so the first frame already has the right colours. Dark unless light mode was turned on.
(function () {
  var t = null;
  try { t = localStorage.getItem("magpie:theme"); } catch (e) {}
  document.documentElement.dataset.theme = t === "light" ? "light" : "dark";
  if (window.magpie) document.documentElement.dataset.shell = window.magpie.platform;
})();
