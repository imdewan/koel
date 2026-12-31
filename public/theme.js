// Runs before anything is drawn, so the first frame already has the right colours. Dark unless light mode was turned on.
(function () {
  var t = null;
  try { t = localStorage.getItem("koel:theme"); } catch (e) {}
  document.documentElement.dataset.theme = t === "light" ? "light" : "dark";
  if (window.koel) document.documentElement.dataset.shell = window.koel.platform;
})();
