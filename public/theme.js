// Runs before anything is drawn, so the first frame already has the right colours.
(function () {
  var t = "system";
  try { t = localStorage.getItem("magpie:theme") || "system"; } catch (e) {}
  var dark = t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  if (window.magpie) document.documentElement.dataset.shell = window.magpie.platform;
})();
