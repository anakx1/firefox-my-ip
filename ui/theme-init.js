(function () {
  "use strict";
  try {
    var theme = window.localStorage.getItem("myIpTheme");
    var density = window.localStorage.getItem("myIpDensity");
    if (theme === "light" || theme === "dark") {
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.colorScheme = theme;
    }
    if (density === "compact" || density === "expanded") {
      document.documentElement.dataset.density = density;
    }
  } catch (error) {
    // Storage can be unavailable in restricted contexts; system appearance remains.
  }
})();
