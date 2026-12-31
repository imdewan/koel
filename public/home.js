// Someone who uses Koel on this device wants their mail, not the front page. Once they have opened any page of
// the site by choice, or asked for /?home, the front page opens like every other.
(function () {
  try {
    var front = location.pathname === "/" && location.search !== "?home" && !location.hash;
    if (front && localStorage.getItem("koel:here") && !sessionStorage.getItem("koel:site")) location.replace("/app");
    else sessionStorage.setItem("koel:site", "1");
  } catch (e) {}
})();
