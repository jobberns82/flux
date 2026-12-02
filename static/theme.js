// Thema voor het laden toepassen, zodat er niets flitst.
(function () {
  var t = "auto";
  try { t = localStorage.getItem("flux-theme") || "auto"; } catch (e) {}
  document.documentElement.dataset.theme = t;
})();
